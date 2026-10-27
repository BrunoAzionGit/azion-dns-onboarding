import { beforeEach, describe, expect, it } from 'vitest';
import { AZION_API_V4, VALIDATION_PATH, authenticate, clearAuthCache } from '../src/auth.ts';
import { handleRequest } from '../src/handler.ts';
import type { FetchLike } from '../src/http.ts';

const VALID = 'azionvalid0000000000000000000001';
const NO_PERM = 'azionnoperm00000000000000000002';

// API da Azion simulada: 200 para o token válido, 403 para o sem permissão, 401 para o resto.
function azionApi(status?: number) {
  const calls: Array<{ url: string; auth: string | null }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const auth = new Headers(init?.headers).get('Authorization');
    calls.push({ url, auth });
    if (status) return new Response('{}', { status });
    if (auth === `Token ${VALID}`) return Response.json({ results: [] });
    if (auth === `Token ${NO_PERM}`) return new Response('{}', { status: 403 });
    return Response.json({ errors: [{ code: '10001', title: 'Authentication Failed' }] }, { status: 401 });
  };
  return { fetchImpl, calls };
}
const auth = (token: string, api = azionApi(), env: Record<string, string> = {}, now = () => 0) =>
  authenticate(token ? `Bearer ${token}` : null, { getEnv: (k) => env[k], fetchImpl: api.fetchImpl, now });

describe('autenticação pelo token da Azion', () => {
  beforeEach(clearAuthCache);

  it('valida na API v4 com "Authorization: Token"', async () => {
    const api = azionApi();
    expect(await auth(VALID, api)).toEqual({ ok: true, via: 'azion' });
    expect(api.calls).toEqual([{ url: AZION_API_V4 + VALIDATION_PATH, auth: `Token ${VALID}` }]);
  });

  it('403 (token válido sem permissão no recurso) ainda autentica', async () => {
    expect(await auth(NO_PERM)).toEqual({ ok: true, via: 'azion' });
  });

  it('401 recusa; erro da API vira 503, sem afirmar nada', async () => {
    expect(await auth('azioninvalid00000000000000000003')).toMatchObject({ ok: false, status: 401 });
    expect(await auth('azionother000000000000000000004', azionApi(500))).toMatchObject({ ok: false, status: 503 });
  });

  it('formato inválido nem chega à API', async () => {
    const api = azionApi();
    expect(await auth('curto', api)).toMatchObject({ ok: false, status: 401 });
    expect(await auth('token com espaço e "aspas" 0000000', api)).toMatchObject({ ok: false, status: 401 });
    expect(await auth('', api)).toMatchObject({ ok: false, status: 401 });
    expect(api.calls).toEqual([]);
  });

  it('cache: o token válido não volta à API até expirar', async () => {
    const api = azionApi();
    let t = 0;
    const now = () => t;
    await auth(VALID, api, {}, now);
    t = 299_000;
    await auth(VALID, api, {}, now);
    expect(api.calls).toHaveLength(1);
    t = 301_000;
    await auth(VALID, api, {}, now);
    expect(api.calls).toHaveLength(2);
  });

  it('cache: token inválido fica só 30 s', async () => {
    const api = azionApi();
    let t = 0;
    const bad = 'azioninvalid00000000000000000003';
    await auth(bad, api, {}, () => t);
    t = 29_000;
    await auth(bad, api, {}, () => t);
    expect(api.calls).toHaveLength(1);
    t = 31_000;
    await auth(bad, api, {}, () => t);
    expect(api.calls).toHaveLength(2);
  });

  it('DISCOVERY_TOKEN continua valendo como token de serviço, sem chamar a API', async () => {
    const api = azionApi();
    expect(await auth('servico-123', api, { DISCOVERY_TOKEN: 'servico-123' })).toEqual({ ok: true, via: 'service' });
    expect(api.calls).toEqual([]);
  });
});

describe('rota /auth e chave do SecurityTrails pelo painel', () => {
  beforeEach(clearAuthCache);

  it('/auth valida e diz se o servidor tem chave do SecurityTrails', async () => {
    const api = azionApi();
    const call = (token: string, env: Record<string, string> = {}) =>
      handleRequest(new Request('https://fn.example/auth', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }), { getEnv: (k) => env[k], fetchImpl: api.fetchImpl });
    expect((await call('azioninvalid00000000000000000003')).status).toBe(401);
    const ok = await call(VALID, { SECURITYTRAILS_API_KEY: 'k' });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, via: 'azion', securityTrailsOnServer: true });
  });

  it('/related usa a chave enviada pelo painel, só naquela chamada', async () => {
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      if (url.startsWith(AZION_API_V4)) return Response.json({ results: [] });
      if (url.includes('securitytrails')) { seen.push(new Headers(init?.headers).get('APIKEY') ?? ''); return Response.json({ records: [] }); }
      return new Response('[]', { status: 200 });
    };
    const call = (body: unknown) =>
      handleRequest(new Request('https://fn.example/related', { method: 'POST', headers: { Authorization: `Bearer ${VALID}` }, body: JSON.stringify(body) }), { getEnv: () => undefined, fetchImpl });
    const res = await call({ domain: 'acme.com.br', securityTrailsKey: 'chave-do-analista' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain('chave-do-analista');
    expect(seen).toEqual(['chave-do-analista']);
    // Sem chave no corpo e sem chave no servidor: SecurityTrails fica desligado.
    const off = await (await call({ domain: 'acme.com.br' })).json();
    expect(off.sources.find((s: { source: string }) => s.source === 'securitytrails')).toMatchObject({ ok: false });
  });
});
