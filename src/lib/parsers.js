// Parsers de arquivos de zona DNS.
// Todos retornam { records, warnings, origin } com registros normalizados:
//   { id, name, type, ttl, value, proxied, line }
// name: FQDN em minúsculas, sem ponto final (apex = origin).
// value: rdata em texto; nomes relativos em CNAME/MX/NS/SRV/PTR já expandidos para FQDN com ponto final.
// proxied: true/false quando o arquivo informa (Cloudflare, Route 53 alias), null quando não informa.

export const FORMATS = [
  { id: 'bind', label: 'BIND Standard Format', ext: '.zone / .txt' },
  { id: 'cloudflare', label: 'Cloudflare DNS Export', ext: '.txt (BIND + cf_tags)' },
  { id: 'akamai', label: 'Akamai Zone File', ext: '.zone' },
  { id: 'route53', label: 'AWS Route 53 (CSV Export)', ext: '.csv' },
];

const KNOWN_TYPES = new Set([
  'A', 'AAAA', 'ANAME', 'ALIAS', 'CAA', 'CNAME', 'DS', 'MX', 'NS', 'PTR', 'SOA', 'SRV', 'TXT', 'SPF', 'HTTPS', 'SVCB', 'TLSA',
]);
const CLASSES = new Set(['IN', 'CH', 'HS']);
// Tipos cujo rdata contém nomes de host que podem ser relativos.
const NAME_FIELDS = { CNAME: [0], NS: [0], PTR: [0], ANAME: [0], ALIAS: [0], MX: [1], SRV: [3] };

const stripDot = (s) => s.replace(/\.$/, '');
const lower = (s) => s.toLowerCase();

export function parseZoneFile(text, format, { origin = '' } = {}) {
  if (format === 'route53') return parseRoute53Csv(text, { origin });
  return parseBind(text, { origin, cloudflare: format === 'cloudflare' });
}

// Converte TTL BIND (3600, 1h, 1d2h, 1w) em segundos.
export function parseTtl(token) {
  if (/^\d+$/.test(token)) return Number(token);
  const re = /(\d+)([smhdw])/gi;
  const mult = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
  let total = 0;
  let consumed = '';
  let m;
  while ((m = re.exec(token))) {
    total += Number(m[1]) * mult[m[2].toLowerCase()];
    consumed += m[0];
  }
  return consumed.length === token.length && consumed ? total : null;
}

// Separa a linha em tokens respeitando aspas; devolve também o comentário (após ';' fora de aspas).
function tokenize(line) {
  const tokens = [];
  let cur = '';
  let inQuote = false;
  let comment = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      cur += ch;
      if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; continue; }
      if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') { inQuote = true; cur += ch; continue; }
    if (ch === ';') { comment = line.slice(i + 1); break; }
    if (ch === '(' || ch === ')') {
      if (cur) { tokens.push(cur); cur = ''; }
      tokens.push(ch);
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = ''; }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return { tokens, comment, unterminatedQuote: inQuote };
}

function absolutize(name, origin) {
  if (name === '@') return origin;
  if (name.endsWith('.')) return lower(stripDot(name));
  const n = lower(name);
  // Exports como o da Cloudflare escrevem o dono do SOA sem ponto final ("example.com"):
  // um nome que já termina na origem é tratado como absoluto.
  if (origin && (n === origin || n.endsWith(`.${origin}`))) return n;
  return origin ? `${n}.${origin}` : n;
}

// absolute: nomes no rdata já são FQDN mesmo sem ponto final (caso do Route 53).
function expandRdata(type, parts, origin, { absolute = false } = {}) {
  const idx = NAME_FIELDS[type];
  if (!idx) return parts.join(' ');
  return parts
    .map((p, i) => {
      if (!idx.includes(i)) return p;
      if (p === '@') return `${origin}.`;
      if (p.endsWith('.')) return lower(p);
      if (absolute) return lower(`${p}.`);
      return lower(origin ? `${p}.${origin}.` : p);
    })
    .join(' ');
}

export function parseBind(text, { origin: initialOrigin = '', cloudflare = false } = {}) {
  const warnings = [];
  const records = [];
  let origin = lower(stripDot(initialOrigin));
  let defaultTtl = null;
  let lastName = null;
  let lastTtl = null;

  // Junta linhas com parênteses (registros multilinha) em uma só entrada lógica.
  const rawLines = text.replace(/\r\n?/g, '\n').split('\n');
  const logical = [];
  let buf = null;
  for (let i = 0; i < rawLines.length; i++) {
    const { tokens, comment } = tokenize(rawLines[i]);
    if (buf) {
      buf.tokens.push(...tokens);
      buf.comment += comment ? ` ${comment}` : '';
    } else {
      buf = { tokens: [...tokens], comment, line: i + 1, startsWithSpace: /^\s/.test(rawLines[i]) };
    }
    const depth = buf.tokens.filter((t) => t === '(').length - buf.tokens.filter((t) => t === ')').length;
    if (depth <= 0) {
      buf.tokens = buf.tokens.filter((t) => t !== '(' && t !== ')');
      logical.push(buf);
      buf = null;
    }
  }
  if (buf) {
    warnings.push({ line: buf.line, message: 'Parêntese não fechado até o fim do arquivo' });
    buf.tokens = buf.tokens.filter((t) => t !== '(' && t !== ')');
    logical.push(buf);
  }

  for (const entry of logical) {
    const t = entry.tokens;
    if (!t.length) continue;

    if (t[0].toUpperCase() === '$ORIGIN') {
      origin = lower(stripDot(t[1] || ''));
      continue;
    }
    if (t[0].toUpperCase() === '$TTL') {
      defaultTtl = parseTtl(t[1] || '');
      continue;
    }
    if (t[0].startsWith('$')) {
      warnings.push({ line: entry.line, message: `Diretiva ${t[0]} não suportada, ignorada` });
      continue;
    }

    let i = 0;
    let name;
    if (entry.startsWithSpace) {
      name = lastName;
    } else {
      name = t[0];
      i = 1;
    }
    let ttl = null;
    // [ttl] [class] ou [class] [ttl], em qualquer ordem.
    for (let k = 0; k < 2 && i < t.length; k++) {
      const up = t[i].toUpperCase();
      if (CLASSES.has(up)) { i++; continue; }
      if (!KNOWN_TYPES.has(up)) {
        const v = parseTtl(t[i]);
        if (v !== null) { ttl = v; i++; continue; }
      }
      break;
    }
    const type = (t[i] || '').toUpperCase();
    if (!KNOWN_TYPES.has(type)) {
      warnings.push({ line: entry.line, message: `Linha não reconhecida: ${t.join(' ').slice(0, 80)}` });
      continue;
    }
    if (name == null) {
      warnings.push({ line: entry.line, message: 'Registro sem nome e sem nome anterior para herdar' });
      continue;
    }
    const rdata = t.slice(i + 1);
    if (!rdata.length) {
      warnings.push({ line: entry.line, message: `Registro ${type} sem valor` });
      continue;
    }
    const fqdn = absolutize(name, origin);
    lastName = `${fqdn}.`;
    if (type === 'SOA' && !origin) origin = fqdn;

    // TTL: explícito → SOA minimum/$TTL → último TTL usado (RFC 2308) → 3600.
    let finalTtl = ttl ?? defaultTtl ?? lastTtl ?? 3600;
    // Na Cloudflare, TTL 1 significa "automático" (300 s).
    if (cloudflare && finalTtl === 1) finalTtl = 300;
    lastTtl = finalTtl;

    let proxied = null;
    if (cloudflare && (type === 'A' || type === 'AAAA' || type === 'CNAME')) {
      const m = /cf-proxied:(true|false)/i.exec(entry.comment || '');
      proxied = m ? m[1].toLowerCase() === 'true' : false;
    }

    records.push({
      id: `r${records.length + 1}`,
      name: fqdn,
      type: type === 'SPF' ? 'TXT' : type,
      ttl: finalTtl,
      value: expandRdata(type, rdata, origin),
      proxied,
      line: entry.line,
    });
  }

  return { records, warnings, origin };
}

// CSV simples com aspas (RFC 4180), incluindo quebras de linha dentro de campos.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuote = false;
  const s = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuote) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuote = false;
      else field += ch;
      continue;
    }
    if (ch === '"') inQuote = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const R53_COLUMNS = {
  name: ['name', 'record name'],
  type: ['type', 'record type'],
  ttl: ['ttl', 'ttl (seconds)'],
  value: ['value', 'values', 'record value', 'resource records', 'value/route traffic to'],
  alias: ['alias', 'alias target', 'aliastarget'],
};

export function parseRoute53Csv(text, { origin: initialOrigin = '' } = {}) {
  const warnings = [];
  const records = [];
  const rows = parseCsv(text);
  if (!rows.length) return { records, warnings: [{ line: 1, message: 'CSV vazio' }], origin: initialOrigin };

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [key, names] of Object.entries(R53_COLUMNS)) {
    col[key] = header.findIndex((h) => names.includes(h));
  }
  if (col.name < 0 || col.type < 0) {
    return { records, warnings: [{ line: 1, message: 'Cabeçalho do CSV precisa das colunas Name e Type' }], origin: initialOrigin };
  }

  // Sem origin informado, usa o nome do SOA ou o nome mais curto do arquivo.
  let origin = lower(stripDot(initialOrigin));
  if (!origin) {
    const soa = rows.slice(1).find((r) => (r[col.type] || '').trim().toUpperCase() === 'SOA');
    const names = rows.slice(1).map((r) => lower(stripDot((r[col.name] || '').trim()))).filter(Boolean);
    origin = soa ? lower(stripDot(soa[col.name].trim())) : names.sort((a, b) => a.length - b.length)[0] || '';
  }

  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const type = (r[col.type] || '').trim().toUpperCase();
    let name = (r[col.name] || '').trim();
    if (!type || !name) return;
    if (!KNOWN_TYPES.has(type)) {
      warnings.push({ line, message: `Tipo ${type} não suportado, ignorado` });
      return;
    }
    // Route 53 escapa '*' como \052 no export.
    name = name.replace(/\\052/g, '*');
    const fqdn = name === '@' ? origin : lower(stripDot(name.includes('.') || !origin ? name : `${name}.${origin}`));
    const ttl = col.ttl >= 0 ? parseTtl((r[col.ttl] || '').trim()) : null;
    const aliasRaw = col.alias >= 0 ? (r[col.alias] || '').trim() : '';
    const rawValue = col.value >= 0 ? r[col.value] || '' : '';
    const isAlias = /^(yes|true|y)$/i.test(aliasRaw) || (aliasRaw && !/^(no|false|n|-)$/i.test(aliasRaw));

    if (isAlias) {
      // Alias da AWS: A/AAAA apontando para um recurso (ELB, CloudFront, S3). Tratado como target FQDN.
      const target = (/^(yes|true|y)$/i.test(aliasRaw) ? rawValue : aliasRaw).trim().split(/\s+/)[0];
      if (!target) {
        warnings.push({ line, message: `Alias de ${fqdn} sem target` });
        return;
      }
      if (type === 'AAAA') {
        warnings.push({ line, message: `Alias AAAA de ${fqdn} ignorado (o alias A cobre o mesmo target)` });
        return;
      }
      records.push({
        id: `r${records.length + 1}`,
        name: fqdn,
        type: 'CNAME',
        ttl: ttl ?? 300,
        value: lower(target.endsWith('.') ? target : `${target}.`),
        proxied: null,
        alias: true,
        line,
      });
      return;
    }

    // Vários valores numa célula: separados por quebra de linha (console) ou ';' (alguns exports).
    const values = rawValue.split(/\n|;(?=\s*\S)/).map((v) => v.trim()).filter(Boolean);
    if (!values.length) {
      warnings.push({ line, message: `Registro ${type} ${fqdn} sem valor` });
      return;
    }
    for (const v of values) {
      const parts = tokenize(v).tokens;
      records.push({
        id: `r${records.length + 1}`,
        name: fqdn,
        type: type === 'SPF' ? 'TXT' : type,
        ttl: ttl ?? 300,
        value: type === 'TXT' || type === 'SPF' ? v : expandRdata(type, parts, origin, { absolute: true }),
        proxied: null,
        line,
      });
    }
  });

  return { records, warnings, origin };
}
