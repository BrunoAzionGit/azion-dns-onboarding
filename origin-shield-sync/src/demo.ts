// Nuvem simulada (Azion, EC2, Azure ARM, GCP Compute e OCI em memória) para o modo demo do servidor
// local e para os testes. GCP e OCI verificam de verdade a assinatura (JWT RS256 e HTTP Signature)
// com a chave pública do par gerado em createDemo().
// Nunca é importada pela Function: só por scripts/dev-server.ts e test/.
import { bytesToBase64, sha256Base64 } from './rsa.ts';

type Rule = { id: string; groupId: string; cidr: string; v6: boolean; from: number; to: number; desc: string };
type OciRule = {
  id: string;
  nsg: string;
  direction: 'INGRESS' | 'EGRESS';
  protocol: string;
  source?: string;
  sourceType?: string;
  destination?: string;
  tcpOptions?: { destinationPortRange: { min: number; max: number } };
  description?: string;
};

export const GCP_PROJECT = 'demo-project';
export const OCI_REGION = 'sa-saopaulo-1';
export const OCI_NSGS = ['a', 'b', 'c'].map((x) => `ocid1.networksecuritygroup.oc1.${OCI_REGION}.demo${x.repeat(8)}`);
const OCI_KEY_ID = 'ocid1.tenancy.oc1..demo/ocid1.user.oc1..demo/aa:bb:cc';
/** Cota de regras por NSG simulada. */
export const OCI_LIMIT = 120;

const dec = new TextDecoder();
const fromB64Url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const verify = (key: CryptoKey, sig: Uint8Array, data: string) =>
  crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(data));

export function fakeCloud(networkList: string[], publicKey?: CryptoKey) {
  const state = {
    list: networkList,
    rules: [] as Rule[],
    nsgRules: new Map<string, { properties: Record<string, unknown> }>(),
    gcpRules: new Map<string, Record<string, unknown>>(),
    ociRules: [] as OciRule[],
    calls: [] as string[],
    seq: 0,
  };
  const ociError = (status: number, code: string, message: string) => Response.json({ code, message }, { status });
  const xml = (body: string, status = 200) => new Response(`<?xml version="1.0"?>${body}`, { status });

  const fetchImpl = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input);
    const method = init.method ?? 'GET';

    if (url.host === 'api.azionapi.net') {
      state.calls.push(`azion ${url.pathname}`);
      if (new Headers(init.headers).get('Authorization') !== 'Token azion-token') return new Response('{}', { status: 401 });
      return Response.json({ results: { id: 187, name: 'Azion Origin Shield', items_values: state.list } });
    }

    if (url.host === 'ec2.sa-east-1.amazonaws.com') {
      const headers = new Headers(init.headers);
      if (!headers.get('Authorization')?.startsWith('AWS4-HMAC-SHA256 Credential=AKIA/')) return xml('<Response/>', 403);
      const p = new URLSearchParams(String(init.body));
      const action = p.get('Action')!;
      state.calls.push(`ec2 ${action}`);
      if (action === 'DescribeSecurityGroups') {
        const ids = [...p].filter(([k]) => k.startsWith('GroupId.')).map(([, v]) => v);
        const unknown = ids.find((id) => !id.startsWith('sg-0'));
        if (unknown) return xml(`<Response><Errors><Error><Code>InvalidGroup.NotFound</Code><Message>The security group '${unknown}' does not exist</Message></Error></Errors></Response>`, 400);
        return xml(`<R><securityGroupInfo>${ids.map((id) => `<item><groupId>${id}</groupId><groupName>n-${id}</groupName><vpcId>vpc-1</vpcId><ipPermissions><item><x/></item></ipPermissions></item>`).join('')}</securityGroupInfo></R>`);
      }
      if (action === 'DescribeSecurityGroupRules') {
        const ids = new Set([...p].filter(([k]) => k.startsWith('Filter.1.Value.')).map(([, v]) => v));
        const rows = state.rules.filter((r) => ids.has(r.groupId));
        return xml(`<R><securityGroupRuleSet>${rows.map((r) => `<item><securityGroupRuleId>${r.id}</securityGroupRuleId><groupId>${r.groupId}</groupId><isEgress>false</isEgress><ipProtocol>tcp</ipProtocol><fromPort>${r.from}</fromPort><toPort>${r.to}</toPort>${r.v6 ? `<cidrIpv6>${r.cidr}</cidrIpv6>` : `<cidrIpv4>${r.cidr}</cidrIpv4>`}<description>${r.desc}</description><tags/></item>`).join('')}</securityGroupRuleSet></R>`);
      }
      if (action === 'AuthorizeSecurityGroupIngress') {
        const groupId = p.get('GroupId')!;
        for (let i = 1; p.has(`IpPermissions.${i}.IpProtocol`); i++) {
          const from = Number(p.get(`IpPermissions.${i}.FromPort`));
          const to = Number(p.get(`IpPermissions.${i}.ToPort`));
          for (const [kind, field, v6] of [['IpRanges', 'CidrIp', false], ['Ipv6Ranges', 'CidrIpv6', true]] as const) {
            for (let j = 1; p.has(`IpPermissions.${i}.${kind}.${j}.${field}`); j++) {
              const cidr = p.get(`IpPermissions.${i}.${kind}.${j}.${field}`)!;
              if (state.rules.some((r) => r.groupId === groupId && r.cidr === cidr && r.from === from)) {
                return xml('<Response><Errors><Error><Code>InvalidPermission.Duplicate</Code><Message>dup</Message></Error></Errors></Response>', 400);
              }
              state.rules.push({ id: `sgr-${++state.seq}`, groupId, cidr, v6, from, to, desc: p.get(`IpPermissions.${i}.${kind}.${j}.Description`)! });
            }
          }
        }
        return xml('<R><return>true</return></R>');
      }
      if (action === 'RevokeSecurityGroupIngress') {
        const ids = new Set([...p].filter(([k]) => k.startsWith('SecurityGroupRuleId.')).map(([, v]) => v));
        state.rules = state.rules.filter((r) => !ids.has(r.id));
        return xml('<R><return>true</return></R>');
      }
    }

    if (url.host === 'login.microsoftonline.com') {
      state.calls.push('azure token');
      const body = new URLSearchParams(String(init.body));
      if (body.get('client_secret') !== 'az-secret') return Response.json({ error: 'invalid_client' }, { status: 401 });
      return Response.json({ access_token: 'arm-token' });
    }

    if (url.host === 'management.azure.com') {
      state.calls.push(`azure ${method} ${url.pathname.split('/').slice(-1)[0]}`);
      if (url.pathname.endsWith('/networkSecurityGroups/nsg-web')) return Response.json({ name: 'nsg-web' });
      const name = decodeURIComponent(url.pathname.split('/securityRules/')[1]);
      if (method === 'GET') {
        const r = state.nsgRules.get(name);
        return r ? Response.json(r) : Response.json({ error: { code: 'NotFound' } }, { status: 404 });
      }
      const body = JSON.parse(String(init.body));
      const isV6 = (body.properties.sourceAddressPrefixes as string[]).some((p) => p.includes(':'));
      const isV4 = (body.properties.sourceAddressPrefixes as string[]).some((p) => !p.includes(':'));
      if (isV4 && isV6) return Response.json({ error: { code: 'SecurityRuleInvalidAddressPrefix', message: 'mixed' } }, { status: 400 });
      state.nsgRules.set(name, { properties: { ...body.properties, provisioningState: 'Updating' } });
      return Response.json({ properties: { ...body.properties, provisioningState: 'Updating' } }, { status: 201 });
    }

    if (url.host === 'oauth2.googleapis.com') {
      state.calls.push('gcp token');
      const assertion = new URLSearchParams(String(init.body)).get('assertion') ?? '';
      const [h, c, sig] = assertion.split('.');
      const claims = JSON.parse(dec.decode(fromB64Url(c ?? '')));
      const valid = publicKey && sig && (await verify(publicKey, fromB64Url(sig), `${h}.${c}`));
      if (!valid || claims.iss !== 'sync@demo-project.iam.gserviceaccount.com' || !String(claims.scope).includes('compute')) {
        return Response.json({ error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }, { status: 400 });
      }
      return Response.json({ access_token: 'gcp-token', expires_in: 3599 });
    }

    if (url.host === 'compute.googleapis.com') {
      if (new Headers(init.headers).get('Authorization') !== 'Bearer gcp-token') return Response.json({ error: { status: 'UNAUTHENTICATED' } }, { status: 401 });
      const m = url.pathname.match(/^\/compute\/v1\/projects\/([^/]+)\/global\/firewalls(?:\/([^/]+))?$/);
      if (!m || m[1] !== GCP_PROJECT) return Response.json({ error: { status: 'NOT_FOUND', message: url.pathname } }, { status: 404 });
      const name = m[2] ? decodeURIComponent(m[2]) : undefined;
      state.calls.push(`gcp ${method} ${name ?? ''}`.trim());
      const op = Response.json({ kind: 'compute#operation', status: 'RUNNING' });
      const mixed = (ranges: string[]) => ranges.some((r) => r.includes(':')) && ranges.some((r) => !r.includes(':'));
      if (method === 'GET') {
        const r = name ? state.gcpRules.get(name) : undefined;
        return r ? Response.json(r) : Response.json({ error: { status: 'NOT_FOUND', message: `firewall ${name} not found` } }, { status: 404 });
      }
      const body = JSON.parse(String(init.body));
      if (body.sourceRanges && mixed(body.sourceRanges)) {
        return Response.json({ error: { status: 'INVALID_ARGUMENT', message: 'IPv4 e IPv6 na mesma regra' } }, { status: 400 });
      }
      if (method === 'POST') {
        state.gcpRules.set(body.name, { ...body, direction: body.direction ?? 'INGRESS' });
        return op;
      }
      if (method === 'PATCH' && name && state.gcpRules.has(name)) {
        state.gcpRules.set(name, { ...state.gcpRules.get(name), ...body });
        return op;
      }
    }

    if (url.host === `iaas.${OCI_REGION}.oraclecloud.com`) {
      const h = new Headers(init.headers);
      const auth = h.get('authorization') ?? '';
      const parts = Object.fromEntries([...auth.matchAll(/(\w+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
      const body = init.body === undefined ? '' : String(init.body);
      const signing = (parts.headers ?? '').split(' ').map((n) => {
        if (n === '(request-target)') return `(request-target): ${method.toLowerCase()} ${url.pathname}${url.search}`;
        if (n === 'host') return `host: ${url.host}`;
        if (n === 'content-length') return `content-length: ${new TextEncoder().encode(body).length}`;
        return `${n}: ${h.get(n)}`;
      }).join('\n');
      const valid =
        publicKey && parts.keyId === OCI_KEY_ID && /x-date/.test(parts.headers ?? '') &&
        (method === 'GET' || h.get('x-content-sha256') === (await sha256Base64(body))) &&
        (await verify(publicKey, fromB64Url(parts.signature ?? ''), signing));
      if (!valid) return ociError(401, 'NotAuthenticated', 'The required information to complete authentication was not provided or was incorrect.');

      const m = url.pathname.match(/^\/20160918\/networkSecurityGroups\/([^/]+)(\/securityRules|\/actions\/(addSecurityRules|removeSecurityRules))?$/);
      const nsg = m ? decodeURIComponent(m[1]) : '';
      if (!m || !OCI_NSGS.includes(nsg)) return ociError(404, 'NotAuthorizedOrNotFound', 'Authorization failed or requested resource not found.');
      state.calls.push(`oci ${method} ${m[3] ?? (m[2] ? 'securityRules' : 'nsg')}`);
      if (!m[2]) return Response.json({ id: nsg, displayName: `nsg-${nsg.slice(-1)}`, vcnId: 'ocid1.vcn.oc1..demo', lifecycleState: 'AVAILABLE' });
      if (m[2] === '/securityRules') {
        // Pagina de 50 em 50 para exercitar opc-next-page.
        const all = state.ociRules.filter((r) => r.nsg === nsg);
        const start = Number(url.searchParams.get('page') ?? 0);
        const page = all.slice(start, start + 50).map(({ nsg: _n, ...r }) => r);
        const headers = start + 50 < all.length ? { 'opc-next-page': String(start + 50) } : undefined;
        return Response.json(page, { headers });
      }
      const payload = JSON.parse(body);
      if (m[3] === 'addSecurityRules') {
        const add = payload.securityRules as Omit<OciRule, 'id' | 'nsg'>[];
        if (add.length > 25) return ociError(400, 'InvalidParameter', 'Max 25 rules per request');
        if (state.ociRules.filter((r) => r.nsg === nsg).length + add.length > OCI_LIMIT) {
          return ociError(400, 'LimitExceeded', `NSG has reached the maximum of ${OCI_LIMIT} security rules`);
        }
        const created = add.map((r) => ({ ...r, id: `${(++state.seq).toString(16).padStart(6, '0')}`, nsg }));
        state.ociRules.push(...created);
        return Response.json({ securityRules: created.map(({ nsg: _n, ...r }) => r) });
      }
      const ids = new Set(payload.securityRuleIds as string[]);
      state.ociRules = state.ociRules.filter((r) => !(r.nsg === nsg && ids.has(r.id)));
      return new Response(null, { status: 204 });
    }

    throw new Error(`fetch inesperado: ${method} ${input}`);
  };
  return { state, fetchImpl };
}

async function generateKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${bytesToBase64(pkcs8).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  return { publicKey: pair.publicKey, privatePem: pem };
}

/** Monta a nuvem simulada e as variáveis que ela aceita (as 4 nuvens configuradas). */
export async function createDemo(networkList: string[]) {
  const { publicKey, privatePem } = await generateKeys();
  const cloud = fakeCloud(networkList, publicKey);
  // Regras que não são da sincronização: ocupam cota e não podem ser tocadas.
  cloud.state.rules.push({ id: 'sgr-ssh', groupId: 'sg-0aaaaaaaa', cidr: '203.0.113.0/24', v6: false, from: 22, to: 22, desc: 'ssh do escritório' });
  cloud.state.ociRules.push({ id: 'egress-all', nsg: OCI_NSGS[0], direction: 'EGRESS', protocol: 'all', destination: '0.0.0.0/0', description: 'saída liberada' });
  const [tenancy, user, fingerprint] = OCI_KEY_ID.split('/');
  const env: Record<string, string> = {
    ...DEMO_ENV,
    GCP_SERVICE_ACCOUNT_JSON: JSON.stringify({
      type: 'service_account',
      project_id: GCP_PROJECT,
      client_email: 'sync@demo-project.iam.gserviceaccount.com',
      private_key: privatePem,
      token_uri: 'https://oauth2.googleapis.com/token',
    }),
    GCP_PORTS: '443',
    OCI_TENANCY_OCID: tenancy,
    OCI_USER_OCID: user,
    OCI_FINGERPRINT: fingerprint,
    OCI_PRIVATE_KEY: privatePem,
    OCI_REGION,
    OCI_NSG_IDS: OCI_NSGS.join(','),
    OCI_PORTS: '443',
  };
  return { cloud, env };
}

/** Variáveis de ambiente que a nuvem simulada aceita. */
export const DEMO_ENV: Record<string, string> = {
  AZION_TOKEN: 'azion-token',
  SYNC_TOKEN: 'demo',
  AWS_ACCESS_KEY_ID: 'AKIA',
  AWS_SECRET_ACCESS_KEY: 'secret',
  AWS_REGION: 'sa-east-1',
  AWS_SECURITY_GROUP_IDS: 'sg-0aaaaaaaa,sg-0bbbbbbbb,sg-0cccccccc',
  AWS_PORTS: '443',
  AZURE_TENANT_ID: 'tenant',
  AZURE_CLIENT_ID: 'client',
  AZURE_CLIENT_SECRET: 'az-secret',
  AZURE_SUBSCRIPTION_ID: 'sub',
  AZURE_RESOURCE_GROUP: 'rg',
  AZURE_NSG_NAME: 'nsg-web',
};

export const demoIps = (n: number, offset = 0) =>
  Array.from({ length: n }, (_, i) => `100.${Math.floor((i + offset) / 256)}.${(i + offset) % 256}.0/24`);
