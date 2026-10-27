import { describe, expect, it } from 'vitest';
import { caaText, dnsProviderOf } from '../src/apex.ts';
import { ipv4InCidr, isPrivateIpv4, reverseName } from '../src/dns.ts';
import { detect, pick, wafSignals } from '../src/probe.ts';
import { scoreHost } from '../src/score.ts';
import { cleanName, normalizeDomain, prioritize } from '../src/subdomains.ts';
import { PROVIDERS } from '../src/fingerprints.ts';

const P = (id: string) => PROVIDERS.find((p) => p.id === id)!;

describe('domínio e nomes', () => {
  it('normaliza URL colada pelo SE', () => {
    expect(normalizeDomain(' https://Www.Exemplo.com.br/loja?x=1 ')).toBe('www.exemplo.com.br');
    expect(normalizeDomain('*.exemplo.com')).toBe('exemplo.com');
    expect(() => normalizeDomain('localhost')).toThrow();
    expect(() => normalizeDomain('1.2.3.4')).toThrow();
    expect(() => normalizeDomain('exemplo..com')).toThrow();
  });

  it('limpa nomes de certificado e descarta fora do escopo', () => {
    expect(cleanName('*.App.Exemplo.com', 'exemplo.com')).toBe('app.exemplo.com');
    expect(cleanName('fulano@exemplo.com', 'exemplo.com')).toBeNull();
    expect(cleanName('exemplo.com.evil.net', 'exemplo.com')).toBeNull();
    expect(cleanName('naoexemplo.com', 'exemplo.com')).toBeNull();
  });

  it('prioriza apex, www e produção; não produtivo por último', () => {
    const d = 'x.com';
    expect(prioritize(['hml.x.com', 'z.y.x.com', 'blog.x.com', 'checkout.x.com', 'www.x.com', 'x.com', 'cdn.x.com'], d))
      .toEqual(['x.com', 'www.x.com', 'checkout.x.com', 'cdn.x.com', 'blog.x.com', 'z.y.x.com', 'hml.x.com']);
  });
});

describe('dns', () => {
  it('faixas e IPs privados', () => {
    expect(ipv4InCidr('104.18.20.31', '104.16.0.0/13')).toBe(true);
    expect(ipv4InCidr('104.24.0.1', '104.16.0.0/13')).toBe(false);
    expect(isPrivateIpv4('172.20.1.1')).toBe(true);
    expect(isPrivateIpv4('172.32.1.1')).toBe(false);
    expect(reverseName('1.2.3.4')).toBe('4.3.2.1.in-addr.arpa');
  });

  it('CAA no formato genérico da RFC 3597', () => {
    // 0 issue "letsencrypt.org"
    expect(caaText('\\# 22 00 05 69 73 73 75 65 6c 65 74 73 65 6e 63 72 79 70 74 2e 6f 72 67')).toBe('issue letsencrypt.org');
    expect(caaText('0 issue "digicert.com"')).toBe('issue digicert.com');
  });

  it('provedor de DNS pelo NS', () => {
    expect(dnsProviderOf(['ns-1.awsdns-01.org'])).toBe('Amazon Route 53');
    expect(dnsProviderOf(['ada.ns.cloudflare.com'])).toBe('Cloudflare');
    expect(dnsProviderOf(['a1-1.akam.net'])).toBe('Akamai Edge DNS');
    expect(dnsProviderOf(['a.auto.dns.br'])).toBe('Registro.br');
    expect(dnsProviderOf(['ns1.qualquer.net'])).toBe('Outro (qualquer.net)');
    expect(dnsProviderOf([])).toBeNull();
  });
});

describe('detecção de borda e plataforma', () => {
  it('header de quem respondeu vence o CNAME', () => {
    // CNAME para CloudFront, mas quem respondeu foi a Cloudflare (proxy na frente)
    const ev = detect({ cname: ['d1.cloudfront.net'], ipv4: ['104.18.1.1'], ptr: null, headers: new Headers({ server: 'cloudflare', 'cf-ray': 'x' }) });
    expect(pick(ev, ['azion', 'edge'])?.id).toBe('cloudflare');
    expect(wafSignals(ev)).toEqual(['Cloudflare']);
  });

  it('Akamai por CNAME e PTR, com Bot Manager pelo cookie', () => {
    const ev = detect({ cname: ['x.edgekey.net', 'e1.a.akamaiedge.net'], ipv4: ['23.1.1.1'], ptr: 'a23-1-1-1.deploy.static.akamaitechnologies.com', headers: new Headers({ 'set-cookie': '_abck=1; path=/' }) });
    expect(pick(ev, ['azion', 'edge'])?.id).toBe('akamai');
    expect(wafSignals(ev)).toEqual(['Akamai Bot Manager']);
  });

  it('origem na AWS sem CDN e header com prefixo da VTEX', () => {
    let ev = detect({ cname: ['api-1.sa-east-1.elb.amazonaws.com'], ipv4: ['54.1.1.1'], ptr: null, headers: new Headers({ server: 'awselb/2.0' }) });
    expect(pick(ev, ['azion', 'edge'])).toBeNull();
    expect(pick(ev, ['cloud', 'saas'])?.id).toBe('aws');
    ev = detect({ cname: [], ipv4: [], ptr: null, headers: new Headers({ 'x-vtex-cache-status': 'HIT' }) });
    expect(pick(ev, ['cloud', 'saas'])?.id).toBe('vtex');
  });
});

describe('pontuação', () => {
  const http = { url: 'https://x/', status: 200, server: null, location: null, hsts: true, altSvcH3: false };
  const base = { domain: 'x.com', resolves: true, internal: false, http, edge: null, platform: null, waf: [] as string[] };

  it('greenfield de produção sem WAF fica no topo', () => {
    const r = scoreHost({ ...base, host: 'checkout.x.com', platform: P('aws') });
    expect(r.category).toBe('no-cdn');
    expect(r.score).toBe(75);
    expect(r.pitch).toMatch(/AWS/);
  });

  it('Edgio é migração obrigatória', () => {
    const r = scoreHost({ ...base, host: 'img.x.com', edge: P('edgio') });
    expect(r.category).toBe('competitor');
    expect(r.score).toBe(85); // 45 + 20 + 10 (entrega) + 10 (sem WAF)
    expect(r.pitch).toMatch(/janeiro de 2025/);
  });

  it('não produtivo, Azion e mortos ficam embaixo', () => {
    expect(scoreHost({ ...base, host: 'hml.x.com' }).score).toBe(35);
    expect(scoreHost({ ...base, host: 'www.x.com', edge: P('azion') })).toMatchObject({ category: 'azion', score: 0 });
    expect(scoreHost({ ...base, host: 'old.x.com', resolves: false, http: null })).toMatchObject({ category: 'dead', score: 0 });
  });
});

describe('fetchRetrying', () => {
  it('tenta de novo em 502 e para no primeiro sucesso; não repete 4xx', async () => {
    const { fetchRetrying } = await import('../src/http.ts');
    let calls = 0;
    const flaky = async () => new Response('x', { status: ++calls < 3 ? 502 : 200 });
    expect((await fetchRetrying(flaky, 'https://crt.sh/', {}, 1000, 2, 1)).status).toBe(200);
    expect(calls).toBe(3);
    calls = 0;
    const down = async () => (calls++, new Response('x', { status: 502 }));
    expect((await fetchRetrying(down, 'https://crt.sh/', {}, 1000, 2, 1)).status).toBe(502);
    expect(calls).toBe(3);
    calls = 0;
    const notFound = async () => (calls++, new Response('x', { status: 404 }));
    expect((await fetchRetrying(notFound, 'https://crt.sh/', {}, 1000, 2, 1)).status).toBe(404);
    expect(calls).toBe(1);
  });
});
