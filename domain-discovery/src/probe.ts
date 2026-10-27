// Sonda um host: resolve A/AAAA (com a cadeia de CNAME), faz PTR do primeiro IPv4 e uma requisição
// HTTP(S) sem seguir redirect. Com isso decide quem está na borda (CDN/WAF) e quem hospeda.
// Só leituras públicas: uma consulta DNS por tipo e um GET por esquema, sem ler o corpo.
import { dataOf, ipv4InCidr, isPrivateIpv4, reverseName, type Resolve } from './dns.ts';
import { PROVIDERS, endsWithAny, matchHeader, type Provider } from './fingerprints.ts';
import { fetchWithTimeout, type FetchLike } from './http.ts';
import { lookupIp } from './ipranges.ts';
import { scoreHost, type Category } from './score.ts';
import { detectService, type ServiceMatch } from './services.ts';
import { checkTakeover, needsBody, type Takeover } from './takeover.ts';

export type Via = 'cname' | 'ptr' | 'ip' | 'header' | 'server' | 'cookie';
export interface Evidence { provider: string; via: Via; detail: string }

export interface HttpInfo { url: string; status: number; server: string | null; location: string | null; hsts: boolean; altSvcH3: boolean }

export interface HostReport {
  host: string;
  resolves: boolean;
  cname: string[];
  ipv4: string[];
  ipv6: string[];
  ptr: string | null;
  http: HttpInfo | null;
  httpError: string | null;
  edge: { id: string; name: string } | null;
  platform: { id: string; name: string } | null;
  /** Serviço exato da nuvem (ALB, S3, Blob…) e região, quando dá para saber. */
  service: ServiceMatch | null;
  takeover: Takeover | null;
  waf: string[];
  evidence: Evidence[];
  category: Category;
  score: number;
  reasons: string[];
  pitch: string;
}

const UA = 'Mozilla/5.0 (compatible; AzionDomainDiscovery/0.1; +https://www.azion.com)';

export function detect(input: { cname: string[]; ipv4: string[]; ptr: string | null; headers: Headers | null }): Evidence[] {
  const ev: Evidence[] = [];
  const server = input.headers?.get('server') ?? '';
  const cookies = input.headers?.get('set-cookie') ?? '';
  // Faixas publicadas pelas nuvens: CloudFront conta como borda, o resto como origem.
  const range = input.ipv4.map(lookupIp).find(Boolean);
  if (range) ev.push({ provider: range.service === 'CloudFront' ? 'cloudfront' : range.provider, via: 'ip', detail: range.cidr });
  for (const p of PROVIDERS) {
    const c = input.cname.find((n) => endsWithAny(n, p.cname));
    if (c) ev.push({ provider: p.id, via: 'cname', detail: c });
    if (input.ptr && endsWithAny(input.ptr, p.ptr)) ev.push({ provider: p.id, via: 'ptr', detail: input.ptr });
    const ip = p.ipv4 && input.ipv4.find((a) => p.ipv4!.some((r) => ipv4InCidr(a, r)));
    if (ip) ev.push({ provider: p.id, via: 'ip', detail: ip });
    if (input.headers) {
      const h = matchHeader(p.headers, input.headers);
      if (h) ev.push({ provider: p.id, via: 'header', detail: h });
      if (p.server?.test(server)) ev.push({ provider: p.id, via: 'server', detail: `server: ${server.slice(0, 60)}` });
      const ck = p.cookie && cookies.match(p.cookie);
      if (ck) ev.push({ provider: p.id, via: 'cookie', detail: ck[0] });
    }
  }
  return ev;
}

const byId = new Map(PROVIDERS.map((p) => [p.id, p]));

/**
 * A borda é o provedor azion/edge com evidência mais forte. Headers e Server falam por quem respondeu,
 * por isso valem mais que um CNAME (um CNAME para CloudFront atrás de um proxy Cloudflare, por exemplo).
 */
export function pick(ev: Evidence[], kinds: Provider['kind'][]): Provider | null {
  const weight: Record<Via, number> = { header: 4, server: 4, cookie: 3, cname: 3, ip: 2, ptr: 1 };
  const scores = new Map<string, number>();
  for (const e of ev) {
    const p = byId.get(e.provider)!;
    if (kinds.includes(p.kind)) scores.set(p.id, (scores.get(p.id) ?? 0) + weight[e.via]);
  }
  const best = [...scores].sort((a, b) => b[1] - a[1])[0];
  return best ? byId.get(best[0])! : null;
}

/** Proteções vistas: provedor com WAF no produto, ou cookie de bot manager/WAF de quem não tem. */
export function wafSignals(ev: Evidence[]): string[] {
  const out = new Set<string>();
  for (const e of ev) {
    if (byId.get(e.provider)!.waf) out.add(byId.get(e.provider)!.name);
    else if (e.via === 'cookie' && e.detail === 'aws-waf-token') out.add('AWS WAF');
    else if (e.via === 'cookie' && e.provider === 'akamai') out.add('Akamai Bot Manager');
  }
  return [...out];
}

const BODY_LIMIT = 8192;

/** Lê só o começo do corpo (a página de erro do serviço) e descarta o resto. */
async function readSnippet(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < BODY_LIMIT) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return new TextDecoder().decode(all.subarray(0, BODY_LIMIT));
}

type Probe = { info: HttpInfo; headers: Headers; body: string | null } | { error: string };

async function httpProbe(host: string, fetchImpl: FetchLike, timeoutMs: number, readBody: boolean): Promise<Probe> {
  let lastError = '';
  for (const scheme of ['https', 'http']) {
    const url = `${scheme}://${host}/`;
    try {
      const res = await fetchWithTimeout(fetchImpl, url, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'text/html,*/*' } }, timeoutMs);
      const body = readBody ? await readSnippet(res).catch(() => '') : null;
      if (!readBody) await res.body?.cancel().catch(() => {});
      return {
        headers: res.headers,
        body,
        info: {
          url,
          status: res.status,
          server: res.headers.get('server'),
          location: res.headers.get('location'),
          hsts: res.headers.has('strict-transport-security'),
          altSvcH3: /h3/.test(res.headers.get('alt-svc') ?? ''),
        },
      };
    } catch (e) {
      lastError = `${scheme}: ${(e as Error).message}`;
    }
  }
  return { error: lastError };
}

export async function probeHost(host: string, domain: string, deps: { resolve: Resolve; fetchImpl: FetchLike; httpTimeoutMs?: number }): Promise<HostReport> {
  const [a, aaaa] = await Promise.all([deps.resolve(host, 'A'), deps.resolve(host, 'AAAA')]);
  const cname = [...new Set([...dataOf(a, 'CNAME'), ...dataOf(aaaa, 'CNAME')])];
  const ipv4 = dataOf(a, 'A');
  const ipv6 = dataOf(aaaa, 'AAAA');
  const resolves = ipv4.length + ipv6.length > 0;
  const internal = ipv4.length > 0 && ipv4.every(isPrivateIpv4);

  let ptr: string | null = null;
  let http: HttpInfo | null = null;
  let httpError: string | null = null;
  let headers: Headers | null = null;
  let body: string | null = null;
  if (resolves && !internal) {
    const [ptrAnswer, probe] = await Promise.all([
      ipv4[0] ? deps.resolve(reverseName(ipv4[0]), 'PTR') : Promise.resolve(null),
      httpProbe(host, deps.fetchImpl, deps.httpTimeoutMs ?? 6000, needsBody(cname)),
    ]);
    ptr = ptrAnswer ? (dataOf(ptrAnswer, 'PTR')[0] ?? null) : null;
    if ('error' in probe) httpError = probe.error;
    else ({ info: http, headers, body } = probe);
  }

  const evidence = detect({ cname, ipv4, ptr, headers });
  const edge = pick(evidence, ['azion', 'edge']);
  const service = detectService({ cname, ptr, ipv4, headers });
  // Sem assinatura de plataforma, o serviço detectado (ex.: só pela faixa de IP) diz a nuvem.
  const platform = pick(evidence, ['cloud', 'saas']) ?? (service ? (PROVIDERS.find((p) => p.id === service.provider) ?? null) : null);
  const waf = wafSignals(evidence);
  const takeover = checkTakeover({ domain, cname, dnsStatus: a.status, resolves, body });

  const scored = scoreHost({ host, domain, resolves, internal, http, edge, platform, waf, service, takeover });
  return {
    host,
    resolves,
    cname,
    ipv4,
    ipv6,
    ptr,
    http,
    httpError,
    edge: edge && { id: edge.id, name: edge.name },
    platform: platform && { id: platform.id, name: platform.name },
    service,
    takeover,
    waf,
    evidence,
    ...scored,
  };
}
