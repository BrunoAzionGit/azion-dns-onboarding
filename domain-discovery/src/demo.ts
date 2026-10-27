// fetch falso para o modo demo e os testes: simula crt.sh, Cert Spotter, os resolvers DoH e as
// respostas HTTP de um prospect fictício. Os hosts são montados a partir dos rótulos abaixo sobre
// o domínio informado (o dev server cria um fetch falso por requisição com o domínio do corpo).
import { RR_TYPES, RESOLVERS } from './dns.ts';
import type { FetchLike } from './http.ts';

interface FakeHost { cname?: string[]; a?: string[]; aaaa?: string[]; ptr?: string; headers?: Record<string, string>; body?: string; status?: number; https?: boolean; down?: boolean }

const CF = { a: ['104.18.20.31'], aaaa: ['2606:4700::6812:141f'], headers: { server: 'cloudflare', 'cf-ray': '8d1f-GRU', 'strict-transport-security': 'max-age=31536000' } };

export const DEMO_HOSTS: Record<string, FakeHost> = {
  '@': { ...CF, status: 301, headers: { ...CF.headers, location: 'https://www.{d}/' } },
  www: { ...CF, status: 200 },
  loja: { cname: ['loja.{d}.vtexcommercestable.com.br'], a: ['18.231.10.4'], headers: { 'x-vtex-cache-status': 'HIT', server: 'nginx' }, status: 200 },
  api: { cname: ['api-prod-123456.sa-east-1.elb.amazonaws.com'], a: ['54.232.1.10', '54.232.1.11'], ptr: 'ec2-54-232-1-10.sa-east-1.compute.amazonaws.com', headers: { server: 'awselb/2.0', 'set-cookie': 'AWSALB=abc; Path=/, AWSALBCORS=abc; Path=/' }, status: 403 },
  gw: { cname: ['d-abc123.execute-api.us-east-1.amazonaws.com'], a: ['3.210.1.1'], headers: { 'x-amz-apigw-id': 'Abc=', 'x-amzn-requestid': '1' }, status: 403 },
  media: { cname: ['media-{d}.s3-website-us-east-1.amazonaws.com'], a: ['52.217.10.20'], headers: { server: 'AmazonS3', 'x-amz-request-id': 'X1' }, status: 200 },
  files: { cname: ['acmefiles.blob.core.windows.net', 'blob.gru21prdstr01a.store.core.windows.net'], a: ['20.209.1.1'], headers: { server: 'Windows-Azure-Blob/1.0 Microsoft-HTTPAPI/2.0', 'x-ms-request-id': 'y' }, status: 400 },
  // CNAMEs órfãos: bucket apagado e App Service removido
  assets: { cname: ['acme-assets-old.s3.amazonaws.com'], a: ['52.216.1.1'], headers: { server: 'AmazonS3', 'x-amz-request-id': 'Z' }, status: 404, body: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchBucket</Code><Message>The specified bucket does not exist</Message><BucketName>acme-assets-old</BucketName></Error>' },
  promo: { cname: ['acme-promo-2023.azurewebsites.net'] },
  checkout: { cname: ['checkout.{d}.edgekey.net', 'e1234.a.akamaiedge.net'], a: ['23.45.67.89'], ptr: 'a23-45-67-89.deploy.static.akamaitechnologies.com', headers: { server: 'AkamaiGHost', 'set-cookie': '_abck=abc; Path=/', 'strict-transport-security': 'max-age=600' }, status: 200 },
  static: { cname: ['d1abcdef.cloudfront.net'], a: ['13.32.1.1'], headers: { server: 'AmazonS3', 'x-amz-cf-id': 'abc==', 'x-amz-cf-pop': 'GRU3-P1', via: '1.1 abc.cloudfront.net (CloudFront)' }, status: 200 },
  img: { cname: ['{d}.wpc.edgecastcdn.net'], a: ['72.21.81.10'], headers: { server: 'ECAcc (gru/1A2B)' }, status: 200 },
  app: { cname: ['app-web-prod.azurewebsites.net'], a: ['20.201.28.151'], headers: { server: 'Microsoft-IIS/10.0', 'x-powered-by': 'ASP.NET' }, status: 200 },
  blog: { cname: ['{d}.azion.app'], a: ['200.10.10.10'], headers: { server: 'nginx', 'x-azion-request-id': 'a2716151', 'x-azion-edge-location': 'GRU' }, status: 200 },
  portal: { a: ['177.70.10.20'], ptr: 'srv20.dc.provedor.com.br', headers: { server: 'Apache/2.4.41 (Ubuntu)', 'set-cookie': 'BIGipServerpool_portal=123.456.0000; path=/' }, status: 200, https: false },
  'hml-portal': { a: ['177.70.10.21'], headers: { server: 'nginx/1.18.0' }, status: 200 },
  vpn: { a: ['177.70.10.30'] , down: true },
  intranet: { a: ['10.0.0.12'] },
  'old-promo': {},
  'mkt.lp': { cname: ['{d}.hs-sites.com'], a: ['199.60.103.2'], headers: { server: 'cloudflare', 'cf-ray': '8d1f-GRU', 'x-hs-cache-config': 'BrowserNoCache' }, status: 200 },
};

const APEX = {
  NS: ['a.auto.dns.br.', 'b.auto.dns.br.'],
  MX: ['1 aspmx.l.google.com.', '5 alt1.aspmx.l.google.com.'],
  TXT: ['"v=spf1 include:_spf.google.com include:mail.zendesk.com ~all"', '"google-site-verification=abc123"', '"MS=ms12345678"', '"facebook-domain-verification=xyz"', '"atlassian-domain-verification=qwe"'],
  CAA: ['0 issue "letsencrypt.org"', '0 issue "digicert.com"'],
};

const fill = (s: string, d: string) => s.replaceAll('{d}', d);

// ---------- Domínios relacionados ----------
export const DEMO_ORG = 'ACME COMERCIO S/A';
const CNPJ = (root: string, branch: string) => ({ type: 'cnpj', identifier: `${root.slice(0, 2)}.${root.slice(2, 5)}.${root.slice(5)}/${branch}` });
// Titulares no RDAP: o mesmo CNPJ raiz em outra filial, uma marca adquirida (outro CNPJ) e um parceiro.
const DEMO_OWNERS: Record<string, { name: string; id: { type: string; identifier: string } }> = {
  '@': { name: DEMO_ORG, id: CNPJ('12345678', '0001-90') },
  'acme-pagamentos.com.br': { name: 'ACME PAGAMENTOS LTDA', id: CNPJ('12345678', '0002-71') },
  'marcaadquirida.com.br': { name: 'MARCA ADQUIRIDA COMERCIO LTDA', id: CNPJ('98765432', '0001-10') },
  'parceiro-logistica.com.br': { name: 'PARCEIRO LOGISTICA LTDA', id: CNPJ('55555555', '0001-55') },
};
const rdapBody = (o: (typeof DEMO_OWNERS)[string]) => ({
  objectClassName: 'domain',
  entities: [
    { roles: ['registrant'], publicIds: [o.id], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['kind', {}, 'text', 'org'], ['fn', {}, 'text', o.name]]] },
    { roles: ['technical'], vcardArray: ['vcard', [['fn', {}, 'text', 'Contato Tecnico']]] },
  ],
});

// Certificado X.509 mínimo (só a estrutura que src/x509.ts lê), com O= no issuer e no subject.
function demoPem(org: string, cn: string): string {
  const der = (tag: number, ...parts: Uint8Array[]): Uint8Array => {
    const body = parts.reduce((acc, p) => Uint8Array.from([...acc, ...p]), new Uint8Array());
    const len = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
    return Uint8Array.from([tag, ...len, ...body]);
  };
  const str = (s: string) => der(0x0c, new TextEncoder().encode(s));
  const attr = (oid: number, v: string) => der(0x31, der(0x30, der(0x06, Uint8Array.of(0x55, 4, oid)), str(v)));
  const name = (o: string, c: string) => der(0x30, attr(10, o), attr(3, c));
  const tbs = der(0x30, der(0xa0, der(0x02, Uint8Array.of(2))), der(0x02, Uint8Array.of(1)), der(0x30, der(0x06, Uint8Array.of(42))),
    name('GlobalSign nv-sa', 'GlobalSign OV TLS CA'), der(0x30), name(org, cn));
  return `-----BEGIN CERTIFICATE-----\n${btoa(String.fromCharCode(...der(0x30, tbs)))}\n-----END CERTIFICATE-----\n`;
}

export function createDemoFetch(domain: string): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const d = domain;

  const hostEntry = (name: string): [string, FakeHost] | null => {
    if (name === d) return ['@', DEMO_HOSTS['@']];
    if (!name.endsWith(`.${d}`)) return null;
    const label = name.slice(0, -(d.length + 1));
    return DEMO_HOSTS[label] ? [label, DEMO_HOSTS[label]] : null;
  };

  const dns = (name: string, type: string) => {
    const answers: Array<{ name: string; type: number; data: string }> = [];
    const n = name.replace(/\.$/, '');
    if (n.endsWith('.in-addr.arpa')) {
      const ip = n.replace('.in-addr.arpa', '').split('.').reverse().join('.');
      const owner = Object.values(DEMO_HOSTS).find((h) => h.a?.[0] === ip && h.ptr);
      if (owner) answers.push({ name, type: RR_TYPES.PTR, data: `${owner.ptr}.` });
      return { Status: owner ? 0 : 3, Answer: answers };
    }
    if (n === d && type in APEX) {
      for (const data of APEX[type as keyof typeof APEX]) answers.push({ name, type: RR_TYPES[type as 'NS'], data: fill(data, d) });
      return { Status: 0, Answer: answers };
    }
    const entry = hostEntry(n);
    if (!entry) return { Status: 3 };
    const [, h] = entry;
    let owner = n;
    for (const c of h.cname ?? []) {
      answers.push({ name: `${owner}.`, type: RR_TYPES.CNAME, data: `${fill(c, d)}.` });
      owner = fill(c, d);
    }
    const ips = type === 'A' ? h.a : type === 'AAAA' ? h.aaaa : undefined;
    for (const ip of ips ?? []) answers.push({ name: `${owner}.`, type: RR_TYPES[type as 'A'], data: ip });
    // CNAME para um nome que não existe mais: NXDOMAIN com a cadeia na resposta, como nos resolvers reais.
    const dangling = (h.cname?.length ?? 0) > 0 && !h.a && !h.aaaa;
    return { Status: dangling ? 3 : 0, Answer: answers };
  };

  const fetchImpl: FetchLike = async (input) => {
    const url = new URL(input);
    calls.push(`${url.host}${url.pathname}`);
    if (url.host === 'crt.sh' && url.searchParams.has('d')) {
      return new Response(url.searchParams.get('d') === '9001' ? demoPem(DEMO_ORG, `*.${d}`) : 'não encontrado', { status: url.searchParams.get('d') === '9001' ? 200 : 404 });
    }
    if (url.host === 'crt.sh' && url.searchParams.has('O')) {
      if (url.searchParams.get('O')!.toUpperCase() !== DEMO_ORG) return Response.json([]);
      return Response.json(['*.' + d, 'www.acmeshop.com', 'marcaadquirida.com.br', 'app.acme-pagamentos.com.br', 'acme-pagamentos.com.br']
        .map((cn, i) => ({ id: 9100 + i, issuer_name: 'C=BE, O=GlobalSign nv-sa, CN=GlobalSign OV TLS CA', common_name: cn, name_value: DEMO_ORG })));
    }
    if (url.host === 'rdap.registro.br' || url.host === 'rdap.org') {
      const name = url.pathname.split('/').pop()!;
      const owner = DEMO_OWNERS[name === d ? '@' : name];
      if (owner) return Response.json(rdapBody(owner));
      // gTLD com dados ocultos (GDPR)
      if (url.host === 'rdap.org') return Response.json({ entities: [{ roles: ['registrant'], vcardArray: ['vcard', [['fn', {}, 'text', 'REDACTED FOR PRIVACY']]] }] });
      return new Response('{}', { status: 404 });
    }
    if (url.host === 'api.securitytrails.com') {
      return Response.json({ records: [{ hostname: 'acme-pagamentos.com.br', computed: { company_name: 'Acme' } }, { hostname: 'acme-fidelidade.com.br', computed: { company_name: 'Acme' } }] });
    }
    if (url.host === 'crt.sh') {
      const names = Object.keys(DEMO_HOSTS).filter((l) => l !== '@' && l !== 'intranet').map((l) => `${l}.${d}`);
      const le = "C=US, O=Let's Encrypt, CN=R11";
      return Response.json([
        { id: 1001, issuer_name: le, not_before: '2026-09-01T00:00:00', common_name: d, name_value: [`*.${d}`, ...names.slice(0, 8)].join('\n') },
        { id: 1002, issuer_name: le, not_before: '2026-09-01T00:00:00', common_name: names[8], name_value: names.slice(8).join('\n') },
        { id: 9001, issuer_name: 'C=BE, O=GlobalSign nv-sa, CN=GlobalSign GCC R6 OV TLS CA 2025', not_before: '2026-08-01T00:00:00', common_name: `*.${d}`, name_value: `*.${d}\n${d}` },
        // Certificado com outros domínios junto: SANs viram candidatos de confiança média
        { id: 9002, issuer_name: le, not_before: '2026-07-01T00:00:00', common_name: d, name_value: `${d}\nacme-pagamentos.com.br\nparceiro-logistica.com.br` },
      ]);
    }
    if (url.host === 'api.certspotter.com') return new Response('{"code":"rate_limited"}', { status: 429 });
    if (RESOLVERS.some((r) => input.startsWith(r))) {
      return Response.json(dns(url.searchParams.get('name')!, url.searchParams.get('type')!));
    }
    const entry = hostEntry(url.hostname);
    if (!entry || entry[1].down || (url.protocol === 'https:' && entry[1].https === false)) throw new TypeError('fetch failed');
    const h = entry[1];
    const headers = Object.fromEntries(Object.entries(h.headers ?? {}).map(([k, v]) => [k, fill(v, d)]));
    return new Response(h.body ?? null, { status: h.status ?? 200, headers });
  };
  return { fetchImpl, calls };
}
