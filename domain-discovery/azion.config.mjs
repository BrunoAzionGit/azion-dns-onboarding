// Deploy com `azion deploy --local` (preset typescript): empacota index.ts em .edge/functions/index.js
// e cria Function + instância, Application com a regra que roda a Function em todas as rotas, e Workload.
// O DISCOVERY_TOKEN NÃO fica aqui: é Environment Variable secret da conta (ver README).
export default {
  build: {
    preset: 'typescript',
    entry: 'index.ts',
    bundler: 'esbuild'
  },
  functions: [
    {
      name: 'domain-discovery',
      path: './functions/index.js', // relativo a .edge/
      runtime: 'azion_js',
      executionEnvironment: 'application',
      active: true
    }
  ],
  applications: [
    {
      name: 'domain-discovery',
      active: true,
      functionsEnabled: true,
      rules: {
        request: [
          {
            name: 'Run domain-discovery',
            description: 'Executa a Function em todas as rotas (/, /health, /discover, /probe)',
            active: true,
            criteria: [[{ variable: '${uri}', conditional: 'if', operator: 'matches', argument: '^/' }]],
            behaviors: [{ type: 'run_function', attributes: { value: 'domain-discovery' } }]
          }
        ]
      },
      // Só ajustes que não são segredo (vão para o git): timeouts e limite de hosts.
      functionsInstances: [
        {
          name: 'domain-discovery',
          ref: 'domain-discovery',
          args: {
            // CT_TIMEOUT_MS: 15000,
            // HTTP_TIMEOUT_MS: 6000,
            // MAX_HOSTS: 1500,
          }
        }
      ]
    }
  ],
  workloads: [
    {
      name: 'domain-discovery',
      active: true,
      infrastructure: 1,
      deployments: [
        {
          name: 'domain-discovery',
          current: true,
          active: true,
          strategy: { type: 'default', attributes: { application: 'domain-discovery' } }
        }
      ]
    }
  ]
}
