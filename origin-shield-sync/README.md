# origin-shield-sync

> Em produção em **https://shieldsync.azion.app**. Guia completo de uso: [`docs/shieldsync-docs.html`](docs/shieldsync-docs.html).

Azion Function que mantém o allowlist das origens na AWS, Azure, Google Cloud e OCI alinhado com a Network List **Azion Origin Shield** (ID 187):

1. **Azion:** lê `GET https://api.azionapi.net/network_lists/187` e extrai `items_values` (IPv4 e IPv6).
2. **AWS (Security Groups) e OCI (Network Security Groups):** cada CIDR vira uma regra por porta. A lista é dividida em lotes e distribuída entre os grupos informados. Sai o que deixou a lista e entra o que é novo.
3. **Azure (NSG) e Google Cloud (VPC firewall rule):** uma regra recebe a lista inteira, em `sourceAddressPrefixes` (Azure) ou `sourceRanges` (GCP).

Cada nuvem é opcional: só roda a que tiver as variáveis configuradas.

Não usa SDK, e todas as assinaturas são feitas com WebCrypto:

| Nuvem | Autenticação |
|---|---|
| AWS | API Query do EC2 com assinatura SigV4 |
| Azure | Azure Resource Manager com token OAuth `client_credentials` |
| GCP | Compute API com JWT RS256 da service account, trocado por token OAuth |
| OCI | API Core com HTTP Signature (RSA-SHA256) da API key |

Por isso o bundle tem ~38 KiB e roda no runtime das Functions sem polyfills.

> A API v3 da Azion (`api.azionapi.net`) será descontinuada. Quando migrar para a v4, troque `AZION_API_BASE` e confira o ID e o formato da lista em `src/azion.ts`.

## Endpoints

| Rota | Auth | O que faz |
|---|---|---|
| `GET /` | não (a página pede o token) | Painel: formulário de configuração, chama `/plan` ou `/sync` e mostra o relatório em tabelas |
| `GET /health` | não | Responde `{ "ok": true }`. Não chama nenhum provedor. |
| `GET /plan` ou `POST /plan` | `Bearer SYNC_TOKEN` | Dry run: lê a Azion e as nuvens e devolve o que mudaria. |
| `POST /sync` | `Bearer SYNC_TOKEN` | Aplica as mudanças. `POST /sync?dryRun=1` equivale a `/plan`. |

As duas rotas aceitam `?only=aws,gcp` para rodar só algumas nuvens (`aws`, `azure`, `gcp`, `oci`). É útil para agendar cada nuvem separadamente se a execução completa ficar longa.

A resposta é um relatório JSON com contagens, CIDRs adicionados e removidos por SG/regra e o status de cada provedor (`ok`, `noop`, `error` ou `skipped`). O status HTTP é 200 se nenhum provedor falhou e 502 caso contrário. Credenciais nunca aparecem no relatório.

## Configuração pelo navegador

O painel (`GET /`) tem um formulário com todas as variáveis abaixo, agrupadas por nuvem. Ao clicar em **Ver plano** ou **Aplicar**, os campos preenchidos vão no corpo do POST:

```json
{ "config": { "AWS_ACCESS_KEY_ID": "AKIA…", "AWS_SECURITY_GROUP_IDS": "sg-a,sg-b" } }
```

Regras:

- **Precedência:** corpo do POST, depois args da instância, depois Environment Variables da Azion (ou `.env` local). Campo vazio usa o valor do servidor.
- **O `SYNC_TOKEN` continua obrigatório** e só vem do servidor. A autenticação acontece antes de o corpo ser lido.
- **Allowlist:** só as chaves de `src/fields.ts` são aceitas. `SYNC_TOKEN`, `AZION_API_BASE` e qualquer outra chave são recusadas com 400. O `token_uri` da chave JSON do GCP é ignorado: o JWT vai sempre para `oauth2.googleapis.com`. O corpo tem limite de 64 KB.
- **Segredos:** campos marcados como *segredo* ficam só na memória da aba. Eles não são gravados no navegador nem no servidor, e o relatório não os inclui. O relatório traz só os **nomes** dos campos que vieram do navegador (`configFromRequest`).
- **Lembrar campos:** a opção *Lembrar os campos que não são segredo* guarda região, SGs, portas etc. no `localStorage` daquele navegador.
- **Carregar .env:** lê um arquivo `.env` no próprio navegador e preenche o formulário. Nada é enviado até você clicar em **Ver plano** ou **Aplicar**.

Na Function publicada, o tráfego é HTTPS e a requisição é de mesma origem: o painel e a API ficam no mesmo domínio, e não há CORS. Quem tem o `SYNC_TOKEN` e as credenciais consegue disparar uma sincronização. Por isso, para execuções agendadas, continue usando as Environment Variables `secret`.

## Variáveis de ambiente

Na Function, cada chave é procurada primeiro nos **args da Function Instance** (`ctx.args`) e depois nas **Environment Variables** da conta (`Azion.env.get`). Localmente, vêm do `.env` (copie de `.env.example`).

Os args usam as mesmas chaves das variáveis de ambiente. Listas e números são aceitos:

```json
{
  "AWS_REGION": "sa-east-1",
  "AWS_SECURITY_GROUP_IDS": ["sg-0123456789abcdef0", "sg-0fedcba9876543210"],
  "AWS_PORTS": [80, 443],
  "AZURE_RESOURCE_GROUP": "rg-web",
  "AZURE_NSG_NAME": "nsg-web"
}
```

Credenciais nos args funcionam, mas os args ficam em texto aberto na Function Instance: qualquer pessoa com acesso à Application no Console ou na API consegue lê-los, e no `azion.config.mjs` eles iriam para o git. A divisão recomendada é:

- **Args da instância:** o que identifica o alvo (região, SGs, portas, resource group, NSG). Isso permite várias instâncias da mesma Function, uma por ambiente ou cliente.
- **Environment Variables `secret`:** `AZION_TOKEN`, `SYNC_TOKEN`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET`. Um provedor só roda se todas as variáveis obrigatórias dele estiverem definidas. Se só parte estiver, a execução falha com a lista do que falta.

### Azion e proteção

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `AZION_TOKEN` | sim | | Personal token com leitura de Network Lists |
| `AZION_NETWORK_LIST_ID` | | `187` | ID da lista Origin Shield |
| `AZION_API_BASE` | | `https://api.azionapi.net` | Base da API v3 |
| `MIN_EXPECTED_CIDRS` | | `1` | Aborta **antes de alterar qualquer coisa** se a lista vier com menos CIDRs que isso. Evita apagar o allowlist se a API devolver uma lista vazia. Use um valor próximo do tamanho real, por exemplo 80% dele. |
| `SYNC_TOKEN` | sim (HTTP) | | Segredo exigido em `/plan` e `/sync`. Gere com `openssl rand -hex 32`. |

### AWS

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `AWS_ACCESS_KEY_ID` | sim | | |
| `AWS_SECRET_ACCESS_KEY` | sim | | |
| `AWS_SESSION_TOKEN` | | | Só para credenciais temporárias |
| `AWS_REGION` | sim | | Região dos SGs, ex. `sa-east-1` |
| `AWS_SECURITY_GROUP_IDS` | sim | | `sg-aaa,sg-bbb,…`. A ordem define a ordem de preenchimento. |
| `AWS_PORTS` | | `443` | `80,443` ou faixas `8000-8010` |
| `AWS_PROTOCOL` | | `tcp` | `tcp` ou `udp` |
| `AWS_BATCH_SIZE` | | `50` | Máximo de CIDRs por SG, por família (IPv4/IPv6) |
| `AWS_MAX_RULES_PER_SG` | | `60` | Cota *Inbound rules per security group* da conta |
| `AWS_RULE_DESCRIPTION` | | `azion-origin-shield` | Marcador das regras gerenciadas |

Política IAM mínima:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["ec2:DescribeSecurityGroups", "ec2:DescribeSecurityGroupRules"], "Resource": "*" },
    {
      "Effect": "Allow",
      "Action": ["ec2:AuthorizeSecurityGroupIngress", "ec2:RevokeSecurityGroupIngress"],
      "Resource": "arn:aws:ec2:<região>:<conta>:security-group/*",
      "Condition": { "StringEquals": { "aws:ResourceTag/azion-origin-shield": "managed" } }
    }
  ]
}
```

A `Condition` é opcional. Com ela, a chave só consegue alterar SGs que tenham a tag `azion-origin-shield=managed`.

### Azure

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `AZURE_TENANT_ID` | sim | | |
| `AZURE_CLIENT_ID` | sim | | App registration (service principal) |
| `AZURE_CLIENT_SECRET` | sim | | |
| `AZURE_SUBSCRIPTION_ID` | sim | | |
| `AZURE_RESOURCE_GROUP` | sim | | |
| `AZURE_NSG_NAME` | sim | | |
| `AZURE_RULE_NAME` | | `allow-azion-origin-shield` | Regra a atualizar (é criada se não existir) |
| `AZURE_RULE_PRIORITY` | | `200` | Só usada ao **criar** a regra |
| `AZURE_PORTS` | | `443` | Só usada ao **criar** a regra |
| `AZURE_IPV6_MODE` | | `separate` | `separate`: IPv6 vai para `<nome>-ipv6` (prioridade + 1). `same`: tudo numa regra só. `skip`: ignora IPv6. |

O service principal precisa de `Microsoft.Network/networkSecurityGroups/read` e `Microsoft.Network/networkSecurityGroups/securityRules/read|write` no NSG. O papel *Network Contributor* restrito ao NSG atende.

### Google Cloud

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `GCP_SERVICE_ACCOUNT_JSON` | sim | | Conteúdo da chave JSON da service account |
| `GCP_PROJECT_ID` | | `project_id` da chave | Projeto da VPC |
| `GCP_FIREWALL_RULE` | | `allow-azion-origin-shield` | Regra a atualizar (é criada se não existir). Até 58 caracteres, para caber o sufixo `-ipv6`. |
| `GCP_NETWORK` | | `default` | Só usada ao **criar**. Aceita o nome da rede ou `projects/…/global/networks/…` (VPC compartilhada). |
| `GCP_PRIORITY` | | `1000` | Só usada ao **criar** (menor = mais prioritária) |
| `GCP_PORTS` / `GCP_PROTOCOL` | | `443` / `tcp` | Só usadas ao **criar** |
| `GCP_TARGET_TAGS` | | | `web,api`. Só usada ao **criar**. Vazio = todas as instâncias da rede. |
| `GCP_IPV6_MODE` | | `separate` | Igual a `AZURE_IPV6_MODE` |
| `GCP_MAX_RANGES_PER_RULE` | | `5000` | Trava de tamanho por regra. Confira o limite atual na página de quotas do GCP. |

Uma regra existente só tem `sourceRanges` trocado por `PATCH`. Rede, portas, prioridade e tags não são mexidas. A gravação é assíncrona, e o relatório traz o status da Operation (`RUNNING`/`DONE`).

Permissões da service account: `compute.firewalls.get`, `compute.firewalls.create`, `compute.firewalls.update` e `compute.networks.updatePolicy`. O papel *Compute Security Admin* (`roles/compute.securityAdmin`) atende. Um papel customizado com só essas 4 permissões é o mínimo.

### OCI

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `OCI_TENANCY_OCID` | sim | | |
| `OCI_USER_OCID` | sim | | Usuário dono da API key |
| `OCI_FINGERPRINT` | sim | | Fingerprint da API key (`aa:bb:…`) |
| `OCI_PRIVATE_KEY` | sim | | PEM da API key, PKCS#8 ou PKCS#1 e sem senha. `\n` literal é aceito. |
| `OCI_REGION` | sim | | Ex.: `sa-saopaulo-1` |
| `OCI_NSG_IDS` | sim | | OCIDs dos NSGs, separados por vírgula. A ordem define a ordem de preenchimento. |
| `OCI_PORTS` / `OCI_PROTOCOL` | | `443` / `tcp` | |
| `OCI_BATCH_SIZE` | | `50` | Máximo de CIDRs por NSG (IPv4 + IPv6) |
| `OCI_MAX_RULES_PER_NSG` | | `120` | Cota de regras por NSG, contando entrada **e** saída. Confira o valor do seu tenancy em *Limits, Quotas and Usage*. |
| `OCI_RULE_DESCRIPTION` | | `azion-origin-shield` | Marcador das regras gerenciadas |

Política IAM mínima:

```
Allow group origin-shield-sync to manage network-security-groups in compartment <compartimento>
```

## Como a distribuição funciona (AWS e OCI)

- **Só regras marcadas.** A Function só cria, mantém e remove regras de entrada cuja descrição é o marcador (`AWS_RULE_DESCRIPTION` / `OCI_RULE_DESCRIPTION`). Qualquer outra regra do grupo (SSH, ALB, saída etc.) fica intocada, mas ocupa espaço na cota.
- **Capacidade por grupo.** Cada CIDR gera 1 regra por porta. A capacidade de um grupo é `min(lote, ⌊(cota − regras não gerenciadas) ÷ nº de portas⌋)`.
  - **AWS:** a cota de 60 vale separadamente para IPv4 e IPv6. Com as portas `80,443`, cabem 30 CIDRs por SG, não 50.
  - **OCI:** a cota é uma só por NSG, somando IPv4, IPv6 e as regras de saída.
- **Alocação sticky.** Um CIDR que já está num grupo permanece nele. Só os CIDRs novos são distribuídos, em lotes, nos grupos com espaço. Assim cada execução mexe apenas no que mudou na lista, e remover antes de adicionar é seguro: só sai o que deixou a lista ou estava duplicado.
- **Tudo ou nada no plano.** Se a capacidade somada dos grupos não comporta a lista, o plano retorna erro e nada é alterado naquela nuvem. Para resolver, adicione grupos, peça aumento de cota e ajuste `AWS_MAX_RULES_PER_SG` / `OCI_MAX_RULES_PER_NSG`, ou reduza as portas.
- **Mesmos recursos.** Todos os grupos precisam estar associados aos mesmos recursos (ENI/VNIC, load balancer, instâncias), porque cada um carrega só uma parte da lista. O padrão é até 5 SGs por ENI e 5 NSGs por VNIC. O relatório avisa se os grupos estão em VPCs/VCNs diferentes.

## Execução local

Requer Node ≥ 22.18, que executa `.ts` sem build.

Para ver o painel sem nenhuma credencial, use o modo demo. Ele simula as APIs da Azion, AWS, Azure, GCP e OCI em memória:
- 120 CIDRs IPv4 e 1 IPv6;
- 3 SGs e 3 NSGs;
- uma regra SSH na AWS e uma regra de saída na OCI que não pertencem à sincronização.

O GCP e a OCI simulados validam as assinaturas JWT e HTTP Signature com um par de chaves gerado na hora.

```bash
cd origin-shield-sync
npm install
npm run dev:demo          # http://localhost:8788, token "demo"
```

No painel, clique em **Ver plano**, depois em **Aplicar** e por fim em **Simular troca de 5 IPs**. O plano seguinte mostra só 5 revogações e 5 adições, no mesmo SG.

Com as APIs reais:

```bash
cp .env.example .env      # preencha
npm test                  # testes unitários + fluxo completo com APIs simuladas
npm run typecheck
npm run build:check       # empacota como o runtime das Functions (plataforma neutra)
npm run plan              # dry run contra as APIs reais
npm run sync              # aplica
npm run dev               # servidor local em :8788 com o mesmo handler da Function
```

Com `npm run dev` em execução:

```bash
curl -s -H "Authorization: Bearer $SYNC_TOKEN" http://localhost:8788/plan
curl -s -X POST -H "Authorization: Bearer $SYNC_TOKEN" http://localhost:8788/sync
```

## Deploy na Azion

1. **Login na CLI** (uma vez):

   ```bash
   npx azion login
   ```

2. **Cadastrar as variáveis** como Environment Variables da conta. O `azion deploy` **não** cria variáveis a partir do `.env`. O mínimo é o `SYNC_TOKEN`; as credenciais das nuvens podem vir do formulário do painel. Tokens, segredos e chaves vão como `secret`. Pela CLI, lendo o valor do `.env` sem exibi-lo:

   ```bash
   node --env-file=.env -e 'process.stdout.write(JSON.stringify({key:"SYNC_TOKEN",value:process.env.SYNC_TOKEN,secret:true}))' | azion create variables --file -
   ```

   Repita o comando para cada variável que deve ficar no servidor (necessário para execuções agendadas), ou use `npm run variables:apply`, que aplica a API v3 `/variables` a todas as chaves do `.env`. Também dá para cadastrar no Console, em **Environment Variables**. A Function passa a enxergar uma variável nova em cerca de 1 minuto.

3. **Publicar:**

   ```bash
   npm run deploy             # azion deploy --local
   ```

   O `azion.config.mjs` usa o preset `typescript` e cria:
   - a Function `origin-shield-sync` e a instância dela;
   - uma Application com a regra que roda a Function em `^/`;
   - um Workload com o deployment.

   A CLI grava os IDs criados em `azion/`.

   Deploy atual: **https://shieldsync.azion.app** (domínio personalizado; domínio do Workload: https://ycxubk5m1lm.map.azionedge.net) (Application `1793040635`, Function `84627`, Workload `1793049499`).

   Para ver erros da Function em produção, consulte o console dela:

   ```bash
   azion logs cells --function-id 84627 --tail
   ```

   O runtime exige que o `fetch` exportado seja `async`. Sem isso, toda rota responde 500 com `fetch handler must be an async function`, e um teste cobre esse caso.

4. **Testar no domínio do Workload:**

   ```bash
   curl -s https://<workload-domain>/health
   curl -s -H "Authorization: Bearer $SYNC_TOKEN" https://<workload-domain>/plan
   ```

5. **Agendar.** As Functions da Azion rodam a partir de uma requisição HTTP, e a documentação não traz gatilho por cron. Para manter os provedores sincronizados, algo externo precisa chamar `POST /sync` periodicamente. A Azion avisa por e-mail quando a lista muda e dá 7 dias para atualizar, então rodar 1 vez por hora ou por dia é suficiente.

   **Opção A: QStash.** É o agendador que a própria Azion documenta para Functions (template *QStash EdgeFunction Scheduler*). O header `Upstash-Forward-Authorization` faz o QStash repassar o `SYNC_TOKEN` para a Function:

   ```bash
   curl -X POST "https://qstash.upstash.io/v2/schedules/https://<workload-domain>/sync" \
     -H "Authorization: Bearer $QSTASH_TOKEN" \
     -H "Upstash-Cron: 17 * * * *" \
     -H "Upstash-Method: POST" \
     -H "Upstash-Forward-Authorization: Bearer $SYNC_TOKEN"
   ```

   Os agendamentos aparecem no Console do Upstash, e o QStash tenta de novo se a Function responder com erro (502).

   **Opção B: GitHub Actions** (`.github/workflows/origin-shield-sync.yml`):

   ```yaml
   name: origin-shield-sync
   on:
     schedule: [{ cron: '17 * * * *' }]
     workflow_dispatch:
   jobs:
     sync:
       runs-on: ubuntu-latest
       steps:
         - run: |
             curl -sf -X POST -H "Authorization: Bearer ${{ secrets.SYNC_TOKEN }}" \
               https://<workload-domain>/sync
   ```

   Evite duas execuções simultâneas: ambas veriam o mesmo estado e a segunda receberia `InvalidPermission.Duplicate` da AWS. Isso não corrompe nada, e a próxima execução converge.

## Estrutura

| Caminho | Papel |
|---|---|
| `index.ts` | Entrada do preset `typescript` (re-exporta `src/function.ts`) |
| `src/function.ts` | `export default { fetch }` da Function, que lê args da instância (`ctx.args`) e depois `Azion.env.get` |
| `src/handler.ts` | Rotas `/`, `/health`, `/plan`, `/sync` e autenticação com `SYNC_TOKEN` (antes de validar a config) |
| `src/ui.ts` | Painel HTML servido em `/` (formulário gerado a partir de `fields.ts`) |
| `src/fields.ts` | Campos do formulário e allowlist das chaves aceitas no corpo do POST |
| `src/demo.ts` | Nuvem simulada usada pelo `dev:demo` e pelos testes. Não entra no bundle da Function. |
| `src/sync.ts` | Orquestração Azion → AWS, Azure, GCP e OCI. As nuvens são independentes, e `?only=` filtra quais rodam. |
| `src/azion.ts` | Leitura da Network List |
| `src/aws/sigv4.ts` | Assinatura SigV4 (WebCrypto) |
| `src/aws/ec2.ts` | `DescribeSecurityGroups`, `DescribeSecurityGroupRules`, `Authorize/RevokeSecurityGroupIngress` |
| `src/plan/ruleGroups.ts` | Distribuição em lotes e diff por grupo, para AWS e OCI (função pura) |
| `src/plan/prefixRules.ts` | Divisão IPv4/IPv6 em regras e diff de prefixos, para Azure e GCP |
| `src/azure.ts` | Token Azure AD, leitura e gravação da regra do NSG, plano da regra |
| `src/gcp.ts` | JWT da service account, token OAuth, leitura, criação e PATCH da firewall rule |
| `src/oci.ts` | HTTP Signature, leitura paginada, adição e remoção de regras do NSG (lotes de 25) |
| `src/rsa.ts` | Importação de chave RSA (PKCS#8 e PKCS#1) e base64/base64url |
| `src/ip.ts` | Normalização de IPv4/IPv6 e portas |
| `src/xml.ts` | Parser XML mínimo para as respostas do EC2 |
| `scripts/` | CLI local, servidor de dev, checagem do bundle e cadastro de variáveis |
| `test/` | Testes unitários e fluxo completo com as 5 APIs simuladas |

## Limites a conhecer

- **AWS:** a cota padrão é de 60 regras de entrada por SG (por família) e 5 SGs por ENI. A capacidade total é a soma das capacidades dos SGs listados.
- **Azure:** no máximo 4000 prefixos por regra. A Azure não aceita IPv4 e IPv6 na mesma regra, por isso o padrão é `separate`. A gravação no NSG é assíncrona: o relatório traz o `provisioningState` devolvido no PUT.
- **GCP:** uma regra também não mistura IPv4 e IPv6, por isso o padrão é `separate`. O limite de faixas por regra fica configurável em `GCP_MAX_RANGES_PER_RULE`.
- **OCI:** a cota padrão adotada é de 120 regras por NSG (entrada + saída), até 5 NSGs por VNIC e até 25 regras por chamada de add/remove. A Function divide as chamadas em lotes de 25. Confira os valores do seu tenancy.
- **Function:** cada execução faz cerca de 3 chamadas de leitura por nuvem, mais 1 chamada por grupo ou regra alterada. Com as 4 nuvens ativas, as nuvens rodam em paralelo. Se a execução ficar longa, agende cada nuvem com `?only=`, ou rode `npm run sync` a partir de um job agendado.
