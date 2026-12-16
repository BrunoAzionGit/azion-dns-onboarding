import { describe, expect, it } from 'vitest';
import { API_VERSIONS, VERSION_PROBE, describeAccount, detectApiVersion, isFeatureUnavailable } from '../src/lib/apiVersion.js';
import { createMockTransport } from '../src/lib/mockTransport.js';
import { ALLOWED_V6, handleRequest } from '../proxy/handler.js';

// Respostas reais das sondas de 16/12/2026 (docs/api-versions.md).
const apiError = (status, code, detail) => Object.assign(new Error(detail), { status, body: { errors: [{ status: String(status), code, title: 'x', detail }] } });
const off = (v) => apiError(400, '10111', `The Edge API ${v} feature is not available.`);
const ok = async () => ({ count: 1, results: [{ id: 1 }] });
const fails = (err) => async () => {
  throw err;
};

describe('detectApiVersion', () => {
  it('conta v4: v4 responde e v6 recusa com 10111', async () => {
    expect(await detectApiVersion({ v4: ok, v6: fails(off('v6')) })).toMatchObject({ version: 'v4', detected: true });
  });

  it('conta v6: v6 responde e v4 recusa com 10111', async () => {
    expect(await detectApiVersion({ v4: fails(off('v4')), v6: ok })).toMatchObject({ version: 'v6', detected: true });
  });

  it('chama as duas versões com a mesma leitura', async () => {
    const calls = [];
    const spy = (v) => async (m, p) => (calls.push(`${v} ${m} ${p}`), { results: [] });
    await detectApiVersion({ v4: spy('v4'), v6: fails(off('v6')) });
    await detectApiVersion({ v4: fails(off('v4')), v6: spy('v6') });
    expect(calls).toEqual([`v4 GET ${VERSION_PROBE}`, `v6 GET ${VERSION_PROBE}`]);
  });

  it('token inválido (401 nas duas) lança o erro', async () => {
    const e401 = apiError(401, '10002', 'Authentication credentials were not provided.');
    await expect(detectApiVersion({ v4: fails(e401), v6: fails(e401) })).rejects.toMatchObject({ status: 401 });
  });

  it('sem resposta clara fica na v4, marcada como presumida', async () => {
    const e403 = apiError(403, '10003', 'sem permissão');
    const r = await detectApiVersion({ v4: fails(e403), v6: fails(new Error('timeout')) });
    expect(r).toMatchObject({ version: 'v4', detected: false });
    expect(r.reason).toMatch(/HTTP 403/);
    expect(await detectApiVersion({ v4: ok, v6: ok })).toMatchObject({ version: 'v4', detected: false });
  });

  it('só uma versão respondendo, sem 10111 na outra, ainda decide pela que respondeu', async () => {
    expect(await detectApiVersion({ v4: fails(apiError(503, 'x', 'fora')), v6: ok })).toMatchObject({ version: 'v6', detected: true });
  });

  it('10111 só conta com status 400', () => {
    expect(isFeatureUnavailable(off('v4'))).toBe(true);
    expect(isFeatureUnavailable(apiError(403, '10111', 'x'))).toBe(false);
    expect(isFeatureUnavailable(new Error('x'))).toBe(false);
  });

  it('v4 suportada, v6 ainda não', () => {
    expect(API_VERSIONS.v4.supported).toBe(true);
    expect(API_VERSIONS.v6.supported).toBe(false);
  });

  it('descreve a conta com client ID e versão', () => {
    expect(describeAccount({ client_id: '1234x', name: 'Loja' }, { version: 'v6', detected: true })).toBe('client ID 1234x (Loja) · API v6');
    expect(describeAccount(null, { version: 'v4', detected: false })).toBe('client ID não identificado · API v4 (presumida)');
  });
});

describe('mock com contas v6', () => {
  const probe = (key) => ({ v4: createMockTransport({ latency: 0, accountKey: key, apiVersion: 'v4' }), v6: createMockTransport({ latency: 0, accountKey: key, apiVersion: 'v6' }) });

  it('token com "v6" no nome é conta v6; os outros são v4', async () => {
    expect((await detectApiVersion(probe('demo-cliente'))).version).toBe('v4');
    expect((await detectApiVersion(probe('demo-v6'))).version).toBe('v6');
  });

  it('DNS responde nas duas versões, como na API real', async () => {
    await expect(probe('demo-v6').v4('GET', '/workspace/dns/zones?page_size=1')).resolves.toBeTruthy();
  });
});

describe('proxy /api/v6', () => {
  const upstreamCalls = [];
  const upstream = async (url) => (upstreamCalls.push(url), new Response('{"results":[]}', { status: 200 }));
  const call = (path, init = {}) =>
    handleRequest(new Request(`https://x${path}`, { headers: { Authorization: 'Token abcdefghijklmnop' }, ...init }), { fetchImpl: upstream, allowed: [['GET', /^\/workspace\/applications$/]] });

  it('repassa a leitura de versão para api.azion.com/v6', async () => {
    const res = await call('/api/v6/workspace/applications?page_size=1');
    expect(res.status).toBe(200);
    expect(upstreamCalls.at(-1)).toBe('https://api.azion.com/v6/workspace/applications?page_size=1');
  });

  it('v4 continua indo para api.azion.com/v4', async () => {
    await call('/api/v4/workspace/applications?page_size=1');
    expect(upstreamCalls.at(-1)).toBe('https://api.azion.com/v4/workspace/applications?page_size=1');
  });

  it('nenhuma escrita liberada na v6', async () => {
    expect(ALLOWED_V6.every(([m]) => m === 'GET')).toBe(true);
    const res = await call('/api/v6/workspace/applications', { method: 'POST', body: '{}' });
    expect(res.status).toBe(403);
    expect((await call('/api/v6/deployments')).status).toBe(403);
  });

  it('outras versões não passam', async () => {
    expect((await call('/api/v5/workspace/applications')).status).toBe(404);
  });
});

describe('DNS Onboarding: tela de token', () => {
  it('o proxy libera a leitura da conta (client ID)', async () => {
    const { ALLOWED } = await import('../proxy/handler.js');
    expect(ALLOWED.some(([m, re]) => m === 'GET' && re.test('/iam/account'))).toBe(true);
  });
});
