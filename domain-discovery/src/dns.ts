// Resolução via DNS-over-HTTPS (formato JSON). As Functions não abrem sockets UDP/TCP, então
// toda consulta DNS vai por fetch: primeiro Cloudflare, depois Google se a primeira falhar.
// As respostas ficam em cache durante a requisição (o mesmo CNAME aparece em vários hosts).
import { fetchWithTimeout, type FetchLike } from './http.ts';

export const RR_TYPES = { A: 1, NS: 2, CNAME: 5, SOA: 6, PTR: 12, MX: 15, TXT: 16, AAAA: 28, DS: 43, CAA: 257 } as const;
export type RRType = keyof typeof RR_TYPES;

export interface Record_ { name: string; type: number; data: string }
/** status segue o RCODE: 0 = NOERROR, 2 = SERVFAIL, 3 = NXDOMAIN. -1 = nenhum resolver respondeu. */
export interface DnsAnswer { status: number; answers: Record_[]; error?: string }
export type Resolve = (name: string, type: RRType) => Promise<DnsAnswer>;

export const RESOLVERS = ['https://cloudflare-dns.com/dns-query', 'https://dns.google/resolve'];

const stripDot = (s: string) => s.replace(/\.$/, '');
// TXT vem como "v=spf1 …" ou em pedaços "abc" "def": junta e tira as aspas.
const cleanTxt = (s: string) => (s.match(/"((?:[^"\\]|\\.)*)"/g)?.map((p) => p.slice(1, -1)).join('') ?? s);

export function createResolver(fetchImpl: FetchLike, timeoutMs = 4000): Resolve {
  const cache = new Map<string, Promise<DnsAnswer>>();
  const query = async (name: string, type: RRType): Promise<DnsAnswer> => {
    let lastError = '';
    for (const base of RESOLVERS) {
      try {
        const url = `${base}?name=${encodeURIComponent(name)}&type=${type}`;
        const res = await fetchWithTimeout(fetchImpl, url, { headers: { Accept: 'application/dns-json' } }, timeoutMs);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as { Status: number; Answer?: Array<{ name: string; type: number; data: string }> };
        const answers = (body.Answer ?? []).map((a) => ({
          name: stripDot(a.name).toLowerCase(),
          type: a.type,
          data: a.type === RR_TYPES.TXT ? cleanTxt(a.data) : stripDot(a.data).toLowerCase(),
        }));
        return { status: body.Status, answers };
      } catch (e) {
        lastError = `${new URL(base).host}: ${(e as Error).message}`;
      }
    }
    return { status: -1, answers: [], error: lastError };
  };
  return (name, type) => {
    const key = `${name.toLowerCase()}|${type}`;
    let p = cache.get(key);
    if (!p) cache.set(key, (p = query(name, type)));
    return p;
  };
}

export const dataOf = (a: DnsAnswer, type: RRType) => a.answers.filter((r) => r.type === RR_TYPES[type]).map((r) => r.data);

/** Nome usado na consulta PTR: 1.2.3.4 → 4.3.2.1.in-addr.arpa */
export const reverseName = (ipv4: string) => `${ipv4.split('.').reverse().join('.')}.in-addr.arpa`;

export function isPrivateIpv4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
}

const ipv4ToInt = (ip: string) => ip.split('.').reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
export function ipv4InCidr(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}
