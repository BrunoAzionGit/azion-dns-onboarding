// Atualiza a(s) regra(s) de um Network Security Group da Azure via Azure Resource Manager.
//
// A divisão IPv4/IPv6 em regras fica em plan/prefixRules.ts (AZURE_IPV6_MODE). Regras existentes só têm
// sourceAddressPrefixes trocado; portas, prioridade e ação só são usadas ao criar a regra.
import { HttpError, type FetchLike } from './http.ts';
import { portLabel, type PortRange } from './ip.ts';
import { diffPrefixes, type PrefixRuleSummary, type PrefixTarget } from './plan/prefixRules.ts';

const ARM = 'https://management.azure.com';
const API_VERSION = '2024-05-01';
/** Limite da Azure de prefixos de origem por regra. */
export const MAX_PREFIXES_PER_RULE = 4000;

export type AzureRulePlan = PrefixRuleSummary & { body: { properties: Record<string, unknown> } };

/** Plano puro de uma regra a partir do estado atual (null = não existe). */
export function planAzureRule(
  existing: { properties?: Record<string, unknown> } | null,
  target: PrefixTarget,
  defaults: { ports: PortRange[]; description: string },
): AzureRulePlan {
  const current = existing?.properties ?? null;
  const before = current
    ? ((current.sourceAddressPrefixes as string[] | undefined)?.length
        ? (current.sourceAddressPrefixes as string[])
        : current.sourceAddressPrefix ? [String(current.sourceAddressPrefix)] : [])
    : [];
  const { added, removed } = diffPrefixes(before, target.prefixes);

  let properties: Record<string, unknown>;
  if (current) {
    // Copia a regra como está, removendo campos somente-leitura e o prefixo único.
    const { provisioningState: _p, sourceAddressPrefix: _s, ...rest } = current;
    properties = { ...rest, sourceAddressPrefixes: target.prefixes };
  } else {
    const ports = defaults.ports.map(portLabel);
    properties = {
      description: defaults.description,
      protocol: 'Tcp',
      sourcePortRange: '*',
      ...(ports.length === 1 ? { destinationPortRange: ports[0] } : { destinationPortRanges: ports }),
      sourceAddressPrefixes: target.prefixes,
      destinationAddressPrefix: '*',
      access: 'Allow',
      priority: target.priority,
      direction: 'Inbound',
    };
  }
  const action = !current ? 'create' : added.length || removed.length || current.sourceAddressPrefix ? 'update' : 'noop';
  return { name: target.name, action, added, removed, total: target.prefixes.length, body: { properties } };
}

export async function getAzureToken(opts: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  fetchImpl: FetchLike;
}): Promise<string> {
  const res = await opts.fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(opts.tenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      scope: `${ARM}/.default`,
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new HttpError('azure', res.status, `Token Azure AD → ${res.status}: ${data.error ?? ''} ${(data.error_description ?? '').split('\n')[0]}`, data.error ?? '');
  }
  return data.access_token;
}

export function createNsgClient(opts: {
  token: string;
  subscriptionId: string;
  resourceGroup: string;
  nsgName: string;
  fetchImpl: FetchLike;
}) {
  const base =
    `${ARM}/subscriptions/${encodeURIComponent(opts.subscriptionId)}` +
    `/resourceGroups/${encodeURIComponent(opts.resourceGroup)}` +
    `/providers/Microsoft.Network/networkSecurityGroups/${encodeURIComponent(opts.nsgName)}`;
  const headers = { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' };

  async function request(method: string, path: string, body?: unknown) {
    const res = await opts.fetchImpl(`${base}${path}?api-version=${API_VERSION}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }
  const fail = (what: string, res: Response, data: { error?: { code?: string; message?: string } }) =>
    new HttpError('azure', res.status, `${what} → ${res.status} ${data.error?.code ?? ''}: ${data.error?.message ?? ''}`, data.error?.code ?? '');

  return {
    /** Garante que o NSG existe e que a credencial enxerga o recurso. */
    async getNsg() {
      const { res, data } = await request('GET', '');
      if (!res.ok) throw fail(`GET NSG ${opts.nsgName}`, res, data);
      return data;
    },
    async getRule(name: string) {
      const { res, data } = await request('GET', `/securityRules/${encodeURIComponent(name)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw fail(`GET regra ${name}`, res, data);
      return data;
    },
    async putRule(name: string, body: unknown) {
      const { res, data } = await request('PUT', `/securityRules/${encodeURIComponent(name)}`, body);
      if (!res.ok) throw fail(`PUT regra ${name}`, res, data);
      return { status: res.status, provisioningState: data.properties?.provisioningState ?? '' };
    },
  };
}
