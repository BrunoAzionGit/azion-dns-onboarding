// Leitura e validação das variáveis de ambiente. Na Function vêm de Azion.env.get(); localmente, do .env.
// Um provedor só é ativado se todas as variáveis obrigatórias dele estiverem definidas; se só parte
// estiver, é erro de configuração (evita achar que a AWS foi sincronizada quando faltou a região).
import { parsePorts, type PortRange } from './ip.ts';
import type { IpV6Mode } from './plan/prefixRules.ts';
import { parseServiceAccount, type ServiceAccount } from './gcp.ts';

export type GetEnv = (key: string) => string | undefined;

/**
 * Lê os args JSON da Function Instance com as mesmas chaves das variáveis de ambiente.
 * Aceita valores não-string: listas viram "a,b,c" e números viram texto, então
 * { "AWS_SECURITY_GROUP_IDS": ["sg-a", "sg-b"], "AWS_PORTS": [80, 443] } funciona.
 */
export function argsGetter(args: Record<string, unknown> | undefined): GetEnv {
  return (key) => {
    const v = args?.[key];
    if (v === undefined || v === null) return undefined;
    return Array.isArray(v) ? v.join(',') : String(v);
  };
}

export type AwsConfig = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  region: string;
  groupIds: string[];
  ports: PortRange[];
  protocol: string;
  batchSize: number;
  maxRulesPerGroup: number;
  description: string;
};

export type AzureConfig = {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  subscriptionId: string;
  resourceGroup: string;
  nsgName: string;
  ruleName: string;
  priority: number;
  ports: PortRange[];
  ipv6Mode: IpV6Mode;
  description: string;
};

export type GcpConfig = {
  serviceAccount: ServiceAccount;
  project: string;
  ruleName: string;
  network: string;
  priority: number;
  ports: PortRange[];
  protocol: string;
  targetTags: string[];
  ipv6Mode: IpV6Mode;
  maxRangesPerRule: number;
  description: string;
};

export type OciConfig = {
  tenancyOcid: string;
  userOcid: string;
  fingerprint: string;
  privateKey: string;
  region: string;
  groupIds: string[];
  ports: PortRange[];
  protocol: string;
  batchSize: number;
  maxRulesPerGroup: number;
  description: string;
};

export const PROVIDERS = ['aws', 'azure', 'gcp', 'oci'] as const;
export type Provider = (typeof PROVIDERS)[number];

export type Config = {
  azion: { token: string; networkListId: string; baseUrl: string; minExpected: number };
  aws?: AwsConfig;
  azure?: AzureConfig;
  gcp?: GcpConfig;
  oci?: OciConfig;
};

const AWS_REQUIRED = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION', 'AWS_SECURITY_GROUP_IDS'];
const AZURE_REQUIRED = [
  'AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET',
  'AZURE_SUBSCRIPTION_ID', 'AZURE_RESOURCE_GROUP', 'AZURE_NSG_NAME',
];
const GCP_REQUIRED = ['GCP_SERVICE_ACCOUNT_JSON'];
const OCI_REQUIRED = ['OCI_TENANCY_OCID', 'OCI_USER_OCID', 'OCI_FINGERPRINT', 'OCI_PRIVATE_KEY', 'OCI_REGION', 'OCI_NSG_IDS'];

function ipv6Mode(get: GetEnv, key: string): IpV6Mode {
  const mode = (get(key) ?? 'separate') as IpV6Mode;
  if (!['separate', 'same', 'skip'].includes(mode)) throw new Error(`${key} deve ser separate, same ou skip`);
  return mode;
}

function protocol(get: GetEnv, key: string): string {
  const p = (get(key) ?? 'tcp').toLowerCase();
  if (!['tcp', 'udp'].includes(p)) throw new Error(`${key} deve ser tcp ou udp`);
  return p;
}

function idList(get: GetEnv, key: string, pattern: RegExp): string[] {
  const ids = get(key)!.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = ids.filter((id) => !pattern.test(id));
  if (bad.length) throw new Error(`${key} com ID inválido: ${bad.join(', ')}`);
  if (new Set(ids).size !== ids.length) throw new Error(`${key} tem IDs repetidos`);
  return ids;
}

function int(get: GetEnv, key: string, fallback: number, min: number, max: number): number {
  const raw = get(key)?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key} deve ser inteiro entre ${min} e ${max}`);
  return n;
}

function group(get: GetEnv, keys: string[], label: string): boolean {
  const missing = keys.filter((k) => !get(k)?.trim());
  if (missing.length === keys.length) return false;
  if (missing.length) throw new Error(`${label} parcialmente configurado; faltam: ${missing.join(', ')}`);
  return true;
}

export function loadConfig(getRaw: GetEnv): Config {
  const get: GetEnv = (k) => getRaw(k)?.trim() || undefined;
  const token = get('AZION_TOKEN');
  if (!token) throw new Error('Defina AZION_TOKEN (personal token da Azion)');

  const config: Config = {
    azion: {
      token,
      networkListId: get('AZION_NETWORK_LIST_ID') ?? '187',
      baseUrl: get('AZION_API_BASE') ?? 'https://api.azionapi.net',
      minExpected: int(get, 'MIN_EXPECTED_CIDRS', 1, 1, 100000),
    },
  };

  if (group(get, AWS_REQUIRED, 'AWS')) {
    const groupIds = idList(get, 'AWS_SECURITY_GROUP_IDS', /^sg-[0-9a-f]{8,17}$/);
    config.aws = {
      accessKeyId: get('AWS_ACCESS_KEY_ID')!,
      secretAccessKey: get('AWS_SECRET_ACCESS_KEY')!,
      sessionToken: get('AWS_SESSION_TOKEN'),
      region: get('AWS_REGION')!,
      groupIds,
      ports: parsePorts(get('AWS_PORTS') ?? '443'),
      protocol: protocol(get, 'AWS_PROTOCOL'),
      batchSize: int(get, 'AWS_BATCH_SIZE', 50, 1, 1000),
      maxRulesPerGroup: int(get, 'AWS_MAX_RULES_PER_SG', 60, 1, 1000),
      description: get('AWS_RULE_DESCRIPTION') ?? 'azion-origin-shield',
    };
  }

  if (group(get, AZURE_REQUIRED, 'Azure')) {
    config.azure = {
      tenantId: get('AZURE_TENANT_ID')!,
      clientId: get('AZURE_CLIENT_ID')!,
      clientSecret: get('AZURE_CLIENT_SECRET')!,
      subscriptionId: get('AZURE_SUBSCRIPTION_ID')!,
      resourceGroup: get('AZURE_RESOURCE_GROUP')!,
      nsgName: get('AZURE_NSG_NAME')!,
      ruleName: get('AZURE_RULE_NAME') ?? 'allow-azion-origin-shield',
      priority: int(get, 'AZURE_RULE_PRIORITY', 200, 100, 4095),
      ports: parsePorts(get('AZURE_PORTS') ?? '443'),
      ipv6Mode: ipv6Mode(get, 'AZURE_IPV6_MODE'),
      description: get('AZURE_RULE_DESCRIPTION') ?? 'Azion Origin Shield (gerenciado por origin-shield-sync)',
    };
  }

  if (group(get, GCP_REQUIRED, 'GCP')) {
    const serviceAccount = parseServiceAccount(get('GCP_SERVICE_ACCOUNT_JSON')!);
    const project = get('GCP_PROJECT_ID') ?? serviceAccount.project_id;
    if (!project) throw new Error('Defina GCP_PROJECT_ID (a chave JSON não traz project_id)');
    const ruleName = get('GCP_FIREWALL_RULE') ?? 'allow-azion-origin-shield';
    // O sufixo "-ipv6" precisa caber no limite de 63 caracteres do nome.
    if (!/^[a-z](?:[-a-z0-9]{0,56}[a-z0-9])?$/.test(ruleName)) {
      throw new Error('GCP_FIREWALL_RULE deve ter até 58 caracteres: minúsculas, dígitos e hífen, começando com letra');
    }
    config.gcp = {
      serviceAccount,
      project,
      ruleName,
      network: get('GCP_NETWORK') ?? 'default',
      priority: int(get, 'GCP_PRIORITY', 1000, 0, 65534),
      ports: parsePorts(get('GCP_PORTS') ?? '443'),
      protocol: protocol(get, 'GCP_PROTOCOL'),
      targetTags: (get('GCP_TARGET_TAGS') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
      ipv6Mode: ipv6Mode(get, 'GCP_IPV6_MODE'),
      maxRangesPerRule: int(get, 'GCP_MAX_RANGES_PER_RULE', 5000, 1, 100000),
      description: get('GCP_RULE_DESCRIPTION') ?? 'Azion Origin Shield (gerenciado por origin-shield-sync)',
    };
  }

  if (group(get, OCI_REQUIRED, 'OCI')) {
    config.oci = {
      tenancyOcid: get('OCI_TENANCY_OCID')!,
      userOcid: get('OCI_USER_OCID')!,
      fingerprint: get('OCI_FINGERPRINT')!,
      privateKey: get('OCI_PRIVATE_KEY')!,
      region: get('OCI_REGION')!,
      groupIds: idList(get, 'OCI_NSG_IDS', /^ocid1\.networksecuritygroup\.[a-z0-9.-]+$/),
      ports: parsePorts(get('OCI_PORTS') ?? '443'),
      protocol: protocol(get, 'OCI_PROTOCOL'),
      batchSize: int(get, 'OCI_BATCH_SIZE', 50, 1, 1000),
      maxRulesPerGroup: int(get, 'OCI_MAX_RULES_PER_NSG', 120, 1, 1000),
      description: get('OCI_RULE_DESCRIPTION') ?? 'azion-origin-shield',
    };
  }

  if (!PROVIDERS.some((p) => config[p])) {
    throw new Error('Nenhum provedor configurado: defina as variáveis AWS_*, AZURE_*, GCP_* e/ou OCI_*');
  }
  return config;
}
