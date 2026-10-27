// Fluxo completo pelo handler HTTP com o fetch falso do modo demo.
import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/handler.ts';
import { createDemoFetch } from '../src/demo.ts';

const D = 'acme.com.br';
const ENV: Record<string, string> = { DISCOVERY_TOKEN: 't0ken' };

function call(path: string, body: unknown, { token = ENV.DISCOVERY_TOKEN, method = 'POST', env = ENV } = {}) {
  const demo = createDemoFetch(D);
  const res = handleRequest(
    new Request(`https://fn.example${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: method === 'GET' ? undefined : JSON.stringify(body) }),
    { getEnv: (k) => env[k], fetchImpl: demo.fetchImpl },
  );
  return { res, calls: demo.calls };
}

describe('handler', () => {
  it('/ e /health sem token e sem consultas externas', async () => {
    const page = call('/', null, { method: 'GET', token: '' });
    expect((await page.res).status).toBe(200);
    const html = await (await page.res).text();
    expect(html).toContain('Domain Discovery');
    // O script do painel mora num template literal: um escape errado (\n virando quebra de linha) quebra a página inteira.
    expect(() => new Function(html.split('<script>')[1].split('</script>')[0])).not.toThrow();
    const health = call('/health', null, { method: 'GET', token: '' });
    expect((await health.res).status).toBe(200);
    expect(health.calls).toEqual([]);
  });

  it('sem token, ou com token fora do formato, recusa sem consultar nada', async () => {
    const none = call('/discover', { domain: D }, { token: '' });
    expect((await none.res).status).toBe(401);
    const wrong = call('/discover', { domain: D }, { token: 'errado' });
    expect((await wrong.res).status).toBe(401);
    expect([...none.calls, ...wrong.calls]).toEqual([]);
  });

  it('valida domínio e escopo dos hosts', async () => {
    expect((await call('/discover', { domain: 'não é domínio' }).res).status).toBe(400);
    const out = await call('/probe', { domain: D, hosts: ['www.acme.com.br', 'www.google.com'] }).res;
    expect(out.status).toBe(400);
    expect((await out.json()).error).toMatch(/fora de acme\.com\.br/);
    expect((await call('/probe', { domain: D, hosts: Array.from({ length: 26 }, (_, i) => `h${i}.${D}`) }).res).status).toBe(400);
  });

  it('/discover junta CT e lista comum, e lê o DNS raiz', async () => {
    const res = await call('/discover', { domain: `https://${D}/` }).res;
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.domain).toBe(D);
    expect(body.hosts.slice(0, 2)).toEqual([D, `www.${D}`]);
    expect(body.hosts).toContain(`intranet.${D}`); // só na lista comum
    expect(body.hosts).not.toContain(`*.${D}`);
    expect(body.wildcard).toBe(false);
    expect(body.sources.find((s: { source: string }) => s.source === 'certspotter')).toMatchObject({ ok: false });
    expect(body.apex).toMatchObject({ dnsProvider: 'Registro.br', mailProvider: 'Google Workspace', dnssec: false });
    expect(body.apex.saas).toEqual(['Atlassian', 'Google', 'Meta', 'Microsoft 365']);
    expect(body.apex.spfIncludes).toContain('_spf.google.com');
  });

  it('/probe classifica cada host', async () => {
    const hosts = ['www', 'api', 'gw', 'media', 'files', 'assets', 'promo', 'checkout', 'static', 'img', 'app', 'blog', 'portal', 'hml-portal', 'vpn', 'intranet', 'old-promo', 'loja', 'mkt.lp'].map((l) => `${l}.${D}`);
    const res = await call('/probe', { domain: D, hosts }).res;
    expect(res.status).toBe(200);
    const by = Object.fromEntries((await res.json()).results.map((r: { host: string }) => [r.host.replace(`.${D}`, ''), r]));
    const cat = (l: string) => [by[l].category, by[l].edge?.id ?? null, by[l].platform?.id ?? null];
    expect(cat('www')).toEqual(['competitor', 'cloudflare', null]);
    expect(cat('api')).toEqual(['no-cdn', null, 'aws']);
    expect(by.api.service).toMatchObject({ name: 'ALB', region: 'sa-east-1' });
    expect(by.gw.service).toMatchObject({ name: 'API Gateway', region: 'us-east-1' });
    expect(by.media.service).toMatchObject({ name: 'S3 (site estático)', region: 'us-east-1' });
    expect(by.files.service).toMatchObject({ provider: 'azure', name: 'Blob Storage' });
    expect(by.loja.service).toMatchObject({ name: 'EC2 / ELB', region: 'sa-east-1', via: 'ip' });
    expect(cat('assets')).toEqual(['takeover', null, 'aws']);
    expect(by.assets.takeover).toMatchObject({ service: 'AWS S3', confidence: 'alta' });
    expect(cat('promo')).toEqual(['takeover', null, 'azure']);
    expect(by.promo.takeover).toMatchObject({ service: 'Azure', confidence: 'alta' });
    expect(by.www.takeover).toBeNull();
    expect(cat('checkout')).toEqual(['competitor', 'akamai', null]);
    expect(cat('static')).toEqual(['competitor', 'cloudfront', 'aws']);
    expect(cat('img')).toEqual(['competitor', 'edgio', null]);
    expect(cat('app')).toEqual(['no-cdn', null, 'azure']);
    expect(cat('blog')).toEqual(['azion', 'azion', null]);
    expect(cat('portal')).toEqual(['no-cdn', null, 'f5']);
    expect(by.portal.http.url).toBe(`http://portal.${D}/`);
    expect(cat('vpn')[0]).toBe('dns-only');
    expect(cat('intranet')[0]).toBe('internal');
    expect(cat('old-promo')[0]).toBe('dead');
    expect(cat('loja')).toEqual(['saas', null, 'vtex']);
    expect(cat('mkt.lp')).toEqual(['competitor', 'cloudflare', 'hubspot']);
    expect(by.checkout.waf).toEqual(['Akamai Bot Manager']);
    // Os melhores alvos: Edgio (descontinuado) e origens expostas sem WAF, à frente do checkout já na Akamai
    const top = Object.values(by).sort((a: any, b: any) => b.score - a.score).slice(0, 2).map((r: any) => r.host.replace(`.${D}`, ''));
    expect(top).toEqual(['img', 'portal']);
    expect(by['hml-portal'].score).toBeLessThan(by.portal.score);
  });
});
