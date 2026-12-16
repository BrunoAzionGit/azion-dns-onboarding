# Versões da API Azion: como identificamos e quais suportamos

Vale para o POC Deploy e o DNS Onboarding. Os dois usam o mesmo código: `apiVersion.js`, `client.js` e `proxy/handler.js` (POC Deploy em `src/shared/lib/`, DNS Onboarding em `src/lib/`).

## Versões suportadas

| Versão | Base | Status no app | Observação |
|---|---|---|---|
| **v4** | `https://api.azion.com/v4` | **Suportada** (criação e remoção) | Contas criadas antes da v6. É a versão padrão quando a detecção não decide. |
| **v6** | `https://api.azion.com/v6` | **Detectada, ainda não suportada** | Toda conta nova nasce na v6. A Azion marca a v6 como *Experimental*: o contrato pode mudar. |
| v3 e anteriores | — | Não usadas | O app nunca chamou a v3. |

A tabela de verdade é `API_VERSIONS` em `src/shared/lib/apiVersion.js` (no DNS Onboarding, `src/lib/apiVersion.js`). Quando uma versão passar a ser suportada, mude `supported` lá e atualize esta tabela.

## Como identificamos a versão da conta

A versão é da **conta dona do token**, e quem decide é a Azion por uma flag na conta (`use_v6_configurations`). Cada conta usa uma versão só. A versão que a conta não usa recusa as rotas de configuração com:

```
HTTP 400
{"errors":[{"status":"400","code":"10111","title":"Feature Not Available",
            "detail":"The Edge API v4 feature is not available."}]}   ← conta v6 chamando a v4
            "detail":"The Edge API v6 feature is not available."}]}   ← conta v4 chamando a v6
```

Quando o token é validado, o app faz duas leituras em paralelo, pelo proxy:

```
GET /api/v4/workspace/applications?page_size=1   →  api.azion.com/v4/...
GET /api/v6/workspace/applications?page_size=1   →  api.azion.com/v6/...
```

| v4 | v6 | Resultado |
|---|---|---|
| 200 | 400 `10111` | **v4** (detectada) |
| 400 `10111` | 200 | **v6** (detectada) |
| 200 | outro erro (timeout, 5xx) | v4 (detectada: a v4 só responde 200 em conta v4) |
| outro erro | 200 | v6 (detectada: a v6 só responde 200 em conta v6) |
| 401 | 401 | token inválido: a validação falha, como antes |
| 200 | 200 | v4, marcada como *presumida* (não deveria acontecer) |
| outro erro | outro erro | v4, marcada como *presumida* (ex.: token sem permissão de leitura de Applications) |

Em paralelo, `GET /iam/account` diz **qual conta** é (`client_id`, nome). A tela de token mostra os dois:

> Token validado · client ID 1234x (Loja Exemplo) · API v4 · …

### O que não serve para identificar a versão

- **`/iam/account`**: responde igual na v4 e na v6, para os dois tipos de conta, com os mesmos campos (`account_type` vem `client` nos dois). Não tem campo de versão.
- **Cabeçalho `x-api-version`**: vem `-` nas duas.
- **`/workspace/dns/zones`**: responde 200 nas duas versões para os dois tipos de conta. Era a rota da antiga validação de token, e por isso um token v6 passava na validação e falhava depois.
- **Variável criada na conta** (ex.: `VERSION=V6`): depende de alguém criar a variável à mão, não existe em conta nova e pode ficar desatualizada se a conta migrar. Para ler a variável a ferramenta já precisa chamar a v6, e essa chamada já responde a pergunta.

## O que acontece com cada versão

- **v4:** segue como sempre.
- **v6, no POC Deploy:** a tela de token para e explica que a conta está na API v6 e ainda não é suportada. A remoção de uma POC também confere a conta e a versão do token antes de apagar qualquer coisa.
- **v6, no DNS Onboarding:** zonas e registros DNS funcionam numa conta v6, porque `/v4/workspace/dns` responde. Connectors, Applications, Firewall e Workloads ainda não. A tela de token avisa, e a execução recusa planos com esses recursos.
- **Sem decisão (presumida):** segue como v4 e mostra "(presumida)" na tela.

## O proxy

`proxy/handler.js` atende `/api/v4/*` e `/api/v6/*`, cada versão com a sua allowlist. Na v6 a allowlist (`ALLOWED_V6`) tem só `GET /workspace/applications`, a leitura da detecção. Nenhuma escrita é liberada na v6 até ela ser suportada.

## Diferenças da v6 que o suporte vai precisar tratar

Fonte: `https://api.azion.com/v6/openapi/openapi.yaml` (6.0.0) e as sondas de 16/12/2026.

- **Publicação:** `POST /workspace/workloads/{id}/deployments` não existe. O fluxo vira Deployment → Release (lista de recursos com `version_id`) → `build_and_activate`. O Workload aponta para environment + deployment em `bindings`.
- **Versões:** Applications, Firewalls, WAFs, Functions, Network Lists e Connectors nascem como rascunho (`version_state: "draft"`, `product_version: "6.0"`) e precisam de build.
- **Environments:** a conta v6 já vem com 2 environments criados.
- **DNS:** não está na spec v6, mas `/v4/workspace/dns` e `/v6/workspace/dns` respondem para conta v6.
- **Removidos na v6:** clone de Application, Firewall e WAF; `/wafs/{id}/attacks`.
- **Variáveis:** `/v6/variables`, com escopo, versões e operações em lote.

## Como repetir o teste

`se-tools-portal/scripts/probe-api-version.mjs` faz só GETs e pede o token sem eco. Rode uma vez com cada tipo de conta e compare os JSON gerados (não faça commit deles):

```bash
node scripts/probe-api-version.mjs conta-v4
node scripts/probe-api-version.mjs conta-v6
```

Resultado de 16/12/2026:

| Chamada | Conta v4 | Conta v6 |
|---|---|---|
| `/v4/workspace/applications`, `workloads`, `firewalls` | 200 | 400 `10111` |
| `/v6/workspace/applications`, `workloads`, `firewalls` | 400 `10111` | 200 |
| `/v6/deployments`, `/v6/environments` | 403 `10003` "v6 Flag Required… use_v6_configurations" | 200 |
| `/v6/variables` | 400 `10111` | 200 |
| `/v4/iam/account`, `/v6/iam/account` | 200 (iguais) | 200 (iguais) |
| `/v4/workspace/dns/zones`, `/v6/workspace/dns/zones` | 200 | 200 |
