// Cliente da API Core Services da OCI (Networking) para regras de Network Security Groups.
//
// Autenticação: HTTP Signature (draft-cavage) com a API key RSA do usuário.
// https://docs.oracle.com/iaas/Content/API/Concepts/signingrequests.htm
// Assinamos "x-date" em vez de "date" porque Date é header proibido no fetch; a OCI aceita os dois.
import { HttpError, type FetchLike } from './http.ts';
import { normalizeCidr } from './ip.ts';
import { bytesToBase64, importRsaPrivateKey, rsaSign, sha256Base64 } from './rsa.ts';
import type { ExistingRule, Grant } from './plan/ruleGroups.ts';

const API_VERSION = '20160918';
/** A API aceita no máximo 25 regras por chamada de add/remove. */
const CHUNK = 25;
const PROTOCOLS: Record<string, string> = { tcp: '6', udp: '17' };
const PROTOCOL_NAMES: Record<string, string> = { '6': 'tcp', '17': 'udp', '1': 'icmp', '58': 'icmpv6', all: 'all' };

export type OciCredentials = { tenancyOcid: string; userOcid: string; fingerprint: string; privateKey: string };
export type NsgInfo = { groupId: string; groupName: string; vcnId: string };

const chunk = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Headers assinados de uma requisição OCI (exportado para testes). */
export async function signOciRequest(
  req: { method: string; url: string; body?: string },
  creds: OciCredentials,
  key: CryptoKey,
  now = new Date(),
): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const method = req.method.toLowerCase();
  const headers: Record<string, string> = { 'x-date': now.toUTCString(), host: url.host };
  const names = ['(request-target)', 'x-date', 'host'];
  if (method === 'post' || method === 'put' || method === 'patch') {
    const body = req.body ?? '';
    headers['x-content-sha256'] = await sha256Base64(body);
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(new TextEncoder().encode(body).length);
    names.push('x-content-sha256', 'content-type', 'content-length');
  }
  const signingString = names
    .map((n) => (n === '(request-target)' ? `(request-target): ${method} ${url.pathname}${url.search}` : `${n}: ${headers[n]}`))
    .join('\n');
  const signature = bytesToBase64(await rsaSign(key, signingString));
  headers.authorization =
    `Signature version="1",keyId="${creds.tenancyOcid}/${creds.userOcid}/${creds.fingerprint}",` +
    `algorithm="rsa-sha256",headers="${names.join(' ')}",signature="${signature}"`;
  // host e content-length são definidos pelo próprio fetch com os mesmos valores.
  delete headers.host;
  delete headers['content-length'];
  return headers;
}

export function createOciClient(opts: { region: string; credentials: OciCredentials; fetchImpl: FetchLike; endpoint?: string }) {
  const base = `${opts.endpoint ?? `https://iaas.${opts.region}.oraclecloud.com`}/${API_VERSION}`;
  let key: Promise<CryptoKey> | null = null;

  async function call(method: string, path: string, body?: unknown) {
    key ??= importRsaPrivateKey(opts.credentials.privateKey);
    const url = `${base}${path}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const headers = await signOciRequest({ method, url, body: payload }, opts.credentials, await key);
    const res = await opts.fetchImpl(url, { method, headers, body: payload });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const what = `${method} ${path.replace(/ocid1\.[^/?]+/g, (o) => `…${o.slice(-8)}`)}`;
      throw new HttpError('oci', res.status, `${what} → ${res.status} ${data?.code ?? ''}: ${data?.message ?? text.slice(0, 200)}`, data?.code ?? '');
    }
    return { data, nextPage: res.headers.get('opc-next-page') };
  }

  return {
    async getNsg(nsgId: string): Promise<NsgInfo> {
      const { data } = await call('GET', `/networkSecurityGroups/${encodeURIComponent(nsgId)}`);
      return { groupId: data.id, groupName: data.displayName ?? '', vcnId: data.vcnId ?? '' };
    },

    /** Todas as regras do NSG (entrada e saída: ambas contam na cota da OCI). */
    async listRules(nsgId: string): Promise<ExistingRule[]> {
      const rules: ExistingRule[] = [];
      let page: string | null = null;
      do {
        const q = new URLSearchParams({ limit: '1000', ...(page ? { page } : {}) });
        const { data, nextPage } = await call('GET', `/networkSecurityGroups/${encodeURIComponent(nsgId)}/securityRules?${q}`);
        for (const r of data ?? []) {
          const range = (r.tcpOptions ?? r.udpOptions)?.destinationPortRange;
          const cidr = r.direction === 'INGRESS' && r.sourceType === 'CIDR_BLOCK' ? normalizeCidr(String(r.source)) : null;
          rules.push({
            ruleId: r.id,
            groupId: nsgId,
            isEgress: r.direction === 'EGRESS',
            protocol: PROTOCOL_NAMES[r.protocol] ?? String(r.protocol),
            // Sem tcpOptions/udpOptions a regra vale para todas as portas.
            fromPort: range?.min ?? 0,
            toPort: range?.max ?? 65535,
            ...(cidr ?? {}),
            description: r.description ?? '',
          });
        }
        page = nextPage;
      } while (page);
      return rules;
    },

    async addRules(nsgId: string, protocol: string, description: string, grants: Grant[]) {
      const options = protocol === 'udp' ? 'udpOptions' : 'tcpOptions';
      for (const part of chunk(grants, CHUNK)) {
        await call('POST', `/networkSecurityGroups/${encodeURIComponent(nsgId)}/actions/addSecurityRules`, {
          securityRules: part.map((g) => ({
            direction: 'INGRESS',
            protocol: PROTOCOLS[protocol],
            source: g.cidr,
            sourceType: 'CIDR_BLOCK',
            isStateless: false,
            description,
            [options]: { destinationPortRange: { min: g.port.from, max: g.port.to } },
          })),
        });
      }
    },

    async removeRules(nsgId: string, ruleIds: string[]) {
      for (const part of chunk(ruleIds, CHUNK)) {
        await call('POST', `/networkSecurityGroups/${encodeURIComponent(nsgId)}/actions/removeSecurityRules`, { securityRuleIds: part });
      }
    },
  };
}
