# Azion DNS Onboarding

Wizard em React + Tailwind que lê um arquivo de zona DNS e provisiona na Azion, em ordem:
Connector → Application (Cache Settings + Rules Engine) → Workload (TLS + deployment com Firewall) → registros DNS.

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
| `edge/handler.js` | Entry da Azion Function (só `/api/*`) |
| `azion.config.mjs` | Deploy: SPA no Storage + Function do proxy na mesma Application |

## Regras de negócio

- 1 Connector por target único de A/CNAME proxied. O nome é o target sanitizado, e IPs ganham o prefixo `origin-`.
- 1 Application e 1 Workload por Connector. O Workload recebe todos os hostnames daquele target.
- Hostnames migrados viram `CNAME`, e a apex vira `ANAME`, apontando para o `workload_domain`. A/AAAA/CNAME originais desses hosts não são copiados.
- SOA e NS da apex nunca são copiados.
- Registros com mesmo nome e tipo viram um registro com várias entradas em `rdata`.
- Cada Application recebe 8 regras: redirect HTTPS, origem padrão, cache de estáticos, cache de imagens, bypass, Gzip, secure headers e filtro de headers.
- A execução real só é liberada depois de um dry run sem erros do mesmo plano e de uma confirmação explícita.

## Deploy na Azion

Uma única Application atende tudo:

- **SPA:** fica no Storage e é servida pelas regras do preset `react` (assets estáticos e fallback para `index.html`).
- **API:** `/api/*` vai para a Function `dns-onboarding-proxy` (`edge/handler.js`). Como é o mesmo domínio, não há CORS.

```bash
npm run build:edge      # bundle local em .edge/ (não cria nada na conta)
npm run deploy:azion    # build + azion deploy: cria Application, Function, bucket e Workload
```

O build roda direto no bundler (`@aziontech/bundler@1.2.0`), e não via `azion build`. A CLI passa `--preset react` e troca o handler do proxy pelo handler padrão do preset.

No GitHub Actions, o workflow `.github/workflows/azion-deploy.yml` é manual (workflow_dispatch). Ele precisa do secret `AZION_PERSONAL_TOKEN` e roda testes, `build:edge` e `azion deploy --local --skip-build`.

## Pontos a validar com uma conta real

Os contratos vêm da spec pública `https://api.azion.com/v4/openapi/openapi.yaml` (v4.0.0), com estas exceções:

- O enum do schema lista variáveis como `$(request_uri)`, mas a API só aceita `${request_uri}`, como na tabela de variáveis da mesma spec.
- `POST /workspace/workloads/{id}/deployments` não está na spec. O payload segue o comando `azion create workload-deployment` da CLI.
- Nome da apex (`@`) e formato do `rdata` de TXT (sem aspas, segmentos concatenados) nos registros DNS.
- Brotli não tem behavior na API v4, então não é configurado.
