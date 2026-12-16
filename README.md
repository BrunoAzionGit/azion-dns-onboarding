# Azion DNS Onboarding

Wizard em React + Tailwind que lê um arquivo de zona DNS e provisiona na Azion, em ordem:
Connector → Application (Cache Settings + Rules Engine) → WAF + Firewall da migração → Workload (TLS + deployment com Firewall) → registros DNS.

Etapas: 01 Ingestão · 02 DNS Zone · 03 Connectors · 04 Segurança · 05 Workloads · 06 Execução.

O [POC Deploy](https://github.com/BrunoAzionGit/poc-deploy) tem repositório próprio e leva uma cópia de `src/lib` e dos painéis de cache e headers (`src/components/DeliverySettings.jsx`) em `src/shared/`. Uma correção nesses arquivos precisa ser levada para os dois repositórios. A etapa de Segurança (`src/lib/security.js`, `src/steps/StepSecurity.jsx`) segue a do POC Deploy (`src/lib/pocPlanner.js`, `src/steps/Security.jsx`): uma mudança nas regras vale para os dois.

## Rodar

```bash
npm install
npm test              # parsers, planner, executor e proxy
npm run dev:proxy     # proxy local em :8787 (repassa /api/v4 para api.azion.com/v4)
npm run dev           # app em :5173
```

Modo demo, sem conta e sem proxy (API simulada em memória):

```bash
npx vite --mode demo
```

## Estrutura

| Caminho | Papel |
|---|---|
| `src/lib/parsers.js` | Parser BIND (Cloudflare, Akamai) e CSV do Route 53 |
| `src/lib/planner.js` | Deduplicação de origens, Cache Settings, regras, headers, reescrita do DNS |
| `src/lib/executor.js` | Executa o plano resolvendo IDs entre passos e reaproveitando o que já existe; dry run só faz leituras |
| `src/lib/azionClient.js` | Funções `azion_*` (nomes das ferramentas do MCP) sobre a API REST v4 |
| `src/lib/mockTransport.js` | Transporte em memória do modo demo |
| `src/steps/` | As 5 telas do wizard |
| `proxy/handler.js` | Proxy com allowlist de métodos e caminhos, CORS restrito e sem log de token |
| `edge/proxy-function.js` | Código da Azion Function do proxy (só `/api/*`) |
| `scripts/deploy-proxy.mjs` | Etapa 2 do deploy: publica a Function, a instância e a regra `/api/*` |
| `azion.config.mjs` | Etapa 1 do deploy: SPA com o preset `react` |

## Regras de negócio

- 1 Connector por target único de A/CNAME proxied. O nome é o target sanitizado, e IPs ganham o prefixo `origin-`.
- 1 Application e 1 Workload por Connector. O Workload recebe todos os hostnames daquele target.
- Hostnames migrados viram `CNAME`, e a apex vira `ANAME`, apontando para o `workload_domain`. A/AAAA/CNAME originais desses hosts não são copiados.
- SOA e NS da apex nunca são copiados.
- Registros com mesmo nome e tipo viram um registro com várias entradas em `rdata`.
- Forward Cookies (enviar cookies à origem) é independente dos cookies na Cache Key e vem ligado.
- Cada Application recebe 8 regras: redirect HTTPS, origem padrão, cache de estáticos, cache de imagens, bypass, Gzip, secure headers e filtro de headers.
- Debug Rules nas Applications vem ligado (etapa 03), como no POC Deploy: o Real-Time Events mostra quais regras rodaram.
- Toda Application sai com o módulo **Application Accelerator** ligado (`modules.application_accelerator.enabled: true`). Forward Cookies, que vem ligado, e o cache variando por cookie dependem dele: sem o módulo, a criação dessas regras falha. O módulo pode gerar custo de uso na conta.
- A execução real só é liberada depois de um dry run sem erros do mesmo plano e de uma confirmação explícita.

### Segurança (etapa 04)

Mesmo Firewall do POC Deploy, **um para a zona** (`fw-<zona>`, por exemplo `fw-example-com`), com WAF do mesmo nome. Regras, nesta ordem, cada uma desligável:

1. `${network}` `is_in_list` **Azion IP Tor Exit Nodes** → `drop`. A lista é da Azion e não é criada; sem ela na conta, o dry run falha.
2. `${request_uri}` `starts_with /` → `set_rate_limit` de 100 req/s por IP. `global` soma todos os visitantes e gera aviso.
3. `${request_uri}` `does_not_match` estáticos → `set_waf` em `logging` (o "learning" da API v4) ou `blocking`. WAF `score` 2021-Q3, ruleset 1, mesma sensibilidade para as 8 ameaças.

- Debug Rules ligado por padrão. Network Shield e WAF precisam estar contratados na conta.
- O Firewall novo vai para todo Workload sem Firewall existente escolhido na etapa 05. Se todos escolherem um existente, ou a etapa estiver desligada, nada de segurança é criado.
- Os passos de segurança vêm antes dos Workloads no plano, e uma nova execução reaproveita o que já existe pelo nome.

## Versões da API (v4 e v6)

Toda conta nova da Azion nasce na API v6. A tela de token mostra o client ID e a versão da API da conta. Em conta v6, zonas e registros DNS funcionam; Connectors, Applications, Firewall e Workloads ainda não, e a execução recusa planos com esses recursos. Como a detecção funciona, o que já foi testado e o que a v6 muda: [docs/api-versions.md](docs/api-versions.md).

## Deploy na Azion

O deploy roda em duas etapas, as duas na mesma Application, com um passo antes da primeira:

0. **Soltar a regra do proxy:** `scripts/deploy-proxy.mjs --detach` remove só a regra `Proxy da API v4`. A Function e a instância ficam. O `azion deploy` ordena as regras da Application usando só as do manifest, e a API recusa a ordenação se houver uma regra fora dele (`When ordering you should provide the order for all rules.`). Entre este passo e a etapa 2, `/api/*` fica fora do ar, por cerca de um minuto. As regras da SPA ignoram `/api/*` já no manifest, então nessa janela `/api/*` não cai no Storage e nada do bucket fica em cache para essas URLs. O proxy responde com `Cache-Control: no-store`. A SPA continua no ar.

1. **SPA:** `azion deploy` com o preset `react`. Ele publica `dist/` no Storage e cria as regras de assets estáticos e o fallback para `index.html`.
2. **Proxy:** `scripts/deploy-proxy.mjs` empacota `edge/proxy-function.js` e:
   - cria (ou atualiza) a Function `dns-onboarding-proxy` e a instância dela;
   - ajusta as 2 regras do preset para ignorar `/api/*`;
   - cria a regra `Proxy da API v4`.

   Como a SPA e a API ficam no mesmo domínio, não há CORS.

```bash
AZION_TOKEN=... npm run deploy:proxy:detach # passo 0: remove a regra do proxy
npm run deploy:spa                         # etapa 1 (azion deploy --local)
AZION_TOKEN=... npm run deploy:proxy       # etapa 2, simulação: só leituras
AZION_TOKEN=... npm run deploy:proxy:apply # etapa 2, publica
AZION_TOKEN=... npm run deploy             # passo 0 e as duas etapas; a etapa 2 roda mesmo se a 1 falhar
```

A etapa 2 é idempotente: numa nova execução, ela só atualiza o código da Function. Ela lê a Application de `azion/azion.json`, que a etapa 1 preenche, ou recebe `--app-id <id>`.

Rode sempre a etapa 2 depois da etapa 1. O `azion deploy` reconcilia a Application com o manifest e pode remover a instância e a regra do proxy, além de desfazer o ajuste das regras do preset.

O manifest (`azion.config.mjs`) declara `functionsEnabled: true` na Application. Sem isso, um novo `azion deploy` tenta desligar o módulo Functions, que a instância do proxy usa, e falha com `Functions cannot be disabled as it is required by certain resources.`

No GitHub Actions, o workflow `.github/workflows/azion-deploy.yml` é manual. Ele roda testes, o passo 0, a etapa 1 e a etapa 2 e usa o secret `AZION_PERSONAL_TOKEN`. A etapa 2 roda mesmo se a etapa 1 falhar, para a regra do proxy sempre voltar.

## Pontos a validar com uma conta real

Os contratos vêm da spec pública `https://api.azion.com/v4/openapi/openapi.yaml` (v4.0.0), com estas exceções:

- O enum do schema lista variáveis como `$(request_uri)`, mas a API só aceita `${request_uri}`, como na tabela de variáveis da mesma spec.
- `POST /workspace/workloads/{id}/deployments` não está na spec. O payload segue o comando `azion create workload-deployment` da CLI.
- Nome da apex (`@`) e formato do `rdata` de TXT (sem aspas, segmentos concatenados) nos registros DNS.
- Brotli não tem behavior na API v4, então não é configurado.
- Etapa de Segurança: o `argument` do `is_in_list` recebe o ID numérico da Network List, e a criação do Firewall numa conta sem Network Shield ou WAF contratado (mesmas dúvidas do POC Deploy).
