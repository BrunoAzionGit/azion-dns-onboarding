// Transporte em memória para demo e desenvolvimento sem conta (VITE_AZION_MOCK=1).
// Responde no mesmo formato da API v4 e nunca sai do navegador.
// Cada token é uma conta: o que é criado fica guardado enquanto a página estiver aberta,
// então listas, reaproveitamento, o registro de POCs e a remoção funcionam como numa conta real.

const FIXTURES = {
  '/workspace/dns/zones': [
    { id: 4821, name: 'example.com', domain: 'example.com', active: true },
    { id: 4630, name: 'example.net', domain: 'example.net', active: true },
  ],
  '/workspace/tls/certificates': [
    { id: 301, name: 'wildcard-example-com', subject_name: ['*.example.com'], validity: '2027-03-01T00:00:00Z', active: true },
    { id: 302, name: 'example-com-full', subject_name: ['example.com', '*.example.com'], validity: '2027-06-10T00:00:00Z', active: true },
  ],
  '/workspace/firewalls': [
    { id: 1180, name: 'fw-prod-waf', active: true },
    { id: 1022, name: 'fw-basic', active: true },
  ],
  // Listas mantidas pela Azion, presentes em toda conta.
  '/workspace/network_lists': [
    { id: 7701, name: 'Azion IP Tor Exit Nodes', type: 'ip_cidr', active: true },
    { id: 7702, name: 'Azion Bad Bots', type: 'ip_cidr', active: true },
  ],
};

const accounts = new Map();

function account(key) {
  if (!accounts.has(key)) {
    accounts.set(key, { lists: structuredClone(FIXTURES), tables: new Map() });
  }
  return accounts.get(key);
}

// --- SQL mínimo: só as formas que o registro de POCs gera (src/lib/registry.js) ---

// Lê literais SQL separados por vírgula: 'texto' (com '' escapado), números e NULL.
function parseValues(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === ',' || c === '\n') {
      i++;
    } else if (c === "'") {
      let s = '';
      i++;
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (src[i] === "'") {
          i++;
          break;
        } else s += src[i++];
      }
      out.push(s);
    } else {
      const m = src.slice(i).match(/^(NULL|-?\d+)/i);
      if (!m) throw new Error(`Literal inválido em ${src.slice(i, i + 20)}`);
      out.push(/^null$/i.test(m[1]) ? null : Number(m[1]));
      i += m[1].length;
    }
  }
  return out;
}

function runSql(db, statement) {
  const sql = statement.trim().replace(/;$/, '');
  let m;
  if ((m = sql.match(/^CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]+)\)$/i))) {
    if (!db.tables.has(m[1])) {
      const columns = m[2]
        .split(',')
        .map((c) => c.trim().split(/\s+/)[0])
        .filter((c) => c && !/^(PRIMARY|UNIQUE|CHECK)$/i.test(c));
      db.tables.set(m[1], { columns, rows: [], seq: 0 });
    }
    return { columns: [], rows: [] };
  }
  if ((m = sql.match(/^CREATE INDEX IF NOT EXISTS/i))) return { columns: [], rows: [] };
  if ((m = sql.match(/^INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([\s\S]+)\)$/i))) {
    const t = db.tables.get(m[1]);
    if (!t) throw new Error(`no such table: ${m[1]}`);
    const cols = m[2].split(',').map((c) => c.trim());
    const vals = parseValues(m[3]);
    const row = Object.fromEntries(t.columns.map((c) => [c, null]));
    cols.forEach((c, i) => (row[c] = vals[i]));
    row.id = ++t.seq;
    t.rows.push(row);
    return { columns: [], rows: [] };
  }
  if ((m = sql.match(/^SELECT \* FROM (\w+)(?: WHERE (\w+) = ('(?:[^']|'')*'|-?\d+))?(?: ORDER BY (\w+) (ASC|DESC))?$/i))) {
    const t = db.tables.get(m[1]);
    if (!t) throw new Error(`no such table: ${m[1]}`);
    let rows = [...t.rows];
    if (m[2]) {
      const want = parseValues(m[3])[0];
      rows = rows.filter((r) => r[m[2]] === want);
    }
    if (m[4]) rows.sort((a, b) => String(a[m[4]]).localeCompare(String(b[m[4]])) * (/desc/i.test(m[5]) ? -1 : 1));
    return { columns: t.columns, rows: rows.map((r) => t.columns.map((c) => r[c])) };
  }
  if ((m = sql.match(/^UPDATE (\w+) SET ([\s\S]+) WHERE id = (\d+)$/i))) {
    const t = db.tables.get(m[1]);
    const row = t?.rows.find((r) => r.id === Number(m[3]));
    if (row) {
      for (const part of m[2].match(/\w+ = (?:'(?:[^']|'')*'|NULL|-?\d+)/gi) || []) {
        const [, col, raw] = part.match(/^(\w+) = ([\s\S]+)$/);
        row[col] = parseValues(raw)[0];
      }
    }
    return { columns: [], rows: [] };
  }
  throw new Error(`SQL não suportado no modo demo: ${sql.slice(0, 60)}`);
}

// apiVersion: a versão que este transporte chama. Um token com "v6" no nome é uma conta v6:
// a outra versão recusa as rotas de configuração com 400/10111, como a API real (DNS responde nas duas).
export function createMockTransport({ latency = 120, accountKey = 'demo', apiVersion = 'v4' } = {}) {
  const acc = account(accountKey);
  let nextId = 90000 + accounts.size * 10000 + Object.values(acc.lists).flat().length;
  const sleep = () => new Promise((r) => setTimeout(r, latency));
  const notFound = () => Object.assign(new Error('Not found'), { status: 404 });
  const accountVersion = /v6/i.test(accountKey) ? 'v6' : 'v4';
  const unavailable = () =>
    Object.assign(new Error(`The Edge API ${apiVersion} feature is not available.`), {
      status: 400,
      body: { errors: [{ status: '400', code: '10111', title: 'Feature Not Available', detail: `The Edge API ${apiVersion} feature is not available.` }] },
    });

  return async function request(method, path, body) {
    await sleep();
    const clean = path.split('?')[0];
    if (apiVersion !== accountVersion && clean.startsWith('/workspace/') && !clean.startsWith('/workspace/dns/')) throw unavailable();

    if (method === 'GET' && clean === '/iam/account') {
      // Cada token é uma conta: um client_id estável de 5 caracteres a partir da chave.
      const code = [...accountKey].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36).slice(-4);
      return { id: 1000 + accounts.size, client_id: `${code}x`, name: `Conta ${accountKey}` };
    }

    const query = clean.match(/^\/workspace\/sql\/databases\/(\d+)\/query$/);
    if (query && method === 'POST') {
      const db = acc.lists['/workspace/sql/databases']?.find((d) => d.id === Number(query[1]));
      if (!db) throw notFound();
      // A API devolve um resultado por statement.
      return body.statements.map((s) => runSql(db, s));
    }

    const item = clean.match(/^(.*)\/(\d+)$/);
    if (method === 'GET') {
      if (item && acc.lists[item[1]]) {
        const found = acc.lists[item[1]].find((x) => x.id === Number(item[2]));
        if (!found) throw notFound();
        return found;
      }
      const results = acc.lists[clean] || [];
      return { count: results.length, page: 1, results };
    }
    if (method === 'DELETE') {
      if (!item || !acc.lists[item[1]]?.some((x) => x.id === Number(item[2]))) throw notFound();
      acc.lists[item[1]] = acc.lists[item[1]].filter((x) => x.id !== Number(item[2]));
      return null;
    }

    const id = ++nextId;
    let created = { id, ...body };
    if (clean === '/workspace/workloads') {
      created.workload_domain = `${id.toString(36)}${Math.random().toString(36).slice(2, 8)}.map.azionedge.net`;
    }
    if (clean === '/workspace/sql/databases') {
      created.status = 'created';
      Object.defineProperty(created, 'tables', { value: new Map(), enumerable: false });
    }
    (acc.lists[clean] ||= []).push(created);
    return created;
  };
}
