// Deploy na Azion, numa única Application:
// - SPA (dist/) no Storage, servida pelas regras do preset react (assets estáticos + fallback para index.html);
// - Function edge/handler.js em /api/*, com o proxy da API v4. Como é o mesmo domínio, não há CORS.
// O bundler ignora build.entry quando o preset tem handler próprio, por isso o preset vai sem ele.
// `azion build` gera o bundle localmente; `azion deploy` cria os recursos na conta.
import { react } from 'azion/presets';

const PROXY_FUNCTION = 'dns-onboarding-proxy';
const PROXY_INSTANCE = 'dns-onboarding-proxy-instance';

const { handler, metadata, config: preset, ...hooks } = react;
const [presetApp] = preset.applications;

// As regras do preset (assets e fallback de rota) não podem capturar /api/*.
const notApi = { variable: '${uri}', conditional: 'and', operator: 'does_not_match', argument: '^/api/' };

const application = {
  ...presetApp,
  functionsEnabled: true,
  functionsInstances: [{ name: PROXY_INSTANCE, ref: PROXY_FUNCTION }],
  rules: {
    ...presetApp.rules,
    request: [
      ...presetApp.rules.request.map((rule) => ({ ...rule, criteria: rule.criteria.map((group) => [...group, notApi]) })),
      {
        name: 'Proxy da API v4',
        active: true,
        criteria: [[{ variable: '${uri}', conditional: 'if', operator: 'starts_with', argument: '/api/' }]],
        behaviors: [{ type: 'run_function', attributes: { value: PROXY_FUNCTION } }],
      },
    ],
  },
};

export default {
  build: {
    // metadata só aceita "name" na validação do azion.config.
    preset: { ...hooks, config: preset, metadata: { name: metadata.name } },
    entry: './edge/handler.js',
  },
  storage: preset.storage,
  connectors: preset.connectors,
  applications: [application],
  functions: [
    {
      name: PROXY_FUNCTION,
      path: './functions/handler.js',
      runtime: 'azion_js',
      executionEnvironment: 'application',
      active: true,
    },
  ],
  workloads: preset.workloads,
};
