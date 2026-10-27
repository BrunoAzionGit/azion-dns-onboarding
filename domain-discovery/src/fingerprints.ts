// Assinaturas de quem está na frente (CDN/WAF) e de quem hospeda (nuvem/SaaS) cada host.
// Cada provedor casa por sufixo de CNAME, sufixo de NS, sufixo de PTR, faixa de IP, header,
// header Server ou cookie. A ordem importa só para desempate: a primeira evidência de cada tipo vence.
//
// kind:
//   azion   → já é cliente
//   edge    → CDN/WAF concorrente (alvo de migração)
//   cloud   → nuvem/load balancer de origem (sem CDN na frente = greenfield)
//   saas    → plataforma que já entrega pela CDN própria (Shopify, VTEX…)

export type Kind = 'azion' | 'edge' | 'cloud' | 'saas';

export interface Provider {
  id: string;
  name: string;
  kind: Kind;
  /** Oferece WAF no mesmo produto (vale como "tem WAF" quando é a borda do host). */
  waf?: boolean;
  /** Produto descontinuado: cliente precisa migrar de qualquer jeito. */
  sunset?: string;
  cname?: string[];
  ns?: string[];
  ptr?: string[];
  ipv4?: string[];
  /** Nome do header (minúsculo). Termina em * para prefixo. Com valor, o regex tem que casar. */
  headers?: Array<string | [string, RegExp]>;
  server?: RegExp;
  cookie?: RegExp;
}

// https://www.cloudflare.com/ips-v4 (estável há anos; se mudar, só a detecção sem HTTP é afetada)
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
  '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
  '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];

export const PROVIDERS: Provider[] = [
  { id: 'azion', name: 'Azion', kind: 'azion', waf: true, cname: ['azionedge.net', 'azioncdn.net', 'azion.app', 'azion.net'], ns: ['azion.net', 'azionedge.net', 'aziondns.net', 'aziondns.com', 'aziondns.org'], headers: ['x-azion-*'], server: /azion/i },
  { id: 'cloudflare', name: 'Cloudflare', kind: 'edge', waf: true, cname: ['cdn.cloudflare.net', 'cloudflare.net'], ns: ['ns.cloudflare.com'], ipv4: CLOUDFLARE_V4, headers: ['cf-ray', 'cf-cache-status'], server: /^cloudflare/i, cookie: /__cf_bm|__cflb|cf_clearance/ },
  { id: 'akamai', name: 'Akamai', kind: 'edge', cname: ['edgekey.net', 'edgesuite.net', 'akamaiedge.net', 'akamai.net', 'akamaihd.net', 'akamaized.net'], ns: ['akam.net', 'akamaiedge.net'], ptr: ['akamaitechnologies.com', 'akamai.net'], headers: ['akamai-grn', 'x-akamai-transformed', 'x-akamai-request-id', 'akamai-cache-status'], server: /AkamaiGHost|AkamaiNetStorage/i, cookie: /\bak_bmsc|bm_sz|_abck/ },
  { id: 'cloudfront', name: 'Amazon CloudFront', kind: 'edge', cname: ['cloudfront.net'], ptr: ['cloudfront.net'], headers: ['x-amz-cf-id', 'x-amz-cf-pop', ['via', /cloudfront/i]], server: /^CloudFront/i, cookie: /aws-waf-token/ },
  { id: 'fastly', name: 'Fastly', kind: 'edge', cname: ['fastly.net', 'fastlylb.net'], headers: ['fastly-debug-digest', 'x-fastly-request-id', ['x-served-by', /cache-[a-z]{3}/i]], server: /^Fastly/i },
  { id: 'imperva', name: 'Imperva', kind: 'edge', waf: true, cname: ['incapdns.net', 'impervadns.net'], headers: ['x-iinfo', ['x-cdn', /imperva|incapsula/i]], cookie: /incap_ses|visid_incap/ },
  { id: 'edgio', name: 'Edgio / Edgecast / Limelight', kind: 'edge', sunset: 'Edgio encerrou as operações em janeiro de 2025', cname: ['edgecastcdn.net', 'edgio.net', 'llnwd.net', 'llnw.net', 'edgecastdns.net', 'systemcdn.net'], server: /^ECAcc|^ECS \(/i },
  { id: 'azurecdn', name: 'Azure Front Door / CDN', kind: 'edge', cname: ['azurefd.net', 'azureedge.net', 't-msedge.net'], headers: ['x-azure-ref', 'x-fd-healthprobe'] },
  { id: 'sucuri', name: 'Sucuri', kind: 'edge', waf: true, cname: ['sucuri.net', 'sucuridns.com'], headers: ['x-sucuri-id', 'x-sucuri-cache'], server: /Sucuri/i },
  { id: 'bunny', name: 'Bunny CDN', kind: 'edge', cname: ['b-cdn.net', 'bunnycdn.com'], server: /BunnyCDN/i },
  { id: 'gcore', name: 'Gcore', kind: 'edge', cname: ['gcdn.co', 'gcorelabs.net'], server: /^gcore/i },
  { id: 'stackpath', name: 'StackPath', kind: 'edge', cname: ['stackpathdns.com', 'stackpathcdn.com'] },
  { id: 'vercel', name: 'Vercel', kind: 'saas', cname: ['vercel-dns.com', 'vercel.app'], headers: ['x-vercel-id', 'x-vercel-cache'], server: /^Vercel/i },
  { id: 'netlify', name: 'Netlify', kind: 'saas', cname: ['netlify.app', 'netlify.com', 'netlifyglobalcdn.com'], headers: ['x-nf-request-id'], server: /^Netlify/i },
  { id: 'vtex', name: 'VTEX', kind: 'saas', cname: ['vtexcommercestable.com.br', 'vtex.com.br', 'myvtex.com', 'vtexcommerce.com.br', 'vtexassets.com'], headers: ['x-vtex-*'] },
  { id: 'shopify', name: 'Shopify', kind: 'saas', cname: ['myshopify.com'], headers: ['x-shopid', 'x-shopify-stage'] },
  { id: 'wix', name: 'Wix', kind: 'saas', cname: ['wixdns.net', 'wix.com'], headers: ['x-wix-request-id'] },
  { id: 'github', name: 'GitHub Pages', kind: 'saas', cname: ['github.io'], headers: ['x-github-request-id'] },
  { id: 'hubspot', name: 'HubSpot CMS', kind: 'saas', cname: ['hubspot.net', 'hs-sites.com', 'hubspotpagebuilder.com'] },
  { id: 'f5', name: 'F5 BIG-IP', kind: 'cloud', server: /BigIP|BIG-IP/i, cookie: /BIGipServer|TS01[0-9a-f]{6}=/ },
  { id: 'aws', name: 'AWS', kind: 'cloud', cname: ['elb.amazonaws.com', 'amazonaws.com', 'awsglobalaccelerator.com', 'elasticbeanstalk.com'], ptr: ['amazonaws.com'], server: /^awselb|^AmazonS3/i },
  { id: 'azure', name: 'Microsoft Azure', kind: 'cloud', cname: ['azurewebsites.net', 'cloudapp.azure.com', 'cloudapp.net', 'trafficmanager.net', 'azurecontainerapps.io', 'azure-api.net', 'windows.net'], server: /Microsoft-Azure-Application-Gateway/i },
  { id: 'gcp', name: 'Google Cloud', kind: 'cloud', cname: ['ghs.googlehosted.com', 'googlehosted.com', 'run.app', 'appspot.com', 'web.app', 'firebaseapp.com'], ptr: ['googleusercontent.com'], headers: [['via', /1\.1 google/i]], server: /Google Frontend/i },
  { id: 'oci', name: 'Oracle Cloud', kind: 'cloud', cname: ['oraclecloud.com', 'oci.customer-oci.com'], ptr: ['oraclecloud.com'] },
  { id: 'magalu', name: 'Magalu Cloud', kind: 'cloud', cname: ['magalu.cloud'] },
  { id: 'locaweb', name: 'Locaweb', kind: 'cloud', cname: ['locaweb.com.br'], ptr: ['locaweb.com.br'] },
];

// Provedores só de DNS autoritativo (não entregam conteúdo).
export const DNS_ONLY: Array<{ name: string; ns: string[] }> = [
  { name: 'Amazon Route 53', ns: ['awsdns-'] },
  { name: 'Azure DNS', ns: ['azure-dns.com', 'azure-dns.net', 'azure-dns.org', 'azure-dns.info'] },
  { name: 'Google Cloud DNS', ns: ['googledomains.com', 'ns-cloud-'] },
  { name: 'Registro.br', ns: ['dns.br'] },
  { name: 'GoDaddy', ns: ['domaincontrol.com'] },
  { name: 'NS1', ns: ['nsone.net'] },
  { name: 'UltraDNS', ns: ['ultradns.'] },
  { name: 'DNS Made Easy', ns: ['dnsmadeeasy.com'] },
  { name: 'Oracle Dyn', ns: ['dynect.net'] },
  { name: 'Hostgator', ns: ['hostgator.com'] },
  { name: 'Locaweb', ns: ['locaweb.com.br'] },
  { name: 'UOL Host', ns: ['uolhost.com.br', 'uol.com.br'] },
  { name: 'KingHost', ns: ['kinghost.net'] },
];

export const MAIL_PROVIDERS: Array<{ name: string; mx: string[] }> = [
  { name: 'Google Workspace', mx: ['google.com', 'googlemail.com'] },
  { name: 'Microsoft 365', mx: ['outlook.com', 'protection.outlook.com'] },
  { name: 'Mimecast', mx: ['mimecast.com'] },
  { name: 'Proofpoint', mx: ['pphosted.com', 'ppe-hosted.com'] },
  { name: 'Zoho', mx: ['zoho.com'] },
  { name: 'Amazon SES / WorkMail', mx: ['amazonaws.com', 'awsapps.com'] },
  { name: 'Locaweb', mx: ['locaweb.com.br'] },
];

// Tokens de verificação em TXT revelam o stack SaaS da empresa (bom para o discovery call).
export const TXT_VERIFICATIONS: Array<[RegExp, string]> = [
  [/^google-site-verification=/, 'Google'],
  [/^MS=ms\d+/i, 'Microsoft 365'],
  [/^facebook-domain-verification=/, 'Meta'],
  [/^apple-domain-verification=/, 'Apple'],
  [/^atlassian-domain-verification=/, 'Atlassian'],
  [/^adobe-idp-site-verification=/, 'Adobe'],
  [/^docusign=/, 'DocuSign'],
  [/^stripe-verification=/, 'Stripe'],
  [/^zoom-domain-verification/, 'Zoom'],
  [/^slack-domain-verification/, 'Slack'],
  [/^hubspot-developer-verification|^hubspot-domain-verification/, 'HubSpot'],
  [/^salesforce|^pardot/i, 'Salesforce'],
  [/^cisco-ci-domain-verification/, 'Cisco Webex'],
  [/^globalsign-domain-verification/, 'GlobalSign'],
  [/^_?amazonses:/, 'Amazon SES'],
  [/^openai-domain-verification/, 'OpenAI'],
];

export const endsWithAny = (name: string, suffixes: string[] = []) =>
  suffixes.find((s) => name === s || name.endsWith(`.${s}`) || (s.endsWith('-') || s.endsWith('.') ? name.includes(s) : false));

export const findBy = <T extends { ns?: string[]; mx?: string[] }>(list: T[], key: 'ns' | 'mx', name: string) =>
  list.find((p) => endsWithAny(name, p[key]));

/** Primeiro header da lista presente na resposta. Nome terminado em * casa por prefixo; com regex, o valor tem que casar. */
export function matchHeader(list: Array<string | [string, RegExp]> | undefined, headers: Headers): string | null {
  for (const h of list ?? []) {
    const [name, re] = typeof h === 'string' ? [h, null] : h;
    if (name.endsWith('*')) {
      const prefix = name.slice(0, -1);
      for (const [k] of headers) if (k.startsWith(prefix)) return k;
      continue;
    }
    const v = headers.get(name);
    if (v !== null && (!re || re.test(v))) return re ? `${name}: ${v.slice(0, 60)}` : name;
  }
  return null;
}
