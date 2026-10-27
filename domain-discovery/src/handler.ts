// Rotas HTTP da Function:
//   GET  /          → painel HTML
//   GET  /health    → sem autenticação, não faz nenhuma consulta externa
//   POST /discover  → { domain } → visão do DNS raiz + lista de subdomínios (Certificate Transparency + lista comum)
//   POST /probe     → { domain, hosts[] } → DNS, HTTP, CDN/WAF e pontuação de até MAX_PROBE_BATCH hosts
//   POST /related   → { domain, org? } → domínios relacionados (organização do certificado, SANs, SecurityTrails) + titular RDAP
//   POST /rdap      → { owner, candidates[] } → confirma até MAX_RDAP_BATCH candidatos pelo RDAP contra o titular de origem
// O painel chama /discover uma vez e /probe em lotes, para nenhuma execução ficar longa.
// /discover e /probe exigem "Authorization: Bearer <DISCOVERY_TOKEN>": sem isso a Function viraria
// um scanner aberto. Os hosts de /probe têm que pertencer ao domínio informado. /rdap só consulta
// o RDAP (dados de registro públicos) e nunca toca nos hosts dos candidatos.
import { inspectApex } from './apex.ts';
import { createResolver } from './dns.ts';
import { mapPool, type FetchLike } from './http.ts';
import { probeHost } from './probe.ts';
import { confirmByRdap, findRelated, type Candidate, type CertHints, type Owner } from './related.ts';
import { discoverSubdomains, inScope, normalizeDomain } from './subdomains.ts';
import { PAGE } from './ui.ts';

export type GetEnv = (key: string) => string | undefined;

export const MAX_PROBE_BATCH = 25;
export const MAX_RDAP_BATCH = 10;
const SOURCE_TYPES = new Set(['cert-org', 'san', 'securitytrails']);
const MAX_BODY_BYTES = 64 * 1024;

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

// Dicas de certificado devolvidas pelo /discover e reenviadas pelo painel: só ids e hostnames, com limite.
function parseHints(v: unknown): CertHints | undefined {
  const h = v as { ovIds?: unknown; sans?: unknown } | null;
  if (!h || !Array.isArray(h.ovIds) || !Array.isArray(h.sans)) return undefined;
  return {
    ovIds: h.ovIds.slice(0, 3).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0),
    sans: h.sans.slice(0, 300).map((x: { host?: unknown; certId?: unknown }) => ({ host: String(x?.host ?? '').slice(0, 253), certId: Number(x?.certId) || 0 })),
  };
}

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

export async function handleRequest(request: Request, opts: { getEnv: GetEnv; fetchImpl?: FetchLike }): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/health' && request.method === 'GET') return json(200, { ok: true });
  if (path === '/' && request.method === 'GET') {
    return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  if (!['/discover', '/probe', '/related', '/rdap'].includes(path) || request.method !== 'POST') {
    return json(404, { error: 'Use GET /, POST /discover, POST /probe, POST /related, POST /rdap ou GET /health' });
  }

  const token = opts.getEnv('DISCOVERY_TOKEN')?.trim();
  if (!token) return json(500, { error: 'Defina DISCOVERY_TOKEN para proteger /discover, /probe, /related e /rdap' });
  const auth = request.headers.get('Authorization') ?? '';
  if (!(await safeEqual(auth.startsWith('Bearer ') ? auth.slice(7) : '', token))) return json(401, { error: 'Não autorizado' });

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: `Corpo maior que ${MAX_BODY_BYTES} bytes` });
  let body: { domain?: unknown; hosts?: unknown; org?: unknown; owner?: unknown; candidates?: unknown; certHints?: unknown };
  try {
    body = JSON.parse(raw || '{}');
  } catch {
    return json(400, { error: 'Corpo não é JSON válido' });
  }
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const t0 = Date.now();

  if (path === '/rdap') {
    if (!Array.isArray(body.candidates) || body.candidates.length === 0) return json(400, { error: 'Informe candidates: [{ domain, sources }]' });
    if (body.candidates.length > MAX_RDAP_BATCH) return json(400, { error: `No máximo ${MAX_RDAP_BATCH} candidatos por chamada` });
    let candidates: Candidate[];
    try {
      candidates = body.candidates.map((c: { domain?: unknown; sources?: unknown; hosts?: unknown }) => ({
        domain: normalizeDomain(String(c.domain ?? '')),
        sources: (Array.isArray(c.sources) ? c.sources : [])
          .filter((x: { type?: unknown }) => SOURCE_TYPES.has(String(x?.type)))
          .map((x: { type: string; detail?: unknown }) => ({ type: x.type as Candidate['sources'][number]['type'], detail: String(x.detail ?? '').slice(0, 200) })),
        hosts: (Array.isArray(c.hosts) ? c.hosts : []).slice(0, 5).map(String),
        confidence: 'média' as const,
        rdap: null,
        notes: [],
      }));
    } catch (e) {
      return json(400, { error: (e as Error).message });
    }
    const o = (body.owner ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 200) : null);
    const owner: Owner = { name: str(o.name), cnpj: str(o.cnpj), cnpjRoot: str(o.cnpjRoot), kind: o.kind === 'pj' || o.kind === 'pf' ? o.kind : null };
    return json(200, { durationMs: Date.now() - t0, candidates: await confirmByRdap(owner, candidates, fetchImpl) });
  }

  let domain: string;
  try {
    domain = normalizeDomain(String(body.domain ?? ''));
  } catch (e) {
    return json(400, { error: (e as Error).message });
  }

  if (path === '/related') {
    const org = typeof body.org === 'string' ? body.org.trim().slice(0, 200) : '';
    const report = await findRelated(domain, { org, hints: parseHints(body.certHints) }, {
      fetchImpl,
      securityTrailsKey: opts.getEnv('SECURITYTRAILS_API_KEY')?.trim() || undefined,
      timeoutMs: num(opts.getEnv('RELATED_TIMEOUT_MS'), 25000),
    });
    return json(200, { ...report, durationMs: Date.now() - t0 });
  }

  const resolve = createResolver(fetchImpl, num(opts.getEnv('DNS_TIMEOUT_MS'), 4000));

  if (path === '/discover') {
    const [apex, found] = await Promise.all([
      inspectApex(domain, resolve),
      discoverSubdomains(domain, { fetchImpl, resolve, ctTimeoutMs: num(opts.getEnv('CT_TIMEOUT_MS'), 15000), maxHosts: num(opts.getEnv('MAX_HOSTS'), 1500) }),
    ]);
    return json(200, { domain, startedAt: new Date(t0).toISOString(), durationMs: Date.now() - t0, apex, ...found });
  }

  if (!Array.isArray(body.hosts) || body.hosts.length === 0) return json(400, { error: 'Informe hosts: ["www.exemplo.com", …]' });
  if (body.hosts.length > MAX_PROBE_BATCH) return json(400, { error: `No máximo ${MAX_PROBE_BATCH} hosts por chamada` });
  const hosts = [...new Set(body.hosts.map((h) => String(h).trim().toLowerCase().replace(/\.$/, '')))];
  const outside = hosts.filter((h) => !inScope(h, domain));
  if (outside.length) return json(400, { error: `Hosts fora de ${domain}: ${outside.slice(0, 5).join(', ')}` });

  const httpTimeoutMs = num(opts.getEnv('HTTP_TIMEOUT_MS'), 6000);
  const results = await mapPool(hosts, 8, (h) => probeHost(h, domain, { resolve, fetchImpl, httpTimeoutMs }));
  return json(200, { domain, durationMs: Date.now() - t0, results });
}
