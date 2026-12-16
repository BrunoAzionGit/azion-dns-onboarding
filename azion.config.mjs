// Etapa 1 do deploy: `azion deploy` publica a SPA com o preset react
// (dist/ no Storage, regras de assets estáticos e fallback para index.html).
// A config fica explícita porque a CLI substitui os placeholders (azion-dns-onboarding etc.) no texto deste arquivo.
// A Function do proxy em /api/* é a etapa 2: `npm run deploy:proxy` (ver scripts/deploy-proxy.mjs).
export default {
  build: {
    preset: 'react'
  },
  storage: [
    {
      name: 'dns-onboarding',
      prefix: '20261216013834',
      dir: './.edge/assets',
      workloadsAccess: 'read_only'
    }
  ],
  connectors: [
    {
      name: 'azion-dns-onboarding',
      active: true,
      type: 'storage',
      attributes: {
        bucket: 'dns-onboarding',
        prefix: '20261216013834'
      }
    }
  ],
  applications: [
    {
      name: 'azion-dns-onboarding',
      // A Function do proxy (/api/*, etapa 2) depende do módulo Functions. Sem isto, o azion deploy
      // tenta desligar o módulo e falha com "Functions cannot be disabled as it is required by certain resources."
      functionsEnabled: true,
      cache: [
        {
          name: 'azion-dns-onboarding',
          browser: {
            maxAgeSeconds: 7200
          },
          edge: {
            maxAgeSeconds: 7200
          }
        },
        // index.html: o navegador revalida sempre (os assets têm hash no nome e ficam no cache acima).
        // Sem isso, o navegador guardava o index antigo e não via a versão nova depois do deploy.
        {
          name: 'azion-dns-onboarding-html',
          browser: {
            maxAgeSeconds: 0
          },
          edge: {
            maxAgeSeconds: 60
          }
        }
      ],
      // As duas regras ignoram /api/* já no manifest. Assim, na janela do deploy em que a regra do proxy
      // está solta, /api/* não cai no Storage e nenhuma resposta do bucket fica em cache para essas URLs.
      rules: {
        request: [
          {
            name: 'Deliver Static Assets and Set Cache Policy',
            description:
              'Deliver static assets directly from storage and set cache policy',
            active: true,
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument:
                    '\\.(jpg|jpeg|png|gif|bmp|webp|svg|ico|ttf|otf|woff|woff2|eot|pdf|doc|docx|xls|xlsx|ppt|pptx|mp4|webm|mp3|wav|ogg|css|js|json|xml|txt|csv|zip|rar|7z|tar|gz|webmanifest|map|md|yaml|yml)$'
                },
                {
                  variable: '${uri}',
                  conditional: 'and',
                  operator: 'does_not_match',
                  argument: '^/api/'
                }
              ]
            ],
            behaviors: [
              {
                type: 'set_connector',
                attributes: {
                  value: 'azion-dns-onboarding'
                }
              },
              {
                type: 'set_cache_policy',
                attributes: {
                  value: 'azion-dns-onboarding'
                }
              },
              {
                type: 'deliver'
              }
            ]
          },
          {
            name: 'Redirect to index.html',
            description:
              'Handle all routes by rewriting to index.html for client-side routing',
            active: true,
            criteria: [
              [
                {
                  variable: '${uri}',
                  conditional: 'if',
                  operator: 'matches',
                  argument: '^\\/'
                },
                {
                  variable: '${uri}',
                  conditional: 'and',
                  operator: 'does_not_match',
                  argument: '^/api/'
                }
              ]
            ],
            behaviors: [
              {
                type: 'set_connector',
                attributes: {
                  value: 'azion-dns-onboarding'
                }
              },
              {
                type: 'set_cache_policy',
                attributes: {
                  value: 'azion-dns-onboarding-html'
                }
              },
              {
                type: 'rewrite_request',
                attributes: {
                  value: '/index.html'
                }
              }
            ]
          }
        ],
        response: []
      }
    }
  ],
  workloads: [
    {
      name: 'azion-dns-onboarding',
      active: true,
      infrastructure: 1,
      deployments: [
        {
          name: 'azion-dns-onboarding',
          current: true,
          active: true,
          strategy: {
            type: 'default',
            attributes: {
              application: 'azion-dns-onboarding'
            }
          }
        }
      ]
    }
  ]
}
