#!/usr/bin/env node
// Cadastra as variáveis do .env como Environment Variables (secret) da conta Azion, via API v3 /variables.
//
//   npm run variables          # simulação: lista o que seria criado/atualizado (sem mostrar valores)
//   npm run variables:apply    # cria ou atualiza
//
// O token de deploy vem de AZION_DEPLOY_TOKEN (ou AZION_TOKEN). Valores nunca são impressos.
const KEYS = [
  'AZION_TOKEN', 'AZION_NETWORK_LIST_ID', 'AZION_API_BASE', 'MIN_EXPECTED_CIDRS', 'SYNC_TOKEN',
  'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_REGION', 'AWS_SECURITY_GROUP_IDS',
  'AWS_PORTS', 'AWS_PROTOCOL', 'AWS_BATCH_SIZE', 'AWS_MAX_RULES_PER_SG', 'AWS_RULE_DESCRIPTION',
  'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_SUBSCRIPTION_ID', 'AZURE_RESOURCE_GROUP',
  'AZURE_NSG_NAME', 'AZURE_RULE_NAME', 'AZURE_RULE_PRIORITY', 'AZURE_PORTS', 'AZURE_IPV6_MODE', 'AZURE_RULE_DESCRIPTION',
  'GCP_SERVICE_ACCOUNT_JSON', 'GCP_PROJECT_ID', 'GCP_FIREWALL_RULE', 'GCP_NETWORK', 'GCP_PRIORITY', 'GCP_PORTS', 'GCP_PROTOCOL',
  'GCP_TARGET_TAGS', 'GCP_IPV6_MODE', 'GCP_MAX_RANGES_PER_RULE', 'GCP_RULE_DESCRIPTION',
  'OCI_TENANCY_OCID', 'OCI_USER_OCID', 'OCI_FINGERPRINT', 'OCI_PRIVATE_KEY', 'OCI_REGION', 'OCI_NSG_IDS', 'OCI_PORTS',
  'OCI_PROTOCOL', 'OCI_BATCH_SIZE', 'OCI_MAX_RULES_PER_NSG', 'OCI_RULE_DESCRIPTION',
];
const SECRET = /TOKEN|SECRET|KEY_ID|PRIVATE_KEY|SERVICE_ACCOUNT_JSON/;

const apply = process.argv.includes('--apply');
const token = process.env.AZION_DEPLOY_TOKEN || process.env.AZION_TOKEN;
if (!token) {
  console.error('Defina AZION_DEPLOY_TOKEN (ou AZION_TOKEN).');
  process.exit(1);
}
const base = (process.env.AZION_API_BASE || 'https://api.azionapi.net').replace(/\/+$/, '');
const headers = { Authorization: `Token ${token}`, Accept: 'application/json; version=3', 'Content-Type': 'application/json' };

const res = await fetch(`${base}/variables`, { headers });
if (!res.ok) {
  console.error(`GET /variables → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  process.exit(1);
}
const body = await res.json();
const existing = new Map((Array.isArray(body) ? body : body.results ?? []).map((v) => [v.key, v]));

for (const key of KEYS) {
  const value = process.env[key]?.trim();
  if (!value) continue;
  const current = existing.get(key);
  const action = current ? 'UPDATE' : 'CREATE';
  console.log(`${apply ? '' : '[simulação] '}${action} ${key}${SECRET.test(key) ? ' (secret)' : ''}`);
  if (!apply) continue;
  const r = await fetch(current ? `${base}/variables/${current.uuid}` : `${base}/variables`, {
    method: current ? 'PUT' : 'POST',
    headers,
    body: JSON.stringify({ key, value, secret: SECRET.test(key) }),
  });
  if (!r.ok) {
    console.error(`  falhou: ${r.status} ${(await r.text()).slice(0, 200)}`);
    process.exitCode = 1;
  }
}
