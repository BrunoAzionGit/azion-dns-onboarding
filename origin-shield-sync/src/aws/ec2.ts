// Cliente da API Query do EC2 (só as 4 ações de Security Group que a sincronização usa).
import { signV4, type AwsCredentials } from './sigv4.ts';
import { parseXml, child, text, items, type XmlNode } from '../xml.ts';
import { HttpError, type FetchLike } from '../http.ts';
import { normalizeCidr } from '../ip.ts';
import type { ExistingRule, Grant } from '../plan/ruleGroups.ts';

const API_VERSION = '2016-11-15';
const CHUNK = 100;

export type SgInfo = { groupId: string; groupName: string; vpcId: string };

const chunk = <T>(list: T[], size: number) =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

export function createEc2Client(opts: {
  region: string;
  credentials: AwsCredentials;
  fetchImpl: FetchLike;
  endpoint?: string;
}) {
  const endpoint = opts.endpoint ?? `https://ec2.${opts.region}.amazonaws.com/`;

  async function call(action: string, params: Record<string, string>): Promise<XmlNode> {
    const body = new URLSearchParams({ Action: action, Version: API_VERSION, ...params }).toString();
    const headers = await signV4(
      { method: 'POST', url: endpoint, headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, body },
      { region: opts.region, service: 'ec2', credentials: opts.credentials },
    );
    const res = await opts.fetchImpl(endpoint, { method: 'POST', headers, body });
    const xml = await res.text();
    if (!res.ok) {
      let code = '';
      let message = xml.slice(0, 300);
      try {
        const err = child(child(parseXml(xml), 'Errors'), 'Error');
        code = text(err, 'Code');
        message = text(err, 'Message') || message;
      } catch { /* corpo não-XML: mantém o texto cru */ }
      throw new HttpError('aws', res.status, `${action} → ${res.status} ${code}: ${message}`, code);
    }
    return parseXml(xml);
  }

  return {
    /** Valida que os SGs existem na região (InvalidGroup.NotFound se algum não existir). */
    async describeGroups(groupIds: string[]): Promise<SgInfo[]> {
      const params: Record<string, string> = {};
      groupIds.forEach((id, i) => (params[`GroupId.${i + 1}`] = id));
      const root = await call('DescribeSecurityGroups', params);
      return items(root, 'securityGroupInfo').map((g) => ({
        groupId: text(g, 'groupId'),
        groupName: text(g, 'groupName'),
        vpcId: text(g, 'vpcId'),
      }));
    },

    /** Todas as regras de entrada dos SGs, paginando. */
    async describeIngressRules(groupIds: string[]): Promise<ExistingRule[]> {
      const rules: ExistingRule[] = [];
      let nextToken = '';
      do {
        const params: Record<string, string> = { 'Filter.1.Name': 'group-id', MaxResults: '1000' };
        groupIds.forEach((id, i) => (params[`Filter.1.Value.${i + 1}`] = id));
        if (nextToken) params.NextToken = nextToken;
        const root = await call('DescribeSecurityGroupRules', params);
        for (const r of items(root, 'securityGroupRuleSet')) {
          const cidr = normalizeCidr(text(r, 'cidrIpv4') || text(r, 'cidrIpv6'));
          rules.push({
            ruleId: text(r, 'securityGroupRuleId'),
            groupId: text(r, 'groupId'),
            isEgress: text(r, 'isEgress') === 'true',
            protocol: text(r, 'ipProtocol'),
            fromPort: Number(text(r, 'fromPort')),
            toPort: Number(text(r, 'toPort')),
            ...(cidr ?? {}),
            description: text(r, 'description'),
          });
        }
        nextToken = text(root, 'nextToken');
      } while (nextToken);
      return rules.filter((r) => !r.isEgress);
    },

    async authorizeIngress(groupId: string, protocol: string, description: string, grants: Grant[]) {
      for (const part of chunk(grants, CHUNK)) {
        const byPort = new Map<string, Grant[]>();
        for (const g of part) {
          const k = `${g.port.from}-${g.port.to}`;
          byPort.set(k, [...(byPort.get(k) ?? []), g]);
        }
        const params: Record<string, string> = { GroupId: groupId };
        [...byPort.values()].forEach((list, i) => {
          const p = `IpPermissions.${i + 1}`;
          params[`${p}.IpProtocol`] = protocol;
          params[`${p}.FromPort`] = String(list[0].port.from);
          params[`${p}.ToPort`] = String(list[0].port.to);
          let v4 = 0;
          let v6 = 0;
          for (const g of list) {
            const r = g.family === 'ipv4' ? `${p}.IpRanges.${++v4}` : `${p}.Ipv6Ranges.${++v6}`;
            params[g.family === 'ipv4' ? `${r}.CidrIp` : `${r}.CidrIpv6`] = g.cidr;
            params[`${r}.Description`] = description;
          }
        });
        await call('AuthorizeSecurityGroupIngress', params);
      }
    },

    async revokeIngress(groupId: string, ruleIds: string[]) {
      for (const part of chunk(ruleIds, CHUNK)) {
        const params: Record<string, string> = { GroupId: groupId };
        part.forEach((id, i) => (params[`SecurityGroupRuleId.${i + 1}`] = id));
        await call('RevokeSecurityGroupIngress', params);
      }
    },
  };
}

export type Ec2Client = ReturnType<typeof createEc2Client>;
