// Descoberta passiva de subdomínios:
//   1. Certificate Transparency: crt.sh e Cert Spotter (todo certificado público emitido lista os nomes).
//   2. Lista curta de rótulos comuns resolvidos por DoH (pega o que nunca teve certificado próprio).
// Se o domínio tem DNS curinga (*.dominio resolve), os achados só da lista são descartados.
import { dataOf, type Resolve } from './dns.ts';
import { fetchRetrying, fetchWithTimeout, mapPool, type FetchLike } from './http.ts';
import { certHints, type CertHints, type CrtRow } from './related.ts';

export interface SourceStatus { source: 'crt.sh' | 'certspotter' | 'wordlist'; ok: boolean; found: number; error?: string; ms: number }

export const WORDLIST = [
  'www', 'm', 'app', 'api', 'apis', 'api2', 'gateway', 'auth', 'login', 'sso', 'id', 'conta', 'account', 'minhaconta', 'my', 'portal',
  'shop', 'loja', 'store', 'checkout', 'pagamento', 'pay', 'payments', 'carrinho', 'cart', 'secure', 'seguro', 'cliente', 'clientes',
  'cdn', 'static', 'assets', 'img', 'images', 'imagens', 'media', 'midia', 'files', 'download', 'downloads', 'video', 'videos',
  'blog', 'news', 'noticias', 'docs', 'ajuda', 'help', 'suporte', 'support', 'status', 'admin', 'painel', 'dashboard', 'intranet',
  'mail', 'webmail', 'vpn', 'remote', 'dev', 'hml', 'homolog', 'staging', 'stg', 'qa', 'test', 'teste', 'sandbox', 'beta', 'preview',
  'mobile', 'parceiros', 'partners', 'b2b', 'ecommerce', 'site', 'web', 'www2', 'origin', 'origem',
];

const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/** Aceita "https://Www.Exemplo.com.br/x" e devolve "www.exemplo.com.br". Lança erro se não for um domínio. */
export function normalizeDomain(input: string): string {
  let d = String(input ?? '').trim().toLowerCase();
  d = d.replace(/^[a-z]+:\/\//, '').replace(/[/?#:].*$/, '').replace(/\.$/, '').replace(/^\*\./, '');
  if (!HOST_RE.test(d)) throw new Error(`"${input}" não é um domínio válido`);
  if (/^\d+(\.\d+){3}$/.test(d)) throw new Error('Informe um domínio, não um IP');
  return d;
}

export const inScope = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Limpa um nome vindo de certificado: tira "*.", e-mails e o que estiver fora do domínio. */
export function cleanName(raw: string, domain: string): string | null {
  const n = raw.trim().toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
  if (!n || n.includes('@') || n.includes('*') || !HOST_RE.test(n) || !inScope(n, domain)) return null;
  return n;
}

// Rótulos que o SE quer ver primeiro: produção, receita e login.
const HIGH_VALUE = /^(www|m|app|api|apis|gateway|shop|loja|store|checkout|pay|payments|pagamento|carrinho|cart|login|auth|sso|id|conta|account|minhaconta|my|portal|secure|cliente|clientes|mobile|ecommerce|b2b)$/;
const DELIVERY = /^(cdn|static|assets|img|images|imagens|media|midia|files|download|downloads|video|videos)$/;
export const NON_PROD = /(^|[.-])(dev|develop|hml|homolog|homologacao|stg|staging|qa|uat|test|teste|tst|sandbox|preview|beta|demo|lab)\d*($|[.-])/;

export const firstLabel = (host: string, domain: string) => (host === domain ? '@' : host.slice(0, -(domain.length + 1)).split('.')[0]);

/** Ordena para sondar primeiro o que mais importa (o apex, www e rótulos de produção). */
export function prioritize(hosts: string[], domain: string): string[] {
  const rank = (h: string) => {
    const label = firstLabel(h, domain);
    const sub = h === domain ? '' : h.slice(0, -(domain.length + 1));
    if (h === domain) return 0;
    if (label === 'www' && !sub.includes('.')) return 1;
    let r = 10 + sub.split('.').length; // menos níveis primeiro
    if (HIGH_VALUE.test(label)) r -= 6;
    else if (DELIVERY.test(label)) r -= 4;
    if (NON_PROD.test(sub)) r += 10;
    return r;
  };
  return [...hosts].sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b));
}

export const classifyLabel = (host: string, domain: string) => {
  const sub = host === domain ? '' : host.slice(0, -(domain.length + 1));
  const label = firstLabel(host, domain);
  return {
    highValue: host === domain || HIGH_VALUE.test(label),
    delivery: DELIVERY.test(label),
    nonProd: NON_PROD.test(sub),
  };
};

async function fromCrtSh(domain: string, fetchImpl: FetchLike, timeoutMs: number, onRows: (rows: CrtRow[]) => void): Promise<string[]> {
  const url = `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json&exclude=expired&deduplicate=Y`;
  const res = await fetchRetrying(fetchImpl, url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = (await res.json()) as CrtRow[];
  onRows(rows);
  return rows.flatMap((r) => [...(r.name_value ?? '').split('\n'), r.common_name ?? '']);
}

async function fromCertSpotter(domain: string, fetchImpl: FetchLike, timeoutMs: number): Promise<string[]> {
  const url = `https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(domain)}&include_subdomains=true&expand=dns_names`;
  const res = await fetchWithTimeout(fetchImpl, url, { headers: { Accept: 'application/json' } }, timeoutMs);
  if (!res.ok) throw new Error(res.status === 429 ? 'limite de consultas gratuitas atingido (HTTP 429)' : `HTTP ${res.status}`);
  const rows = (await res.json()) as Array<{ dns_names?: string[] }>;
  return rows.flatMap((r) => r.dns_names ?? []);
}

const resolves = async (resolve: Resolve, name: string) => {
  const a = await resolve(name, 'A');
  return a.status === 0 && (dataOf(a, 'A').length > 0 || dataOf(a, 'CNAME').length > 0);
};

/** certHints: o que /related reaproveita dos certificados já baixados (evita uma segunda consulta ao crt.sh). */
export interface Discovery { hosts: string[]; sources: SourceStatus[]; wildcard: boolean; truncated: boolean; certHints: CertHints | null }

export async function discoverSubdomains(
  domain: string,
  deps: { fetchImpl: FetchLike; resolve: Resolve; ctTimeoutMs?: number; maxHosts?: number; random?: () => string },
): Promise<Discovery> {
  const ctTimeout = deps.ctTimeoutMs ?? 15000;
  const maxHosts = deps.maxHosts ?? 1500;
  const timed = async (source: SourceStatus['source'], fn: () => Promise<string[]>) => {
    const t0 = Date.now();
    try {
      const names = (await fn()).map((n) => cleanName(n, domain)).filter((n): n is string => !!n);
      return { names: [...new Set(names)], status: { source, ok: true, found: 0, ms: Date.now() - t0 } as SourceStatus };
    } catch (e) {
      return { names: [] as string[], status: { source, ok: false, found: 0, error: (e as Error).message, ms: Date.now() - t0 } as SourceStatus };
    }
  };

  let hints: CertHints | null = null;
  const probeLabel = `zz-${deps.random?.() ?? Math.random().toString(36).slice(2, 10)}-nx`;
  const [crt, spotter, words, wildcard] = await Promise.all([
    timed('crt.sh', () => fromCrtSh(domain, deps.fetchImpl, ctTimeout, (rows) => (hints = certHints(rows, domain)))),
    timed('certspotter', () => fromCertSpotter(domain, deps.fetchImpl, ctTimeout)),
    timed('wordlist', async () => {
      const hits = await mapPool(WORDLIST, 12, async (w) => ((await resolves(deps.resolve, `${w}.${domain}`)) ? `${w}.${domain}` : null));
      return hits.filter((h): h is string => !!h);
    }),
    resolves(deps.resolve, `${probeLabel}.${domain}`),
  ]);

  const all = new Set<string>([domain]);
  const add = (r: typeof crt) => {
    let n = 0;
    for (const h of r.names) if (!all.has(h)) { all.add(h); n++; }
    r.status.found = r.names.length;
    return n;
  };
  add(crt);
  add(spotter);
  if (wildcard) {
    words.status.found = 0;
    words.status.error = 'DNS curinga detectado: achados só da lista foram descartados';
  } else {
    add(words);
  }
  const sorted = prioritize([...all], domain);
  return {
    hosts: sorted.slice(0, maxHosts),
    sources: [crt.status, spotter.status, words.status],
    wildcard,
    truncated: sorted.length > maxHosts,
    certHints: hints,
  };
}
