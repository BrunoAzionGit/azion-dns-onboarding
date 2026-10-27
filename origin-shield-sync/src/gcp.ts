// Atualiza firewall rules de VPC no Google Cloud (Compute Engine API v1).
//
// Autenticação: a chave JSON da service account assina um JWT RS256 que é trocado por um access token
// (OAuth 2.0 JWT bearer). Regras existentes só têm sourceRanges trocado (PATCH faz merge); rede, portas,
// prioridade e target tags só são usadas ao criar a regra.
import { HttpError, type FetchLike } from './http.ts';
import { portLabel, type PortRange } from './ip.ts';
import { base64Url, importRsaPrivateKey, rsaSign } from './rsa.ts';
import { diffPrefixes, type PrefixRuleSummary, type PrefixTarget } from './plan/prefixRules.ts';

const COMPUTE = 'https://compute.googleapis.com/compute/v1';
const SCOPE = 'https://www.googleapis.com/auth/compute';
const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';

export type ServiceAccount = { client_email: string; private_key: string; project_id?: string; token_uri?: string };

export function parseServiceAccount(raw: string): ServiceAccount {
  let sa: ServiceAccount;
  try {
    sa = JSON.parse(raw);
  } catch {
    throw new Error('GCP_SERVICE_ACCOUNT_JSON não é um JSON válido');
  }
  if (!sa.client_email || !sa.private_key) throw new Error('GCP_SERVICE_ACCOUNT_JSON sem client_email ou private_key');
  return sa;
}

export async function getGcpToken(opts: { serviceAccount: ServiceAccount; fetchImpl: FetchLike; now?: Date }): Promise<string> {
  const { serviceAccount: sa } = opts;
  // O token_uri da chave é ignorado: a chave pode vir do navegador, e a Function não deve mandar o JWT
  // para um host escolhido por quem chama.
  const tokenUri = GOOGLE_TOKEN_URI;
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const unsigned =
    `${base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.` +
    base64Url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat, exp: iat + 3600 }));
  const signature = await rsaSign(await importRsaPrivateKey(sa.private_key), unsigned);

  const res = await opts.fetchImpl(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${base64Url(signature)}`,
    }).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new HttpError('gcp', res.status, `Token GCP → ${res.status}: ${data.error ?? ''} ${data.error_description ?? ''}`.trim(), data.error ?? '');
  }
  return data.access_token;
}

export type GcpRuleDefaults = {
  network: string;
  ports: PortRange[];
  protocol: string;
  targetTags: string[];
  description: string;
};

export type GcpRulePlan = PrefixRuleSummary & { create?: Record<string, unknown>; patch?: { sourceRanges: string[] } };

/** Plano puro de uma firewall rule a partir do estado atual (null = não existe). */
export function planGcpRule(
  existing: { sourceRanges?: string[]; direction?: string } | null,
  target: PrefixTarget,
  defaults: GcpRuleDefaults & { project: string },
): GcpRulePlan {
  const before = existing?.sourceRanges ?? [];
  const { added, removed } = diffPrefixes(before, target.prefixes);
  const base = { name: target.name, total: target.prefixes.length, added, removed };
  if (existing) {
    if (existing.direction && existing.direction !== 'INGRESS') {
      throw new Error(`Firewall rule ${target.name} existe mas não é INGRESS`);
    }
    return added.length || removed.length
      ? { ...base, action: 'update', patch: { sourceRanges: target.prefixes } }
      : { ...base, action: 'noop' };
  }
  const network = defaults.network.includes('/') ? defaults.network : `projects/${defaults.project}/global/networks/${defaults.network}`;
  return {
    ...base,
    action: 'create',
    create: {
      name: target.name,
      description: defaults.description,
      network,
      direction: 'INGRESS',
      priority: target.priority,
      sourceRanges: target.prefixes,
      allowed: [{ IPProtocol: defaults.protocol, ports: defaults.ports.map(portLabel) }],
      ...(defaults.targetTags.length ? { targetTags: defaults.targetTags } : {}),
    },
  };
}

export function createGcpFirewallClient(opts: { token: string; project: string; fetchImpl: FetchLike }) {
  const base = `${COMPUTE}/projects/${encodeURIComponent(opts.project)}/global/firewalls`;
  const headers = { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' };

  async function request(method: string, url: string, body?: unknown) {
    const res = await opts.fetchImpl(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }
  const fail = (what: string, res: Response, data: { error?: { status?: string; message?: string } }) =>
    new HttpError('gcp', res.status, `${what} → ${res.status} ${data.error?.status ?? ''}: ${data.error?.message ?? ''}`, data.error?.status ?? '');

  return {
    async getRule(name: string) {
      const { res, data } = await request('GET', `${base}/${encodeURIComponent(name)}`);
      if (res.status === 404) return null;
      if (!res.ok) throw fail(`GET firewall ${name}`, res, data);
      return data;
    },
    /** Insert e patch são assíncronos: devolvem uma Operation, cujo status vai para o relatório. */
    async insertRule(body: Record<string, unknown>) {
      const { res, data } = await request('POST', base, body);
      if (!res.ok) throw fail(`POST firewall ${body.name}`, res, data);
      return { status: String(data.status ?? '') };
    },
    async patchRule(name: string, body: unknown) {
      const { res, data } = await request('PATCH', `${base}/${encodeURIComponent(name)}`, body);
      if (!res.ok) throw fail(`PATCH firewall ${name}`, res, data);
      return { status: String(data.status ?? '') };
    },
  };
}
