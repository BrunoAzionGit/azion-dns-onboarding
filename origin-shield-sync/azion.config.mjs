// Deploy com `azion deploy --local` (preset typescript): empacota index.ts em .edge/functions/index.js
// e cria Function + instância, Application com a regra que roda a Function em todas as rotas, e Workload.
// As credenciais NÃO ficam aqui: são Environment Variables da conta (ver README e scripts/push-variables.mjs).
export default {
  build: {
    preset: 'typescript',
    entry: 'index.ts',
    bundler: 'esbuild'
  },
  functions: [
    {
      name: 'origin-shield-sync',
      path: './functions/index.js', // relativo a .edge/
      runtime: 'azion_js',
      executionEnvironment: 'application',
      active: true
    }
  ],
  applications: [
    {
      name: 'origin-shield-sync',
      active: true,
      functionsEnabled: true,
      rules: {
        request: [
          {
            name: 'Run origin-shield-sync',
            description:
              'Executa a Function em todas as rotas (/health, /plan, /sync)',
            active: true,
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument: '^/'
                }
              ]
            ],
            behaviors: [
              {
                type: 'run_function',
                attributes: { value: 'origin-shield-sync' }
              }
            ]
          }
        ]
      },
      // Os args usam as mesmas chaves do .env e têm precedência sobre as Environment Variables.
      // Ponha aqui só o que não é segredo: este arquivo vai para o git. Segredos ficam como variáveis secret.
      functionsInstances: [
        {
          name: 'origin-shield-sync',
          ref: 'origin-shield-sync',
          args: {
            // AWS_REGION: 'sa-east-1',
            // AWS_SECURITY_GROUP_IDS: ['sg-0123456789abcdef0', 'sg-0fedcba9876543210'],
            // AWS_PORTS: [443],
            // AZURE_RESOURCE_GROUP: 'rg-web',
            // AZURE_NSG_NAME: 'nsg-web',
          }
        }
      ]
    }
  ],
  workloads: [
    {
      name: 'origin-shield-sync',
      active: true,
      infrastructure: 1,
      deployments: [
        {
          name: 'origin-shield-sync',
          current: true,
          active: true,
          strategy: {
            type: 'default',
            attributes: { application: 'origin-shield-sync' }
          }
        }
      ]
    }
  ]
}
