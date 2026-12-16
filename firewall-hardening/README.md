# Firewall Hardening

Diagnostica o WAF dos Firewalls de uma conta Azion e prepara, **desligadas**, regras contra ferramentas de ataque por
agentes (ARTEX e similares), scanners, exposição de arquivos e a NemesIIS (CVE-2026-142748). Nada passa a bloquear: o
cliente revisa e ativa cada regra no Console. Versão web do `azion_firewall_rules_setup.py` do time de SE.

```bash
node scripts/dev-server.mjs --demo   # http://localhost:8797, token demo-token-demo-token, nada sai da máquina
node --test
azion deploy --local                 # publica a Function (azion.config.mjs)
```

## Fluxo

1. **Conta:** personal token da Azion (API v4), só na memória da aba. Vai no header `X-Azion-Token`; o servidor não grava nem loga.
2. **Diagnóstico (só GET):** para cada Firewall, módulos ligados e como o WAF está: BLOCKING, LEARNING (só registra),
   restrito a um critério, regra inativa, módulo desligado ou sem regra de WAF. Mostra também quantas regras do pacote já existem.
3. **Regras:** as 12 do pacote, com risco. IPs extras para a Network List (opcional).
4. **Plano:** por Firewall, `criar`, `já existe` (mesmo nome, não duplica) ou `pular` (módulo exigido desligado).
5. **Criar:** só depois de digitar CRIAR. Cria a Network List (se preciso) e as regras com `active: false`.
   Baixe o registro: é ele que permite desfazer.
6. **Desfazer:** envie o registro. Apaga só as regras do registro cujo nome ainda é do pacote (uma regra renomeada no
   Console fica) e a Network List só se esta ferramenta a criou.

O plano é refeito no servidor a cada chamada: a tela manda só os IDs dos Firewalls, os nomes das regras e os IPs.

## Pacote de regras

`src/pack.mjs`, versão em `PACK_VERSION`. Para incluir uma CVE nova ou atualizar user-agents, mude só esse arquivo.
Os nomes são os mesmos do script Python: o que o script já criou aparece aqui como "já existe".

- O Rules Engine não aceita `(?i)`: `ci()` troca cada letra por `[aA]`.
- A barra vai escapada (`\/`) e nome e descrição perdem `& < > " '`, que a API recusa.
- `${request_uri}` não inclui a query string: as expressões de caminho terminam em `$` ou `(/|$)`.
- Módulo exigido por variável: `${network}` → Network Shield; `${header_user_agent}`, `${request_args}`, `${request_method}` → WAF.

## Diferenças do script

- **IPs observados num cliente não estão embutidos.** A Network List leva os endereços publicados do pacote e os que o
  SE colar na tela. IP ou CIDR privado, reservado ou largo (menor que /24 ou /48) é recusado.
- **Sem o feed público** (offensive.agency) nesta versão. Se entrar, vai pelo servidor, com as mesmas recusas e o crédito na tela.
- **Network List existente é reaproveitada sem alteração** (o script tem `--atualizar-lista`).
- Só **API v4**. O Firewall da v6 é versionado e fica para o suporte v6.

## Arquivos

| Arquivo | O quê |
|---|---|
| `index.mjs` | Entrada da Function |
| `src/handler.mjs` | Rotas `POST /api/diagnose`, `/api/plan`, `/api/apply`, `/api/rollback`, cabeçalhos de segurança |
| `src/hardening.mjs` | Diagnóstico do WAF, plano, criação e desfazer |
| `src/pack.mjs` | Pacote de regras e utilitários (`ci`, `crit`, `cleanText`) |
| `src/ips.mjs` | Validação dos IPs colados |
| `src/ui.mjs` | Tela (cabeçalho e rodapé do Azion Community; dentro do portal SE Tools, só o nome) |
| `src/demo.mjs` | Conta simulada |
