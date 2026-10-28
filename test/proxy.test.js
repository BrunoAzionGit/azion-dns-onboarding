import { describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../proxy/handler.js';

const req = (method, path, headers = {}, body) =>
  new Request(`https://app.example.com${path}`, { method, headers: { Authorization: 'Token abc', ...headers }, body });

describe('proxy', () => {
  it('repassa chamadas permitidas para a API v4', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"results":[]}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const res = await handleRequest(req('GET', '/api/v4/workspace/dns/zones?page=1'), { fetchImpl });
    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.azion.com/v4/workspace/dns/zones?page=1', expect.objectContaining({ method: 'GET' }));
  });

  it('bloqueia operações fora da allowlist', async () => {
    const fetchImpl = vi.fn();
    expect((await handleRequest(req('DELETE', '/api/v4/workspace/connectors/1'), { fetchImpl })).status).toBe(403);
    expect((await handleRequest(req('GET', '/api/v4/account/accounts'), { fetchImpl })).status).toBe(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('exige o esquema Token', async () => {
    const res = await handleRequest(req('GET', '/api/v4/workspace/firewalls', { Authorization: 'Bearer x' }), { fetchImpl: vi.fn() });
    expect(res.status).toBe(401);
  });

  it('só devolve CORS para a origem configurada', async () => {
    const pre = (origin) => handleRequest(new Request('https://p.example/api/v4/x', { method: 'OPTIONS', headers: { Origin: origin } }), { allowedOrigin: 'https://app.example.com' });
    expect((await pre('https://app.example.com')).headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com');
    expect((await pre('https://evil.example')).headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('proxy sem cache', () => {
  it('marca no-store na resposta repassada, nos erros e no preflight', async () => {
    const fetchImpl = async () => new Response('{"results":[]}', { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=600' } });
    const ok = await handleRequest(req('GET', '/api/v4/workspace/dns/zones'), { fetchImpl });
    expect(ok.headers.get('Cache-Control')).toBe('no-store');
    expect((await handleRequest(req('DELETE', '/api/v4/workspace/dns/zones/1'), { fetchImpl })).headers.get('Cache-Control')).toBe('no-store');
    expect((await handleRequest(req('OPTIONS', '/api/v4/workspace/dns/zones'), { fetchImpl })).headers.get('Cache-Control')).toBe('no-store');
  });
});
