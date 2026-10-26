import { describe, expect, it } from 'vitest';
import { normalizeCidr, normalizeList, parsePorts } from '../src/ip.ts';
import { parseXml, items, text } from '../src/xml.ts';
import { signV4 } from '../src/aws/sigv4.ts';
import { planRuleGroups, type ExistingRule, type RuleGroupsInput } from '../src/plan/ruleGroups.ts';
import { prefixTargets } from '../src/plan/prefixRules.ts';
import { planAzureRule } from '../src/azure.ts';
import { loadConfig } from '../src/config.ts';

describe('ip', () => {
  it('canoniza IPv4 e IPv6', () => {
    expect(normalizeCidr('200.1.2.3/24')).toEqual({ cidr: '200.1.2.0/24', family: 'ipv4' });
    expect(normalizeCidr('8.8.8.8')).toEqual({ cidr: '8.8.8.8/32', family: 'ipv4' });
    expect(normalizeCidr('2804:0ABC:0000:0000::1/48')).toEqual({ cidr: '2804:abc::/48', family: 'ipv6' });
    expect(normalizeCidr('2001:db8:0:0:1:0:0:1')).toEqual({ cidr: '2001:db8::1:0:0:1/128', family: 'ipv6' });
    expect(normalizeCidr('300.1.1.1/24')).toBeNull();
    expect(normalizeCidr('1.2.3.4/33')).toBeNull();
    expect(normalizeCidr('abc')).toBeNull();
  });

  it('deduplica e ordena IPv4 antes de IPv6', () => {
    const { cidrs, invalid } = normalizeList(['10.0.0.9/8', '2804::/32', '10.0.0.0/8', 'lixo', '9.0.0.0/8']);
    expect(cidrs.map((c) => c.cidr)).toEqual(['9.0.0.0/8', '10.0.0.0/8', '2804::/32']);
    expect(invalid).toEqual(['lixo']);
  });

  it('lê portas e faixas', () => {
    expect(parsePorts('80, 443,8000-8010')).toEqual([{ from: 80, to: 80 }, { from: 443, to: 443 }, { from: 8000, to: 8010 }]);
    expect(() => parsePorts('70000')).toThrow();
  });
});

describe('xml', () => {
  it('lida com itens aninhados e entidades', () => {
    const root = parseXml(`<?xml version="1.0"?><R xmlns="x"><set><item><id>a</id><tags><item><k>1</k></item></tags></item>
      <item><id>b &amp; c</id></item></set><nextToken/></R>`);
    expect(items(root, 'set').map((i) => text(i, 'id'))).toEqual(['a', 'b & c']);
    expect(text(root, 'nextToken')).toBe('');
  });
});

describe('sigv4', () => {
  // Vetor "get-vanilla" da suíte oficial de testes do SigV4.
  it('reproduz o vetor oficial get-vanilla', async () => {
    const headers = await signV4(
      { method: 'GET', url: 'https://example.amazonaws.com/' },
      {
        region: 'us-east-1',
        service: 'service',
        credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' },
        now: new Date('2015-08-30T12:36:00Z'),
      },
    );
    expect(headers.Authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, ' +
        'SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
    );
  });
});

const rule = (groupId: string, cidr: string, port: number, description = 'azion-origin-shield', id = `${groupId}-${cidr}-${port}`): ExistingRule => ({
  ruleId: id,
  groupId,
  isEgress: false,
  protocol: 'tcp',
  fromPort: port,
  toPort: port,
  cidr,
  family: cidr.includes(':') ? 'ipv6' : 'ipv4',
  description,
});

const v4 = (n: number) => Array.from({ length: n }, (_, i) => ({ cidr: `10.${Math.floor(i / 256)}.${i % 256}.0/24`, family: 'ipv4' as const }));

const planAws = (i: Omit<RuleGroupsInput, 'quota' | 'limitVar'>) => planRuleGroups({ ...i, quota: 'per-family', limitVar: 'AWS_MAX_RULES_PER_SG' });

describe('planRuleGroups (AWS: cota por família)', () => {
  const base = {
    groupIds: ['sg-a', 'sg-b', 'sg-c'],
    ports: [{ from: 443, to: 443 }],
    protocol: 'tcp',
    batchSize: 50,
    maxRulesPerGroup: 60,
    description: 'azion-origin-shield',
  };

  it('distribui em lotes de 50 preenchendo os SGs em ordem', () => {
    const plan = planAws({ ...base, cidrs: v4(120), existing: [] });
    expect(plan.errors).toEqual([]);
    expect(plan.groups.map((g) => g.add.length)).toEqual([50, 50, 20]);
  });

  it('limita o lote pela cota e pelo número de portas', () => {
    const plan = planAws({ ...base, ports: [{ from: 80, to: 80 }, { from: 443, to: 443 }], cidrs: v4(60), existing: [] });
    // 60 regras / 2 portas = 30 CIDRs por SG
    expect(plan.groups.map((g) => g.capacity.ipv4)).toEqual([30, 30, 30]);
    expect(plan.groups.map((g) => g.add.length)).toEqual([60, 60, 0]);
  });

  it('desconta regras não gerenciadas da cota e não as revoga', () => {
    const existing = Array.from({ length: 20 }, (_, i) => rule('sg-a', `192.168.${i}.0/24`, 22, 'ssh'));
    const plan = planAws({ ...base, cidrs: v4(50), existing });
    expect(plan.groups[0].capacity.ipv4).toBe(40);
    expect(plan.groups[0].revoke).toEqual([]);
    expect(plan.groups.map((g) => g.add.length)).toEqual([40, 10, 0]);
  });

  it('mantém CIDRs onde estão, revoga os que saíram e coloca os novos no espaço livre', () => {
    const cidrs = v4(4); // 10.0.0-3.0/24
    const existing = [
      rule('sg-b', '10.0.1.0/24', 443),
      rule('sg-b', '10.99.0.0/24', 443), // saiu da lista
      rule('sg-a', '10.0.1.0/24', 443), // duplicado: já está em sg-a? sg-a vem antes, então sg-b vira duplicado
      rule('sg-a', '10.0.2.0/24', 80), // porta antiga
    ];
    const plan = planAws({ ...base, batchSize: 2, cidrs, existing });
    const [a, b, c] = plan.groups;
    expect(a.assigned.ipv4).toEqual(['10.0.1.0/24', '10.0.2.0/24']);
    expect(a.add.map((x) => x.cidr)).toEqual(['10.0.2.0/24']);
    expect(a.revoke.map((r) => r.reason)).toEqual(['stale-port']);
    expect(b.revoke.map((r) => [r.cidr, r.reason])).toEqual([['10.0.1.0/24', 'duplicate'], ['10.99.0.0/24', 'removed-from-list']]);
    expect(b.assigned.ipv4).toEqual(['10.0.0.0/24', '10.0.3.0/24']);
    expect(c.add).toEqual([]);
  });

  it('é idempotente', () => {
    const cidrs = v4(3);
    const existing = cidrs.map((c) => rule('sg-a', c.cidr, 443));
    const plan = planAws({ ...base, cidrs, existing });
    expect(plan.groups.every((g) => !g.add.length && !g.revoke.length)).toBe(true);
  });

  it('separa a cota de IPv6', () => {
    const cidrs = [...v4(10), { cidr: '2804::/32', family: 'ipv6' as const }];
    const plan = planAws({ ...base, cidrs, existing: [] });
    expect(plan.groups[0].assigned).toEqual({ ipv4: cidrs.slice(0, 10).map((c) => c.cidr), ipv6: ['2804::/32'] });
  });

  it('falha sem capacidade suficiente', () => {
    const plan = planAws({ ...base, cidrs: v4(151), existing: [] });
    expect(plan.unassigned).toHaveLength(1);
    expect(plan.errors[0]).toMatch(/Capacidade insuficiente/);
  });
});

describe('azure', () => {
  const cidrs = [{ cidr: '1.1.1.0/24', family: 'ipv4' as const }, { cidr: '2804::/32', family: 'ipv6' as const }];

  it('separa IPv6 em outra regra por padrão', () => {
    const t = prefixTargets(cidrs, { ruleName: 'r', priority: 200, ipv6Mode: 'separate' });
    expect(t).toEqual([
      { name: 'r', priority: 200, prefixes: ['1.1.1.0/24'] },
      { name: 'r-ipv6', priority: 201, prefixes: ['2804::/32'] },
    ]);
    expect(prefixTargets(cidrs, { ruleName: 'r', priority: 200, ipv6Mode: 'same' })[0].prefixes).toHaveLength(2);
  });

  it('cria a regra quando não existe', () => {
    const p = planAzureRule(null, { name: 'r', priority: 200, prefixes: ['1.1.1.0/24'] }, { ports: [{ from: 443, to: 443 }], description: 'd' });
    expect(p.action).toBe('create');
    expect(p.body.properties).toMatchObject({ direction: 'Inbound', access: 'Allow', destinationPortRange: '443', priority: 200 });
  });

  it('atualiza só sourceAddressPrefixes de uma regra existente', () => {
    const existing = {
      properties: { protocol: 'Tcp', destinationPortRanges: ['80', '443'], sourceAddressPrefix: 'Internet', priority: 310, provisioningState: 'Succeeded' },
    };
    const p = planAzureRule(existing, { name: 'r', priority: 200, prefixes: ['1.1.1.0/24'] }, { ports: [], description: '' });
    expect(p.action).toBe('update');
    expect(p.body.properties).toEqual({ protocol: 'Tcp', destinationPortRanges: ['80', '443'], priority: 310, sourceAddressPrefixes: ['1.1.1.0/24'] });
    expect(p.removed).toEqual(['Internet']);
  });

  it('não faz nada quando já está igual', () => {
    const p = planAzureRule({ properties: { sourceAddressPrefixes: ['1.1.1.0/24'] } }, { name: 'r', priority: 1, prefixes: ['1.1.1.0/24'] }, { ports: [], description: '' });
    expect(p.action).toBe('noop');
  });
});

describe('config', () => {
  const env = (o: Record<string, string>) => (k: string) => o[k];

  it('exige ao menos um provedor e acusa configuração parcial', () => {
    expect(() => loadConfig(env({ AZION_TOKEN: 't' }))).toThrow(/Nenhum provedor/);
    expect(() => loadConfig(env({ AZION_TOKEN: 't', AWS_ACCESS_KEY_ID: 'x' }))).toThrow(/faltam: AWS_SECRET_ACCESS_KEY/);
  });

  it('aplica os padrões', () => {
    const c = loadConfig(env({ AZION_TOKEN: 't', AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'sa-east-1', AWS_SECURITY_GROUP_IDS: 'sg-0123456789abcdef0, sg-11111111' }));
    expect(c.azion.networkListId).toBe('187');
    expect(c.aws).toMatchObject({ batchSize: 50, maxRulesPerGroup: 60, ports: [{ from: 443, to: 443 }], groupIds: ['sg-0123456789abcdef0', 'sg-11111111'] });
    expect(c.azure).toBeUndefined();
  });
});
