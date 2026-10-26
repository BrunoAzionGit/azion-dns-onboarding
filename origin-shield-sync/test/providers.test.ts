import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { importRsaPrivateKey, rsaSign, pkcs1ToPkcs8 } from '../src/rsa.ts';
import { signOciRequest } from '../src/oci.ts';
import { planGcpRule } from '../src/gcp.ts';
import { planRuleGroups } from '../src/plan/ruleGroups.ts';
import { loadConfig } from '../src/config.ts';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pkcs1Pem = keys.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const pkcs8Pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const nodeVerify = (data: string, sig: Uint8Array) => createVerify('RSA-SHA256').update(data).verify(keys.publicKey, sig);

describe('rsa', () => {
  it('importa PKCS#8 e PKCS#1 (inclusive com \\n literal) e assina igual ao OpenSSL', async () => {
    for (const pem of [pkcs8Pem, pkcs1Pem, pkcs1Pem.replace(/\n/g, '\\n')]) {
      const sig = await rsaSign(await importRsaPrivateKey(pem), 'abc');
      expect(nodeVerify('abc', sig)).toBe(true);
    }
  });

  it('converte PKCS#1 no mesmo DER que o OpenSSL gera para PKCS#8', () => {
    const p1 = new Uint8Array(keys.privateKey.export({ type: 'pkcs1', format: 'der' }));
    const p8 = new Uint8Array(keys.privateKey.export({ type: 'pkcs8', format: 'der' }));
    expect(Buffer.from(pkcs1ToPkcs8(p1)).equals(Buffer.from(p8))).toBe(true);
  });

  it('recusa chave com senha', async () => {
    await expect(importRsaPrivateKey('-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----')).rejects.toThrow(/senha/);
  });
});

describe('oci signing', () => {
  it('monta a string de assinatura com os headers exigidos', async () => {
    const creds = { tenancyOcid: 'ocid1.tenancy.oc1..t', userOcid: 'ocid1.user.oc1..u', fingerprint: 'aa:bb', privateKey: pkcs8Pem };
    const key = await importRsaPrivateKey(pkcs8Pem);
    const now = new Date('2026-10-23T12:00:00Z');
    const body = '{"securityRuleIds":["x"]}';
    const url = 'https://iaas.sa-saopaulo-1.oraclecloud.com/20160918/networkSecurityGroups/n/actions/removeSecurityRules';
    const h = await signOciRequest({ method: 'POST', url, body }, creds, key, now);
    expect(h['x-date']).toBe('Fri, 23 Oct 2026 12:00:00 GMT');
    expect(h['x-content-sha256']).toBe(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))).toString('base64'));
    expect(h.authorization).toMatch(/^Signature version="1",keyId="ocid1.tenancy.oc1..t\/ocid1.user.oc1..u\/aa:bb",algorithm="rsa-sha256",headers="\(request-target\) x-date host x-content-sha256 content-type content-length",signature="/);
    const signing = [
      '(request-target): post /20160918/networkSecurityGroups/n/actions/removeSecurityRules',
      `x-date: ${h['x-date']}`,
      'host: iaas.sa-saopaulo-1.oraclecloud.com',
      `x-content-sha256: ${h['x-content-sha256']}`,
      'content-type: application/json',
      `content-length: ${body.length}`,
    ].join('\n');
    const sig = Buffer.from(h.authorization.match(/signature="([^"]+)"/)![1], 'base64');
    expect(nodeVerify(signing, sig)).toBe(true);
    expect(h).not.toHaveProperty('host');
  });

  it('GET assina só (request-target), x-date e host', async () => {
    const creds = { tenancyOcid: 't', userOcid: 'u', fingerprint: 'f', privateKey: pkcs8Pem };
    const h = await signOciRequest({ method: 'GET', url: 'https://iaas.x.oraclecloud.com/20160918/a?limit=1000' }, creds, await importRsaPrivateKey(pkcs8Pem));
    expect(h.authorization).toContain('headers="(request-target) x-date host"');
    expect(h).not.toHaveProperty('x-content-sha256');
  });
});

describe('planGcpRule', () => {
  const defaults = { project: 'p', network: 'vpc-a', ports: [{ from: 80, to: 80 }, { from: 8000, to: 8010 }], protocol: 'tcp', targetTags: ['web'], description: 'd' };
  const target = { name: 'r', priority: 900, prefixes: ['1.1.1.0/24'] };

  it('cria com rede, portas e tags', () => {
    const p = planGcpRule(null, target, defaults);
    expect(p.action).toBe('create');
    expect(p.create).toMatchObject({
      network: 'projects/p/global/networks/vpc-a',
      priority: 900,
      allowed: [{ IPProtocol: 'tcp', ports: ['80', '8000-8010'] }],
      targetTags: ['web'],
      sourceRanges: ['1.1.1.0/24'],
    });
  });

  it('em regra existente faz PATCH só de sourceRanges, ou nada', () => {
    expect(planGcpRule({ sourceRanges: ['9.9.9.0/24'], direction: 'INGRESS' }, target, defaults)).toMatchObject({
      action: 'update', patch: { sourceRanges: ['1.1.1.0/24'] }, added: ['1.1.1.0/24'], removed: ['9.9.9.0/24'],
    });
    expect(planGcpRule({ sourceRanges: ['1.1.1.0/24'] }, target, defaults).action).toBe('noop');
  });

  it('recusa regra de saída com o mesmo nome', () => {
    expect(() => planGcpRule({ sourceRanges: [], direction: 'EGRESS' }, target, defaults)).toThrow(/INGRESS/);
  });
});

describe('planRuleGroups (OCI: cota compartilhada)', () => {
  it('soma IPv4 e IPv6 na mesma cota e conta regras de saída', () => {
    const cidrs = [
      ...Array.from({ length: 3 }, (_, i) => ({ cidr: `10.0.${i}.0/24`, family: 'ipv4' as const })),
      { cidr: '2804::/32', family: 'ipv6' as const },
    ];
    const existing = [{ ruleId: 'e', groupId: 'n1', isEgress: true, protocol: 'all', fromPort: 0, toPort: 65535, description: '' }];
    const plan = planRuleGroups({
      cidrs, groupIds: ['n1', 'n2'], ports: [{ from: 443, to: 443 }], protocol: 'tcp',
      batchSize: 50, maxRulesPerGroup: 3, quota: 'shared', description: 'm', existing, limitVar: 'OCI_MAX_RULES_PER_NSG',
    });
    expect(plan.groups[0].capacity.ipv4).toBe(2);
    expect(plan.groups.map((g) => [g.assigned.ipv4.length, g.assigned.ipv6.length])).toEqual([[2, 0], [1, 1]]);
    expect(plan.errors).toEqual([]);
  });
});

describe('config GCP/OCI', () => {
  const sa = JSON.stringify({ client_email: 'a@b', private_key: pkcs8Pem, project_id: 'proj' });

  it('usa o project_id da chave e valida o nome da regra', () => {
    const c = loadConfig((k) => ({ AZION_TOKEN: 't', GCP_SERVICE_ACCOUNT_JSON: sa, GCP_TARGET_TAGS: 'web, api' } as Record<string, string>)[k]);
    expect(c.gcp).toMatchObject({ project: 'proj', network: 'default', priority: 1000, targetTags: ['web', 'api'], ipv6Mode: 'separate' });
    expect(() => loadConfig((k) => ({ AZION_TOKEN: 't', GCP_SERVICE_ACCOUNT_JSON: sa, GCP_FIREWALL_RULE: 'Regra_X' } as Record<string, string>)[k])).toThrow(/GCP_FIREWALL_RULE/);
    expect(() => loadConfig((k) => ({ AZION_TOKEN: 't', GCP_SERVICE_ACCOUNT_JSON: '{x' } as Record<string, string>)[k])).toThrow(/JSON válido/);
  });

  it('valida OCIDs de NSG e acusa configuração parcial', () => {
    const base = { AZION_TOKEN: 't', OCI_TENANCY_OCID: 'a', OCI_USER_OCID: 'b', OCI_FINGERPRINT: 'c', OCI_PRIVATE_KEY: 'd', OCI_REGION: 'sa-saopaulo-1' };
    expect(() => loadConfig((k) => ({ ...base } as Record<string, string>)[k])).toThrow(/OCI parcialmente configurado; faltam: OCI_NSG_IDS/);
    expect(() => loadConfig((k) => ({ ...base, OCI_NSG_IDS: 'sg-123' } as Record<string, string>)[k])).toThrow(/OCI_NSG_IDS com ID inválido/);
    const c = loadConfig((k) => ({ ...base, OCI_NSG_IDS: 'ocid1.networksecuritygroup.oc1.sa-saopaulo-1.aaaa' } as Record<string, string>)[k]);
    expect(c.oci).toMatchObject({ maxRulesPerGroup: 120, batchSize: 50, protocol: 'tcp' });
  });
});
