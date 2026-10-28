// Etapa 2 do deploy: publica o proxy da API v4 como Azion Function na Application criada pela etapa 1.
// Idempotente: cria só o que falta e atualiza o código da Function. Sem apply, só faz leituras.

export const FUNCTION_NAME = 'dns-onboarding-proxy';
export const INSTANCE_NAME = 'dns-onboarding-proxy-instance';
export const PROXY_RULE_NAME = 'Proxy da API v4';
// Regras criadas pelo preset react na etapa 1; ambas casariam /api/* se não forem ajustadas.
export const PRESET_RULES = ['Deliver Static Assets and Set Cache Policy', 'Redirect to index.html'];

const API_PREFIX = '^/api/';
const NOT_API = { variable: '${uri}', conditional: 'and', operator: 'does_not_match', argument: API_PREFIX };

const excludesApi = (group) => group.some((c) => c.operator === 'does_not_match' && c.argument === API_PREFIX);

export function proxyRuleBody(instanceId) {
  return {
    name: PROXY_RULE_NAME,
    active: true,
    criteria: [[{ variable: '${uri}', conditional: 'if', operator: 'starts_with', argument: '/api/' }]],
    behaviors: [{ type: 'run_function', attributes: { value: instanceId } }],
  };
}

// Só os campos aceitos no PATCH de critérios.
const cleanCriterion = ({ variable, conditional, operator, argument }) => ({
  variable,
  conditional,
  operator,
  ...(argument !== undefined ? { argument } : {}),
});

async function findApplication(client, appId, appName) {
  let app = appId ? await client.azion_get_application(appId) : null;
  if (!app && appName) app = (await client.azion_list_applications()).find((a) => a.name === appName);
  if (!app) throw new Error(`Application ${appId || appName} não encontrada. Rode a etapa 1 (azion deploy) antes.`);
  return app;
}

// Antes da etapa 1: tira a regra do proxy da Application. O azion deploy ordena as regras usando só as do
// manifest, e a API recusa a ordenação se existir uma regra fora dele ("When ordering you should provide
// the order for all rules"). A Function e a instância ficam; a etapa 2 recria a regra.
// Na primeira publicação a Application ainda não existe e não há nada a fazer.
export async function detachProxyRule({ client, appId, appName, apply = false, log = () => {} }) {
  let app;
  try {
    app = await findApplication(client, appId, appName);
  } catch {
    log('OK       Application ainda não existe; nada a soltar');
    return null;
  }
  const rule = (await client.azion_list_request_rules(app.id)).find((r) => r.name === PROXY_RULE_NAME);
  if (!rule) {
    log(`OK       regra "${PROXY_RULE_NAME}" não existe`);
    return null;
  }
  log(`${apply ? 'APLICANDO' : 'FARIA'}  remover a regra "${PROXY_RULE_NAME}" (id=${rule.id}); /api/* fica fora do ar até a etapa 2`);
  if (apply) await client.azion_delete_request_rule(app.id, rule.id);
  return rule;
}

export async function deployProxy({ client, appId, appName, code, apply = false, log = () => {} }) {
  const act = async (message, fn) => {
    log(`${apply ? 'APLICANDO' : 'FARIA'}  ${message}`);
    return apply ? fn() : null;
  };

  const app = await findApplication(client, appId, appName);
  log(`OK       Application ${app.name} · id=${app.id}`);

  // 1. Function
  let fn = (await client.azion_list_functions()).find((f) => f.name === FUNCTION_NAME);
  if (fn) {
    log(`OK       Function ${FUNCTION_NAME} existe · id=${fn.id}`);
    await act(`atualizar o código da Function ${FUNCTION_NAME} (${code.length} bytes)`, () =>
      client.azion_update_function(fn.id, { code, active: true }),
    );
  } else {
    fn =
      (await act(`criar a Function ${FUNCTION_NAME} (${code.length} bytes)`, () =>
        client.azion_create_function({ name: FUNCTION_NAME, code, runtime: 'azion_js', execution_environment: 'application', active: true }),
      )) || { id: '<nova function>' };
  }

  // 2. Módulo de Functions na Application
  if (app.modules?.functions?.enabled) {
    log('OK       módulo Functions já habilitado na Application');
  } else {
    await act('habilitar o módulo Functions na Application', () =>
      client.azion_update_application(app.id, { modules: { functions: { enabled: true } } }),
    );
  }

  // 3. Instância da Function na Application
  let instance = (await client.azion_list_function_instances(app.id)).find((i) => i.name === INSTANCE_NAME);
  if (instance) {
    log(`OK       instância ${INSTANCE_NAME} existe · id=${instance.id}`);
  } else {
    instance =
      (await act(`criar a instância ${INSTANCE_NAME}`, () =>
        client.azion_create_function_instance(app.id, { name: INSTANCE_NAME, function: fn.id, active: true }),
      )) || { id: '<nova instância>' };
  }

  // 4. Regras: tirar /api/* das regras do preset e apontar /api/* para a Function
  const rules = await client.azion_list_request_rules(app.id);
  for (const name of PRESET_RULES) {
    const rule = rules.find((r) => r.name === name);
    if (!rule) {
      log(`AVISO    regra "${name}" do preset não encontrada; confira se ela captura /api/*`);
      continue;
    }
    if (rule.criteria.every(excludesApi)) {
      log(`OK       regra "${name}" já ignora /api/*`);
      continue;
    }
    const criteria = rule.criteria.map((group) => (excludesApi(group) ? group : [...group, NOT_API]).map(cleanCriterion));
    await act(`ajustar a regra "${name}" para ignorar /api/*`, () => client.azion_update_request_rule(app.id, rule.id, { criteria }));
  }

  const proxyRule = rules.find((r) => r.name === PROXY_RULE_NAME);
  const body = proxyRuleBody(instance.id);
  if (!proxyRule) {
    await act(`criar a regra "${PROXY_RULE_NAME}" (/api/* → instância ${instance.id})`, () =>
      client.azion_create_request_rule(app.id, body),
    );
  } else if (String(proxyRule.behaviors?.[0]?.attributes?.value) !== String(instance.id)) {
    await act(`apontar a regra "${PROXY_RULE_NAME}" para a instância ${instance.id}`, () =>
      client.azion_update_request_rule(app.id, proxyRule.id, { behaviors: body.behaviors }),
    );
  } else {
    log(`OK       regra "${PROXY_RULE_NAME}" já aponta para a instância`);
  }

  log(apply ? 'FIM      proxy publicado.' : 'FIM      simulação: nada foi alterado. Rode com --apply para publicar.');
  return { app, fn, instance };
}
