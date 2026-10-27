// Normalização de IPs/CIDRs. A AWS e a Azure devolvem os CIDRs na forma canônica
// (bits de host zerados, IPv6 comprimido em minúsculas), então a comparação entre o que
// existe e o que a Azion publicou só funciona se os dois lados passarem por aqui.

export type Family = 'ipv4' | 'ipv6';
export type Cidr = { cidr: string; family: Family };

function parseIpv4(addr: string): number[] | null {
  const parts = addr.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

function parseIpv6(addr: string): number[] | null {
  if (!/^[0-9a-f:]+$/i.test(addr) || addr.split('::').length > 2) return null;
  const [head, tail] = addr.split('::');
  const toGroups = (s: string | undefined) => (s ? s.split(':') : []);
  const h = toGroups(head);
  const t = toGroups(tail);
  if (tail === undefined && h.length !== 8) return null;
  const missing = 8 - h.length - t.length;
  if (missing < 0 || (tail !== undefined && missing < 1)) return null;
  const groups = [...h, ...Array(tail === undefined ? 0 : missing).fill('0'), ...t];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
}

function maskBits(words: number[], bitsPerWord: number, prefix: number): number[] {
  return words.map((w, i) => {
    const keep = Math.max(0, Math.min(bitsPerWord, prefix - i * bitsPerWord));
    const mask = keep === 0 ? 0 : (((1 << bitsPerWord) - 1) >> (bitsPerWord - keep)) << (bitsPerWord - keep);
    return w & mask;
  });
}

// RFC 5952: maior sequência (>= 2) de grupos zero vira "::", hex em minúsculas.
function formatIpv6(groups: number[]): string {
  let best = { start: -1, len: 0 };
  for (let i = 0; i < 8; ) {
    if (groups[i] !== 0) { i++; continue; }
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best.len) best = { start: i, len: j - i };
    i = j;
  }
  const hex = groups.map((g) => g.toString(16));
  if (best.len < 2) return hex.join(':');
  return `${hex.slice(0, best.start).join(':')}::${hex.slice(best.start + best.len).join(':')}`;
}

/** Converte "1.2.3.4", "1.2.3.4/24" ou "2804:ABCD::1/48" na forma canônica; null se inválido. */
export function normalizeCidr(raw: string): Cidr | null {
  const value = raw.trim();
  if (!value) return null;
  const [addr, prefixRaw, ...rest] = value.split('/');
  if (rest.length) return null;
  if (prefixRaw !== undefined && !/^\d{1,3}$/.test(prefixRaw)) return null;

  const v4 = parseIpv4(addr);
  if (v4) {
    const prefix = prefixRaw === undefined ? 32 : Number(prefixRaw);
    if (prefix > 32) return null;
    return { cidr: `${maskBits(v4, 8, prefix).join('.')}/${prefix}`, family: 'ipv4' };
  }
  const v6 = parseIpv6(addr);
  if (v6) {
    const prefix = prefixRaw === undefined ? 128 : Number(prefixRaw);
    if (prefix > 128) return null;
    return { cidr: `${formatIpv6(maskBits(v6, 16, prefix))}/${prefix}`, family: 'ipv6' };
  }
  return null;
}

/** Normaliza, remove duplicados e ordena (IPv4 antes de IPv6). Entradas inválidas vão para `invalid`. */
export function normalizeList(values: string[]): { cidrs: Cidr[]; invalid: string[] } {
  const seen = new Map<string, Cidr>();
  const invalid: string[] = [];
  for (const v of values) {
    const n = normalizeCidr(v);
    if (n) seen.set(n.cidr, n);
    else if (v.trim()) invalid.push(v.trim());
  }
  const cidrs = [...seen.values()].sort((a, b) =>
    a.family === b.family ? a.cidr.localeCompare(b.cidr, 'en', { numeric: true }) : a.family === 'ipv4' ? -1 : 1,
  );
  return { cidrs, invalid };
}

export type PortRange = { from: number; to: number };

/** "80,443,8000-8010" → [{80,80},{443,443},{8000,8010}] */
export function parsePorts(raw: string): PortRange[] {
  const ranges = raw.split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = p.match(/^(\d{1,5})(?:-(\d{1,5}))?$/);
    if (!m) throw new Error(`Porta inválida: "${p}"`);
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 0 || to > 65535 || from > to) throw new Error(`Porta inválida: "${p}"`);
    return { from, to };
  });
  if (!ranges.length) throw new Error('Informe ao menos uma porta');
  return ranges;
}

export const portLabel = (p: PortRange) => (p.from === p.to ? String(p.from) : `${p.from}-${p.to}`);
