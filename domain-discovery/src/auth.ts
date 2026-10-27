// Autenticação do painel: o analista entra com o próprio personal token da Azion, e a Function confere
// na API v4 se o token é válido. O token é usado só nessa chamada de leitura: não é gravado, não vai
// para log e não é repassado a nenhum outro serviço.
//
//   200 → válido · 403 → válido, mas sem permissão no recurso (ainda prova que é um token da Azion)
//   401 → inválido ou expirado · outro status / timeout → 503 (não dá para afirmar nada)
//
// DISCOVERY_TOKEN continua aceito como token de serviço (automação, CI, modo demo), se estiver definido.
// O resultado fica em cache por hash do token (AUTH_CACHE_SECONDS) para os lotes de /probe não chamarem
// a API da Azion a cada requisição. O cache vive só enquanto a instância da Function estiver de pé.
import { fetchWithTimeout, type FetchLike } from './http.ts';

export type GetEnv = (key: string) => string | undefined;
export type AuthResult = { ok: true; via: 'azion' | 'service' } | { ok: false; status: number; error: string };

export const AZION_API_V4 = 'https://api.azion.com/v4';
// Endpoint barato de leitura que existe para qualquer conta.
export const VALIDATION_PATH = '/workspace/applications?page_size=1&fields=id';
// Personal tokens da Azion são alfanuméricos; o limite também barra injeção de header.
const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{16,256}$/;

const cache = new Map<string, { ok: boolean; until: number }>();
const MAX_CACHE = 500;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

// Compara hashes para não vazar o token por tempo de resposta.
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

export const clearAuthCache = () => cache.clear();

export async function authenticate(header: string | null, deps: { getEnv: GetEnv; fetchImpl: FetchLike; now?: () => number }): Promise<AuthResult> {
  const now = deps.now ?? Date.now;
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { ok: false, status: 401, error: 'Informe o personal token da Azion' };

  const service = deps.getEnv('DISCOVERY_TOKEN')?.trim();
  if (service && (await safeEqual(token, service))) return { ok: true, via: 'service' };
  if (!TOKEN_RE.test(token)) return { ok: false, status: 401, error: 'Token da Azion inválido' };

  const key = await sha256(token);
  const hit = cache.get(key);
  if (hit && hit.until > now()) return hit.ok ? { ok: true, via: 'azion' } : { ok: false, status: 401, error: 'Token da Azion inválido ou expirado' };

  const base = (deps.getEnv('AZION_API_BASE')?.trim() || AZION_API_V4).replace(/\/+$/, '');
  let status: number;
  try {
    const res = await fetchWithTimeout(deps.fetchImpl, base + VALIDATION_PATH, { headers: { Authorization: `Token ${token}`, Accept: 'application/json' } }, 8000);
    await res.body?.cancel().catch(() => {});
    status = res.status;
  } catch (e) {
    return { ok: false, status: 503, error: `Não foi possível validar o token na API da Azion (${(e as Error).message})` };
  }
  if (status !== 200 && status !== 403 && status !== 401) {
    return { ok: false, status: 503, error: `Não foi possível validar o token na API da Azion (HTTP ${status})` };
  }

  const ok = status !== 401;
  const ttl = (Number(deps.getEnv('AUTH_CACHE_SECONDS')) || 300) * 1000;
  // Token inválido fica pouco tempo no cache: só o bastante para não repassar tentativas em rajada à API.
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, { ok, until: now() + (ok ? ttl : 30_000) });
  return ok ? { ok: true, via: 'azion' } : { ok: false, status: 401, error: 'Token da Azion inválido ou expirado' };
}
