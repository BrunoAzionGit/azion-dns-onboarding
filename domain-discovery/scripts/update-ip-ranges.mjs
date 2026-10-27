#!/usr/bin/env node
// Baixa as faixas IPv4 publicadas por AWS, Google Cloud e OCI e grava src/ipranges.data.ts numa forma
// compacta (o JSON da AWS sozinho tem ~2,7 MB). Rode de tempos em tempos: `npm run ip-ranges`.
// Azure fica de fora: o arquivo de Service Tags é semanal e muda de URL a cada publicação.
import { writeFileSync } from 'node:fs';

const SOURCES = {
  aws: 'https://ip-ranges.amazonaws.com/ip-ranges.json',
  gcp: 'https://www.gstatic.com/ipranges/cloud.json',
  oci: 'https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json',
};
// Só os serviços da AWS que entregam conteúdo web. ELB usa as faixas de EC2.
const AWS_SERVICES = { EC2: 'EC2 / ELB', S3: 'S3', CLOUDFRONT: 'CloudFront', API_GATEWAY: 'API Gateway', GLOBALACCELERATOR: 'Global Accelerator' };

const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};
const [aws, gcp, oci] = await Promise.all(Object.values(SOURCES).map(get));

const rows = []; // [provider, service, region, cidr]
for (const p of aws.prefixes) if (AWS_SERVICES[p.service]) rows.push(['aws', AWS_SERVICES[p.service], p.region === 'GLOBAL' ? '' : p.region, p.ip_prefix]);
for (const p of gcp.prefixes) if (p.ipv4Prefix) rows.push(['gcp', 'Compute / Load Balancer', p.scope, p.ipv4Prefix]);
for (const r of oci.regions) {
  for (const c of r.cidrs) {
    if (!c.cidr.includes('.')) continue;
    const service = c.tags.includes('OBJECT_STORAGE') ? 'Object Storage' : c.tags.includes('OSN') ? 'Oracle Services Network' : 'Compute / Load Balancer';
    rows.push(['oci', service, r.region, c.cidr]);
  }
}

const keys = [];
const keyIndex = new Map();
const entries = rows.map(([provider, service, region, cidr]) => {
  const key = `${provider}|${service}|${region}`;
  if (!keyIndex.has(key)) keyIndex.set(key, keys.push(key) - 1);
  const [ip, len] = cidr.split('/');
  const n = ip.split('.').reduce((acc, o) => acc * 256 + Number(o), 0);
  return `${keyIndex.get(key).toString(36)},${n.toString(36)},${len}`;
});

const out = `// Gerado por scripts/update-ip-ranges.mjs em ${new Date().toISOString().slice(0, 10)}. Não edite à mão.
// Fontes: ${Object.values(SOURCES).join(', ')}
// RANGES: "chave,ip,prefixo" separados por ";", com chave (índice em KEYS) e ip (inteiro) em base 36.
export const UPDATED = '${new Date().toISOString().slice(0, 10)}';
export const KEYS = ${JSON.stringify(keys)};
export const RANGES = '${entries.join(';')}';
`;
writeFileSync(new URL('../src/ipranges.data.ts', import.meta.url), out);
console.log(`${entries.length} faixas, ${keys.length} chaves, ${(out.length / 1024).toFixed(1)} KiB`);
