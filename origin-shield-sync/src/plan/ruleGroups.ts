// Planejamento puro (sem I/O) para provedores em que cada CIDR vira uma regra por porta e a lista
// precisa ser dividida entre vários grupos: Security Groups da AWS e NSGs da OCI.
//
// Regras:
// - Só mexemos em regras de entrada com a descrição-marcador (ex.: "azion-origin-shield").
//   Qualquer outra regra do grupo fica intocada, mas ocupa espaço na cota.
// - Capacidade de um grupo = min(lote, floor((cota - regras não gerenciadas) / nº de portas)).
//   Na AWS a cota vale separadamente para IPv4 e IPv6 ("per-family"); na OCI é uma só para
//   todas as regras do NSG, inclusive as de saída ("shared").
// - Alocação "sticky": um CIDR que já está num grupo continua nele. Só os CIDRs novos são
//   distribuídos, em lotes, nos grupos com espaço. Assim nenhum IP válido fica sem regra durante a
//   sincronização, e revogar antes de autorizar é seguro (só sai o que deixou a lista ou era duplicado).
// - Se a capacidade total não cabe a lista, o plano sai com erro e nada é aplicado.
import { portLabel, type Cidr, type Family, type PortRange } from '../ip.ts';

export type ExistingRule = {
  ruleId: string;
  groupId: string;
  isEgress: boolean;
  protocol: string;
  fromPort: number;
  toPort: number;
  /** Ausente quando a origem não é um CIDR (outro SG/NSG, prefix list, service). */
  cidr?: string;
  family?: Family;
  description: string;
};

export type Grant = { cidr: string; family: Family; port: PortRange };

export type Quota = 'per-family' | 'shared';

export type RuleGroupsInput = {
  cidrs: Cidr[];
  groupIds: string[];
  ports: PortRange[];
  protocol: string;
  batchSize: number;
  maxRulesPerGroup: number;
  quota: Quota;
  description: string;
  existing: ExistingRule[];
  /** Variável a sugerir na mensagem de capacidade insuficiente (ex.: AWS_MAX_RULES_PER_SG). */
  limitVar: string;
};

export type GroupPlan = {
  groupId: string;
  quota: Quota;
  /** Com quota "shared", os dois valores são iguais e valem para IPv4 + IPv6 juntos. */
  capacity: Record<Family, number>;
  unmanagedRules: Record<Family, number>;
  assigned: Record<Family, string[]>;
  add: Grant[];
  revoke: { ruleId: string; cidr: string; port: string; reason: 'removed-from-list' | 'duplicate' | 'stale-port' }[];
};

export type RuleGroupsPlan = { groups: GroupPlan[]; unassigned: string[]; errors: string[] };

const FAMILIES: Family[] = ['ipv4', 'ipv6'];
const portKey = (from: number, to: number) => `${from}-${to}`;

export function planRuleGroups(input: RuleGroupsInput): RuleGroupsPlan {
  const { groupIds, ports, protocol, description, quota } = input;
  const errors: string[] = [];
  const managed = (r: ExistingRule) => !r.isEgress && r.description === description && r.cidr !== undefined;
  const fit = (unmanaged: number) =>
    Math.max(0, Math.min(input.batchSize, Math.floor((input.maxRulesPerGroup - unmanaged) / ports.length)));

  const groups: GroupPlan[] = groupIds.map((groupId) => {
    const rules = input.existing.filter((r) => r.groupId === groupId && !managed(r));
    const unmanagedRules = { ipv4: 0, ipv6: 0 };
    if (quota === 'shared') {
      unmanagedRules.ipv4 = unmanagedRules.ipv6 = rules.length;
    } else {
      // Regra que referencia SG/prefix list não tem família: conta nas duas cotas por segurança.
      for (const r of rules) for (const f of FAMILIES) if (!r.family || r.family === f) unmanagedRules[f]++;
    }
    const capacity = { ipv4: fit(unmanagedRules.ipv4), ipv6: fit(unmanagedRules.ipv6) };
    return { groupId, quota, capacity, unmanagedRules, assigned: { ipv4: [], ipv6: [] }, add: [], revoke: [] };
  });

  const room = (g: GroupPlan, f: Family) =>
    quota === 'shared' ? g.capacity.ipv4 - g.assigned.ipv4.length - g.assigned.ipv6.length : g.capacity[f] - g.assigned[f].length;

  const unassigned: string[] = [];
  for (const family of FAMILIES) {
    const desired = input.cidrs.filter((c) => c.family === family).map((c) => c.cidr);
    const desiredSet = new Set(desired);
    const placed = new Set<string>();

    // 1. Mantém onde já estão (na ordem dos grupos informada).
    for (const g of groups) {
      const current = new Set(
        input.existing.filter((r) => r.groupId === g.groupId && managed(r) && r.family === family).map((r) => r.cidr!),
      );
      for (const cidr of [...current].sort()) {
        if (desiredSet.has(cidr) && !placed.has(cidr) && room(g, family) > 0) {
          g.assigned[family].push(cidr);
          placed.add(cidr);
        }
      }
    }
    // 2. Distribui os novos em lotes, preenchendo os grupos em ordem.
    let gi = 0;
    for (const cidr of desired) {
      if (placed.has(cidr)) continue;
      while (gi < groups.length && room(groups[gi], family) <= 0) gi++;
      if (gi === groups.length) { unassigned.push(cidr); continue; }
      groups[gi].assigned[family].push(cidr);
      placed.add(cidr);
    }
  }

  if (unassigned.length) {
    const total = (f: Family) => groups.reduce((s, g) => s + g.capacity[f], 0);
    const cap = quota === 'shared' ? `capacidade ${total('ipv4')}` : `capacidade IPv4 ${total('ipv4')}, IPv6 ${total('ipv6')}`;
    errors.push(
      `Capacidade insuficiente: ${unassigned.length} CIDR(s) sem grupo (${cap}; ${ports.length} porta(s) por CIDR). ` +
        `Adicione grupos, aumente ${input.limitVar} (se a cota da conta foi ampliada) ou reduza as portas.`,
    );
  }

  // 3. Diff por grupo: regra = CIDR × porta.
  const allDesired = new Set(input.cidrs.map((c) => c.cidr));
  for (const g of groups) {
    const want = new Map<string, Grant>();
    for (const f of FAMILIES) {
      for (const cidr of g.assigned[f]) {
        for (const port of ports) want.set(`${cidr}|${protocol}|${portKey(port.from, port.to)}`, { cidr, family: f, port });
      }
    }
    const kept = new Set<string>();
    for (const r of input.existing) {
      if (r.groupId !== g.groupId || !managed(r)) continue;
      const key = `${r.cidr}|${r.protocol}|${portKey(r.fromPort, r.toPort)}`;
      if (want.has(key) && !kept.has(key)) { kept.add(key); continue; }
      const reason = !allDesired.has(r.cidr!) ? 'removed-from-list' : want.has(key) || !g.assigned[r.family!].includes(r.cidr!) ? 'duplicate' : 'stale-port';
      g.revoke.push({ ruleId: r.ruleId, cidr: r.cidr!, port: portLabel({ from: r.fromPort, to: r.toPort }), reason });
    }
    g.add = [...want.entries()].filter(([k]) => !kept.has(k)).map(([, v]) => v);
  }

  return { groups, unassigned, errors };
}

/** Resumo para o relatório (sem IDs de regra). */
export function summarizeGroups(plan: RuleGroupsPlan, names: Map<string, string>) {
  return plan.groups.map((g) => ({
    groupId: g.groupId,
    groupName: names.get(g.groupId) ?? '',
    quota: g.quota,
    capacity: g.capacity,
    unmanagedRules: g.unmanagedRules,
    assigned: { ipv4: g.assigned.ipv4.length, ipv6: g.assigned.ipv6.length },
    add: g.add.map((a) => `${a.cidr}:${portLabel(a.port)}`),
    revoke: g.revoke.map((r) => `${r.cidr}:${r.port} (${r.reason})`),
  }));
}
