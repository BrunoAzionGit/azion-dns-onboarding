// CNAME órfão (subdomain takeover): o subdomínio aponta para um recurso de nuvem/SaaS que não existe
// mais, e qualquer pessoa pode criar esse recurso e servir conteúdo no domínio do prospect.
// Dois sinais, só leitura:
//   - o destino do CNAME dá NXDOMAIN, em serviços onde o nome do recurso fica livre (Azure, Beanstalk);
//   - a resposta HTTP tem a página de "recurso inexistente" do serviço (S3 NoSuchBucket, GitHub Pages…).
// Base: https://github.com/EdOverflow/can-i-take-over-xyz (só entradas marcadas como vulneráveis).
import { endsWithAny } from './fingerprints.ts';
import { inScope } from './subdomains.ts';

export type Confidence = 'alta' | 'média';
export interface TakeoverRule { name: string; cname: string[] | RegExp; nxdomain?: boolean; body?: RegExp; confidence: Confidence }
export interface Takeover { service: string; confidence: Confidence; reason: string }

export const TAKEOVER_RULES: TakeoverRule[] = [
  { name: 'AWS S3', cname: /(?:^|\.)s3(?:[.-][a-z0-9.-]+)?\.amazonaws\.com$/, body: /<Code>NoSuchBucket<\/Code>|The specified bucket does not exist/, confidence: 'alta' },
  { name: 'AWS Elastic Beanstalk', cname: ['elasticbeanstalk.com'], nxdomain: true, confidence: 'alta' },
  { name: 'Azure', cname: ['azurewebsites.net', 'cloudapp.net', 'cloudapp.azure.com', 'trafficmanager.net', 'blob.core.windows.net', 'web.core.windows.net', 'azure-api.net', 'azurecontainer.io', 'azureedge.net', 'azurefd.net', 'azurestaticapps.net', 'azurehdinsight.net', 'database.windows.net'], nxdomain: true, confidence: 'alta' },
  { name: 'Google Cloud Storage', cname: ['storage.googleapis.com'], body: /<Code>NoSuchBucket<\/Code>|The specified bucket does not exist/, confidence: 'alta' },
  { name: 'GitHub Pages', cname: ['github.io'], body: /There isn't a GitHub Pages site here/, confidence: 'alta' },
  { name: 'Bitbucket', cname: ['bitbucket.io'], body: /Repository not found/, confidence: 'alta' },
  { name: 'Pantheon', cname: ['pantheonsite.io'], body: /The gods are wise|404 error unknown site/, confidence: 'alta' },
  { name: 'Ghost', cname: ['ghost.io'], body: /Domain error|The thing you were looking for is no longer here/, confidence: 'alta' },
  { name: 'Surge.sh', cname: ['surge.sh'], body: /project not found/, confidence: 'alta' },
  { name: 'WordPress.com', cname: ['wordpress.com'], body: /Do you want to register/, confidence: 'alta' },
  { name: 'Heroku', cname: ['herokuapp.com', 'herokudns.com', 'herokussl.com'], body: /no-such-app|No such app/, confidence: 'média' },
  { name: 'Shopify', cname: ['myshopify.com'], body: /Sorry, this shop is currently unavailable/, confidence: 'média' },
  { name: 'Fastly', cname: ['fastly.net'], body: /Fastly error: unknown domain/, confidence: 'média' },
  { name: 'Zendesk', cname: ['zendesk.com'], body: /Help Center Closed/, confidence: 'média' },
  { name: 'Webflow', cname: ['proxy.webflow.com', 'proxy-ssl.webflow.com'], body: /The page you are looking for doesn't exist or has been moved/, confidence: 'média' },
];

const ruleFor = (cname: string[]) => {
  for (const r of TAKEOVER_RULES) {
    const hit = cname.find((c) => (r.cname instanceof RegExp ? r.cname.test(c) : endsWithAny(c, r.cname)));
    if (hit) return { rule: r, hit };
  }
  return null;
};

/** O corpo só é lido quando o CNAME aponta para um serviço com página de "recurso inexistente". */
export const needsBody = (cname: string[]) => !!ruleFor(cname)?.rule.body;

export function checkTakeover(i: { domain: string; cname: string[]; dnsStatus: number; resolves: boolean; body: string | null }): Takeover | null {
  const found = ruleFor(i.cname);
  const target = i.cname[i.cname.length - 1];
  if (!i.resolves && target && i.dnsStatus === 3) {
    if (found?.rule.nxdomain) {
      return { service: found.rule.name, confidence: found.rule.confidence, reason: `CNAME para ${found.hit} dá NXDOMAIN: o recurso foi apagado e o nome pode ser registrado por outra conta` };
    }
    // Destino fora do domínio do prospect que não existe: pode ser um domínio expirado, livre para registro.
    if (!inScope(target, i.domain)) {
      return { service: found?.rule.name ?? 'CNAME externo', confidence: 'média', reason: `CNAME para ${target}, que não existe (NXDOMAIN). Verifique se o domínio de destino está livre para registro` };
    }
  }
  const m = found?.rule.body && i.body?.match(found.rule.body);
  if (m) return { service: found!.rule.name, confidence: found!.rule.confidence, reason: `${found!.rule.name} respondeu "${m[0]}" para ${found!.hit}` };
  return null;
}
