import { describe, expect, it } from 'vitest';
import { lookupIp } from '../src/ipranges.ts';
import { detectService } from '../src/services.ts';
import { checkTakeover, needsBody } from '../src/takeover.ts';
import { scoreHost } from '../src/score.ts';
import { PROVIDERS } from '../src/fingerprints.ts';

const svc = (cname: string[], headers: Record<string, string> | null = null, extra: { ptr?: string; ipv4?: string[] } = {}) =>
  detectService({ cname, ptr: extra.ptr ?? null, ipv4: extra.ipv4 ?? [], headers: headers && new Headers(headers) });

describe('serviço e região pelo CNAME', () => {
  it.each([
    ['api-1.sa-east-1.elb.amazonaws.com', 'ALB / CLB', 'sa-east-1'],
    ['dualstack.web-9.us-east-2.elb.amazonaws.com', 'ALB / CLB', 'us-east-2'],
    ['net-abc.elb.us-west-2.amazonaws.com', 'NLB', 'us-west-2'],
    ['bucket.s3.amazonaws.com', 'S3', null],
    ['bucket.s3.sa-east-1.amazonaws.com', 'S3', 'sa-east-1'],
    ['bucket.s3-sa-east-1.amazonaws.com', 'S3', 'sa-east-1'],
    ['site.s3-website-us-east-1.amazonaws.com', 'S3 (site estático)', 'us-east-1'],
    ['site.s3-website.eu-west-1.amazonaws.com', 'S3 (site estático)', 'eu-west-1'],
    ['d-abc.execute-api.us-east-1.amazonaws.com', 'API Gateway', 'us-east-1'],
    ['abc.lambda-url.sa-east-1.on.aws', 'Lambda Function URL', 'sa-east-1'],
    ['env.sa-east-1.elasticbeanstalk.com', 'Elastic Beanstalk', 'sa-east-1'],
    ['ec2-54-1-2-3.sa-east-1.compute.amazonaws.com', 'EC2', 'sa-east-1'],
    ['ec2-3-1-2-3.compute-1.amazonaws.com', 'EC2', 'us-east-1'],
    ['conta.blob.core.windows.net', 'Blob Storage', null],
    ['conta.z15.web.core.windows.net', 'Storage (site estático)', null],
    ['app.azurewebsites.net', 'App Service', null],
    ['vm-web.brazilsouth.cloudapp.azure.com', 'VM / Load Balancer (IP público)', 'brazilsouth'],
    ['app.happyhill-1a2b.eastus.azurecontainerapps.io', 'Container Apps', 'eastus'],
    ['c.storage.googleapis.com', 'Cloud Storage', null],
    ['us-central1-proj.cloudfunctions.net', 'Cloud Functions', 'us-central1'],
    ['objectstorage.sa-saopaulo-1.oraclecloud.com', 'Object Storage', 'sa-saopaulo-1'],
  ])('%s → %s (%s)', (cname, name, region) => {
    expect(svc([cname])).toMatchObject({ name, region, via: 'cname' });
  });

  it('ALB ou Classic pelo header/cookie', () => {
    const cname = ['api-1.sa-east-1.elb.amazonaws.com'];
    expect(svc(cname, { server: 'awselb/2.0' })).toMatchObject({ name: 'ALB', region: 'sa-east-1' });
    expect(svc(cname, { 'set-cookie': 'AWSELB=abc; path=/' })).toMatchObject({ name: 'CLB (Classic)' });
  });
});

describe('serviço e região sem CNAME', () => {
  it('região do bucket pelo header do S3', () => {
    expect(svc([], { server: 'AmazonS3', 'x-amz-bucket-region': 'us-west-2' })).toMatchObject({ name: 'S3', region: 'us-west-2', via: 'header' });
  });

  it('ALB pelo cookie, região pela faixa de IP', () => {
    const ip = '18.231.10.4'; // sa-east-1 EC2
    expect(lookupIp(ip)).toMatchObject({ provider: 'aws', service: 'EC2 / ELB', region: 'sa-east-1' });
    expect(svc([], { 'set-cookie': 'AWSALB=x; Path=/' }, { ipv4: [ip] })).toMatchObject({ name: 'ALB', region: 'sa-east-1', via: 'cookie' });
  });

  it('só faixa de IP: GCP e OCI com região; CloudFront não vira serviço de origem', () => {
    expect(lookupIp('34.35.0.1')).toMatchObject({ provider: 'gcp', region: 'africa-south1' });
    expect(svc([], null, { ipv4: ['34.35.0.1'] })).toMatchObject({ provider: 'gcp', via: 'ip', region: 'africa-south1' });
    expect(lookupIp('8.8.8.8')).toBeNull();
    expect(lookupIp('13.32.1.1')?.service).toBe('CloudFront');
    expect(svc([], null, { ipv4: ['13.32.1.1'] })).toBeNull();
  });

  it('PTR de EC2 quando não há CNAME', () => {
    expect(svc([], null, { ptr: 'ec2-54-232-1-10.sa-east-1.compute.amazonaws.com' })).toMatchObject({ name: 'EC2', region: 'sa-east-1', via: 'ptr' });
  });
});

describe('CNAME órfão', () => {
  const base = { domain: 'x.com', resolves: true, dnsStatus: 0, body: null as string | null };

  it('NXDOMAIN em serviço da Azure é confiança alta', () => {
    expect(checkTakeover({ ...base, cname: ['promo.azurewebsites.net'], resolves: false, dnsStatus: 3 })).toMatchObject({ service: 'Azure', confidence: 'alta' });
    expect(checkTakeover({ ...base, cname: ['env.sa-east-1.elasticbeanstalk.com'], resolves: false, dnsStatus: 3 })).toMatchObject({ service: 'AWS Elastic Beanstalk' });
  });

  it('NXDOMAIN para domínio externo é confiança média; dentro do domínio, não é takeover', () => {
    expect(checkTakeover({ ...base, cname: ['old.agencia-que-fechou.com.br'], resolves: false, dnsStatus: 3 })).toMatchObject({ confidence: 'média', service: 'CNAME externo' });
    expect(checkTakeover({ ...base, cname: ['legacy.x.com'], resolves: false, dnsStatus: 3 })).toBeNull();
    // SERVFAIL ou resolver fora do ar não é prova de nada
    expect(checkTakeover({ ...base, cname: ['promo.azurewebsites.net'], resolves: false, dnsStatus: -1 })).toBeNull();
  });

  it('página de recurso inexistente', () => {
    expect(needsBody(['b.s3.amazonaws.com'])).toBe(true);
    expect(needsBody(['api-1.sa-east-1.elb.amazonaws.com'])).toBe(false);
    expect(needsBody(['app.azurewebsites.net'])).toBe(false);
    expect(checkTakeover({ ...base, cname: ['b.s3.amazonaws.com'], body: '<Error><Code>NoSuchBucket</Code></Error>' })).toMatchObject({ service: 'AWS S3', confidence: 'alta' });
    expect(checkTakeover({ ...base, cname: ['org.github.io'], body: "<h1>There isn't a GitHub Pages site here.</h1>" })).toMatchObject({ service: 'GitHub Pages' });
    expect(checkTakeover({ ...base, cname: ['b.s3.amazonaws.com'], body: '<Error><Code>AccessDenied</Code></Error>' })).toBeNull();
  });

  it('takeover vira categoria própria e região fora da América do Sul soma', () => {
    const http = { url: 'https://x/', status: 200, server: null, location: null, hsts: true, altSvcH3: false };
    const aws = PROVIDERS.find((p) => p.id === 'aws')!;
    const common = { domain: 'x.com', resolves: true, internal: false, http, edge: null, platform: aws, waf: [] as string[] };
    const t = scoreHost({ ...common, host: 'www.x.com', takeover: { service: 'AWS S3', confidence: 'alta', reason: 'r' } });
    expect(t).toMatchObject({ category: 'takeover', score: 60 });
    expect(t.pitch).toMatch(/não tente explorar/);
    const far = scoreHost({ ...common, host: 'api.x.com', service: { provider: 'aws', name: 'ALB', region: 'us-east-1', via: 'cname', detail: '' } });
    const near = scoreHost({ ...common, host: 'api.x.com', service: { provider: 'aws', name: 'ALB', region: 'sa-east-1', via: 'cname', detail: '' } });
    expect(far.score - near.score).toBe(5);
    expect(far.pitch).toContain('AWS ALB em us-east-1');
  });
});
