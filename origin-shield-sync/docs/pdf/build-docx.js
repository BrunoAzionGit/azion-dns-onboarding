const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType, ShadingType,
  BorderStyle, HeadingLevel, AlignmentType, LevelFormat, Header, Footer, PageNumber, HeightRule,
  VerticalAlign, PageBreak, TableLayoutType, LineRuleType,
} = require('docx');

const OUT = process.argv[2];
const ENV = fs.readFileSync(process.argv[3], 'utf8').trimEnd();
const LOGO = fs.readFileSync(path.join(__dirname, 'azion-logo.png'));

// Paleta e fontes do padrão Azion (brand-design.md): Sora no texto, Proto Mono nos sobretítulos.
const C = { orange: 'F3652B', orange2: 'DC5D2A', ink: '171717', text: '3F3F46', muted: '71717A', line: 'E5E7EB',
  head: 'F3F4F6', dark: '0A0A0A', code: '101010', codeText: 'EDE8E8', comment: 'A09EBC', over: '111826', overText: 'FF8E4D',
  noteBg: 'FDF1EB', noteLine: 'F6C3AC' };
const SANS = 'Sora';
const MONO = 'JetBrains Mono';
const OVER = 'Proto Mono';
const W = 9638; // largura útil do A4 com margens de 2 cm

// Texto com `código` e **negrito** inline.
function runs(text, base = {}) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map((part) => {
    if (part.startsWith('**')) return new TextRun({ ...base, text: part.slice(2, -2), bold: true, color: base.color ?? C.ink });
    if (part.startsWith('`')) return new TextRun({ ...base, text: part.slice(1, -1), font: MONO, size: (base.size ?? 20) - 2, color: C.ink, shading: { type: ShadingType.CLEAR, fill: 'F1EFEF', color: 'auto' } });
    return new TextRun({ ...base, text: part });
  });
}
const p = (text, opts = {}) => new Paragraph({ spacing: { after: 140, line: 300 }, ...opts, children: runs(text, { color: C.text, size: 20 }) });
const h1 = (text, pageBreak = true) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [...(pageBreak ? [new PageBreak()] : []), new TextRun(text)] });
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
const overline = (text) => new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: ` ${text.toUpperCase()} `, font: OVER, size: 18, color: C.overText, shading: { type: ShadingType.CLEAR, fill: C.over, color: 'auto' } })] });
const bullet = (text) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 80, line: 290 }, children: runs(text, { color: C.text, size: 20 }) });
const step = (title, text) => new Paragraph({ numbering: { reference: 'steps', level: 0 }, spacing: { after: 120, line: 290 },
  children: [new TextRun({ text: title + '. ', bold: true, color: C.ink, size: 20 }), ...runs(text, { color: C.text, size: 20 })] });
const gap = () => new Paragraph({ spacing: { after: 60 }, children: [] });
const pb = () => new Paragraph({ children: [new PageBreak()] });

function note(text) {
  const b = { style: BorderStyle.SINGLE, size: 6, color: C.noteLine };
  return [new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [W],
    rows: [new TableRow({ children: [new TableCell({
      width: { size: W, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill: C.noteBg, color: 'auto' },
      margins: { top: 140, bottom: 140, left: 200, right: 200 }, borders: { top: b, bottom: b, left: b, right: b },
      children: [new Paragraph({ spacing: { line: 290 }, children: runs(text, { color: C.text, size: 19 }) })],
    })] })],
  }), gap()];
}

// Uma linha da tabela por linha de código: o bloco quebra entre páginas e o fundo escuro aparece em Word, Pages e Google Docs.
function code(src) {
  const lines = src.split('\n');
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
  const row = (line, i) => {
    const m = line.match(/^(.*?\S)?(\s+#.*)$/);
    const isComment = line.trimStart().startsWith('#');
    const parts = isComment ? [[line, C.comment]] : m && m[1] ? [[m[1], C.codeText], [m[2], C.comment]] : [[line || ' ', C.codeText]];
    return new TableRow({ children: [new TableCell({
      width: { size: W, type: WidthType.DXA }, shading: { type: ShadingType.CLEAR, fill: C.code, color: 'auto' },
      margins: { top: i === 0 ? 120 : 0, bottom: i === lines.length - 1 ? 120 : 0, left: 200, right: 200 },
      borders: { top: none, bottom: none, left: none, right: none },
      children: [new Paragraph({ spacing: { after: 0, line: 230, lineRule: LineRuleType.EXACT }, children: parts.map(([t, color]) => new TextRun({ text: t, font: MONO, size: 15, color })) })],
    })] });
  };
  return [new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [W], rows: lines.map(row) }), gap()];
}

function table(headers, rows, widths) {
  const total = widths.reduce((a, b) => a + b, 0);
  const border = { style: BorderStyle.SINGLE, size: 4, color: C.line };
  const borders = { top: border, bottom: border, left: border, right: border };
  const cell = (text, i, header) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA }, borders,
    shading: header ? { type: ShadingType.CLEAR, fill: C.head, color: 'auto' } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 }, verticalAlign: VerticalAlign.TOP,
    children: [new Paragraph({ spacing: { line: 260 }, children: header ? [new TextRun({ text, bold: true, size: 17, color: C.ink })] : runs(text, { size: 17, color: C.text }) })],
  });
  return new Table({
    width: { size: total, type: WidthType.DXA }, columnWidths: widths, layout: TableLayoutType.FIXED,
    rows: [
      ...(headers ? [new TableRow({ children: headers.map((h, i) => cell(h, i, true)) })] : []),
      ...rows.map((r) => new TableRow({ children: r.map((t, i) => cell(t, i, false)) })),
    ],
  });
}
const VAR = [3300, 2200, 4138];

// ---------- Capa (página escura, sem margens) ----------
const coverCell = new TableCell({
  width: { size: 11906, type: WidthType.DXA },
  shading: { type: ShadingType.CLEAR, fill: C.dark, color: 'auto' },
  margins: { top: 0, left: 1300, right: 1300, bottom: 600 },
  borders: Object.fromEntries(['top', 'bottom', 'left', 'right'].map((k) => [k, { style: BorderStyle.NONE, size: 0, color: 'auto' }])),
  children: [
    new Paragraph({ spacing: { before: 1400 }, children: [new ImageRun({ type: 'png', data: LOGO, transformation: { width: 172, height: 34 } })] }),
    new Paragraph({ spacing: { before: 1800, after: 300 }, children: [new TextRun({ text: ' GUIA DE USO ', font: OVER, size: 20, color: C.overText, shading: { type: ShadingType.CLEAR, fill: C.over, color: 'auto' } })] }),
    new Paragraph({ spacing: { after: 300 }, children: [new TextRun({ text: 'Shield Sync', font: SANS, size: 96, color: 'F7F7F8' })] }),
    new Paragraph({ spacing: { after: 200, line: 360 }, children: [new TextRun({ text: 'Mantenha o allowlist das suas origens na AWS, Azure, Google Cloud e OCI igual à Network List Azion Origin Shield.', font: SANS, size: 28, color: 'B9B9BD' })] }),
    ...['AWS · Security Groups', 'Azure · Network Security Group', 'Google Cloud · VPC firewall rule', 'OCI · Network Security Groups'].map((t, i) =>
      new Paragraph({ spacing: { before: i === 0 ? 1600 : 120 }, children: [new TextRun({ text: '→  ', color: C.orange, size: 22 }), new TextRun({ text: t, color: 'F4F4F5', size: 22, font: SANS })] })),
    new Paragraph({ spacing: { before: 3200 }, children: [new TextRun({ text: 'Azion.com | Shield Sync | Guia de uso | Outubro 2026', color: '8E8E94', size: 18, font: SANS })] }),
  ],
});
const cover = new Table({ width: { size: 11906, type: WidthType.DXA }, columnWidths: [11906],
  rows: [new TableRow({ height: { value: 14800, rule: HeightRule.EXACT }, children: [coverCell] })] });

// ---------- Conteúdo ----------
const body = [
  overline('Azion | Shield Sync'),
  h1('Visão geral', false),
  p('Com o Origin Shield, a origem aceita tráfego só dos IPs da Azion. A Azion publica esses IPs na Network List 187. A lista muda de tempos em tempos, e a Azion avisa por e-mail com 7 dias de antecedência.'),
  p('Atualizar essa lista à mão em vários Security Groups e NSGs é lento e propenso a erro. O Shield Sync lê a lista oficial e ajusta cada firewall para ficar igual a ela: adiciona os CIDRs novos, remove os que saíram e não toca em nenhuma outra regra.'),
  table(['Nuvem', 'Recurso', 'Como a lista é aplicada'], [
    ['AWS', 'Security Groups', 'Uma regra por CIDR e porta, distribuída em lotes entre vários SGs'],
    ['Azure', 'Network Security Group', 'Uma regra com a lista inteira em `sourceAddressPrefixes`'],
    ['Google Cloud', 'VPC firewall rule', 'Uma regra com a lista inteira em `sourceRanges`'],
    ['OCI', 'Network Security Groups', 'Uma regra por CIDR e porta, distribuída em lotes entre vários NSGs'],
  ], [1800, 2600, 5238]),
  gap(),
  p('Cada nuvem é opcional. Só roda a nuvem cujas credenciais e alvos estiverem preenchidos.'),
  h2('Onde acessar'),
  table(null, [
    ['Painel e API', '`https://shieldsync.azion.app`'],
    ['Execução', 'Azion Functions, sem servidor para manter'],
    ['Network List', 'Azion Origin Shield, ID `187`'],
    ['Código', 'Repositório privado `BrunoAzionGit/origin-shield-sync`'],
  ], [2400, 7238]),
  gap(),
  ...note('**Sem SDKs:** todas as assinaturas (AWS SigV4, JWT RS256 do Google, HTTP Signature da OCI e OAuth da Azure) são feitas com WebCrypto. O pacote da Function tem cerca de 38 KiB e roda sem cold start.'),

  h1('Como funciona'),
  p('Cada chamada a `/plan` ou `/sync` segue as mesmas etapas. As nuvens rodam em paralelo, e uma falha numa nuvem não interrompe as outras.'),
  step('Autentica a chamada', 'Compara o header `Authorization: Bearer` com o `SYNC_TOKEN` em tempo constante. Sem token válido, responde 401 e não lê mais nada.'),
  step('Monta a configuração', 'Cada chave vem do corpo do POST (painel), dos args da Function Instance ou das Environment Variables da Azion, nessa ordem.'),
  step('Lê a Network List', 'Busca os CIDRs da lista 187, normaliza IPv4 e IPv6 e aborta se vierem menos que `MIN_EXPECTED_CIDRS`.'),
  step('Lê o estado de cada nuvem', 'Lista as regras atuais e separa as gerenciadas, pelo marcador na descrição (AWS e OCI) ou pelo nome da regra (Azure e GCP).'),
  step('Calcula o plano', 'Compara a lista com o estado atual e define o que entra e o que sai em cada grupo ou regra.'),
  step('Aplica, só em /sync', 'Remove antes de adicionar. Em `/plan`, nada é alterado.'),
  step('Devolve o relatório', 'JSON com contagens, CIDRs adicionados e removidos por grupo e o status de cada nuvem. Nenhuma credencial aparece no relatório.'),

  h1('Primeiro uso'),
  ...[
    ['Abra o painel', 'Acesse `https://shieldsync.azion.app` e informe o `SYNC_TOKEN`. Peça o token a quem administra a Function.'],
    ['Preencha a seção Azion', 'Informe um Personal Token com leitura de Network Lists.'],
    ['Preencha só as nuvens que vai usar', 'Credenciais e alvos (SGs, NSG, regra). Ou clique em Carregar .env e use o modelo do anexo.'],
    ['Clique em Ver plano', 'Dry run: mostra o que mudaria em cada nuvem sem alterar nada.'],
    ['Revise e clique em Aplicar', 'Rode Ver plano de novo em seguida. O esperado é `noop` em todas as nuvens.'],
  ].map(([t, x]) => new Paragraph({ numbering: { reference: 'first', level: 0 }, spacing: { after: 120, line: 290 },
    children: [new TextRun({ text: t + '. ', bold: true, color: C.ink, size: 20 }), ...runs(x, { color: C.text, size: 20 })] })),
  h2('Painel web'),
  bullet('**Ver plano** chama `POST /plan`. **Aplicar** chama `POST /sync`. O relatório aparece em tabelas por nuvem.'),
  bullet('**Campos vazios** usam o valor guardado no servidor. Quem só tem o `SYNC_TOKEN` pode rodar uma configuração já cadastrada na Azion.'),
  bullet('**Campos de segredo** ficam só na memória da aba. Não são gravados no navegador nem no servidor.'),
  bullet('**Lembrar campos** guarda no navegador só o que não é segredo: região, SGs, portas.'),
  bullet('**Carregar .env** lê o arquivo no próprio navegador. Nada é enviado até você clicar num dos botões.'),
  gap(),
  ...note('**Comece sempre pelo plano.** Ele valida credenciais, permissões e capacidade dos grupos sem tocar em nada.'),

  h1('API HTTP'),
  p('Base: `https://shieldsync.azion.app`. As rotas `/plan` e `/sync` aceitam `?only=aws,azure,gcp,oci` para rodar só algumas nuvens.'),
  table(['Rota', 'Auth', 'O que faz'], [
    ['`GET /`', 'não', 'Painel web (a página pede o token)'],
    ['`GET /health`', 'não', 'Responde `{"ok":true}` sem chamar nenhum provedor'],
    ['`GET|POST /plan`', 'Bearer', 'Dry run: lê tudo e devolve o que mudaria'],
    ['`POST /sync`', 'Bearer', 'Aplica as mudanças. Com `?dryRun=1`, equivale a `/plan`.'],
  ], [2600, 1200, 5838]),
  h2('Exemplos'),
  ...code(`# plano de todas as nuvens configuradas no servidor
curl -s -H "Authorization: Bearer $SYNC_TOKEN" https://shieldsync.azion.app/plan

# aplica só na AWS
curl -s -X POST -H "Authorization: Bearer $SYNC_TOKEN" \\
  "https://shieldsync.azion.app/sync?only=aws"

# plano enviando a configuração no corpo
curl -s -X POST -H "Authorization: Bearer $SYNC_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"config":{"AWS_REGION":"sa-east-1","AWS_SECURITY_GROUP_IDS":"sg-aaa,sg-bbb"}}' \\
  https://shieldsync.azion.app/plan`),
  h2('Códigos de resposta'),
  table(['HTTP', 'Quando'], [
    ['`200`', 'Nenhuma nuvem falhou'],
    ['`400`', 'Corpo não é JSON, tem chave não permitida ou `only` com provedor desconhecido'],
    ['`401`', 'Token ausente ou errado'],
    ['`413`', 'Corpo maior que 64 KB'],
    ['`500`', '`SYNC_TOKEN` ausente no servidor, ou configuração inválida'],
    ['`502`', 'Pelo menos uma nuvem retornou erro, ou a leitura da Network List falhou'],
  ], [1200, 8438]),
  h2('Status por nuvem no relatório'),
  table(['Status', 'Significado'], [
    ['`ok`', 'Havia mudanças: aplicadas em `/sync` ou listadas em `/plan`'],
    ['`noop`', 'Já está igual à Network List'],
    ['`error`', 'Falhou. O campo `error` diz o motivo.'],
    ['`skipped`', 'Não configurada, ou fora do filtro `only`'],
  ], [1600, 8038]),

  h1('Configuração'),
  p('Cada chave é procurada nesta ordem, e a primeira encontrada vale:'),
  bullet('**Corpo do POST**, vindo do painel ou de `{"config":{…}}`. Só chaves permitidas.'),
  bullet('**Args da Function Instance.** Aceitam listas e números, como `"AWS_PORTS": [80, 443]`.'),
  bullet('**Environment Variables** da conta Azion.'),
  h2('Onde guardar cada coisa'),
  table(['Onde', 'O quê'], [
    ['Args da instância', 'O que identifica o alvo: região, SGs, portas, resource group e NSG. Ficam visíveis para quem acessa a Application.'],
    ['Environment Variables secret', 'Tokens, chaves e segredos: `AZION_TOKEN`, `SYNC_TOKEN`, `AWS_SECRET_ACCESS_KEY`, `AZURE_CLIENT_SECRET`, `GCP_SERVICE_ACCOUNT_JSON`, `OCI_PRIVATE_KEY`.'],
  ], [2800, 6838]),
  gap(),
  p('`SYNC_TOKEN` e `AZION_API_BASE` nunca são aceitos pelo corpo: só o servidor define quem pode chamar e para onde o token da Azion vai.'),
  p('Uma nuvem só roda quando todas as variáveis obrigatórias dela estão definidas. Se só parte estiver, a execução falha e lista o que falta. Nas tabelas, * marca as obrigatórias.'),
  h2('Azion e proteção'),
  table(['Variável', 'Padrão', 'Descrição'], [
    ['`SYNC_TOKEN` *', '', 'Segredo exigido em `/plan` e `/sync`. Gere com `openssl rand -hex 32`.'],
    ['`AZION_TOKEN` *', '', 'Personal Token com leitura de Network Lists'],
    ['`AZION_NETWORK_LIST_ID`', '`187`', 'Lista Origin Shield'],
    ['`MIN_EXPECTED_CIDRS`', '`1`', 'Aborta antes de alterar algo se a lista vier menor. Use cerca de 80% do tamanho real.'],
    ['`AZION_API_BASE`', '`api.azionapi.net`', 'Só pelo servidor'],
  ], VAR),

  h1('Configuração por nuvem'),
  h2('AWS · Security Groups'),
  table(['Variável', 'Padrão', 'Descrição'], [
    ['`AWS_ACCESS_KEY_ID` *', '', ''],
    ['`AWS_SECRET_ACCESS_KEY` *', '', ''],
    ['`AWS_SESSION_TOKEN`', '', 'Só para credenciais temporárias'],
    ['`AWS_REGION` *', '', 'Ex.: `sa-east-1`'],
    ['`AWS_SECURITY_GROUP_IDS` *', '', '`sg-aaa,sg-bbb`. A ordem define a ordem de preenchimento.'],
    ['`AWS_PORTS`', '`443`', '`80,443` ou faixas `8000-8010`'],
    ['`AWS_PROTOCOL`', '`tcp`', '`tcp` ou `udp`'],
    ['`AWS_BATCH_SIZE`', '`50`', 'Máximo de CIDRs por SG, por família'],
    ['`AWS_MAX_RULES_PER_SG`', '`60`', 'Cota de regras de entrada por SG'],
    ['`AWS_RULE_DESCRIPTION`', '`azion-origin-shield`', 'Marcador das regras gerenciadas'],
  ], VAR),
  p('Política IAM mínima:', { spacing: { before: 200, after: 100 } }),
  ...code(`{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow",
      "Action": ["ec2:DescribeSecurityGroups", "ec2:DescribeSecurityGroupRules"],
      "Resource": "*" },
    { "Effect": "Allow",
      "Action": ["ec2:AuthorizeSecurityGroupIngress", "ec2:RevokeSecurityGroupIngress"],
      "Resource": "arn:aws:ec2:<região>:<conta>:security-group/*",
      "Condition": { "StringEquals": { "aws:ResourceTag/azion-origin-shield": "managed" } } }
  ]
}`),
  p('A `Condition` é opcional. Com ela, a chave só altera SGs que tenham a tag `azion-origin-shield=managed`.', { spacing: { before: 140, after: 140 } }),

  h2('Azure · NSG'),
  table(['Variável', 'Padrão', 'Descrição'], [
    ['`AZURE_TENANT_ID` *', '', ''],
    ['`AZURE_CLIENT_ID` *', '', 'Service principal'],
    ['`AZURE_CLIENT_SECRET` *', '', ''],
    ['`AZURE_SUBSCRIPTION_ID` *', '', ''],
    ['`AZURE_RESOURCE_GROUP` *', '', ''],
    ['`AZURE_NSG_NAME` *', '', ''],
    ['`AZURE_RULE_NAME`', '`allow-azion-origin-shield`', 'Criada se não existir'],
    ['`AZURE_RULE_PRIORITY`', '`200`', 'Só ao criar a regra'],
    ['`AZURE_PORTS`', '`443`', 'Só ao criar a regra'],
    ['`AZURE_IPV6_MODE`', '`separate`', '`separate` (IPv6 em `<nome>-ipv6`), `same` ou `skip`'],
  ], VAR),
  p('Permissão: papel Network Contributor restrito ao NSG, ou um papel customizado com leitura do NSG e escrita de `securityRules`.', { spacing: { before: 140, after: 140 } }),

  h2('Google Cloud · VPC firewall rule'),
  table(['Variável', 'Padrão', 'Descrição'], [
    ['`GCP_SERVICE_ACCOUNT_JSON` *', '', 'Chave JSON da service account'],
    ['`GCP_PROJECT_ID`', '`project_id` da chave', ''],
    ['`GCP_FIREWALL_RULE`', '`allow-azion-origin-shield`', 'Criada se não existir. Até 58 caracteres.'],
    ['`GCP_NETWORK`', '`default`', 'Só ao criar. Aceita VPC compartilhada.'],
    ['`GCP_PRIORITY`', '`1000`', 'Só ao criar'],
    ['`GCP_PORTS` / `GCP_PROTOCOL`', '`443` / `tcp`', 'Só ao criar'],
    ['`GCP_TARGET_TAGS`', '', 'Só ao criar. Vazio = todas as instâncias.'],
    ['`GCP_IPV6_MODE`', '`separate`', 'Igual à Azure'],
    ['`GCP_MAX_RANGES_PER_RULE`', '`5000`', 'Trava de tamanho por regra'],
  ], VAR),
  p('Numa regra existente, só os `sourceRanges` são trocados. Permissão: `roles/compute.securityAdmin`, ou o mínimo `compute.firewalls.get/create/update` e `compute.networks.updatePolicy`.', { spacing: { before: 140, after: 140 } }),

  h2('OCI · Network Security Groups'),
  table(['Variável', 'Padrão', 'Descrição'], [
    ['`OCI_TENANCY_OCID` *', '', ''],
    ['`OCI_USER_OCID` *', '', 'Usuário dono da API key'],
    ['`OCI_FINGERPRINT` *', '', '`aa:bb:…`'],
    ['`OCI_PRIVATE_KEY` *', '', 'PEM sem senha, PKCS#8 ou PKCS#1'],
    ['`OCI_REGION` *', '', 'Ex.: `sa-saopaulo-1`'],
    ['`OCI_NSG_IDS` *', '', 'OCIDs separados por vírgula'],
    ['`OCI_PORTS` / `OCI_PROTOCOL`', '`443` / `tcp`', ''],
    ['`OCI_BATCH_SIZE`', '`50`', 'Máximo de CIDRs por NSG'],
    ['`OCI_MAX_RULES_PER_NSG`', '`120`', 'Cota por NSG, entrada + saída'],
    ['`OCI_RULE_DESCRIPTION`', '`azion-origin-shield`', 'Marcador das regras gerenciadas'],
  ], VAR),
  p('Política IAM mínima:', { spacing: { before: 200, after: 100 } }),
  ...code('Allow group origin-shield-sync to manage network-security-groups in compartment <compartimento>'),

  h1('Distribuição em grupos'),
  p('AWS e OCI limitam o número de regras por grupo, então a lista é dividida entre vários SGs ou NSGs associados aos mesmos recursos.'),
  bullet('**Só regras marcadas.** Regras de SSH, ALB ou saída ficam intactas, mas ocupam espaço na cota.'),
  bullet('**Capacidade por grupo:** `min(lote, ⌊(cota − não gerenciadas) ÷ portas⌋)`. Na AWS, a cota vale por família (IPv4 e IPv6). Na OCI, é uma só.'),
  bullet('**Alocação estável.** Um CIDR que já está num grupo continua nele. Cada execução mexe só no que mudou.'),
  bullet('**Tudo ou nada.** Se a lista não cabe na capacidade somada, o plano dá erro e nada muda naquela nuvem.'),
  gap(),
  ...note('**Exemplo:** 3 SGs, lote 50, cota 60 e 1 porta comportam 150 CIDRs IPv4. Com as portas 80 e 443, cada CIDR gera 2 regras e a capacidade cai para 90.'),
  gap(),
  p('Os grupos de cada nuvem precisam estar associados aos mesmos recursos (ENI, load balancer, VNIC), porque cada grupo carrega só uma parte da lista. O padrão é até 5 SGs por ENI e 5 NSGs por VNIC.'),

  h1('Agendamento'),
  p('As Functions da Azion rodam a partir de uma requisição HTTP. O agendamento é feito por um serviço externo que chama `POST /sync`. Como a lista muda raramente e a Azion avisa com 7 dias, uma execução por hora é suficiente.'),
  ...note('**Antes de agendar:** execuções agendadas não passam pelo painel. Credenciais e alvos precisam estar no servidor, como Environment Variables secret ou args. Rode um `/plan` manual e confirme que não há erro de capacidade.'),
  h2('QStash (recomendado)'),
  p('Agendador gerenciado, com nova tentativa automática quando a Function responde 502.'),
  ...code(`curl -X POST "https://qstash.upstash.io/v2/schedules/https://shieldsync.azion.app/sync" \\
  -H "Authorization: Bearer $QSTASH_TOKEN" \\
  -H "Upstash-Cron: 17 * * * *" \\
  -H "Upstash-Method: POST" \\
  -H "Upstash-Forward-Authorization: Bearer $SYNC_TOKEN"`),
  h2('GitHub Actions'),
  ...code(`name: shieldsync cron
on:
  schedule:
    - cron: '17 * * * *'   # UTC
  workflow_dispatch: {}
jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -fsS -X POST \\
            -H "Authorization: Bearer \${{ secrets.SYNC_TOKEN }}" \\
            https://shieldsync.azion.app/sync`),
  h2('crontab'),
  ...code('17 * * * * curl -fsS -X POST -H "Authorization: Bearer SEU_SYNC_TOKEN" https://shieldsync.azion.app/sync'),
  p('Para separar por nuvem, crie um agendamento por provedor com `?only=aws`, `?only=azure` etc. Evite duas execuções simultâneas na mesma nuvem.', { spacing: { before: 140, after: 140 } }),

  h1('Segurança'),
  bullet('**Token antes de tudo.** O `SYNC_TOKEN` é verificado antes de ler o corpo ou a configuração.'),
  bullet('**Allowlist de chaves.** O corpo só aceita chaves conhecidas, até 64 KB. O JWT do Google vai sempre para `oauth2.googleapis.com`.'),
  bullet('**Sem persistência de segredos.** Segredos enviados pelo painel valem só para aquela requisição e não aparecem no relatório nem nos logs.'),
  bullet('**Permissões mínimas**, de preferência restritas por tag ou compartimento.'),
  bullet('**Trava contra lista vazia** com `MIN_EXPECTED_CIDRS` perto do tamanho real.'),
  bullet('**Rotação.** Se um segredo vazar, troque-o e atualize a Environment Variable.'),
  h2('Erros comuns'),
  table(['Mensagem', 'Causa e solução'], [
    ['`401 Não autorizado`', 'Token errado ou ausente. Use o formato `Bearer <token>`.'],
    ['`Defina SYNC_TOKEN…`', 'A variável não existe no servidor. Cadastre como secret e aguarde cerca de 1 minuto.'],
    ['`Configuração inválida: Defina AZION_TOKEN`', 'Falta o token da Azion. Preencha no painel ou cadastre a variável.'],
    ['`Configuração inválida: … faltam …`', 'Uma nuvem está parcialmente configurada. Complete ou limpe as variáveis dela.'],
    ['`Capacidade insuficiente`', 'Os grupos não comportam a lista. Adicione um SG ou NSG, aumente o lote até a cota, peça aumento de cota ou reduza as portas.'],
    ['Lista abaixo do mínimo', 'A API devolveu menos que `MIN_EXPECTED_CIDRS`. Nada foi alterado.'],
    ['`UnauthorizedOperation`, `AuthorizationFailed`, `403`', 'Falta permissão. Revise as políticas da nuvem.'],
    ['`InvalidPermission.Duplicate`', 'Duas execuções simultâneas. Inofensivo: a próxima converge.'],
  ], [3800, 5838]),

  h1('Limites a conhecer'),
  table(['Nuvem', 'Limite e efeito'], [
    ['AWS', '60 regras de entrada por SG (por família) e 5 SGs por ENI, por padrão. Ambos podem ser aumentados via Service Quotas.'],
    ['Azure', 'Até 4000 prefixos por regra. IPv4 e IPv6 em regras separadas. Gravação assíncrona: o relatório traz o `provisioningState`.'],
    ['Google Cloud', 'IPv4 e IPv6 em regras separadas. Gravação assíncrona: o relatório traz o status da operação.'],
    ['OCI', '120 regras por NSG (entrada + saída) e 5 NSGs por VNIC, por padrão. Alterações enviadas em lotes de 25.'],
    ['API Azion', 'A leitura usa a API v3 (`api.azionapi.net`), que será descontinuada. A migração para a v4 exige ajuste no leitor da lista.'],
  ], [1900, 7738]),
  gap(),
  ...note('**Precisa de ajuda?** Fale com o time de Solutions Architecture da Azion para revisar cotas, permissões e o agendamento antes de colocar em produção.'),

  h1('Anexo: exemplo de .env'),
  p('Preencha só as nuvens que vai usar. Linhas com `#` são opcionais e mostram o padrão. Use no botão Carregar .env do painel ou como base para as Environment Variables. O arquivo preenchido contém segredos: não o envie por e-mail nem o versione.'),
  ...code(ENV),
];

const doc = new Document({
  creator: 'Azion',
  title: 'Shield Sync | Guia de uso',
  description: 'Guia de uso e funcionamento do Shield Sync',
  styles: {
    default: { document: { run: { font: SANS, size: 20, color: C.text } } },
    paragraphStyles: [
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: SANS, size: 44, color: C.ink }, paragraph: { spacing: { before: 120, after: 240 }, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { font: SANS, size: 28, color: C.ink }, paragraph: { spacing: { before: 320, after: 140 }, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT,
        style: { run: { color: C.orange }, paragraph: { indent: { left: 400, hanging: 260 } } } }] },
      ...['steps', 'first'].map((reference) => ({ reference, levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT,
        style: { run: { color: C.orange2, bold: true }, paragraph: { indent: { left: 440, hanging: 340 } } } }] })),
    ],
  },
  sections: [
    { properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0, header: 0, footer: 0 } } },
      children: [cover, new Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT }, children: [] })] },
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1300, bottom: 1300, left: 1134, right: 1134, header: 600, footer: 600 }, pageNumbers: { start: 2 } } },
      headers: { default: new Header({ children: [new Paragraph({ children: [new ImageRun({ type: 'png', data: LOGO, transformation: { width: 70, height: 14 } })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({
        border: { top: { style: BorderStyle.SINGLE, size: 4, color: C.line, space: 6 } },
        tabStops: [{ type: 'right', position: W }],
        children: [new TextRun({ text: 'Azion.com | Shield Sync | Guia de uso', size: 16, color: C.muted }), new TextRun({ text: '\t', size: 16 }), new TextRun({ children: [PageNumber.CURRENT], size: 16, bold: true, color: C.ink })],
      })] }) },
      children: body,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(OUT, buf); console.log('ok', OUT); });
