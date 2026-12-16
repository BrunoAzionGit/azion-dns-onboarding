// azion deploy --local. Não há segredo aqui: o token vem do navegador em cada chamada.
export default {
  build: {
    preset: 'javascript',
    entry: 'index.mjs',
    bundler: 'esbuild'
  },
  functions: [
    {
      name: 'firewall-hardening',
      path: './functions/index.js', // relativo a .edge/
      runtime: 'azion_js',
      executionEnvironment: 'application',
      active: true
    }
  ],
  applications: [
    {
      name: 'firewall-hardening',
      active: true,
      functionsEnabled: true,
      rules: {
        request: [
          {
            name: 'Run firewall-hardening',
            description:
              'Executa a Function em todas as rotas ',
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
                attributes: { value: 'firewall-hardening' }
              }
            ]
          }
        ]
      },
      functionsInstances: [
        {
          name: 'firewall-hardening',
          ref: 'firewall-hardening',
          args: {}
        }
      ]
    }
  ],
  workloads: [
    {
      name: 'firewall-hardening',
      active: true,
      infrastructure: 1,
      deployments: [
        {
          name: 'firewall-hardening',
          current: true,
          active: true,
          strategy: {
            type: 'default',
            attributes: { application: 'firewall-hardening' }
          }
        }
      ]
    }
  ]
}
