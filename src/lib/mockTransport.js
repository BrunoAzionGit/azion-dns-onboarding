// Transporte em memória para demo e desenvolvimento sem conta (VITE_AZION_MOCK=1).
// Responde no mesmo formato da API v4 e nunca sai do navegador.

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
};

export function createMockTransport({ latency = 120 } = {}) {
  let nextId = 90000;
  const sleep = () => new Promise((r) => setTimeout(r, latency));
  return async function request(method, path, body) {
    await sleep();
    const clean = path.split('?')[0];
    if (method === 'GET') {
      const results = FIXTURES[clean] || [];
      return { count: results.length, page: 1, results };
    }
    const id = ++nextId;
    if (clean === '/workspace/workloads') {
      return { id, ...body, workload_domain: `${id.toString(36)}${Math.random().toString(36).slice(2, 8)}.map.azionedge.net` };
    }
    return { id, ...body };
  };
}
