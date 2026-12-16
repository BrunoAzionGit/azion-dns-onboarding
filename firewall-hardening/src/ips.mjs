// Validação dos IPs/CIDRs colados na tela. Recusa faixa larga, privada ou reservada: um erro de cópia não pode virar
// bloqueio amplo (mesma regra que o script aplica ao feed público).
const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/;

function checkV4(item) {
  const m = item.match(V4);
  if (!m) return null;
  const o = m.slice(1, 5).map(Number), len = m[5] === undefined ? 32 : Number(m[5]);
  if (o.some((x) => x > 255) || len > 32) return 'formato';
  if (len < 24) return 'faixa larga (menor que /24)';
  const [a, b] = o;
  if (a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127))
    return 'privado ou reservado';
  return '';
}

function checkV6(item) {
  const [addr, lenRaw] = item.split('/');
  if (!/^[0-9a-f:]+$/i.test(addr) || !addr.includes(':') || (addr.match(/::/g) || []).length > 1) return 'formato';
  const groups = addr.split(':');
  if (groups.length > 8 || groups.some((g) => g.length > 4)) return 'formato';
  const len = lenRaw === undefined ? 128 : Number(lenRaw);
  if (!Number.isInteger(len) || len > 128) return 'formato';
  if (len < 48) return 'faixa larga (menor que /48)';
  const first = parseInt(groups[0] || '0', 16);
  if (addr === '::' || addr === '::1' || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00) return 'privado ou reservado';
  return '';
}

/** Separa o texto colado em itens aceitos e recusados (com o motivo). Aceita vírgula, espaço, quebra de linha e comentários com #. */
export function parseIps(text = '') {
  const ok = [], bad = [];
  for (const line of String(text).split('\n')) {
    for (const item of line.split('#')[0].split(/[\s,;]+/).filter(Boolean)) {
      const why = item.includes(':') ? checkV6(item) : checkV4(item) ?? 'formato';
      if (why) bad.push({ item: item.slice(0, 60), motivo: why });
      else ok.push(item);
    }
  }
  return { ok: [...new Set(ok)], bad };
}
