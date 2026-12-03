// Segurança da migração: um Firewall (com WAF) para a zona, no mesmo padrão do POC Deploy
// (repositório poc-deploy, src/lib/pocPlanner.js). Regras, nesta ordem:
//   1. ${network} is_in_list "Azion IP Tor Exit Nodes" → drop (lista da Azion, só referenciada)
//   2. ${request_uri} starts_with / → set_rate_limit
//   3. ${request_uri} does_not_match estáticos → set_waf (logging por padrão)
// O Firewall vale para todo Workload que não tiver um Firewall existente escolhido na etapa de Workloads.

import { ref, sanitize } from './planner.js';

export const TOR_LIST = 'Azion IP Tor Exit Nodes';

// Estáticos que não passam pelo WAF: só gerariam ruído no modo de observação.
export const DEFAULT_WAF_EXCLUDE = '\\.(png|jpg|css|js|jpeg|gif|ico|ttf|svg|woff|woff2|ashx|asmx|svc|swf|otf|eot)(\\?.*)?$';

export const THREATS = [
  'cross_site_scripting',
  'directory_traversal',
  'evading_tricks',
  'file_upload',
  'identified_attack',
  'remote_file_inclusion',
  'sql_injection',
  'unwanted_access',
];

export const DEFAULT_SECURITY = {
  enabled: true,
  debug: true,
  tor: true,
  rateLimit: { enabled: true, limitBy: 'client_ip', rate: 100, burst: null },
  waf: { enabled: true, mode: 'logging', sensitivity: 'medium', exclude: DEFAULT_WAF_EXCLUDE },
};

// Nome do Firewall e do WAF da migração: "fw-example-com".
export const securityName = (zoneDomain) => `fw-${sanitize(zoneDomain)}`.slice(0, 60).replace(/-+$/, '');

export const hasSecurityRules = (s) => Boolean(s?.enabled && (s.tor || s.rateLimit.enabled || s.waf.enabled));

/**
 * Acrescenta ao plano a Network List (só leitura), o WAF, o Firewall e as regras.
 * Devolve o id do passo do Firewall, para o deployment referenciar, ou null sem regras.
 */
export function addSecuritySteps(add, { name, security, warnings }) {
  if (!hasSecurityRules(security)) return null;
  const group = 'security';
  const rules = [];

  if (security.tor) {
    add({
      id: 'netlist:tor',
      kind: 'netlist',
      group,
      tool: 'azion_list_network_lists',
      label: `Network List ${TOR_LIST}`,
      lookup: { tool: 'azion_list_network_lists', args: [], match: [{ name: TOR_LIST }], mustExist: true },
      args: [],
    });
    rules.push({
      name: 'Bloquear rede TOR',
      criteria: [[{ conditional: 'if', variable: '${network}', operator: 'is_in_list', argument: ref('netlist:tor') }]],
      behaviors: [{ type: 'drop' }],
    });
  }

  if (security.rateLimit.enabled) {
    const rl = security.rateLimit;
    if (rl.limitBy === 'global') {
      warnings.push(`Rate limit global: ${rl.rate} req/s somando todos os visitantes de cada Workload. Um pico normal pode virar 429.`);
    }
    rules.push({
      name: `Rate limit ${rl.rate} req/s`,
      criteria: [[{ conditional: 'if', variable: '${request_uri}', operator: 'starts_with', argument: '/' }]],
      behaviors: [
        {
          type: 'set_rate_limit',
          attributes: {
            type: 'second',
            limit_by: rl.limitBy,
            average_rate_limit: Number(rl.rate),
            ...(rl.burst ? { maximum_burst_size: Number(rl.burst) } : {}),
          },
        },
      ],
    });
  }

  if (security.waf.enabled) {
    add({
      id: 'waf',
      kind: 'waf',
      group,
      tool: 'azion_create_waf',
      label: `WAF ${name}`,
      lookup: { tool: 'azion_list_wafs', args: [], match: [{ name }] },
      args: [
        {
          name,
          active: true,
          product_version: '1.0',
          engine_settings: {
            engine_version: '2021-Q3',
            type: 'score',
            attributes: {
              rulesets: [1],
              thresholds: THREATS.map((threat) => ({ threat, sensitivity: security.waf.sensitivity })),
            },
          },
        },
      ],
    });
    rules.push({
      name: `WAF em ${security.waf.mode}`,
      criteria: [[{ conditional: 'if', variable: '${request_uri}', operator: 'does_not_match', argument: security.waf.exclude }]],
      behaviors: [{ type: 'set_waf', attributes: { waf_id: ref('waf'), mode: security.waf.mode } }],
    });
  }

  const fw = 'firewall';
  add({
    id: fw,
    kind: 'firewall',
    group,
    tool: 'azion_create_firewall',
    label: `Firewall ${name}`,
    lookup: { tool: 'azion_list_firewalls', args: [], match: [{ name }] },
    args: [
      {
        name,
        active: true,
        debug: Boolean(security.debug),
        modules: {
          network_protection: { enabled: Boolean(security.tor || security.rateLimit.enabled) },
          waf: { enabled: Boolean(security.waf.enabled) },
        },
      },
    ],
  });
  // A ordem de criação é a ordem de avaliação: TOR primeiro, depois rate limit e WAF.
  rules.forEach((rule, i) =>
    add({
      id: `fwrule:${i}`,
      kind: 'fwrule',
      group,
      tool: 'azion_create_firewall_rule',
      label: `Regra de Firewall: ${rule.name}`,
      lookup: { tool: 'azion_list_firewall_rules', args: [ref(fw)], match: [{ name: rule.name }] },
      args: [ref(fw), { active: true, ...rule }],
    }),
  );
  return fw;
}
