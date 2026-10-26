// Rotas HTTP da Function:
//   GET  /         → painel HTML (pede o token e chama /plan ou /sync)
//   GET  /health   → sem autenticação, não toca nos provedores
//   GET  /plan     → dry run: lê a Azion e os provedores e devolve o que mudaria
//   POST /plan     → igual, com configuração no corpo
//   POST /sync     → aplica (POST /sync?dryRun=1 equivale a /plan; ?only=aws,oci limita os provedores)
// /plan e /sync exigem "Authorization: Bearer <SYNC_TOKEN>". O relatório nunca inclui credenciais.
//
// Os POSTs aceitam { "config": { "AWS_REGION": "…", … } } (chaves de fields.ts). O que vem no corpo
// tem precedência sobre args da instância e Environment Variables; campos vazios usam o do servidor.
// O corpo é usado só nesta execução: não é gravado nem logado.
import { loadConfig, PROVIDERS, type GetEnv, type Provider } from './config.ts';
import { runSync } from './sync.ts';
import type { FetchLike } from './http.ts';
import { PAGE } from './ui.ts';
import { MAX_BODY_BYTES, parseRequestConfig } from './fields.ts';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

// Compara hashes para não vazar o token por tempo de resposta.
async function safeEqual(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  const ua = new Uint8Array(x);
  const ub = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

export async function handleRequest(request: Request, opts: { getEnv: GetEnv; fetchImpl?: FetchLike }): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/health' && request.method === 'GET') return json(200, { ok: true });
  if (path === '/' && request.method === 'GET') {
    return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  const isPlan = path === '/plan' && (request.method === 'GET' || request.method === 'POST');
  const isSync = path === '/sync' && request.method === 'POST';
  if (!isPlan && !isSync) return json(404, { error: 'Use GET /, GET|POST /plan, POST /sync ou GET /health' });

  // Autentica antes de validar a config, para não expor detalhes de configuração a quem não tem o token.
  const syncToken = opts.getEnv('SYNC_TOKEN')?.trim();
  if (!syncToken) return json(500, { error: 'Defina SYNC_TOKEN para proteger /plan e /sync' });
  const auth = request.headers.get('Authorization') ?? '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!(await safeEqual(given, syncToken))) return json(401, { error: 'Não autorizado' });

  let overrides: Record<string, string> = {};
  if (request.method === 'POST') {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: `Corpo maior que ${MAX_BODY_BYTES} bytes` });
    if (raw.trim()) {
      try {
        overrides = parseRequestConfig(JSON.parse(raw));
      } catch (e) {
        return json(400, { error: e instanceof SyntaxError ? 'Corpo não é JSON válido' : (e as Error).message });
      }
    }
  }
  const getEnv: GetEnv = (key) => overrides[key] ?? opts.getEnv(key);

  let config;
  try {
    config = loadConfig(getEnv);
  } catch (e) {
    return json(500, { error: `Configuração inválida: ${(e as Error).message}` });
  }

  const dryRun = isPlan || ['1', 'true'].includes(url.searchParams.get('dryRun') ?? '');
  // ?only=aws,gcp limita a execução a alguns provedores (ex.: um agendamento por nuvem).
  const onlyRaw = url.searchParams.get('only');
  const only = onlyRaw ? onlyRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : undefined;
  const unknown = only?.filter((p) => !(PROVIDERS as readonly string[]).includes(p));
  if (unknown?.length) return json(400, { error: `only com provedor desconhecido: ${unknown.join(', ')} (use ${PROVIDERS.join(', ')})` });
  try {
    const report = await runSync(config, { apply: !dryRun, fetchImpl: opts.fetchImpl, only: only as Provider[] | undefined });
    // Só os nomes das chaves que vieram do navegador, para o relatório mostrar de onde veio a config.
    return json(report.ok ? 200 : 502, { ...report, configFromRequest: Object.keys(overrides) });
  } catch (e) {
    return json(502, { ok: false, error: (e as Error).message });
  }
}
