// Fluxo completo pelo handler HTTP com um fetch falso que guarda estado de Azion, EC2 e Azure.
import { beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../src/handler.ts';
import { createDemo, demoIps as ips, OCI_NSGS } from '../src/demo.ts';

describe('handler + sync (APIs simuladas)', () => {
  let cloud: Awaited<ReturnType<typeof createDemo>>['cloud'];
  let ENV: Record<string, string>;
  const call = (method: string, path: string, env = ENV, token = ENV.SYNC_TOKEN) =>
    handleRequest(new Request(`https://fn.example${path}`, { method, headers: { Authorization: `Bearer ${token}` } }), {
      getEnv: (k) => env[k],
      fetchImpl: cloud.fetchImpl,
    });

  beforeEach(async () => {
    // Inclui uma regra SSH na AWS e uma de saída na OCI que não são nossas e não podem ser tocadas.
    ({ cloud, env: ENV } = await createDemo([...ips(120), '2804:abcd::/32']));
  });

  it('/health não exige token nem chama provedores', async () => {
    const res = await handleRequest(new Request('https://fn.example/health'), { getEnv: () => undefined, fetchImpl: cloud.fetchImpl });
    expect(res.status).toBe(200);
    expect(cloud.state.calls).toEqual([]);
  });

  it('recusa token errado', async () => {
    expect((await call('POST', '/sync', ENV, 'errado')).status).toBe(401);
    expect(cloud.state.calls).toEqual([]);
  });

  it('/plan não altera nada', async () => {
    const res = await call('GET', '/plan');
    const report = await res.json();
    expect(res.status).toBe(200);
    expect(report.dryRun).toBe(true);
    expect(report.azion).toMatchObject({ networkListId: 187, ipv4: 120, ipv6: 1 });
    expect(report.aws.groups.map((g: { add: string[] }) => g.add.length)).toEqual([51, 50, 20]); // 50 IPv4 + 1 IPv6 no primeiro
    expect(cloud.state.calls.some((c) => /Authorize|Revoke|PUT/.test(c))).toBe(false);
    expect(cloud.state.rules).toHaveLength(1);
  });

  it('/sync aplica, é idempotente e acompanha mudanças da lista', async () => {
    let report = await (await call('POST', '/sync')).json();
    expect(report.ok).toBe(true);
    expect(report.aws.status).toBe('ok');
    const managed = () => cloud.state.rules.filter((r) => r.desc === 'azion-origin-shield');
    expect(managed()).toHaveLength(121);
    expect(cloud.state.rules.find((r) => r.id === 'sgr-ssh')).toBeTruthy();
    // SG A tem 1 regra não gerenciada: capacidade IPv4 = min(50, 59) = 50
    expect(managed().filter((r) => r.groupId === 'sg-0aaaaaaaa' && !r.v6)).toHaveLength(50);
    expect(cloud.state.nsgRules.get('allow-azion-origin-shield')?.properties.sourceAddressPrefixes).toHaveLength(120);
    expect(cloud.state.nsgRules.get('allow-azion-origin-shield-ipv6')?.properties).toMatchObject({ sourceAddressPrefixes: ['2804:abcd::/32'], priority: 201 });

    // Segunda execução: nada a fazer.
    report = await (await call('POST', '/sync')).json();
    expect(report.aws.status).toBe('noop');
    expect(report.azure.status).toBe('noop');

    // A Azion troca 5 IPs: só esses 5 saem e 5 novos entram, nos mesmos SGs (sticky).
    const before = new Map(managed().map((r) => [r.cidr, r.groupId]));
    cloud.state.list = [...ips(115), ...ips(5, 200), '2804:abcd::/32'];
    report = await (await call('POST', '/sync')).json();
    expect(report.aws.changes).toBe(10);
    expect(managed()).toHaveLength(121);
    for (const r of managed()) if (before.has(r.cidr)) expect(r.groupId).toBe(before.get(r.cidr));
    expect(report.azure.rules[0]).toMatchObject({ action: 'update', added: ips(5, 200) });
  });

  it('erro em um provedor não impede o outro', async () => {
    const res = await call('POST', '/sync', { ...ENV, AWS_SECURITY_GROUP_IDS: 'sg-0aaaaaaaa,sg-9ffffffff' });
    const report = await res.json();
    expect(res.status).toBe(502);
    expect(report.aws).toMatchObject({ status: 'error' });
    expect(report.aws.error).toMatch(/InvalidGroup.NotFound/);
    expect(report.azure.status).toBe('ok');
  });

  it('aborta tudo se a Network List vier vazia', async () => {
    cloud.state.list = [];
    const res = await call('POST', '/sync');
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/MIN_EXPECTED_CIDRS/);
    expect(cloud.state.calls.filter((c) => !c.startsWith('azion'))).toEqual([]);
  });
});

describe('Function (entrada da Azion)', () => {
  it('exporta fetch como async function (exigência do runtime da Azion)', async () => {
    const { default: fn } = await import('../src/function.ts');
    expect(fn.fetch.constructor.name).toBe('AsyncFunction');
  });

  it('lê a config dos args da instância antes das variáveis de ambiente', async () => {
    const { default: fn } = await import('../src/function.ts');
    const env = { SYNC_TOKEN: 'do-env', AZION_TOKEN: 'x' };
    const args = { SYNC_TOKEN: 'dos-args', AWS_SECURITY_GROUP_IDS: ['sg-0aaaaaaaa'], AWS_PORTS: [80, 443] };
    const req = (token: string) => new Request('https://fn.example/plan', { headers: { Authorization: `Bearer ${token}` } });
    // Token do env é recusado porque o dos args tem precedência; com o dos args passa da auth e cai na config incompleta.
    expect((await fn.fetch(req('do-env'), env, { args })).status).toBe(401);
    const res = await fn.fetch(req('dos-args'), env, { args });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/AWS parcialmente configurado/);
  });
});

describe('GCP e OCI (APIs simuladas)', () => {
  let demo: Awaited<ReturnType<typeof createDemo>>;
  const sync = async (path = '/sync', env = demo.env) => {
    const res = await handleRequest(new Request(`https://fn.example${path}`, { method: 'POST', headers: { Authorization: `Bearer ${env.SYNC_TOKEN}` } }), {
      getEnv: (k) => env[k],
      fetchImpl: demo.cloud.fetchImpl,
    });
    return { status: res.status, report: await res.json() };
  };
  const managedOci = () => demo.cloud.state.ociRules.filter((r) => r.description === 'azion-origin-shield');

  beforeEach(async () => {
    demo = await createDemo([...ips(120), '2804:abcd::/32']);
  });

  it('cria as firewall rules do GCP separando IPv4 e IPv6, e depois só faz PATCH do que mudou', async () => {
    let { report } = await sync('/sync?only=gcp');
    expect(report.gcp).toMatchObject({ status: 'ok', project: 'demo-project' });
    expect(report.aws.status).toBe('skipped');
    const v4 = demo.cloud.state.gcpRules.get('allow-azion-origin-shield')!;
    expect(v4).toMatchObject({ direction: 'INGRESS', priority: 1000, network: 'projects/demo-project/global/networks/default', allowed: [{ IPProtocol: 'tcp', ports: ['443'] }] });
    expect(v4.sourceRanges).toHaveLength(120);
    expect(demo.cloud.state.gcpRules.get('allow-azion-origin-shield-ipv6')).toMatchObject({ sourceRanges: ['2804:abcd::/32'], priority: 1001 });

    ({ report } = await sync('/sync?only=gcp'));
    expect(report.gcp.status).toBe('noop');

    demo.cloud.state.list = [...ips(118), ...ips(2, 300), '2804:abcd::/32'];
    ({ report } = await sync('/sync?only=gcp'));
    expect(report.gcp.rules[0]).toMatchObject({ action: 'update', added: ips(2, 300), removed: ips(2, 118), provisioningState: 'RUNNING' });
    expect(demo.cloud.state.calls.filter((c) => c.startsWith('gcp PATCH'))).toEqual(['gcp PATCH allow-azion-origin-shield']);
  });

  it('distribui na OCI com cota compartilhada, paginação e lotes de 25', async () => {
    let { report } = await sync('/sync?only=oci');
    expect(report.oci.status).toBe('ok');
    // NSG A tem 1 regra de saída: min(50, 120 - 1) = 50; 121 CIDRs → 50 + 50 + 21 (IPv6 incluso no último)
    expect(report.oci.groups.map((g: { assigned: { ipv4: number; ipv6: number } }) => g.assigned.ipv4 + g.assigned.ipv6)).toEqual([50, 50, 21]);
    expect(managedOci()).toHaveLength(121);
    expect(demo.cloud.state.ociRules.find((r) => r.id === 'egress-all')).toBeTruthy();
    expect(managedOci()[0]).toMatchObject({ direction: 'INGRESS', protocol: '6', sourceType: 'CIDR_BLOCK', tcpOptions: { destinationPortRange: { min: 443, max: 443 } } });
    // 121 regras em lotes de 25 → 2 + 2 + 1 chamadas
    expect(demo.cloud.state.calls.filter((c) => c === 'oci POST addSecurityRules')).toHaveLength(5);

    ({ report } = await sync('/sync?only=oci'));
    expect(report.oci.status).toBe('noop');

    const before = new Map(managedOci().map((r) => [r.source, r.nsg]));
    demo.cloud.state.list = [...ips(115), ...ips(5, 400), '2804:abcd::/32'];
    ({ report } = await sync('/sync?only=oci'));
    expect(report.oci.changes).toBe(10);
    for (const r of managedOci()) if (before.has(r.source)) expect(r.nsg).toBe(before.get(r.source));
  });

  it('respeita a cota da OCI e não aplica nada se a lista não couber', async () => {
    const env = { ...demo.env, OCI_NSG_IDS: OCI_NSGS[0], OCI_BATCH_SIZE: '1000' };
    const { status, report } = await sync('/sync?only=oci', env);
    expect(status).toBe(502);
    expect(report.oci.error).toMatch(/Capacidade insuficiente.*OCI_MAX_RULES_PER_NSG/);
    expect(managedOci()).toHaveLength(0);
  });

  it('falha só a OCI quando a assinatura não confere', async () => {
    const env = { ...demo.env, OCI_FINGERPRINT: '11:22:33' };
    const { report } = await sync('/sync', env);
    expect(report.oci).toMatchObject({ status: 'error' });
    expect(report.oci.error).toMatch(/401 NotAuthenticated/);
    expect(report.gcp.status).toBe('ok');
  });

  it('recusa ?only= com provedor desconhecido', async () => {
    expect((await sync('/sync?only=aws,ibm')).status).toBe(400);
  });
});

describe('configuração enviada pelo navegador (corpo do POST)', () => {
  let demo: Awaited<ReturnType<typeof createDemo>>;
  const post = (path: string, body: unknown, serverEnv: Record<string, string> = demo.env, token = demo.env.SYNC_TOKEN) =>
    handleRequest(
      new Request(`https://fn.example${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
      { getEnv: (k) => serverEnv[k], fetchImpl: demo.cloud.fetchImpl },
    );

  beforeEach(async () => {
    demo = await createDemo([...ips(120), '2804:abcd::/32']);
  });

  it('usa credenciais do corpo quando o servidor só tem SYNC_TOKEN', async () => {
    const res = await post('/plan', { config: { ...demo.env, SYNC_TOKEN: undefined } }, { SYNC_TOKEN: demo.env.SYNC_TOKEN });
    const report = await res.json();
    expect(res.status).toBe(200);
    expect(report.dryRun).toBe(true);
    expect(['aws', 'azure', 'gcp', 'oci'].map((p) => report[p].status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(report.configFromRequest).toContain('AWS_SECRET_ACCESS_KEY');
    expect(JSON.stringify(report)).not.toContain(demo.env.AWS_SECRET_ACCESS_KEY);
    expect(demo.cloud.state.calls.some((c) => /Authorize|PUT|POST add/.test(c))).toBe(false);
  });

  it('o corpo tem precedência sobre o servidor e campo vazio usa o do servidor', async () => {
    const res = await post('/plan?only=aws', { config: { AWS_SECURITY_GROUP_IDS: 'sg-0bbbbbbbb', AWS_REGION: '' } });
    const report = await res.json();
    expect(report.aws.groups.map((g: { groupId: string }) => g.groupId)).toEqual(['sg-0bbbbbbbb']);
    expect(report.aws.region).toBe('sa-east-1');
    expect(report.configFromRequest).toEqual(['AWS_SECURITY_GROUP_IDS']);
  });

  it('POST /sync aplica com a configuração do corpo', async () => {
    const res = await post('/sync?only=aws', { config: { AWS_SECURITY_GROUP_IDS: 'sg-0aaaaaaaa,sg-0bbbbbbbb,sg-0cccccccc', AWS_PORTS: '443' } });
    expect((await res.json()).aws.status).toBe('ok');
    expect(demo.cloud.state.rules.filter((r) => r.desc === 'azion-origin-shield')).toHaveLength(121);
  });

  it('recusa chaves fora da allowlist, JSON inválido e corpo grande', async () => {
    for (const key of ['SYNC_TOKEN', 'AZION_API_BASE', 'PATH']) {
      const res = await post('/plan', { config: { [key]: 'x' } });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain(key);
    }
    expect((await post('/plan', '{x')).status).toBe(400);
    expect((await post('/plan', { config: { AWS_REGION: 'x'.repeat(70 * 1024) } })).status).toBe(413);
  });

  it('autentica antes de ler o corpo', async () => {
    const res = await post('/sync', { config: { AWS_REGION: 'x' } }, demo.env, 'errado');
    expect(res.status).toBe(401);
    expect(demo.cloud.state.calls).toEqual([]);
  });

  it('ignora token_uri da chave GCP (não manda o JWT para outro host)', async () => {
    const sa = { ...JSON.parse(demo.env.GCP_SERVICE_ACCOUNT_JSON), token_uri: 'https://evil.example/token' };
    const res = await post('/plan?only=gcp', { config: { GCP_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) } });
    expect((await res.json()).gcp.status).toBe('ok');
    expect(demo.cloud.state.calls).toContain('gcp token');
  });
});
