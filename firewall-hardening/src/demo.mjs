// Azion simulada em memória (forma das respostas da API v4). Token do demo: demo-token-demo-token.
import { buildRules } from './pack.mjs';

export function createDemo() {
  const waf = (mode, extra = {}) => ({ id: 0, name: 'WAF', active: true, criteria: [[{ variable: '${request_uri}', operator: 'starts_with', conditional: 'if', argument: '/' }]],
    behaviors: [{ type: 'set_waf', attributes: { waf_id: 77, mode } }], ...extra });
  const db = {
    '/workspace/firewalls': [
      { id: 10, name: 'fw-loja', active: true, modules: { waf: { enabled: true }, network_protection: { enabled: true }, functions: { enabled: false } } },
      { id: 11, name: 'fw-api', active: true, modules: { waf: { enabled: true }, network_protection: { enabled: false }, functions: { enabled: true } } },
      { id: 12, name: 'fw-sem-waf', active: true, modules: { waf: { enabled: false }, network_protection: { enabled: true }, functions: { enabled: false } } },
      { id: 13, name: 'fw-antigo', active: false, modules: { waf: { enabled: true }, network_protection: { enabled: true } } },
    ],
    '/workspace/firewalls/10/request_rules': [{ ...waf('logging'), id: 1001 }],
    '/workspace/firewalls/11/request_rules': [{ ...waf('blocking'), id: 1101, criteria: [[{ variable: '${request_uri}', operator: 'starts_with', conditional: 'if', argument: '/api' }]] },
      { ...buildRules()[2], id: 1102, active: false }],
    '/workspace/firewalls/12/request_rules': [],
    '/workspace/firewalls/13/request_rules': [{ ...waf('blocking'), id: 1301, active: false }],
    '/workspace/network_lists': [{ id: 5, name: 'Azion IP Tor Exit Nodes', type: 'ip_cidr' }],
  };
  const log = []; let seq = 2000;
  const R = (s, b) => new Response(b === undefined ? '' : JSON.stringify(b), { status: s });
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname.replace('/v4', ''), body = init.body ? JSON.parse(init.body) : null;
    if (init.headers.Authorization !== 'Token demo-token-demo-token') return R(401, { detail: 'Invalid token' });
    log.push({ method: init.method, path, body });
    const item = path.match(/^(.*)\/(\d+)$/);
    if (init.method === 'GET' && db[path]) return R(200, { count: db[path].length, total_pages: 1, results: db[path] });
    const coll = item && db[item[1]], o = coll?.find((x) => x.id === Number(item[2]));
    if (init.method === 'GET' && o) return R(200, { data: o });
    if (init.method === 'DELETE' && o) { coll.splice(coll.indexOf(o), 1); return R(202, { state: 'executed' }); }
    if (init.method === 'POST' && db[path]) {
      if (body?.name && /[&<>"']/.test(body.name)) return R(400, { errors: [{ detail: 'name inválido' }] });
      const n = { id: ++seq, ...body }; db[path].push(n); return R(202, { state: 'pending', data: n });
    }
    return R(404, { detail: 'not found' });
  };
  return { fetchImpl, db, log };
}
