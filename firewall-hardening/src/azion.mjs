// Cliente da API v4 da Azion com o token recebido na requisição. O token nunca é gravado nem logado.
const API = 'https://api.azion.com/v4';
export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export function azion(token, fetchImpl = fetch) {
  const call = async (method, path, body) => {
    const r = await fetchImpl(API + path, { method, body: body && JSON.stringify(body),
      headers: { Authorization: `Token ${token}`, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) } });
    const text = await r.text(); let j = null;
    try { j = text ? JSON.parse(text) : null; } catch { /* corpo não JSON */ }
    if (!r.ok) throw new ApiError(r.status, r.status === 401 || r.status === 403 ? `Token sem acesso a ${method} ${path} (${r.status})` : `${method} ${path}: ${r.status} ${text.slice(0, 300)}`);
    return j;
  };
  return {
    call,
    get: async (p) => { const j = await call('GET', p); return j?.data ?? j; },
    list: async (p) => {
      const all = [];
      for (let page = 1; page <= 10; page++) {
        const j = await call('GET', `${p}${p.includes('?') ? '&' : '?'}page=${page}&page_size=100`);
        all.push(...(j.results ?? j.data ?? []));
        if (page >= (j.total_pages ?? 1)) break;
      }
      return all;
    },
    gql: async (source, query) => {
      const j = await call('POST', `/${source}/graphql`, { query });
      if (j?.errors) throw new ApiError(502, `GraphQL: ${j.errors[0].message}`);
      if (!j?.data) throw new ApiError(502, 'GraphQL sem dados');
      return j.data;
    },
  };
}
