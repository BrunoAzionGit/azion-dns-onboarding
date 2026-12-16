// Pacote de regras do Firewall Hardening. Mesmos nomes do azion_firewall_rules_setup.py (time de SE): uma regra que o
// script já criou aparece aqui como "já existe" e não é duplicada. Toda regra nasce com active=false.
// Para atualizar o pacote (nova CVE, novos user-agents), mude só este arquivo e suba PACK_VERSION.
export const PACK_VERSION = '2026-12-16';
export const PREFIX = 'ARTEX';
export const CVE_PREFIX = 'NEMESIIS';
export const LIST_NAME = 'ARTEX - IPs publicados e observados';
export const MAX_ITEMS = 20000; // limite de itens de uma Network List na Azion

// Infraestrutura publicada (FBI FLASH-20261113-001, ThreatDefence, ZenoX ZX-RES-2026-002), como no script. Revisar periodicamente.
// IPs observados num cliente específico NÃO entram aqui: a tela tem um campo para colá-los.
export const KNOWN_IPS = [
  '38.244.50.120', '144.172.64.60', '144.172.64.99', '144.172.64.128', '199.19.95.66', '199.19.95.67',
  '199.19.95.68', '91.92.240.238', '85.11.168.45', '178.16.54.129', '31.77.229.35', '85.11.167.52',
  '134.122.200.87', '92.255.57.0/24',
];

// Módulo do Firewall exigido por variável (Rules Engine for Firewall).
export const NEEDS = { '${network}': 'network_protection', '${header_user_agent}': 'waf', '${request_args}': 'waf', '${request_method}': 'waf' };
export const MODULE_LABEL = { waf: 'Web Application Firewall', network_protection: 'Network Shield', functions: 'Functions' };

/** Ignora maiúsculas sem (?i), que o Rules Engine não aceita: cada letra vira [aA]; dentro de colchetes ganha a outra caixa. */
export function ci(pattern) {
  let out = '', i = 0, inClass = false;
  const isAlpha = (c) => /[a-z]/i.test(c);
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) { out += pattern.slice(i, i + 2); i += 2; continue; }
    if (inClass) {
      if (ch === ']') inClass = false;
      else if (isAlpha(ch) && i + 2 < pattern.length && pattern[i + 1] === '-' && isAlpha(pattern[i + 2])) {
        const a = ch, b = pattern[i + 2];
        out += `${a.toLowerCase()}-${b.toLowerCase()}${a.toUpperCase()}-${b.toUpperCase()}`; i += 3; continue;
      } else if (isAlpha(ch)) { out += ch.toLowerCase() + ch.toUpperCase(); i += 1; continue; }
      out += ch; i += 1; continue;
    }
    if (ch === '[') {
      inClass = true; out += ch; i += 1;
      if (pattern[i] === '^') { out += '^'; i += 1; }
      continue;
    }
    out += isAlpha(ch) ? `[${ch.toLowerCase()}${ch.toUpperCase()}]` : ch; i += 1;
  }
  return out;
}

export function crit(variable, operator, argument, conditional = 'if', nocase = false) {
  if (operator === 'matches' && typeof argument === 'string') {
    if (nocase) argument = ci(argument);
    argument = argument.replace(/(?<!\\)\//g, '\\/'); // barra escapada, como nos exemplos da Azion
  }
  return { variable, conditional, operator, argument };
}

const anyOf = (variable, patterns, nocase = true) => patterns.map((p, i) => crit(variable, 'matches', p, i ? 'or' : 'if', nocase));

/** A API recusa & < > " ' e o caractere nulo em nome e descrição. */
export const cleanText = (v) => (typeof v === 'string' ? v.replace(/[&<>"'\x00]/g, '') : v);

const UA = '${header_user_agent}', URI = '${request_uri}', ARGS = '${request_args}';
const END = '(/|$)'; // ${request_uri} não inclui a query string

function raw(listId) {
  return [
    { theme: 'ips', risk: 'baixo', name: `${PREFIX} 01 - IPs publicados e observados`,
      description: 'Endereços publicados como infraestrutura de ataque e os informados pelo time. Revisar a Network List periodicamente.',
      criteria: [[crit('${network}', 'is_in_list', listId)]], behaviors: [{ type: 'drop' }] },
    { theme: 'user-agent', risk: 'baixo', name: `${PREFIX} 02 - User-agent da ferramenta`,
      description: 'User-agents que nomeiam o ARTEX e bibliotecas associadas.',
      criteria: [anyOf(UA, ['artex', 'scopeweaver|spa-api-recon', 'reconprobe|azure-toolkit|^norma/'])], behaviors: [{ type: 'drop' }] },
    { theme: 'user-agent', risk: 'baixo', name: `${PREFIX} 03 - User-agent de scanners`,
      description: 'Scanners e fuzzers conhecidos.',
      criteria: [anyOf(UA, ['fuzz faster u fool|ffuf', 'sqlmap|nikto|nuclei', 'dirbuster|gobuster|feroxbuster', 'wpscan|masscan|zgrab',
        'acunetix|nessus|openvas', 'whatweb|wfuzz|dirsearch'])], behaviors: [{ type: 'drop' }] },
    { theme: 'user-agent', risk: 'revisar', name: `${PREFIX} 04 - User-agent malformado`,
      description: 'Strings que navegador real não gera e Mozilla/5.0 sozinho. Conferir no log antes de ativar.',
      criteria: [anyOf(UA, ['^Mozilla/5\\.0$', 'Mozilla/5\\.0 \\(ZZ;', 'Gecko/ Firefox/', '\\(Macintosh, Intel'], false)], behaviors: [{ type: 'deny' }] },
    { theme: 'url', risk: 'baixo', name: `${PREFIX} 05 - Marcadores na URL`,
      description: 'Caminho de calibração e marcadores da ferramenta.',
      criteria: [anyOf(URI, ['zzz[-_]nonexistent', 'artex_write_probe|artx_persist_ok', 'artex_control_marker|artex-probe-'])], behaviors: [{ type: 'drop' }] },
    { theme: 'url', risk: 'baixo', name: `${PREFIX} 06 - Testes de autenticacao`,
      description: 'Callback OAuth de teste e JWT sem assinatura enviado nos argumentos (valores sensíveis a maiúsculas).',
      criteria: [anyOf(ARGS, ['code=AAAA(&|$)', 'state=notvalidb64', 'eyJhbGciOiJub25lIn0\\.'], false)], behaviors: [{ type: 'deny' }] },
    { theme: 'exposicao', risk: 'revisar', name: `${PREFIX} 07 - Arquivos sensiveis`,
      description: 'Arquivos de ambiente, repositório e chaves que nunca devem responder.',
      criteria: [anyOf(URI, ['(^|/)\\.env(\\.[^/]*)?' + END, '(^|/)\\.(git|svn|hg|aws|ssh|kube)' + END,
        '(^|/)\\.(npmrc|netrc|htpasswd|ds_store)' + END, '(^|/)id_(rsa|dsa|ecdsa|ed25519)(\\.pub)?' + END])], behaviors: [{ type: 'deny' }] },
    { theme: 'exposicao', risk: 'revisar', name: `${PREFIX} 08 - Backups e arquivos de infraestrutura`,
      description: 'Dumps, backups e arquivos de infraestrutura. Conferir se há download legítimo com esses nomes.',
      criteria: [anyOf(URI, ['(^|/)(backup|backups|dump|database|db_backup)[^/]{0,24}\\.(zip|tar|tgz|gz|7z|rar|sql|bak)$',
        '\\.(sql|sqlite|sqlite3)(\\.(gz|zip|bak))?$', '(^|/)(docker-compose\\.ya?ml|terraform\\.tfstate)$',
        '(^|/)appsettings(\\.[a-z]+)?\\.json$', '(^|/)application(-[a-z]+)?\\.(ya?ml|properties)$'])], behaviors: [{ type: 'deny' }] },
    { theme: 'exposicao', risk: 'revisar', name: `${PREFIX} 09 - Endpoints de gestao`,
      description: 'Endpoints de gestão e depuração. Liberar a rede interna antes de ativar, se o time usa algum deles.',
      criteria: [anyOf(URI, ['(^|/)actuator/(env|heapdump|configprops|threaddump|mappings)' + END, '(^|/)actuator/(beans|loggers|shutdown|gateway)' + END,
        '(^|/)(server-status|server-info|phpinfo\\.php)' + END, '(^|/)(debug/pprof|_profiler|jolokia)' + END, '(^|/)(elmah|trace)\\.axd' + END])],
      behaviors: [{ type: 'deny' }] },
    { theme: 'exposicao', risk: 'revisar', name: `${PREFIX} 10 - Documentacao de API e source maps`,
      description: 'Mapa da aplicação. Antes de ativar, confirmar que nenhum parceiro ou ferramenta (ex.: monitoramento de erros) lê esses caminhos.',
      criteria: [anyOf(URI, ['\\.js\\.map$', '(^|/)swagger(-ui)?(\\.html|\\.json)?' + END, '(^|/)swagger-resources' + END,
        '(^|/)openapi(\\.json|\\.ya?ml)?' + END, '(^|/)(v[1-3]/)?api-docs' + END, '(^|/)graphiql' + END])], behaviors: [{ type: 'deny' }] },
    { theme: 'rate-limit', risk: 'ajustar', name: `${PREFIX} 11 - Rate limit de autenticacao (modelo)`,
      description: 'MODELO: trocar a expressão pelas rotas reais de login/recuperação/cadastro e ajustar o limite ao volume real antes de ativar.',
      criteria: [[crit('${request_method}', 'is_equal', 'POST'), crit(URI, 'matches', '/(login|signin|auth|oauth|token)', 'and', true)]],
      behaviors: [{ type: 'set_rate_limit', attributes: { type: 'minute', limit_by: 'client_ip', average_rate_limit: 10 } }] },
    { theme: 'cve', risk: 'revisar', name: `${CVE_PREFIX} 12 - CVE-2026-142748 RCE IIS ASP.NET`,
      description: 'NemesIIS (CVE-2026-142748): RCE pre-auth no IIS + ASP.NET (.NET Framework) por URL manipulada. Sinais de alta confiança no caminho: '
        + 'segmento cookieless, separador Unicode U+2028/U+2029 (codificado ou cru) e código VB.NET (ExternalSource, Shared Sub New). '
        + 'Deny (403) para contar como bloqueada nos dashboards. Proteção provisória: não substitui o patch do .NET Framework.',
      criteria: [[
        crit(URI, 'matches', '\\((S|X|A|F)\\([^)/]{0,64}\\)\\)', 'if'),
        crit(URI, 'matches', '%[eE]2%80%[aA][89]', 'or'),
        crit(URI, 'matches', '\\xE2\\x80[\\xA8\\xA9]', 'or'),
        crit(URI, 'matches', 'externalsource', 'or', true),
        crit(URI, 'matches', 'shared(%20|\\+| )+sub(%20|\\+| )+new', 'or', true),
      ]], behaviors: [{ type: 'deny' }] },
  ];
}

/** Regras do pacote, com nome e descrição limpos. listId entra no critério da regra 01. */
export const buildRules = (listId = 0) => raw(listId).map((r) => ({ ...r, name: cleanText(r.name), description: cleanText(r.description) }));
export const PACK_NAMES = new Set(buildRules().map((r) => r.name));
export const usesNetwork = (r) => r.criteria.some((b) => b.some((c) => c.variable === '${network}'));
export const neededModules = (r) => [...new Set(r.criteria.flat().map((c) => NEEDS[c.variable]).filter(Boolean))].sort();
/** Corpo enviado à API: só os campos do Rules Engine, sempre desligado. */
export const ruleBody = (r) => ({ name: r.name, description: r.description, active: false, criteria: r.criteria, behaviors: r.behaviors });
