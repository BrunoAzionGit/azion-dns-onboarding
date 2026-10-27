// Serviço exato da nuvem por trás do host (ALB, NLB, S3, API Gateway, Blob, GCS…) e a região.
// Ordem de força: CNAME e headers (3) > PTR (2) > faixa de IP publicada (1). A região vem do grupo
// "r" do regex de CNAME/PTR, de um header (x-amz-bucket-region) ou da faixa de IP, nessa ordem.
import { lookupIp } from './ipranges.ts';
import { matchHeader } from './fingerprints.ts';

export type CloudId = 'aws' | 'azure' | 'gcp' | 'oci';
export type ServiceVia = 'cname' | 'ptr' | 'header' | 'server' | 'cookie' | 'ip';

export interface ServiceRule {
  provider: CloudId;
  name: string;
  cname?: RegExp;
  ptr?: RegExp;
  headers?: Array<string | [string, RegExp]>;
  server?: RegExp;
  cookie?: RegExp;
  /** Header cujo valor é a região (ex.: x-amz-bucket-region). */
  regionHeader?: string;
}

export interface ServiceMatch { provider: CloudId; name: string; region: string | null; via: ServiceVia; detail: string }

const AWS_R = '(?<r>[a-z]{2}(?:-gov)?-[a-z]+-\\d)';
const re = (s: string) => new RegExp(s);

export const SERVICE_RULES: ServiceRule[] = [
  // AWS
  { provider: 'aws', name: 'S3 (site estático)', cname: re(`\\.s3-website[.-]${AWS_R}\\.amazonaws\\.com$`) },
  { provider: 'aws', name: 'S3', cname: re(`(?:^|\\.)s3(?:[.-](?:dualstack\\.)?${AWS_R})?(?:\\.dualstack)?\\.amazonaws\\.com$`), server: /^AmazonS3$/, headers: ['x-amz-bucket-region'], regionHeader: 'x-amz-bucket-region' },
  { provider: 'aws', name: 'NLB', cname: re(`\\.elb\\.${AWS_R}\\.amazonaws\\.com$`) },
  { provider: 'aws', name: 'ELB', cname: re(`\\.${AWS_R}\\.elb\\.amazonaws\\.com$`) },
  { provider: 'aws', name: 'ALB', server: /^awselb\/2/, cookie: /AWSALB(?:CORS|TG)?=/ },
  { provider: 'aws', name: 'CLB (Classic)', cookie: /AWSELB=/ },
  { provider: 'aws', name: 'API Gateway', cname: re(`\\.execute-api\\.${AWS_R}\\.amazonaws\\.com$`), headers: ['x-amz-apigw-id'] },
  { provider: 'aws', name: 'Lambda Function URL', cname: re(`\\.lambda-url\\.${AWS_R}\\.on\\.aws$`) },
  { provider: 'aws', name: 'App Runner', cname: re(`\\.${AWS_R}\\.awsapprunner\\.com$`) },
  { provider: 'aws', name: 'Amplify Hosting', cname: /\.amplifyapp\.com$/ },
  { provider: 'aws', name: 'Elastic Beanstalk', cname: re(`\\.${AWS_R}\\.elasticbeanstalk\\.com$`) },
  { provider: 'aws', name: 'Global Accelerator', cname: /\.awsglobalaccelerator\.com$/ },
  { provider: 'aws', name: 'EC2', cname: re(`^ec2-[\\d-]+\\.${AWS_R}\\.compute\\.amazonaws\\.com$`), ptr: re(`^ec2-[\\d-]+\\.${AWS_R}\\.compute\\.amazonaws\\.com$`) },
  { provider: 'aws', name: 'EC2', cname: /^ec2-[\d-]+\.compute-1\.amazonaws\.com$/, ptr: /^ec2-[\d-]+\.compute-1\.amazonaws\.com$/ },
  // Azure
  { provider: 'azure', name: 'Blob Storage', cname: /\.blob\.core\.windows\.net$/, server: /^Windows-Azure-Blob/ },
  { provider: 'azure', name: 'Storage (site estático)', cname: /\.web\.core\.windows\.net$/ },
  { provider: 'azure', name: 'App Service', cname: /\.azurewebsites\.net$/ },
  { provider: 'azure', name: 'Static Web Apps', cname: /\.azurestaticapps\.net$/ },
  { provider: 'azure', name: 'Container Apps', cname: /\.(?<r>[a-z0-9]+)\.azurecontainerapps\.io$/ },
  { provider: 'azure', name: 'VM / Load Balancer (IP público)', cname: /\.(?<r>[a-z0-9]+)\.cloudapp\.azure\.com$/ },
  { provider: 'azure', name: 'Cloud Service (clássico)', cname: /\.cloudapp\.net$/ },
  { provider: 'azure', name: 'Traffic Manager', cname: /\.trafficmanager\.net$/ },
  { provider: 'azure', name: 'API Management', cname: /\.azure-api\.net$/ },
  { provider: 'azure', name: 'Application Gateway', server: /Microsoft-Azure-Application-Gateway/i },
  // Google Cloud
  { provider: 'gcp', name: 'Cloud Storage', cname: /^(?:c\.)?storage\.googleapis\.com$/, server: /^UploadServer$/, headers: ['x-goog-storage-class', 'x-goog-generation'] },
  { provider: 'gcp', name: 'Cloud Run', cname: /\.run\.app$/ },
  { provider: 'gcp', name: 'Cloud Functions', cname: /^(?<r>[a-z]+-[a-z]+\d)-[a-z0-9-]+\.cloudfunctions\.net$/ },
  { provider: 'gcp', name: 'App Engine', cname: /\.appspot\.com$/ },
  { provider: 'gcp', name: 'Firebase Hosting', cname: /\.(?:web\.app|firebaseapp\.com)$/ },
  { provider: 'gcp', name: 'Google-hosted (ghs)', cname: /^ghs\.googlehosted\.com$/ },
  // OCI
  { provider: 'oci', name: 'Object Storage', cname: re(`objectstorage\\.(?<r>[a-z]{2}-[a-z]+-\\d)\\.oraclecloud\\.com$`), headers: ['opc-request-id'] },
  { provider: 'oci', name: 'API Gateway', cname: re(`\\.apigateway\\.(?<r>[a-z]{2}-[a-z]+-\\d)\\.oci\\.customer-oci\\.com$`) },
];

// us-east-1 não aparece no nome dos hosts EC2 ("compute-1").
const regionOf = (rule: ServiceRule, m: RegExpMatchArray) => m.groups?.r ?? (rule.name === 'EC2' ? 'us-east-1' : null);

export function detectService(input: { cname: string[]; ptr: string | null; ipv4: string[]; headers: Headers | null }): ServiceMatch | null {
  const found: Array<ServiceMatch & { strength: number }> = [];
  const server = input.headers?.get('server') ?? '';
  const cookies = input.headers?.get('set-cookie') ?? '';
  for (const rule of SERVICE_RULES) {
    const base = { provider: rule.provider, name: rule.name };
    for (const c of input.cname) {
      const m = rule.cname && c.match(rule.cname);
      if (m) { found.push({ ...base, region: regionOf(rule, m), via: 'cname', detail: c, strength: 3 }); break; }
    }
    const p = rule.ptr && input.ptr?.match(rule.ptr);
    if (p) found.push({ ...base, region: regionOf(rule, p), via: 'ptr', detail: input.ptr!, strength: 2 });
    if (input.headers) {
      const region = rule.regionHeader ? input.headers.get(rule.regionHeader) : null;
      const h = matchHeader(rule.headers, input.headers);
      if (h) found.push({ ...base, region, via: 'header', detail: h, strength: 3 });
      else if (rule.server?.test(server)) found.push({ ...base, region, via: 'server', detail: `server: ${server.slice(0, 60)}`, strength: 3 });
      const ck = rule.cookie && cookies.match(rule.cookie);
      if (ck) found.push({ ...base, region, via: 'cookie', detail: ck[0].replace(/=$/, ''), strength: 3 });
    }
  }
  const ip = input.ipv4.map(lookupIp).find((x) => x && x.service !== 'CloudFront');
  if (ip) found.push({ provider: ip.provider, name: ip.service, region: ip.region, via: 'ip', detail: ip.cidr, strength: 1 });
  if (!found.length) return null;

  // Ordem estável: com a mesma força, vale a primeira regra (as mais específicas vêm antes).
  const best = found.reduce((a, b) => (b.strength > a.strength ? b : a));
  const sameCloud = found.filter((f) => f.provider === best.provider);
  let name = best.name;
  // O CNAME do ELB não diz se é ALB ou Classic; o header/cookie diz.
  if (name === 'ELB') name = sameCloud.find((f) => f.name === 'ALB' || f.name === 'CLB (Classic)')?.name ?? 'ALB / CLB';
  return {
    provider: best.provider,
    name,
    region: best.region ?? sameCloud.find((f) => f.region)?.region ?? null,
    via: best.via,
    detail: best.detail,
  };
}

// Regiões perto de usuários no Brasil. Fora delas, a latência vira argumento para a borda da Azion.
const SOUTH_AMERICA = /^(sa-|southamerica-|brazil|chile)/;
export const isSouthAmerica = (region: string) => SOUTH_AMERICA.test(region);
