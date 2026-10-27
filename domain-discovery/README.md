# domain-discovery

Azion Function para prospecção de SE. A partir do domínio do prospect:

1. **Descobre subdomínios** por Certificate Transparency ([crt.sh](https://crt.sh) e [Cert Spotter](https://sslmate.com/certspotter/)) e por uma lista curta de rótulos comuns (`www`, `api`, `checkout`, `loja`, `hml`…). Se o domínio tem DNS curinga, os achados só da lista são descartados.
2. **Lê o DNS do domínio raiz**: provedor do DNS autoritativo, DNSSEC, e-mail (MX), `include:` do SPF, SaaS verificados no TXT (Google, Microsoft 365, Atlassian, Meta…) e CAA.
3. **Sonda cada host**: A/AAAA com a cadeia de CNAME, PTR do primeiro IPv4 e um `GET /` em HTTPS (ou HTTP) sem seguir redirect e sem ler o corpo.
4. **Identifica a borda e a origem**: CDN/WAF concorrente (Cloudflare, Akamai, CloudFront, Fastly, Imperva, Edgio, Azure Front Door, Sucuri…), Azion, nuvem de origem (AWS, Azure, GCP, OCI, F5) ou SaaS (VTEX, Shopify, Vercel, HubSpot…). Ver [`src/fingerprints.ts`](src/fingerprints.ts).
5. **Identifica o serviço exato da nuvem e a região**: ALB/CLB/NLB, S3 (bucket ou site estático), API Gateway, Lambda URL, Beanstalk, EC2, Blob Storage, App Service, Container Apps, Cloud Storage, Cloud Run, OCI Object Storage etc. Ver [`src/services.ts`](src/services.ts).
6. **Alerta CNAME órfão** (subdomain takeover): o subdomínio aponta para um recurso que não existe mais. Ver [`src/takeover.ts`](src/takeover.ts).
7. **Acha domínios relacionados** da mesma empresa (outras marcas, subsidiárias, sites operados pelo grupo). Ver [Domínios relacionados](#domínios-relacionados).
8. **Pontua a oportunidade** de 0 a 100 por host, com os motivos e uma frase de abordagem. Ver [`src/score.ts`](src/score.ts).

O painel mostra o relatório conforme os lotes chegam, exporta **CSV** (`;` e BOM, abre direto no Excel pt-BR) e copia um **resumo em texto** para colar no CRM.

Tudo é consulta pública e passiva: DNS via DNS-over-HTTPS (Cloudflare, com Google de reserva), as APIs abertas de CT e uma requisição HTTP por host. Nada é gravado.

## Endpoints

| Rota | Auth | O que faz |
|---|---|---|
| `GET /` | não (a página pede o login) | Painel |
| `POST /auth` | `Bearer <token>` | Só valida o token. Devolve `{ ok, via, securityTrailsOnServer }`. É o que o login do painel chama. |
| `GET /health` | não | `{ "ok": true }`, sem consultas externas |
| `POST /discover` | `Bearer <token>` | `{ "domain": "exemplo.com.br" }` → `apex` (DNS raiz), `hosts` (ordenados por relevância), `sources`, `wildcard` |
| `POST /related` | `Bearer <token>` | `{ "domain": "…", "org"?: "…", "certHints"?: {…}, "securityTrailsKey"?: "…" }` → `owner` (titular RDAP), `organizations`, `candidates` com `confidence`, `sources` e `notes` |
| `POST /rdap` | `Bearer <token>` | `{ "owner": {…}, "candidates": [{ "domain", "sources" }] }` → candidatos confirmados pelo RDAP. Até 10 por chamada. |
| `POST /probe` | `Bearer <token>` | `{ "domain": "…", "hosts": ["www.exemplo.com.br", …] }` → `results` com categoria, borda, plataforma, WAF, HTTP, DNS, `score`, `reasons` e `pitch`. Até 25 hosts por chamada, todos dentro de `domain`. |

O painel chama `/discover` uma vez e depois `/probe` em lotes de 20 (3 em paralelo), até os 400 hosts mais relevantes. Assim nenhuma execução da Function fica longa.

O token é obrigatório porque, sem ele, a Function seria um scanner aberto. Pelo mesmo motivo `/probe` recusa hosts fora do domínio informado.

## Login e autenticação

O painel abre numa tela de login com dois campos:

- **Personal token da Azion** (obrigatório): cada analista usa o próprio, criado no Console, em menu da conta → *Personal Tokens*.
- **Chave da API do SecurityTrails** (opcional): liga essa fonte na busca de domínios relacionados.

Como funciona:

1. O painel manda o token em `Authorization: Bearer …` para `POST /auth`.
2. A Function chama `GET https://api.azion.com/v4/workspace/applications?page_size=1` com `Authorization: Token …`:
   - **200** → válido;
   - **403** → válido, mas sem permissão nesse recurso (ainda prova que é um token da Azion);
   - **401** → inválido ou expirado;
   - qualquer outra coisa → 503, sem afirmar nada.
3. O resultado fica em cache por hash do token (`AUTH_CACHE_SECONDS`, padrão 300 s; token inválido, 30 s), para os lotes de `/probe` não chamarem a API da Azion a cada requisição.
4. Todas as rotas `POST` passam pela mesma validação. Se o token expirar ou for revogado no meio do uso, o painel volta para o login.

O que acontece com cada credencial:

- **Token da Azion:** usado só nessa chamada de validação. Não é gravado no servidor, não vai para log e não é repassado a nenhum outro serviço.
- **Chave do SecurityTrails:** vai no corpo de `/related` e é usada só naquela chamada. Também não é gravada nem devolvida na resposta. Sem chave no painel, vale a `SECURITYTRAILS_API_KEY` do servidor, se existir.
- **No navegador:** os dois ficam em `sessionStorage`, só naquela aba, e somem ao fechar a aba ou clicar em **Sair**. O link **Discovery** dos domínios relacionados abre outra aba já logada, porque o navegador copia o `sessionStorage` para ela.

**Atenção: qualquer token válido de qualquer conta da Azion passa.** A validação prova que a pessoa tem uma conta na Azion, não que ela é do seu time. Hoje a Function não confere a qual conta o token pertence. Enquanto isso não existir, não divulgue a URL fora do time.

Outros pontos:

- **Personal token tem os poderes do usuário que o criou.** A Function só faz a leitura acima, mas oriente os analistas a criar um token só para esta ferramenta, com validade curta.
- **`DISCOVERY_TOKEN` continua aceito como token de serviço** (automação, CI, modo demo), se estiver definido. Ele não passa pela API da Azion.

## Serviço e região da origem

Três sinais, do mais forte para o mais fraco:

| Sinal | Exemplos |
|---|---|
| **CNAME** (a região vem do próprio nome) | `api-1.sa-east-1.elb.amazonaws.com` → ALB/CLB · sa-east-1; `x.elb.us-west-2.amazonaws.com` → NLB; `site.s3-website-us-east-1.amazonaws.com` → S3 site estático; `d-abc.execute-api.us-east-1.amazonaws.com` → API Gateway; `vm.brazilsouth.cloudapp.azure.com`; `objectstorage.sa-saopaulo-1.oraclecloud.com` |
| **Headers e cookies** (quando o apex usa ALIAS/A) | `server: awselb/2.0` ou cookie `AWSALB` → ALB; cookie `AWSELB` → Classic; `server: AmazonS3` + `x-amz-bucket-region`; `x-amz-apigw-id`; `server: Windows-Azure-Blob`; `server: UploadServer` / `x-goog-*` → GCS |
| **Faixa de IP publicada** | AWS (EC2/ELB, S3, API Gateway, Global Accelerator), Google Cloud e OCI, com região. Também detecta CloudFront pelo IP. |

O CNAME do ELB não diz se é ALB ou Classic: o header ou o cookie completa. O IP sozinho também não separa ALB de EC2, porque o ELB usa as faixas de EC2 (aparece como `EC2 / ELB`).

As faixas ficam em [`src/ipranges.data.ts`](src/ipranges.data.ts) (~5 mil faixas IPv4, 78 KiB), gerado por `npm run ip-ranges`. Rode de tempos em tempos e faça commit do arquivo. A Azure fica de fora porque o arquivo de Service Tags muda de URL a cada semana. Para ela valem CNAME e headers.

Origem fora da América do Sul soma +5 na pontuação e entra no pitch ("AWS ALB em us-east-1"), porque latência e egress viram argumento para a borda da Azion.

## CNAME órfão (subdomain takeover)

O alerta aparece no topo do relatório, e o host ganha a categoria **Risco de takeover**:

- **Confiança alta, por NXDOMAIN:** o CNAME aponta para um serviço em que o nome do recurso fica livre quando ele é apagado (App Service, Cloud Service, Traffic Manager, Blob, Front Door, Elastic Beanstalk…), e o destino não existe mais.
- **Confiança alta ou média, pela página do serviço:** S3/GCS `NoSuchBucket`, GitHub Pages, Heroku, Shopify, Fastly, Pantheon, Ghost, Zendesk, Webflow… Só nesses casos o corpo é lido, e só os primeiros 8 KB.
- **Confiança média:** o CNAME aponta para um domínio externo que não existe (NXDOMAIN). Confira se esse domínio está livre para registro.

A detecção é só leitura. Leve como achado de segurança na conversa com o prospect. Não crie o recurso para "provar" o takeover: isso já é exploração e exige autorização do dono do domínio.

## Domínios relacionados

No painel, o card **Domínios relacionados** roda sob demanda, porque o crt.sh pode levar até 30 s.

| Fonte | Como funciona | Confiança |
|---|---|---|
| **Organização do certificado** | Lê o `O=` dos certificados OV/EV mais recentes do domínio e busca no crt.sh todos os certificados com essa organização (`crt.sh/?O=…`). O nome foi validado pela CA. | alta |
| **SANs** | Outros domínios no mesmo certificado do domínio. Certificados com mais de 15 domínios diferentes são de plataforma multi-tenant e ficam de fora. | média |
| **SecurityTrails** | `GET /v1/domain/{d}/associated`, só com `SECURITYTRAILS_API_KEY`. O endpoint depende do plano da chave. | média |
| **Duas fontes independentes** | por exemplo, SAN + SecurityTrails | alta |

Depois, cada candidato é **confirmado pelo RDAP**, até 40 por busca, com o `.br` primeiro. O RDAP do Registro.br traz o titular e o CNPJ:

- **Mesmo CNPJ raiz** (os 8 primeiros dígitos, que cobrem matriz e filiais) → **alta**.
- **Outro CNPJ, com certificado da organização** → continua **alta**, com a nota "provável subsidiária, marca adquirida ou site operado pelo grupo". Exemplo real: Netshoes e KaBuM têm CNPJ próprio, mas os certificados são emitidos para a Magazine Luiza S/A.
- **Outro CNPJ, sem certificado da organização** → **baixa** (parceiro, franquia, agência).
- **gTLD com dados ocultos (GDPR)** → o RDAP não muda a confiança.

Titular pessoa física: nome e CPF não aparecem no relatório.

Sem certificado OV/EV (só Let's Encrypt, por exemplo), a busca usa o nome do titular no RDAP como organização. O SE também pode informar a organização manualmente no campo do card.

O `/discover` já devolve `certHints` (os ids dos certificados OV e os SANs). O painel reenvia esses dados para o `/related`, que não consulta o crt.sh de novo para o próprio domínio.

**Recursão manual:** cada candidato tem **Relacionados**, que busca o próximo nível (até 2) e compara sempre com o titular do domínio original, e **Discovery**, que abre o discovery completo daquele domínio em outra aba.

## Categorias e pontuação

| Categoria | Base | Significado |
|---|---|---|
| Risco de takeover | 30 | CNAME órfão: +20 se a confiança for alta, +10 em host de produção |
| CDN concorrente | 45 | Outro provedor na borda: substituição |
| Sem CDN | 50 | Origem exposta (nuvem, F5, datacenter): greenfield |
| SaaS | 15 | Plataforma que já entrega pela CDN própria |
| Já na Azion | 0 | Expansão, não migração |
| Sem HTTP / IP interno / Não resolve | 0–5 | Fora de escopo de entrega |

Ajustes: +20 provedor descontinuado (Edgio), +15 host de produção/receita (`www`, `app`, `api`, `checkout`, `loja`, `login`…), +10 host de entrega (`cdn`, `static`, `img`…), −25 não produtivo (`dev`, `hml`, `staging`…), +10 sem WAF visível, +5 sem HTTPS, +3 sem HSTS, +5 origem respondendo 5xx, +5 origem fora da América do Sul.

A detecção pesa mais o que vem da resposta HTTP (headers, `Server`, cookies) do que o CNAME, porque é quem de fato respondeu. Um CNAME para CloudFront atrás de um proxy Cloudflare, por exemplo, aparece como Cloudflare na borda.

## Variáveis

| Variável | Obrigatória | Padrão | Descrição |
|---|---|---|---|
| `DISCOVERY_TOKEN` | | | Token de serviço opcional (automação, CI). Se definido, também é aceito no lugar do token da Azion. Gere com `openssl rand -hex 32` e cadastre como Environment Variable **secret**. |
| `AUTH_CACHE_SECONDS` | | `300` | Por quanto tempo um token da Azion validado fica em cache |
| `AZION_API_BASE` | | `https://api.azion.com/v4` | Base da API usada para validar o token |
| `CT_TIMEOUT_MS` | | `15000` | Prazo de crt.sh e Cert Spotter |
| `HTTP_TIMEOUT_MS` | | `6000` | Prazo do `GET` em cada host (por esquema) |
| `DNS_TIMEOUT_MS` | | `4000` | Prazo de cada consulta DoH |
| `MAX_HOSTS` | | `1500` | Máximo de nomes devolvidos por `/discover` |
| `SECURITYTRAILS_API_KEY` | | | Chave do SecurityTrails do servidor, usada quando o analista não informa a dele no login. Cadastre como variável **secret**: ela nunca vai para o navegador. |
| `RELATED_TIMEOUT_MS` | | `25000` | Prazo de cada consulta do `/related` (crt.sh por organização costuma ser lento) |

Na Function, cada chave é procurada nos args da Function Instance e depois nas Environment Variables da conta. Localmente, no `.env` (copie de `.env.example`).

## Rodando

```bash
npm install
npm test
npm run dev:demo
```

`dev:demo` sobe em http://localhost:8790 com tudo simulado ([`src/demo.ts`](src/demo.ts)), token `demo`, para qualquer domínio digitado. Serve para demonstrar o painel sem sair para a internet.

`npm run dev` faz as consultas reais. No login, entre com o seu personal token da Azion, ou com o `DISCOVERY_TOKEN` do `.env`, se houver.

## Deploy

```bash
npm run build:check
npm run deploy
```

Não é preciso cadastrar nenhuma variável: os analistas entram com o próprio token da Azion. Cadastre como Environment Variable **secret** só o que for usar: `SECURITYTRAILS_API_KEY`, para ter uma chave padrão do time, e/ou `DISCOVERY_TOKEN`, para automação.

## Limites conhecidos

- **Cert Spotter** sem chave tem cota baixa por IP e costuma devolver 429; o crt.sh às vezes fica lento ou fora. O painel mostra o status de cada fonte em *Fontes*.
- Só a **primeira página** do Cert Spotter é lida, e o crt.sh usa `exclude=expired`. Nomes que só existiram em certificados vencidos não aparecem.
- Hosts que bloqueiam o User-Agent ou o IP de saída da Function aparecem como *Sem HTTP*.
- Busca por organização pega também sites que o grupo opera para terceiros (por exemplo, lojas de clubes de futebol operadas pela Netshoes). A coluna *Titular* mostra quem é o dono do domínio.
- O sufixo do domínio registrável usa uma lista curta (todas as categorias do `.br` e as principais da LatAm e de outros países), não a Public Suffix List inteira.
- O RDAP do Registro.br limita as consultas por IP. Ao receber 429, o painel para e avisa.
- A detecção é por assinatura. Uma CDN sem header característico, e sem CNAME conhecido, aparece como *Sem CDN*. Confira a coluna de evidências antes de levar para o cliente.
