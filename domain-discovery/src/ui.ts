// Painel servido em GET /: pede o DISCOVERY_TOKEN e o domínio, chama /discover uma vez e /probe em
// lotes, e monta o relatório conforme os resultados chegam. Exporta CSV e um resumo em texto para o CRM.
// Login: o analista entra com o personal token da Azion (validado pela Function em /auth) e, se quiser,
// a chave do SecurityTrails. Os dois ficam só em sessionStorage (somem ao fechar a aba); o último domínio,
// em localStorage.
import { CATEGORY_LABEL } from './score.ts';

export const PAGE = /* html */ `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Domain Discovery</title>
<style>
  :root { --bg:#f7f7f8; --card:#fff; --fg:#17171a; --muted:#6b6b76; --line:#e4e4e9; --accent:#f3652b; --track:#efeff2;
          --ok:#1a7f4b; --warn:#a15c00; --err:#c0362c; --hot:#f3652b; --mid:#d69e2e; --cold:#9a9aa6; color-scheme: light; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#111114; --card:#1a1a1f; --fg:#ececf1; --muted:#9a9aa6; --line:#2c2c34; --accent:#f3652b; --track:#24242b;
            --ok:#4cc38a; --warn:#e0a03a; --err:#f07167; --hot:#ff7a45; --mid:#e0b04a; --cold:#6b6b76; color-scheme: dark; }
  }
  * { box-sizing: border-box; }
  [hidden] { display:none !important; } /* .bar e .who usam display:flex, que sobreporia o atributo */
  body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.5 system-ui, -apple-system, Segoe UI, sans-serif; }
  main { max-width:1180px; margin:0 auto; padding:24px 16px 64px; }
  h1 { font-size:20px; margin:0 0 4px; }
  h2 { font-size:15px; margin:0 0 12px; display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  p.sub { margin:0 0 20px; color:var(--muted); }
  .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px; }
  input, select { min-width:0; padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--fg); font:inherit; }
  #domain { flex:1 1 260px; }
  .login { max-width:520px; }
  .login label { display:flex; flex-direction:column; gap:4px; margin-bottom:12px; font-size:13px; color:var(--muted); }
  .login input { width:100%; }
  .login p { font-size:13px; color:var(--muted); margin:0 0 12px; }
  .who { font-size:13px; color:var(--muted); display:flex; gap:8px; align-items:center; flex-wrap:wrap; margin:-8px 0 12px; }
  .who button { padding:2px 10px; font-size:12px; }
  button { padding:8px 14px; border-radius:8px; border:1px solid var(--line); background:var(--card); color:var(--fg); font:inherit; cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  button:disabled { opacity:.5; cursor:default; }
  .progress { height:4px; background:var(--track); border-radius:2px; overflow:hidden; margin-bottom:6px; }
  .progress div { height:100%; width:0; background:var(--accent); transition:width .2s; }
  #status { color:var(--muted); font-size:13px; min-height:20px; margin-bottom:16px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px,1fr)); gap:12px; margin-bottom:16px; }
  .two { display:grid; grid-template-columns:repeat(auto-fit, minmax(340px,1fr)); gap:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; margin-bottom:16px; overflow:hidden; min-width:0; }
  .stat .v { font-size:24px; font-weight:600; font-variant-numeric:tabular-nums; }
  .stat .k { color:var(--muted); font-size:12px; }
  dl { display:grid; grid-template-columns:max-content 1fr; gap:6px 14px; margin:0; }
  dt { color:var(--muted); font-size:13px; } dd { margin:0; min-width:0; }
  .chips { display:flex; flex-wrap:wrap; gap:4px; }
  .chip { font-size:12px; padding:1px 7px; border-radius:99px; background:var(--track); white-space:nowrap; }
  .chip.mono { font-family:ui-monospace, Menlo, monospace; border-radius:4px; }
  .hint { margin-top:10px; padding:8px 10px; border-left:3px solid var(--accent); background:var(--track); border-radius:4px; font-size:13px; }
  .bars { display:flex; flex-direction:column; gap:6px; }
  .brow { display:grid; grid-template-columns:minmax(110px, 190px) 1fr 36px; gap:8px; align-items:center; font-size:13px; }
  .brow .track { height:10px; background:var(--track); border-radius:5px; overflow:hidden; }
  .brow .fill { height:100%; background:var(--accent); border-radius:5px; }
  .brow .fill.azion { background:var(--ok); } .brow .fill.none { background:var(--mid); } .brow .fill.other { background:var(--cold); }
  .brow .n { text-align:right; font-variant-numeric:tabular-nums; }
  .tools { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px; }
  .tools input { flex:1 1 200px; } .tools button { padding:6px 12px; font-size:13px; }
  .scroll { overflow-x:auto; }
  table { width:100%; min-width:1080px; border-collapse:collapse; font-variant-numeric:tabular-nums; }
  td.why { min-width:300px; } td.dns code { word-break:break-all; }
  th, td { text-align:left; padding:7px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { color:var(--muted); font-weight:500; font-size:12px; white-space:nowrap; cursor:pointer; user-select:none; }
  td.host { font-family:ui-monospace, Menlo, monospace; font-size:12px; word-break:break-all; min-width:170px; max-width:240px; }
  code { font:12px ui-monospace, Menlo, monospace; }
  .score { display:inline-block; min-width:34px; text-align:center; font-weight:600; padding:1px 6px; border-radius:6px; color:#fff; }
  .s-hot { background:var(--hot); } .s-mid { background:var(--mid); } .s-cold { background:var(--cold); }
  .cat { font-size:12px; font-weight:600; white-space:nowrap; }
  .cat-takeover { color:var(--err); } .cat-competitor { color:var(--hot); } .cat-no-cdn { color:var(--warn); } .cat-azion { color:var(--ok); } .cat-saas, .cat-dns-only, .cat-internal, .cat-dead { color:var(--muted); }
  .muted { color:var(--muted); } .small { font-size:12px; }
  td details summary { cursor:pointer; font-size:13px; }
  td details ul { margin:6px 0 0; padding-left:18px; font-size:12px; color:var(--muted); }
  .alert { border-left:3px solid var(--err); background:var(--track); border-radius:4px; padding:10px 12px; margin-bottom:16px; }
  .alert ul { margin:6px 0 0; padding-left:18px; font-size:13px; }
  .conf { display:inline-block; font-size:12px; font-weight:600; padding:1px 8px; border-radius:99px; color:#fff; white-space:nowrap; }
  .c-alta { background:var(--ok); } .c-média { background:var(--mid); } .c-baixa { background:var(--cold); }
  .rel-tools { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px; } .rel-tools input { flex:1 1 260px; } .rel-tools button, td .act { padding:4px 10px; font-size:12px; }
  td .act { margin:0 4px 4px 0; }
  a.linkbtn { display:inline-block; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--fg); text-decoration:none; }
  .msg { padding:10px 12px; border-radius:8px; margin-bottom:16px; border:1px solid currentColor; }
  .err { color:var(--err); } .okc { color:var(--ok); } .warnc { color:var(--warn); }
  @media (max-width: 640px) { dl { grid-template-columns:1fr; } dt { margin-top:6px; } .brow { grid-template-columns:100px 1fr 30px; } }
</style>
</head>
<body>
<main>
  <h1>Domain Discovery</h1>
  <p class="sub">Prospecção de SE: subdomínios do prospect, quem entrega e protege cada host hoje, DNS e e-mail, e onde está a oportunidade para a Azion. Só consultas públicas. <span id="mode"></span></p>
  <form class="card login" id="login" hidden>
    <h2>Entrar</h2>
    <p>Use o seu <b>personal token da Azion</b> (Console → menu da conta → <i>Personal Tokens</i>). Prefira um token só para isto, com validade curta.
      Ele serve apenas para confirmar seu acesso na API da Azion: não é gravado no servidor e fica só nesta aba.</p>
    <label>Personal token da Azion<input id="azToken" type="password" autocomplete="off" spellcheck="false" required></label>
    <label>Chave da API do SecurityTrails <span>(opcional: amplia a busca de domínios relacionados)</span><input id="stKey" type="password" autocomplete="off" spellcheck="false"></label>
    <button id="loginGo" class="primary" type="submit">Entrar</button>
    <div id="loginMsg" class="small" style="margin-top:10px"></div>
  </form>
  <div class="who" id="who" hidden><span id="whoText"></span><button id="logout" type="button">Sair</button></div>
  <form class="bar" id="form" hidden>
    <input id="domain" placeholder="dominio-do-prospect.com.br" autocomplete="off" spellcheck="false" autocapitalize="off">
    <button id="go" class="primary" type="submit">Descobrir</button>
    <button id="stop" type="button" hidden>Parar</button>
  </form>
  <div class="progress"><div id="bar"></div></div>
  <div id="status"></div>
  <div id="out"></div>
</main>
<script>
const CATEGORY_LABEL = ${JSON.stringify(CATEGORY_LABEL)};
const BATCH = 20; // handler.ts aceita até 25 por chamada
const PARALLEL = 3;
const MAX_PROBE = 400;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
try { $('domain').value = localStorage.getItem('discoveryDomain') || ''; } catch {}

// ---------- Sessão ----------
const store = {
  get: (k) => { try { return sessionStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch {} },
};
let session = { token: store.get('discoveryToken'), stKey: store.get('discoveryStKey'), stOnServer: store.get('discoveryStServer') === '1', via: store.get('discoveryVia') };

function showApp(on) {
  $('login').hidden = on; $('form').hidden = !on; $('who').hidden = !on;
  if (on) $('whoText').textContent = 'Conectado com ' + (session.via === 'service' ? 'token de serviço' : 'token da Azion') + ' · SecurityTrails: ' + (session.stKey ? 'sua chave' : session.stOnServer ? 'chave do servidor' : 'desligado');
  else $('azToken').focus();
}
function logout(msg) {
  session = { token: '', stKey: '', stOnServer: false, via: '' };
  for (const k of ['discoveryToken', 'discoveryStKey', 'discoveryStServer', 'discoveryVia']) store.set(k, '');
  $('azToken').value = ''; $('stKey').value = '';
  $('loginMsg').innerHTML = msg ? '<span class="err">' + esc(msg) + '</span>' : '';
  showApp(false);
}
$('logout').onclick = () => { logout(''); $('out').innerHTML = ''; setStatus('', 0); };
$('login').onsubmit = async (e) => {
  e.preventDefault();
  const token = $('azToken').value.trim();
  if (!token) return;
  $('loginGo').disabled = true; $('loginMsg').textContent = 'Validando o token na API da Azion…';
  try {
    const res = await fetch('/auth', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    session = { token, stKey: $('stKey').value.trim(), stOnServer: !!data.securityTrailsOnServer, via: data.via };
    store.set('discoveryToken', session.token); store.set('discoveryStKey', session.stKey);
    store.set('discoveryStServer', session.stOnServer ? '1' : ''); store.set('discoveryVia', session.via);
    $('azToken').value = ''; $('stKey').value = ''; $('loginMsg').textContent = '';
    showApp(true);
    if (fromHash) $('form').requestSubmit();
  } catch (err) {
    $('loginMsg').innerHTML = '<span class="err">' + esc(err.message) + '</span>';
  } finally {
    $('loginGo').disabled = false;
  }
};

let state = null;
let stopped = false;
let sort = { key: 'score', dir: -1 };
let filter = { q: '', cat: '' };

const chips = (list, mono) => list && list.length ? '<div class="chips">' + list.map((x) => '<span class="chip' + (mono ? ' mono' : '') + '">' + esc(x) + '</span>').join('') + '</div>' : '<span class="muted">—</span>';
const scoreBadge = (n) => '<span class="score ' + (n >= 60 ? 's-hot' : n >= 35 ? 's-mid' : 's-cold') + '">' + n + '</span>';

async function api(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ error: 'Resposta inválida (HTTP ' + res.status + ')' }));
  // Token expirou ou foi revogado no meio do uso: volta para o login.
  if (res.status === 401) { logout(data.error || 'Sessão expirada. Entre de novo.'); throw new Error(data.error || 'Token inválido.'); }
  if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
  return data;
}

function summary(results) {
  const by = (c) => results.filter((r) => r.category === c).length;
  const edges = {};
  for (const r of results) {
    if (r.category === 'dead' || r.category === 'internal' || r.category === 'dns-only') continue;
    const k = r.edge ? r.edge.name : r.category === 'saas' ? 'SaaS (' + (r.platform ? r.platform.name : '?') + ')' : 'Sem CDN';
    edges[k] = (edges[k] || 0) + 1;
  }
  const live = results.filter((r) => r.http).length;
  const top = results.filter((r) => r.score > 0).sort((a, b) => b.score - a.score);
  // Origem por nuvem e região (só hosts que respondem e não são SaaS)
  const origins = {};
  for (const r of results) {
    if (!r.service || !r.http || r.category === 'saas') continue;
    const k = (r.platform ? r.platform.name : r.service.provider) + (r.service.region ? ' · ' + r.service.region : '');
    origins[k] = (origins[k] || 0) + 1;
  }
  const takeovers = results.filter((r) => r.takeover);
  return { live, competitor: by('competitor'), noCdn: by('no-cdn'), azion: by('azion'), dead: by('dead'), edges, origins, takeovers, top };
}

function renderApex(a) {
  if (!a) return '';
  let h = '<div class="card"><h2>DNS e e-mail de ' + esc(a.domain) + '</h2><dl>'
    + '<dt>DNS autoritativo</dt><dd><b>' + esc(a.dnsProvider || '—') + '</b>' + (a.dnssec ? ' · <span class="okc">DNSSEC</span>' : ' · <span class="muted">sem DNSSEC</span>') + '<div class="small muted">' + esc(a.ns.join(', ')) + '</div></dd>'
    + '<dt>E-mail</dt><dd>' + esc(a.mailProvider || '—') + '<div class="small muted">' + esc(a.mx.slice(0, 3).join(', ')) + '</div></dd>'
    + '<dt>SPF include</dt><dd>' + chips(a.spfIncludes, true) + '</dd>'
    + '<dt>SaaS verificados</dt><dd>' + chips(a.saas) + '</dd>'
    + '<dt>CAA</dt><dd>' + chips(a.caa, true) + '</dd></dl>';
  if (a.dnsOnAzion) h += '<div class="hint">O DNS já está no Edge DNS da Azion.</div>';
  else if (a.dnsProvider) h += '<div class="hint">DNS em <b>' + esc(a.dnsProvider) + '</b>: oportunidade de Edge DNS' + (a.dnssec ? '' : ' com DNSSEC') + ', e a troca de NS simplifica a migração dos hosts.</div>';
  if (a.errors.length) h += '<div class="msg err small" style="margin:10px 0 0">' + esc(a.errors.join(' · ')) + '</div>';
  return h + '</div>';
}

function renderBars(title, sub, counts, cls, empty) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return '<div class="card"><h2>' + title + '</h2><p class="muted">' + empty + '</p></div>';
  const max = entries[0][1];
  return '<div class="card"><h2>' + title + ' <span class="muted small">' + sub + '</span></h2><div class="bars">'
    + entries.map(([k, n]) => '<div class="brow"><span>' + esc(k) + '</span><div class="track"><div class="fill ' + cls(k) + '" style="width:' + (100 * n / max).toFixed(1) + '%"></div></div><span class="n">' + n + '</span></div>').join('')
    + '</div></div>';
}

const renderEdges = (s) => renderBars('Quem entrega hoje', 'hosts com resposta', s.edges,
  (k) => k === 'Azion' ? 'azion' : k === 'Sem CDN' ? 'none' : k.startsWith('SaaS') ? 'other' : '', 'Aguardando sondagem…');
const renderOrigins = (s) => renderBars('Origem por nuvem e região', 'serviço identificado', s.origins,
  (k) => /· (sa-|southamerica-|brazil|chile)/.test(k) ? 'azion' : 'none', 'Nenhuma origem em AWS, Azure, GCP ou OCI identificada.');

function renderTakeovers(s) {
  if (!s.takeovers.length) return '';
  return '<div class="alert"><b class="err">' + s.takeovers.length + ' CNAME(s) órfão(s): risco de subdomain takeover</b>'
    + '<div class="small muted">Leve como achado de segurança. Não tente criar o recurso para "provar": isso é exploração.</div><ul>'
    + s.takeovers.map((r) => '<li><code>' + esc(r.host) + '</code> · ' + esc(r.takeover.service) + ' · confiança ' + esc(r.takeover.confidence) + '<div class="small muted">' + esc(r.takeover.reason) + '</div></li>').join('')
    + '</ul></div>';
}

function renderSources(d) {
  return '<details class="small" style="margin:-8px 0 16px"><summary class="muted">Fontes: ' + d.sources.map((s) => esc(s.source) + (s.ok ? ' ' + s.found : ' falhou')).join(' · ') + (d.wildcard ? ' · DNS curinga' : '') + '</summary><ul>'
    + d.sources.map((s) => '<li><b>' + esc(s.source) + '</b>: ' + (s.ok ? s.found + ' nomes' : '<span class="err">' + esc(s.error) + '</span>') + ' em ' + s.ms + ' ms' + (s.ok && s.error ? ' · ' + esc(s.error) : '') + '</li>').join('')
    + '</ul></details>';
}

const COLS = [
  ['score', 'Score'], ['host', 'Host'], ['category', 'Categoria'], ['edge', 'CDN / WAF na borda'], ['platform', 'Origem / plataforma'], ['http', 'HTTP'], ['dns', 'DNS'], ['why', 'Oportunidade'],
];
const sortVal = (r, k) => k === 'score' ? r.score : k === 'host' ? r.host : k === 'category' ? CATEGORY_LABEL[r.category] : k === 'edge' ? (r.edge ? r.edge.name : '') : k === 'platform' ? (r.platform ? r.platform.name + ' ' + (r.service ? r.service.name : '') : '') : k === 'http' ? (r.http ? r.http.status : 0) : '';

function rowHtml(r) {
  const http = r.http
    ? '<code>' + r.http.status + '</code> ' + (r.http.url.startsWith('http:') ? '<span class="warnc small">http</span>' : '<span class="small muted">https' + (r.http.hsts ? ' · HSTS' : '') + '</span>') + (r.http.server ? '<div class="small muted">' + esc(r.http.server) + '</div>' : '')
    : '<span class="muted small">' + esc(r.httpError ? 'sem resposta' : '—') + '</span>';
  const dns = (r.cname.length ? '<div class="small">→ <code>' + esc(r.cname[r.cname.length - 1]) + '</code></div>' : '')
    + '<div class="small muted">' + esc(r.ipv4.slice(0, 2).join(', ') || (r.ipv6[0] || (r.resolves ? '' : 'NXDOMAIN'))) + (r.ipv6.length ? ' · IPv6' : '') + '</div>';
  const ev = r.evidence.map((e) => esc(e.provider) + ' via ' + esc(e.via) + ': <code>' + esc(e.detail) + '</code>');
  if (r.service) ev.push('serviço ' + esc(r.service.name) + ' via ' + esc(r.service.via) + ': <code>' + esc(r.service.detail) + '</code>');
  return '<tr><td>' + scoreBadge(r.score) + '</td><td class="host">' + esc(r.host) + '</td>'
    + '<td><span class="cat cat-' + r.category + '">' + esc(CATEGORY_LABEL[r.category]) + '</span></td>'
    + '<td>' + (r.edge ? esc(r.edge.name) : '<span class="muted">—</span>') + (r.waf.length ? '<div class="small muted">WAF: ' + esc(r.waf.join(', ')) + '</div>' : '') + '</td>'
    + '<td>' + (r.platform ? esc(r.platform.name) : '<span class="muted">—</span>')
      + (r.service ? '<div class="small"><b>' + esc(r.service.name) + '</b>' + (r.service.region ? ' · ' + esc(r.service.region) : '') + '</div>' : '')
      + (r.ptr ? '<div class="small muted">' + esc(r.ptr) + '</div>' : '') + '</td>'
    + '<td>' + http + '</td><td class="dns">' + dns + '</td>'
    + '<td class="why"><details><summary>' + esc(r.pitch) + '</summary><ul>' + r.reasons.map((x) => '<li>' + esc(x) + '</li>').join('') + ev.map((x) => '<li>' + x + '</li>').join('') + (r.httpError ? '<li>' + esc(r.httpError) + '</li>' : '') + '</ul></details></td></tr>';
}

function renderTable() {
  const q = filter.q.toLowerCase();
  const rows = state.results.filter((r) => (!filter.cat || r.category === filter.cat) && (!q || (r.host + ' ' + (r.edge ? r.edge.name : '') + ' ' + (r.platform ? r.platform.name : '') + ' ' + (r.service ? r.service.name + ' ' + (r.service.region || '') : '')).toLowerCase().includes(q)));
  rows.sort((a, b) => { const x = sortVal(a, sort.key), y = sortVal(b, sort.key); return (x > y ? 1 : x < y ? -1 : a.host.localeCompare(b.host)) * sort.dir; });
  $('rows').innerHTML = rows.map(rowHtml).join('') || '<tr><td colspan="8" class="muted">Nenhum host com esse filtro.</td></tr>';
  $('shown').textContent = rows.length + ' de ' + state.results.length;
}

function render() {
  const d = state.discover;
  const s = summary(state.results);
  const pending = state.queue.length - state.results.length;
  let h = '<div class="grid">'
    + stat('Subdomínios', d.hosts.length + (d.truncated ? '+' : ''), state.queue.length < d.hosts.length ? 'sondando os ' + state.queue.length + ' principais' : 'encontrados')
    + stat('Respondem HTTP', s.live, pending > 0 ? pending + ' na fila' : 'de ' + state.results.length + ' sondados')
    + stat('CDN concorrente', s.competitor, 'alvo de substituição')
    + stat('Sem CDN', s.noCdn, 'greenfield')
    + stat('Já na Azion', s.azion, 'expansão')
    + '</div>';
  h += renderSources(d);
  h += renderTakeovers(s);
  h += '<div class="two">' + renderApex(d.apex) + '<div>' + renderEdges(s) + renderOrigins(s) + '</div></div>';
  h += '<div class="card"><h2>Hosts <span class="muted small" id="shown"></span></h2><div class="tools">'
    + '<input id="q" placeholder="Filtrar por host ou provedor" value="' + esc(filter.q) + '">'
    + '<select id="cat"><option value="">Todas as categorias</option>' + Object.entries(CATEGORY_LABEL).map(([k, v]) => '<option value="' + k + '"' + (filter.cat === k ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + '</select>'
    + '<button id="csv" type="button">Exportar CSV</button><button id="copy" type="button">Copiar resumo</button></div>'
    + '<div class="scroll"><table><thead><tr>' + COLS.map(([k, l]) => '<th data-k="' + k + '">' + l + (sort.key === k ? (sort.dir > 0 ? ' ↑' : ' ↓') : '') + '</th>').join('') + '</tr></thead><tbody id="rows"></tbody></table></div></div>';
  h += '<div class="card" id="related"></div>';
  $('out').innerHTML = h;
  renderTable();
  renderRelated();
  $('q').oninput = (e) => { filter.q = e.target.value; renderTable(); };
  $('cat').onchange = (e) => { filter.cat = e.target.value; renderTable(); };
  $('csv').onclick = exportCsv;
  $('copy').onclick = copySummary;
  for (const th of document.querySelectorAll('th[data-k]')) th.onclick = () => {
    const k = th.dataset.k; if (k === 'dns' || k === 'why') return;
    sort = { key: k, dir: sort.key === k ? -sort.dir : (k === 'score' || k === 'http' ? -1 : 1) }; render();
  };
}
const stat = (k, v, sub) => '<div class="card stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="k">' + esc(sub) + '</div></div>';

// CSV com ";" e BOM: abre direto no Excel em pt-BR e no Google Sheets.
function exportCsv() {
  const head = ['host', 'score', 'categoria', 'cdn_waf_borda', 'waf', 'origem_plataforma', 'servico', 'regiao', 'takeover', 'http_status', 'esquema', 'server', 'hsts', 'cname', 'ipv4', 'ipv6', 'ptr', 'oportunidade', 'motivos'];
  const cell = (v) => { const s = String(v ?? ''); return /[";\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [head.join(';')].concat(state.results.slice().sort((a, b) => b.score - a.score).map((r) => [
    r.host, r.score, CATEGORY_LABEL[r.category], r.edge ? r.edge.name : '', r.waf.join(', '), r.platform ? r.platform.name : '',
    r.service ? r.service.name : '', r.service ? r.service.region : '', r.takeover ? r.takeover.service + ' (' + r.takeover.confidence + '): ' + r.takeover.reason : '',
    r.http ? r.http.status : '', r.http ? r.http.url.split(':')[0] : '', r.http ? r.http.server : '', r.http ? (r.http.hsts ? 'sim' : 'não') : '',
    r.cname.join(' > '), r.ipv4.join(' '), r.ipv6.join(' '), r.ptr, r.pitch, r.reasons.join(' | '),
  ].map(cell).join(';')));
  const blob = new Blob(['\\ufeff' + lines.join('\\r\\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'discovery-' + state.discover.domain + '-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function copySummary() {
  const d = state.discover, a = d.apex, s = summary(state.results);
  const lines = [
    'Discovery de ' + d.domain + ' (' + new Date().toLocaleDateString('pt-BR') + ')',
    '- ' + d.hosts.length + ' subdomínios encontrados, ' + state.results.length + ' sondados, ' + s.live + ' respondem HTTP',
    '- Borda hoje: ' + Object.entries(s.edges).sort((x, y) => y[1] - x[1]).map(([k, n]) => k + ' (' + n + ')').join(', '),
    '- DNS: ' + (a.dnsProvider || '—') + (a.dnssec ? ' com DNSSEC' : ' sem DNSSEC') + ' · E-mail: ' + (a.mailProvider || '—'),
    a.saas.length ? '- SaaS verificados: ' + a.saas.join(', ') : '',
    Object.keys(s.origins).length ? '- Origem: ' + Object.entries(s.origins).sort((x, y) => y[1] - x[1]).map(([k, n]) => k + ' (' + n + ')').join(', ') : '',
    s.takeovers.length ? '- Risco de takeover: ' + s.takeovers.map((r) => r.host + ' (' + r.takeover.service + ')').join(', ') : '',
    rel && rel.list.length ? '- Domínios relacionados (alta confiança): ' + rel.list.filter((c) => c.confidence === 'alta').map((c) => c.domain).slice(0, 15).join(', ') : '',
    '',
    'Principais oportunidades:',
  ].concat(s.top.slice(0, 8).map((r) => '- [' + r.score + '] ' + r.host + ': ' + r.pitch)).filter((x, i, arr) => x !== '' || arr[i - 1] !== '');
  navigator.clipboard.writeText(lines.join('\\n')).then(() => { $('copy').textContent = 'Copiado'; setTimeout(() => ($('copy').textContent = 'Copiar resumo'), 1500); },
    () => prompt('Copie o resumo:', lines.join('\\n')));
}

// ---------- Domínios relacionados ----------
// rel = { owner, organizations, sources, list: [candidato + depth + via], busy, status }
const MAX_DEPTH = 2;
const RDAP_BATCH = 10;
const RDAP_MAX = 40;
let rel = null;

function renderRelated() {
  const box = $('related');
  if (!box) return;
  let h = '<h2>Domínios relacionados <span class="muted small">outros domínios da mesma empresa</span></h2>'
    + '<div class="rel-tools"><input id="relOrg" placeholder="Organização do certificado (opcional, ex.: MAGAZINE LUIZA S/A)" value="' + esc(rel ? rel.orgInput || '' : '') + '">'
    + '<button id="relGo" type="button" class="primary"' + (rel && rel.busy ? ' disabled' : '') + '>' + (rel ? 'Buscar de novo' : 'Buscar domínios relacionados') + '</button>'
    + (rel && rel.list.length ? '<button id="relCopy" type="button">Copiar lista</button>' : '') + '</div>';
  if (!rel) {
    h += '<p class="muted small">Usa a organização dos certificados OV/EV (crt.sh), os SANs, o SecurityTrails (se configurado) e confirma o titular pelo RDAP (CNPJ no .br). A expansão para o próximo nível é manual, em cada linha.</p>';
  } else {
    if (rel.status) h += '<p class="small muted">' + rel.status + '</p>';
    if (rel.owner) {
      const o = rel.owner;
      h += '<dl style="margin-bottom:10px"><dt>Titular de ' + esc(state.discover.domain) + '</dt><dd>' + (o.kind === 'pf' ? 'pessoa física' : esc(o.name || '—')) + (o.cnpj ? ' · CNPJ <code>' + esc(o.cnpj) + '</code>' : '') + (o.error ? ' <span class="muted small">(' + esc(o.error) + ')</span>' : '') + '</dd>'
        + '<dt>Organização buscada</dt><dd>' + chips(rel.organizations) + '</dd>'
        + '<dt>Fontes</dt><dd class="small">' + rel.sources.map((x) => esc(x.source) + ': ' + (x.ok ? x.found : '<span class="' + (/sem chave/.test(x.error) ? 'muted' : 'err') + '">' + esc(x.error) + '</span>')).join(' · ') + '</dd></dl>';
    }
    if (rel.list.length) {
      const by = (c) => rel.list.filter((x) => x.confidence === c).length;
      h += '<p class="small">' + rel.list.length + ' domínios: <span class="conf c-alta">' + by('alta') + ' alta</span> <span class="conf c-média">' + by('média') + ' média</span> <span class="conf c-baixa">' + by('baixa') + ' baixa</span></p>'
        + '<div class="scroll"><table><thead><tr><th>Confiança</th><th>Domínio</th><th>Fontes</th><th>Titular (RDAP)</th><th>Por quê</th><th>Ações</th></tr></thead><tbody>'
        + rel.list.map((c) => '<tr><td><span class="conf c-' + c.confidence + '">' + c.confidence + '</span></td>'
          + '<td class="host">' + esc(c.domain) + (c.via ? '<div class="small muted">via ' + esc(c.via) + '</div>' : '') + (c.hosts.length ? '<div class="small muted">' + esc(c.hosts.slice(0, 3).join(', ')) + '</div>' : '') + '</td>'
          + '<td>' + chips(c.sources.map((x) => ({ 'cert-org': 'organização do cert.', san: 'SAN', securitytrails: 'SecurityTrails' }[x.type]))) + '</td>'
          + '<td class="small">' + (c.rdap ? (c.rdap.error ? '<span class="muted">' + esc(c.rdap.error) + '</span>' : (c.rdap.kind === 'pf' ? 'pessoa física' : esc(c.rdap.name || '—')) + (c.rdap.cnpj ? '<div class="muted"><code>' + esc(c.rdap.cnpj) + '</code></div>' : '')) : '<span class="muted">—</span>') + '</td>'
          + '<td class="small muted" style="min-width:220px">' + esc(c.notes.join('; ')) + '</td>'
          + '<td style="white-space:nowrap"><a class="act linkbtn" href="#d=' + encodeURIComponent(c.domain) + '" target="_blank" title="Abre o discovery deste domínio em outra aba">Discovery</a>'
          + (c.depth < MAX_DEPTH && !c.expanded ? '<button class="act" type="button" data-expand="' + esc(c.domain) + '"' + (rel.busy ? ' disabled' : '') + '>Relacionados</button>' : '') + '</td></tr>').join('')
        + '</tbody></table></div>';
    } else if (!rel.busy && rel.sources.some((x) => !x.ok && /crt\\.sh|certificados/.test(x.source))) {
      const errs = rel.sources.filter((x) => !x.ok && /crt\\.sh|certificados/.test(x.source)).map((x) => x.error).join(', ');
      h += '<div class="msg warnc">O crt.sh falhou nesta busca (' + esc(errs) + '). '
        + (/429/.test(errs) ? 'Ele limitou as consultas deste IP: tente <b>Buscar de novo</b> em alguns minutos.' : 'Ele é instável: clique em <b>Buscar de novo</b> em alguns segundos.') + '</div>';
    } else if (!rel.busy) {
      h += '<p class="muted">Nenhum domínio relacionado encontrado. Informe a organização do certificado manualmente, se souber.</p>';
    }
  }
  box.innerHTML = h;
  $('relGo').onclick = () => searchRelated($('relOrg').value.trim());
  if ($('relCopy')) $('relCopy').onclick = () => {
    const text = rel.list.map((c) => c.confidence + '\\t' + c.domain + '\\t' + c.notes.join('; ')).join('\\n');
    navigator.clipboard.writeText(text).then(() => { $('relCopy').textContent = 'Copiado'; setTimeout(() => ($('relCopy').textContent = 'Copiar lista'), 1500); }, () => prompt('Copie a lista:', text));
  };
  for (const b of box.querySelectorAll('[data-expand]')) b.onclick = () => expandRelated(b.dataset.expand);
}

const RANK = { alta: 0, média: 1, baixa: 2 };
function mergeCandidates(list, depth, via) {
  for (const c of list) {
    if (c.domain === state.discover.domain) continue;
    const old = rel.list.find((x) => x.domain === c.domain);
    if (!old) rel.list.push(Object.assign(c, { depth, via }));
    else if (RANK[c.confidence] < RANK[old.confidence]) Object.assign(old, c, { depth: old.depth, via: old.via });
  }
  rel.list.sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.depth - b.depth || a.domain.localeCompare(b.domain));
}

// Confirma pelo RDAP os candidatos ainda não consultados (o .br primeiro: é onde o CNPJ aparece).
async function confirmRdap() {
  const pending = rel.list.filter((c) => !c.rdap).sort((a, b) => (b.domain.endsWith('.br') - a.domain.endsWith('.br')) || RANK[a.confidence] - RANK[b.confidence]).slice(0, RDAP_MAX);
  for (let i = 0; i < pending.length; i += RDAP_BATCH) {
    rel.status = 'Confirmando titulares pelo RDAP: ' + i + ' de ' + pending.length + '…';
    renderRelated();
    const batch = pending.slice(i, i + RDAP_BATCH).map((c) => ({ domain: c.domain, sources: c.sources, hosts: c.hosts }));
    const res = await api('/rdap', { owner: rel.owner, candidates: batch });
    for (const c of res.candidates) Object.assign(rel.list.find((x) => x.domain === c.domain), c);
    rel.list.sort((a, b) => RANK[a.confidence] - RANK[b.confidence] || a.depth - b.depth || a.domain.localeCompare(b.domain));
    if (res.candidates.some((c) => c.rdap && /429/.test(c.rdap.error || ''))) { rel.status = 'O RDAP limitou as consultas (HTTP 429). Tente de novo em alguns minutos.'; renderRelated(); return; }
  }
  const left = rel.list.filter((c) => !c.rdap).length;
  rel.status = left ? left + ' domínio(s) sem consulta RDAP (limite de ' + RDAP_MAX + ' por busca).' : '';
}

async function searchRelated(org) {
  rel = { orgInput: org, owner: null, organizations: [], sources: [], list: [], busy: true, status: 'Buscando certificados pela organização e o titular no RDAP… o crt.sh pode levar até 30 s.' };
  renderRelated();
  try {
    const r = await api('/related', { domain: state.discover.domain, org, certHints: state.discover.certHints, securityTrailsKey: session.stKey || undefined });
    Object.assign(rel, { owner: r.owner, organizations: r.organizations, sources: r.sources });
    mergeCandidates(r.candidates, 1, null);
    await confirmRdap();
  } catch (err) {
    rel.status = '<span class="err">' + esc(err.message) + '</span>';
  } finally {
    rel.busy = false; renderRelated();
  }
}

// Próximo nível: busca relacionados de um candidato e junta os novos (o titular de comparação continua o original).
async function expandRelated(domain) {
  const parent = rel.list.find((c) => c.domain === domain);
  rel.busy = true; rel.status = 'Buscando relacionados de ' + esc(domain) + '…'; renderRelated();
  try {
    const r = await api('/related', { domain, securityTrailsKey: session.stKey || undefined });
    parent.expanded = true;
    mergeCandidates(r.candidates, parent.depth + 1, domain);
    await confirmRdap();
  } catch (err) {
    rel.status = '<span class="err">' + esc(err.message) + '</span>';
  } finally {
    rel.busy = false; renderRelated();
  }
}

function setStatus(text, pct) { $('status').innerHTML = text; if (pct !== undefined) $('bar').style.width = pct + '%'; }
let renderTimer = 0;
const scheduleRender = () => { if (!renderTimer) renderTimer = setTimeout(() => { renderTimer = 0; render(); }, 250); };

async function run(e) {
  e.preventDefault();
  const domain = $('domain').value.trim();
  if (!domain) return $('domain').focus();
  try { localStorage.setItem('discoveryDomain', domain); } catch {}
  stopped = false; filter = { q: '', cat: '' }; sort = { key: 'score', dir: -1 }; rel = null;
  $('go').disabled = true; $('stop').hidden = false;
  $('out').innerHTML = '';
  setStatus('Buscando subdomínios em Certificate Transparency e resolvendo o DNS do domínio…', 4);
  const t0 = Date.now();
  try {
    const discover = await api('/discover', { domain });
    state = { discover, queue: discover.hosts.slice(0, MAX_PROBE), results: [] };
    render();
    const batches = [];
    for (let i = 0; i < state.queue.length; i += BATCH) batches.push(state.queue.slice(i, i + BATCH));
    let next = 0, failed = 0;
    const worker = async () => {
      while (next < batches.length && !stopped) {
        const batch = batches[next++];
        try { state.results.push(...(await api('/probe', { domain: discover.domain, hosts: batch })).results); }
        catch (err) { failed += batch.length; if (/Token/.test(err.message)) throw err; }
        const done = state.results.length + failed;
        setStatus('Sondando DNS, HTTP e CDN: ' + done + ' de ' + state.queue.length + ' hosts…', 8 + 92 * done / state.queue.length);
        scheduleRender();
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    clearTimeout(renderTimer); renderTimer = 0; render();
    setStatus((stopped ? 'Interrompido' : 'Concluído') + ' em ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s · ' + state.results.length + ' hosts sondados'
      + (failed ? ' · <span class="err">' + failed + ' falharam</span>' : '') + (discover.hosts.length > MAX_PROBE ? ' · os ' + MAX_PROBE + ' mais relevantes de ' + discover.hosts.length : ''), 100);
  } catch (err) {
    setStatus('', 0);
    $('out').innerHTML = '<div class="msg err">' + esc(err.message) + '</div>' + $('out').innerHTML;
  } finally {
    $('go').disabled = false; $('stop').hidden = true;
  }
}
$('form').onsubmit = run;
$('stop').onclick = () => { stopped = true; $('stop').disabled = true; setTimeout(() => ($('stop').disabled = false), 500); };
// "Discovery" num domínio relacionado abre nova aba com #d=dominio: preenche e já roda se já estiver logado
// (o sessionStorage é copiado para a aba aberta pelo link).
const fromHash = new URLSearchParams(location.hash.slice(1)).get('d');
if (fromHash) $('domain').value = fromHash;
showApp(!!session.token);
fetch('/demo/info').then((r) => r.ok ? r.json() : null).then((d) => {
  if (!d) return;
  $('mode').innerHTML = '<b>Modo demo</b>: consultas simuladas, entre com o token <code>' + esc(d.token) + '</code>.';
  if (!session.token) $('azToken').value = d.token;
  if (!$('domain').value) $('domain').value = d.domain;
}).catch(() => {}).finally(() => { if (fromHash && session.token) $('form').requestSubmit(); });
</script>
</body>
</html>`;
