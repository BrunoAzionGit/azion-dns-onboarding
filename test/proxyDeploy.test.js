import { describe, expect, it } from 'vitest';
import { FUNCTION_NAME, INSTANCE_NAME, PROXY_RULE_NAME, deployProxy, detachProxyRule } from '../scripts/proxyDeploy.js';

// Conta fictícia no estado deixado pela etapa 1 (preset react).
function fakeAccount() {
  const state = {
    app: { id: 10, name: 'azion-dns-onboarding', modules: { functions: { enabled: false } } },
    functions: [],
    instances: [],
    rules: [
      {
        id: 1,
        name: 'Deliver Static Assets and Set Cache Policy',
        criteria: [[{ variable: '${uri}', conditional: 'if', operator: 'matches', argument: '\\.(js|css)$' }]],
        behaviors: [{ type: 'deliver' }],
      },
      {
        id: 2,
        name: 'Redirect to index.html',
        criteria: [[{ variable: '${uri}', conditional: 'if', operator: 'matches', argument: '^\\/' }]],
        behaviors: [{ type: 'rewrite_request', attributes: { value: '/index.html' } }],
      },
    ],
  };
  const writes = [];
  let next = 100;
  const client = {
    azion_get_application: async (id) => (id === state.app.id ? state.app : null),
    azion_list_applications: async () => [state.app],
    azion_list_functions: async () => state.functions,
    azion_list_function_instances: async () => state.instances,
    azion_list_request_rules: async () => state.rules,
    azion_create_function: async (body) => {
      writes.push(['create_function', body]);
      const f = { id: ++next, ...body };
      state.functions.push(f);
      return f;
    },
    azion_update_function: async (id, body) => writes.push(['update_function', id, body]),
    azion_update_application: async (id, body) => {
      writes.push(['update_application', id, body]);
      state.app.modules.functions.enabled = true;
    },
    azion_create_function_instance: async (appId, body) => {
      writes.push(['create_instance', appId, body]);
      const i = { id: ++next, ...body };
      state.instances.push(i);
      return i;
    },
    azion_update_request_rule: async (appId, ruleId, body) => {
      writes.push(['update_rule', ruleId, body]);
      Object.assign(state.rules.find((r) => r.id === ruleId), body);
    },
    azion_create_request_rule: async (appId, body) => {
      writes.push(['create_rule', body]);
      state.rules.push({ id: ++next, ...body });
    },
    azion_delete_request_rule: async (appId, ruleId) => {
      writes.push(['delete_rule', ruleId]);
      state.rules = state.rules.filter((r) => r.id !== ruleId);
    },
  };
  return { client, state, writes };
}

describe('deployProxy', () => {
  it('simulação não escreve nada', async () => {
    const { client, writes } = fakeAccount();
    const lines = [];
    await deployProxy({ client, appId: 10, code: 'export default {}', log: (l) => lines.push(l) });
    expect(writes).toEqual([]);
    expect(lines.filter((l) => l.startsWith('FARIA'))).toHaveLength(6);
  });

  it('publica Function, instância e regras na primeira vez', async () => {
    const { client, state, writes } = fakeAccount();
    await deployProxy({ client, appId: 10, code: 'export default {}', apply: true });
    expect(writes.map((w) => w[0])).toEqual([
      'create_function',
      'update_application',
      'create_instance',
      'update_rule',
      'update_rule',
      'create_rule',
    ]);
    expect(writes[0][1]).toMatchObject({ name: FUNCTION_NAME, execution_environment: 'application' });
    const instance = state.instances.find((i) => i.name === INSTANCE_NAME);
    expect(instance.function).toBe(state.functions[0].id);
    // As regras do preset passam a ignorar /api/*.
    for (const rule of state.rules.slice(0, 2)) {
      expect(rule.criteria[0].at(-1)).toEqual({ variable: '${uri}', conditional: 'and', operator: 'does_not_match', argument: '^/api/' });
    }
    const proxyRule = state.rules.find((r) => r.name === PROXY_RULE_NAME);
    expect(proxyRule.behaviors).toEqual([{ type: 'run_function', attributes: { value: instance.id } }]);
  });

  it('segunda execução só atualiza o código', async () => {
    const { client, writes } = fakeAccount();
    await deployProxy({ client, appId: 10, code: 'v1', apply: true });
    writes.length = 0;
    await deployProxy({ client, appId: 10, code: 'v2', apply: true });
    expect(writes).toEqual([['update_function', 101, { code: 'v2', active: true }]]);
  });

  it('falha com mensagem clara sem a etapa 1', async () => {
    const { client } = fakeAccount();
    await expect(deployProxy({ client, appId: 999, code: 'x' })).rejects.toThrow(/Rode a etapa 1/);
  });
});

describe('detachProxyRule', () => {
  it('remove só a regra do proxy e a etapa 2 recria', async () => {
    const { client, state, writes } = fakeAccount();
    await deployProxy({ client, appId: 10, code: 'v1', apply: true });
    const instance = state.instances[0];
    writes.length = 0;

    await detachProxyRule({ client, appId: 10, apply: true });
    expect(writes.map((w) => w[0])).toEqual(['delete_rule']);
    expect(state.rules.map((r) => r.name)).not.toContain(PROXY_RULE_NAME);
    expect(state.functions).toHaveLength(1);
    expect(state.instances).toEqual([instance]);

    writes.length = 0;
    await deployProxy({ client, appId: 10, code: 'v2', apply: true });
    expect(writes.map((w) => w[0])).toEqual(['update_function', 'create_rule']);
    expect(state.rules.find((r) => r.name === PROXY_RULE_NAME).behaviors[0].attributes.value).toBe(instance.id);
  });

  it('simulação não remove; sem regra ou sem Application não faz nada', async () => {
    const { client, writes } = fakeAccount();
    await detachProxyRule({ client, appId: 10, apply: true });
    await detachProxyRule({ client, appId: 999, apply: true });
    await deployProxy({ client, appId: 10, code: 'v1', apply: true });
    writes.length = 0;
    const lines = [];
    await detachProxyRule({ client, appId: 10, log: (l) => lines.push(l) });
    expect(writes).toEqual([]);
    expect(lines.join()).toMatch(/FARIA {2}remover a regra/);
  });
});
