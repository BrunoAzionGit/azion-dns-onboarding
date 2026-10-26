// Campos de configuração que o painel pode enviar no corpo de /plan e /sync.
// É também a allowlist do servidor: qualquer outra chave no corpo é recusada. Ficam de fora, de
// propósito, SYNC_TOKEN (é ele que autoriza a chamada) e AZION_API_BASE (mudaria o host para onde
// a Function manda o token da Azion).

export type Field = {
  key: string;
  label: string;
  group: 'azion' | 'aws' | 'azure' | 'gcp' | 'oci';
  /** Segredo: campo password/textarea mascarado, nunca salvo no navegador. */
  secret?: boolean;
  multiline?: boolean;
  placeholder?: string;
};

export const GROUPS: { id: Field['group']; label: string }[] = [
  { id: 'azion', label: 'Azion' },
  { id: 'aws', label: 'AWS' },
  { id: 'azure', label: 'Azure' },
  { id: 'gcp', label: 'Google Cloud' },
  { id: 'oci', label: 'OCI' },
];

export const FIELDS: Field[] = [
  { key: 'AZION_TOKEN', label: 'Personal token', group: 'azion', secret: true },
  { key: 'AZION_NETWORK_LIST_ID', label: 'Network List ID', group: 'azion', placeholder: '187' },
  { key: 'MIN_EXPECTED_CIDRS', label: 'Mínimo de CIDRs esperado', group: 'azion', placeholder: '1' },

  { key: 'AWS_ACCESS_KEY_ID', label: 'Access Key ID', group: 'aws', secret: true, placeholder: 'AKIA…' },
  { key: 'AWS_SECRET_ACCESS_KEY', label: 'Secret Access Key', group: 'aws', secret: true },
  { key: 'AWS_SESSION_TOKEN', label: 'Session token (opcional)', group: 'aws', secret: true },
  { key: 'AWS_REGION', label: 'Região', group: 'aws', placeholder: 'sa-east-1' },
  { key: 'AWS_SECURITY_GROUP_IDS', label: 'Security Groups', group: 'aws', placeholder: 'sg-0123…,sg-0fed…' },
  { key: 'AWS_PORTS', label: 'Portas', group: 'aws', placeholder: '443' },
  { key: 'AWS_BATCH_SIZE', label: 'Lote por SG', group: 'aws', placeholder: '50' },
  { key: 'AWS_MAX_RULES_PER_SG', label: 'Cota de regras por SG', group: 'aws', placeholder: '60' },

  { key: 'AZURE_TENANT_ID', label: 'Tenant ID', group: 'azure', placeholder: '00000000-0000-…' },
  { key: 'AZURE_CLIENT_ID', label: 'Client ID', group: 'azure', placeholder: '00000000-0000-…' },
  { key: 'AZURE_CLIENT_SECRET', label: 'Client secret', group: 'azure', secret: true },
  { key: 'AZURE_SUBSCRIPTION_ID', label: 'Subscription ID', group: 'azure', placeholder: '00000000-0000-…' },
  { key: 'AZURE_RESOURCE_GROUP', label: 'Resource group', group: 'azure', placeholder: 'rg-web' },
  { key: 'AZURE_NSG_NAME', label: 'NSG', group: 'azure', placeholder: 'nsg-web' },
  { key: 'AZURE_RULE_NAME', label: 'Regra', group: 'azure', placeholder: 'allow-azion-origin-shield' },
  { key: 'AZURE_RULE_PRIORITY', label: 'Prioridade (ao criar)', group: 'azure', placeholder: '200' },
  { key: 'AZURE_PORTS', label: 'Portas (ao criar)', group: 'azure', placeholder: '443' },
  { key: 'AZURE_IPV6_MODE', label: 'IPv6', group: 'azure', placeholder: 'separate | same | skip' },

  { key: 'GCP_SERVICE_ACCOUNT_JSON', label: 'Chave JSON da service account', group: 'gcp', secret: true, multiline: true, placeholder: '{"type":"service_account",…}' },
  { key: 'GCP_PROJECT_ID', label: 'Projeto (opcional)', group: 'gcp', placeholder: 'project_id da chave' },
  { key: 'GCP_FIREWALL_RULE', label: 'Firewall rule', group: 'gcp', placeholder: 'allow-azion-origin-shield' },
  { key: 'GCP_NETWORK', label: 'Rede (ao criar)', group: 'gcp', placeholder: 'default' },
  { key: 'GCP_PRIORITY', label: 'Prioridade (ao criar)', group: 'gcp', placeholder: '1000' },
  { key: 'GCP_PORTS', label: 'Portas (ao criar)', group: 'gcp', placeholder: '443' },
  { key: 'GCP_TARGET_TAGS', label: 'Target tags (ao criar)', group: 'gcp', placeholder: 'web,api' },
  { key: 'GCP_IPV6_MODE', label: 'IPv6', group: 'gcp', placeholder: 'separate | same | skip' },

  { key: 'OCI_TENANCY_OCID', label: 'Tenancy OCID', group: 'oci', placeholder: 'ocid1.tenancy.oc1..' },
  { key: 'OCI_USER_OCID', label: 'User OCID', group: 'oci', placeholder: 'ocid1.user.oc1..' },
  { key: 'OCI_FINGERPRINT', label: 'Fingerprint', group: 'oci', placeholder: 'aa:bb:cc:…' },
  { key: 'OCI_PRIVATE_KEY', label: 'Chave privada (PEM)', group: 'oci', secret: true, multiline: true, placeholder: '-----BEGIN PRIVATE KEY-----' },
  { key: 'OCI_REGION', label: 'Região', group: 'oci', placeholder: 'sa-saopaulo-1' },
  { key: 'OCI_NSG_IDS', label: 'NSGs', group: 'oci', placeholder: 'ocid1.networksecuritygroup…,…' },
  { key: 'OCI_PORTS', label: 'Portas', group: 'oci', placeholder: '443' },
  { key: 'OCI_BATCH_SIZE', label: 'Lote por NSG', group: 'oci', placeholder: '50' },
  { key: 'OCI_MAX_RULES_PER_NSG', label: 'Cota de regras por NSG', group: 'oci', placeholder: '120' },
];

export const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));

/** Tamanho máximo do corpo aceito (a chave JSON do GCP tem ~2,5 KB). */
export const MAX_BODY_BYTES = 64 * 1024;

/**
 * Valida o corpo { "config": { CHAVE: valor } } enviado pelo painel.
 * Devolve só as chaves preenchidas; valores vazios significam "usar o do servidor".
 */
export function parseRequestConfig(body: unknown): Record<string, string> {
  if (body === null || typeof body !== 'object') throw new Error('Corpo deve ser um objeto JSON');
  const config = (body as { config?: unknown }).config ?? {};
  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new Error('"config" deve ser um objeto');
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(config)) {
    if (!FIELD_KEYS.has(key)) throw new Error(`Chave não permitida no corpo: ${key}`);
    if (value === null || value === undefined) continue;
    if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`${key} deve ser texto`);
    const v = String(value).trim();
    if (v) out[key] = v;
  }
  return out;
}
