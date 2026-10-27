// Provedores em que uma regra recebe a lista inteira de prefixos (NSG da Azure, firewall rule do GCP).
// Nenhum dos dois aceita IPv4 e IPv6 na mesma regra, então por padrão ("separate") os IPv6 vão
// para uma segunda regra <nome>-ipv6, com prioridade + 1.
import type { Cidr } from '../ip.ts';

export type IpV6Mode = 'separate' | 'same' | 'skip';
export type PrefixTarget = { name: string; priority: number; prefixes: string[] };

export function prefixTargets(cidrs: Cidr[], opts: { ruleName: string; priority: number; ipv6Mode: IpV6Mode }): PrefixTarget[] {
  const v4 = cidrs.filter((c) => c.family === 'ipv4').map((c) => c.cidr);
  const v6 = cidrs.filter((c) => c.family === 'ipv6').map((c) => c.cidr);
  if (opts.ipv6Mode === 'same') return [{ name: opts.ruleName, priority: opts.priority, prefixes: [...v4, ...v6] }];
  const targets = [{ name: opts.ruleName, priority: opts.priority, prefixes: v4 }];
  if (opts.ipv6Mode === 'separate' && v6.length) {
    targets.push({ name: `${opts.ruleName}-ipv6`, priority: opts.priority + 1, prefixes: v6 });
  }
  return targets;
}

/** O que entra e o que sai de uma regra. */
export function diffPrefixes(before: string[], after: string[]) {
  const had = new Set(before);
  const want = new Set(after);
  return { added: after.filter((p) => !had.has(p)), removed: before.filter((p) => !want.has(p)) };
}

export type PrefixRuleSummary = {
  name: string;
  action: 'create' | 'update' | 'noop';
  total: number;
  added: string[];
  removed: string[];
  provisioningState?: string;
};
