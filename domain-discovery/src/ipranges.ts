// Busca de IPv4 nas faixas publicadas por AWS, Google Cloud e OCI (src/ipranges.data.ts).
// A tabela é decodificada na primeira consulta e vale a faixa mais específica (maior prefixo).
import { KEYS, RANGES } from './ipranges.data.ts';

export interface IpRangeHit { provider: 'aws' | 'gcp' | 'oci'; service: string; region: string | null; cidr: string }

let table: Array<{ start: number; end: number; len: number; key: number }> | null = null;

const ipToInt = (ip: string) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const intToIp = (n: number) => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) % 256).join('.');

function load() {
  table = RANGES.split(';').map((e) => {
    const [k, ip, len] = e.split(',');
    const start = parseInt(ip, 36);
    return { start, end: start + 2 ** (32 - Number(len)) - 1, len: Number(len), key: parseInt(k, 36) };
  });
  return table;
}

export function lookupIp(ip: string): IpRangeHit | null {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return null;
  const n = ipToInt(ip);
  let best: (typeof table & {})[number] | null = null;
  for (const r of table ?? load()) if (n >= r.start && n <= r.end && (!best || r.len > best.len)) best = r;
  if (!best) return null;
  const [provider, service, region] = KEYS[best.key].split('|');
  return { provider: provider as IpRangeHit['provider'], service, region: region || null, cidr: `${intToIp(best.start)}/${best.len}` };
}
