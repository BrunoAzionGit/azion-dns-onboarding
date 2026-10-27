// Orquestra a sincronização: Azion → AWS, Azure, GCP e OCI. Os provedores são independentes: a falha
// de um fica registrada no relatório e não impede os outros. Em dry run só são feitas leituras.
import { PROVIDERS, type Config, type Provider } from './config.ts';
import { fetchNetworkList } from './azion.ts';
import { createEc2Client } from './aws/ec2.ts';
import { createNsgClient, getAzureToken, planAzureRule, MAX_PREFIXES_PER_RULE } from './azure.ts';
import { createGcpFirewallClient, getGcpToken, planGcpRule } from './gcp.ts';
import { createOciClient } from './oci.ts';
import { planRuleGroups, summarizeGroups, type ExistingRule, type Grant, type RuleGroupsInput } from './plan/ruleGroups.ts';
import { prefixTargets, type PrefixRuleSummary } from './plan/prefixRules.ts';
import { portLabel, type Cidr } from './ip.ts';
import type { FetchLike } from './http.ts';

type ProviderResult = { status: 'ok' | 'noop' | 'error' | 'skipped'; error?: string; [k: string]: unknown };

export type SyncReport = {
  ok: boolean;
  dryRun: boolean;
  startedAt: string;
  durationMs: number;
  azion: { networkListId: number; name: string; ipv4: number; ipv6: number; invalid: string[] };
} & Record<Provider, ProviderResult>;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Fluxo comum de AWS e OCI: lê as regras, planeja a distribuição e aplica revogando antes de adicionar. */
async function syncRuleGroups(opts: {
  plan: Omit<RuleGroupsInput, 'existing' | 'cidrs'>;
  cidrs: Cidr[];
  apply: boolean;
  names: Map<string, string>;
  existing: ExistingRule[];
  revoke: (groupId: string, ruleIds: string[]) => Promise<void>;
  add: (groupId: string, grants: Grant[]) => Promise<void>;
  extra: Record<string, unknown>;
}): Promise<ProviderResult> {
  const plan = planRuleGroups({ ...opts.plan, cidrs: opts.cidrs, existing: opts.existing });
  const base = { ports: opts.plan.ports.map(portLabel), ...opts.extra, groups: summarizeGroups(plan, opts.names) };
  if (plan.errors.length) return { status: 'error', error: plan.errors.join(' '), ...base };

  const changes = plan.groups.reduce((s, g) => s + g.add.length + g.revoke.length, 0);
  if (!changes) return { status: 'noop', ...base };
  if (opts.apply) {
    // Revoga antes de adicionar para liberar cota; a alocação sticky garante que só sai o que
    // deixou a lista (ou era duplicado), então nenhum IP válido fica sem regra.
    for (const g of plan.groups) {
      if (g.revoke.length) await opts.revoke(g.groupId, g.revoke.map((r) => r.ruleId));
      if (g.add.length) await opts.add(g.groupId, g.add);
    }
  }
  return { status: 'ok', applied: opts.apply, changes, ...base };
}

async function syncAws(config: NonNullable<Config['aws']>, cidrs: Cidr[], apply: boolean, fetchImpl: FetchLike) {
  const ec2 = createEc2Client({
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, sessionToken: config.sessionToken },
    fetchImpl,
  });
  const groups = await ec2.describeGroups(config.groupIds);
  const vpcs = [...new Set(groups.map((g) => g.vpcId))];
  return syncRuleGroups({
    plan: { ...config, quota: 'per-family', limitVar: 'AWS_MAX_RULES_PER_SG' },
    cidrs,
    apply,
    names: new Map(groups.map((g) => [g.groupId, g.groupName])),
    existing: await ec2.describeIngressRules(config.groupIds),
    revoke: (id, ruleIds) => ec2.revokeIngress(id, ruleIds),
    add: (id, grants) => ec2.authorizeIngress(id, config.protocol, config.description, grants),
    extra: {
      region: config.region,
      vpcs,
      ...(vpcs.length > 1 ? { warning: 'Os SGs estão em VPCs diferentes: confirme que todos estão associados aos mesmos recursos.' } : {}),
    },
  });
}

async function syncOci(config: NonNullable<Config['oci']>, cidrs: Cidr[], apply: boolean, fetchImpl: FetchLike) {
  const oci = createOciClient({ region: config.region, credentials: config, fetchImpl });
  const nsgs = [];
  const existing: ExistingRule[] = [];
  for (const id of config.groupIds) {
    nsgs.push(await oci.getNsg(id));
    existing.push(...(await oci.listRules(id)));
  }
  const vcns = [...new Set(nsgs.map((n) => n.vcnId))];
  return syncRuleGroups({
    plan: { ...config, quota: 'shared', limitVar: 'OCI_MAX_RULES_PER_NSG' },
    cidrs,
    apply,
    names: new Map(nsgs.map((n) => [n.groupId, n.groupName])),
    existing,
    revoke: (id, ruleIds) => oci.removeRules(id, ruleIds),
    add: (id, grants) => oci.addRules(id, config.protocol, config.description, grants),
    extra: {
      region: config.region,
      vcns,
      ...(vcns.length > 1 ? { warning: 'Os NSGs estão em VCNs diferentes: confirme que todos estão associados às mesmas VNICs.' } : {}),
    },
  });
}

function prefixResult(rules: PrefixRuleSummary[], base: Record<string, unknown>, apply: boolean): ProviderResult {
  if (rules.every((r) => r.action === 'noop')) return { status: 'noop', ...base, rules };
  return { status: 'ok', applied: apply, ...base, rules };
}

const summary = ({ name, action, total, added, removed }: PrefixRuleSummary): PrefixRuleSummary => ({ name, action, total, added, removed });

async function syncAzure(config: NonNullable<Config['azure']>, cidrs: Cidr[], apply: boolean, fetchImpl: FetchLike): Promise<ProviderResult> {
  const token = await getAzureToken({ ...config, fetchImpl });
  const nsg = createNsgClient({ token, ...config, fetchImpl });
  await nsg.getNsg();

  const base = { resourceGroup: config.resourceGroup, nsg: config.nsgName, ipv6Mode: config.ipv6Mode };
  const targets = prefixTargets(cidrs, config);
  const tooBig = targets.find((t) => t.prefixes.length > MAX_PREFIXES_PER_RULE);
  if (tooBig) return { status: 'error', error: `Regra ${tooBig.name} excederia ${MAX_PREFIXES_PER_RULE} prefixos (limite da Azure)`, ...base };

  const plans = [];
  for (const t of targets) {
    if (!t.prefixes.length) continue; // regra sem prefixos seria inválida; não cria nem esvazia
    plans.push(planAzureRule(await nsg.getRule(t.name), t, config));
  }
  const rules = plans.map(summary);
  if (apply) {
    for (const [i, p] of plans.entries()) {
      if (p.action !== 'noop') rules[i].provisioningState = (await nsg.putRule(p.name, p.body)).provisioningState;
    }
  }
  return prefixResult(rules, base, apply);
}

async function syncGcp(config: NonNullable<Config['gcp']>, cidrs: Cidr[], apply: boolean, fetchImpl: FetchLike): Promise<ProviderResult> {
  const token = await getGcpToken({ serviceAccount: config.serviceAccount, fetchImpl });
  const fw = createGcpFirewallClient({ token, project: config.project, fetchImpl });

  const base = { project: config.project, network: config.network, ipv6Mode: config.ipv6Mode };
  const targets = prefixTargets(cidrs, config);
  const tooBig = targets.find((t) => t.prefixes.length > config.maxRangesPerRule);
  if (tooBig) return { status: 'error', error: `Regra ${tooBig.name} excederia ${config.maxRangesPerRule} faixas (GCP_MAX_RANGES_PER_RULE)`, ...base };

  const plans = [];
  for (const t of targets) {
    if (!t.prefixes.length) continue;
    plans.push(planGcpRule(await fw.getRule(t.name), t, config));
  }
  const rules = plans.map(summary);
  if (apply) {
    for (const [i, p] of plans.entries()) {
      if (p.create) rules[i].provisioningState = (await fw.insertRule(p.create)).status;
      else if (p.patch) rules[i].provisioningState = (await fw.patchRule(p.name, p.patch)).status;
    }
  }
  return prefixResult(rules, base, apply);
}

const RUNNERS: { [P in Provider]: (c: NonNullable<Config[P]>, cidrs: Cidr[], apply: boolean, f: FetchLike) => Promise<ProviderResult> } = {
  aws: syncAws,
  azure: syncAzure,
  gcp: syncGcp,
  oci: syncOci,
};

export async function runSync(
  config: Config,
  opts: { apply: boolean; fetchImpl?: FetchLike; only?: Provider[] },
): Promise<SyncReport> {
  const fetchImpl = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const startedAt = new Date();

  const list = await fetchNetworkList({
    token: config.azion.token,
    id: config.azion.networkListId,
    baseUrl: config.azion.baseUrl,
    fetchImpl,
  });
  // Trava de segurança: uma lista vazia (ou muito menor que o esperado) apagaria o allowlist.
  if (list.cidrs.length < config.azion.minExpected) {
    throw new Error(`Network List ${list.id} retornou ${list.cidrs.length} CIDR(s), abaixo de MIN_EXPECTED_CIDRS=${config.azion.minExpected}. Nada foi alterado.`);
  }

  const results = await Promise.all(
    PROVIDERS.map(async (p): Promise<ProviderResult> => {
      const providerConfig = config[p];
      if (!providerConfig || (opts.only && !opts.only.includes(p))) return { status: 'skipped' };
      try {
        return await (RUNNERS[p] as (c: unknown, ...rest: [Cidr[], boolean, FetchLike]) => Promise<ProviderResult>)(
          providerConfig, list.cidrs, opts.apply, fetchImpl,
        );
      } catch (e) {
        return { status: 'error', error: errMsg(e) };
      }
    }),
  );
  const byProvider = Object.fromEntries(PROVIDERS.map((p, i) => [p, results[i]])) as Record<Provider, ProviderResult>;

  return {
    ok: results.every((r) => r.status !== 'error'),
    dryRun: !opts.apply,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt.getTime(),
    azion: {
      networkListId: list.id,
      name: list.name,
      ipv4: list.cidrs.filter((c) => c.family === 'ipv4').length,
      ipv6: list.cidrs.filter((c) => c.family === 'ipv6').length,
      invalid: list.invalid,
    },
    ...byProvider,
  };
}
