// Proxy mínimo entre o navegador e a API da Azion (v4 e v6).
// Repassa só o que o wizard usa (allowlist de método + caminho, uma por versão), não guarda nem registra
// o token e responde com CORS para a origem configurada.
// /api/v4/* vai para api.azion.com/v4 e /api/v6/* para api.azion.com/v6 (docs/api-versions.md).

const UPSTREAM = { v4: 'https://api.azion.com/v4', v6: 'https://api.azion.com/v6' };

export const ALLOWED = [
  ['GET', /^\/workspace\/dns\/zones$/],
  ['POST', /^\/workspace\/dns\/zones$/],
  ['GET', /^\/workspace\/dns\/zones\/\d+\/records$/],
  ['POST', /^\/workspace\/dns\/zones\/\d+\/records$/],
  ['GET', /^\/workspace\/tls\/certificates$/],
  ['GET', /^\/workspace\/firewalls$/],
  // Firewall da migração (etapa de Segurança): WAF, Firewall, regras e a Network List TOR da Azion (só leitura)
  ['POST', /^\/workspace\/firewalls$/],
  ['GET', /^\/workspace\/firewalls\/\d+\/request_rules$/],
  ['POST', /^\/workspace\/firewalls\/\d+\/request_rules$/],
  ['GET', /^\/workspace\/wafs$/],
  ['POST', /^\/workspace\/wafs$/],
  ['GET', /^\/workspace\/network_lists$/],
  // Conta dona do token: a tela de token mostra o client ID
  ['GET', /^\/iam\/account$/],
  ['GET', /^\/workspace\/connectors$/],
  ['POST', /^\/workspace\/connectors$/],
  ['GET', /^\/workspace\/applications$/],
  ['POST', /^\/workspace\/applications$/],
  ['GET', /^\/workspace\/applications\/\d+\/(cache_settings|request_rules|response_rules)$/],
  ['POST', /^\/workspace\/applications\/\d+\/(cache_settings|request_rules|response_rules)$/],
  ['GET', /^\/workspace\/workloads$/],
  ['POST', /^\/workspace\/workloads$/],
  ['GET', /^\/workspace\/workloads\/\d+\/deployments$/],
  ['POST', /^\/workspace\/workloads\/\d+\/deployments$/],
];

// v6: por enquanto só a leitura que identifica a versão da conta (src/lib/apiVersion.js).
// A criação de recursos em conta v6 ainda não é suportada; quando for, as rotas entram aqui.
export const ALLOWED_V6 = [['GET', /^\/workspace\/applications$/]];

function corsHeaders(request, allowedOrigin, allowed) {
  const origin = request.headers.get('Origin') || '';
  const allow = allowedOrigin === '*' || origin === allowedOrigin ? origin || allowedOrigin : '';
  return {
    ...(allow ? { 'Access-Control-Allow-Origin': allow, Vary: 'Origin' } : {}),
    'Access-Control-Allow-Methods': [...new Set(allowed.map(([m]) => m)), 'OPTIONS'].join(', '),
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
    'Access-Control-Max-Age': '600',
  };
}

// Respostas da API nunca vão para o cache: dependem do token de quem chamou.
const NO_STORE = { 'Cache-Control': 'no-store' };
const json = (status, body, headers) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...NO_STORE, ...headers } });

// allowed / allowedV6: listas [método, regex do caminho] de cada versão. O POC Deploy (repositório poc-deploy) passa as dele.
export async function handleRequest(request, { allowedOrigin = '*', fetchImpl = fetch, allowed = ALLOWED, allowedV6 = ALLOWED_V6 } = {}) {
  const cors = corsHeaders(request, allowedOrigin, [...allowed, ...allowedV6]);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, ...NO_STORE } });

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/(v4|v6)(\/.*)$/);
  if (!match) return json(404, { detail: 'Not found' }, cors);
  const version = match[1];
  const path = match[2].replace(/\/+$/, '');
  const list = version === 'v6' ? allowedV6 : allowed;

  if (!list.some(([m, re]) => m === request.method && re.test(path))) {
    return json(403, { detail: `Operação não permitida pelo proxy: ${request.method} /${version}${path}` }, cors);
  }

  const auth = request.headers.get('Authorization') || '';
  if (!/^Token \S+$/.test(auth)) return json(401, { detail: 'Envie o header Authorization: Token <personal token>' }, cors);

  const init = {
    method: request.method,
    headers: { Authorization: auth, Accept: 'application/json' },
  };
  if (request.method === 'POST') {
    const body = await request.text();
    if (body.length > 256 * 1024) return json(413, { detail: 'Payload muito grande' }, cors);
    init.headers['Content-Type'] = 'application/json';
    init.body = body;
  }

  let upstream;
  try {
    upstream = await fetchImpl(`${UPSTREAM[version]}${path}${url.search}`, init);
  } catch {
    return json(502, { detail: 'Falha ao contatar api.azion.com' }, cors);
  }
  const headers = { ...cors, ...NO_STORE, 'Content-Type': upstream.headers.get('Content-Type') || 'application/json' };
  return new Response(await upstream.text(), { status: upstream.status, headers });
}
