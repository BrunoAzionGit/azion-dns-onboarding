// Painel servido em GET /: pede o SYNC_TOKEN e, opcionalmente, as credenciais e alvos de cada nuvem;
// chama /plan ou /sync e mostra o relatório.
// - O SYNC_TOKEN fica em sessionStorage e vai no header Authorization.
// - Campos comuns (região, SGs, portas…) podem ser lembrados em localStorage.
// - Segredos (fields.ts: secret) só existem na memória da aba: vão no corpo do POST e não são salvos.
import { FIELDS, GROUPS, type Field } from './fields.ts';

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function fieldHtml(f: Field): string {
  const attrs = `id="f-${f.key}" data-key="${f.key}"${f.secret ? ' data-secret="1"' : ''} placeholder="${escHtml(f.placeholder ?? '')}" autocomplete="off" spellcheck="false"`;
  const input = f.multiline
    ? `<textarea ${attrs} rows="3" class="${f.secret ? 'mask' : ''}"></textarea>`
    : `<input ${attrs} type="${f.secret ? 'password' : 'text'}">`;
  return `<label class="field"><span>${escHtml(f.label)}${f.secret ? ' <em>segredo</em>' : ''}<code>${f.key}</code></span>${input}</label>`;
}

const FORM = GROUPS.map(
  (g) => `<details class="group" data-group="${g.id}"${g.id === 'azion' ? ' open' : ''}>
    <summary>${escHtml(g.label)} <span class="count" data-count="${g.id}"></span></summary>
    <div class="fields">${FIELDS.filter((f) => f.group === g.id).map(fieldHtml).join('')}</div>
  </details>`,
).join('');

export const PAGE = /* html */ `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Origin Shield Sync</title>
<style>
  :root { --bg:#f7f7f8; --card:#fff; --fg:#17171a; --muted:#6b6b76; --line:#e4e4e9; --accent:#f3652b;
          --ok:#1a7f4b; --warn:#a15c00; --err:#c0362c; --add:#e7f6ee; --del:#fdecea; color-scheme: light; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#111114; --card:#1a1a1f; --fg:#ececf1; --muted:#9a9aa6; --line:#2c2c34; --accent:#f3652b;
            --ok:#4cc38a; --warn:#e0a03a; --err:#f07167; --add:#14301f; --del:#3a1a18; color-scheme: dark; }
  }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--fg); font:14px/1.5 system-ui, -apple-system, Segoe UI, sans-serif; }
  main { max-width:1040px; margin:0 auto; padding:24px 16px 64px; }
  h1 { font-size:20px; margin:0 0 4px; }
  h2 { font-size:15px; margin:0 0 12px; display:flex; gap:8px; align-items:center; }
  p.sub { margin:0 0 20px; color:var(--muted); }
  .bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:20px; }
  input { flex:1 1 220px; min-width:0; padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--fg); font:inherit; }
  button { padding:8px 14px; border-radius:8px; border:1px solid var(--line); background:var(--card); color:var(--fg); font:inherit; cursor:pointer; }
  button.primary { background:var(--accent); border-color:var(--accent); color:#fff; }
  button:disabled { opacity:.5; cursor:wait; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(160px,1fr)); gap:12px; margin-bottom:16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; margin-bottom:16px; overflow:hidden; }
  .stat .v { font-size:24px; font-weight:600; font-variant-numeric:tabular-nums; }
  .stat .k { color:var(--muted); font-size:12px; }
  .pill { font-size:12px; font-weight:600; padding:2px 8px; border-radius:99px; border:1px solid currentColor; }
  .ok { color:var(--ok); } .noop { color:var(--muted); } .error { color:var(--err); } .skipped { color:var(--muted); }
  .scroll { overflow-x:auto; }
  table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
  th, td { text-align:left; padding:6px 8px; border-bottom:1px solid var(--line); vertical-align:top; }
  th { color:var(--muted); font-weight:500; font-size:12px; }
  code { font:12px ui-monospace, SFMono-Regular, Menlo, monospace; white-space:nowrap; }
  .chips { display:flex; flex-wrap:wrap; gap:4px; }
  .chip { font:12px ui-monospace, Menlo, monospace; padding:1px 6px; border-radius:4px; }
  .chip.add { background:var(--add); } .chip.del { background:var(--del); }
  .msg { padding:10px 12px; border-radius:8px; margin-bottom:16px; border:1px solid currentColor; }
  details summary { cursor:pointer; color:var(--muted); }
  pre { overflow:auto; max-height:420px; font:12px ui-monospace, Menlo, monospace; }
  .muted { color:var(--muted); }
  .config h2 { justify-content:space-between; flex-wrap:wrap; }
  .config .actions { display:flex; flex-wrap:wrap; gap:6px; font-weight:400; }
  .config .actions button { padding:4px 10px; font-size:13px; }
  .config p.hint { margin:0 0 12px; color:var(--muted); font-size:13px; }
  details.group { border-top:1px solid var(--line); padding:10px 0; }
  details.group summary { color:var(--fg); font-weight:600; }
  .count { font-weight:400; color:var(--muted); font-size:12px; margin-left:6px; }
  .count.on { color:var(--ok); }
  .fields { display:grid; grid-template-columns:repeat(auto-fit, minmax(260px,1fr)); gap:10px 14px; margin-top:10px; }
  label.field { display:flex; flex-direction:column; gap:4px; min-width:0; }
  label.field span { font-size:12px; color:var(--muted); display:flex; gap:6px; align-items:baseline; flex-wrap:wrap; }
  label.field span code { font-size:11px; opacity:.7; }
  label.field em { font-style:normal; font-size:11px; color:var(--warn); }
  label.field input, label.field textarea { flex:none; width:100%; padding:7px 9px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--fg); font:12px ui-monospace, Menlo, monospace; }
  label.field textarea { resize:vertical; }
  textarea.mask:not(:focus) { -webkit-text-security:disc; }
  .remember { display:flex; gap:6px; align-items:center; font-size:13px; color:var(--muted); margin-top:10px; }
  .remember input { flex:none; }
</style>
</head>
<body>
<main>
  <h1>Origin Shield Sync</h1>
  <p class="sub">Network List da Azion → AWS, Azure, Google Cloud e OCI. <span id="mode"></span></p>
  <div class="bar">
    <input id="token" type="password" placeholder="SYNC_TOKEN" autocomplete="off">
    <button id="plan" class="primary">Ver plano (dry run)</button>
    <button id="sync">Aplicar</button>
    <button id="rotate" hidden>Simular troca de 5 IPs</button>
  </div>
  <section class="card config">
    <h2>Configuração <span class="actions">
      <button id="loadEnv" type="button">Carregar .env</button>
      <button id="clearSecrets" type="button">Limpar segredos</button>
      <button id="clearAll" type="button">Limpar tudo</button>
      <input id="envFile" type="file" accept=".env,.txt,text/plain" hidden>
    </span></h2>
    <p class="hint">Preencha só as nuvens que for usar. Campo vazio usa a configuração do servidor (.env local, args da instância ou Environment Variables da Azion).
      Segredos ficam só na memória desta aba e são enviados apenas na chamada de /plan ou /sync.</p>
    ${FORM}
    <label class="remember"><input type="checkbox" id="remember"> Lembrar os campos que não são segredo neste navegador</label>
  </section>
  <div id="out"><p class="muted">Informe o token e clique em <b>Ver plano</b>. O dry run só faz leituras.</p></div>
</main>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
try { $('token').value = sessionStorage.getItem('syncToken') || ''; } catch {}

const chips = (list, cls, max = 12) => {
  if (!list || !list.length) return '<span class="muted">—</span>';
  const shown = list.slice(0, max).map((x) => '<span class="chip ' + cls + '">' + esc(x) + '</span>').join('');
  return '<div class="chips">' + shown + (list.length > max ? '<span class="muted">+' + (list.length - max) + '</span>' : '') + '</div>';
};
const pill = (s) => '<span class="pill ' + esc(s) + '">' + esc(s) + '</span>';

function render(r) {
  if (r.error && !r.azion) return '<div class="msg error">' + esc(r.error) + '</div>';
  let h = '';
  h += '<div class="msg ' + (r.ok ? 'ok' : 'error') + '">' + (r.dryRun ? 'Dry run' : 'Aplicado') + ' em ' + r.durationMs + ' ms · ' + esc(r.startedAt)
    + ((r.configFromRequest || []).length ? ' · ' + r.configFromRequest.length + ' campo(s) do navegador' : ' · configuração do servidor') + '</div>';
  h += '<div class="grid">'
    + '<div class="card stat"><div class="k">Network List</div><div class="v">' + r.azion.networkListId + '</div><div class="k">' + esc(r.azion.name) + '</div></div>'
    + '<div class="card stat"><div class="k">CIDRs IPv4</div><div class="v">' + r.azion.ipv4 + '</div></div>'
    + '<div class="card stat"><div class="k">CIDRs IPv6</div><div class="v">' + r.azion.ipv6 + '</div></div>'
    + '<div class="card stat"><div class="k">Inválidos ignorados</div><div class="v">' + r.azion.invalid.length + '</div></div>'
    + '</div>';

  const PROVIDERS = [
    ['aws', 'AWS', (x) => x.region ? esc(x.region) + ' · portas ' + esc((x.ports || []).join(', ')) : '', 'Security Group'],
    ['azure', 'Azure', (x) => x.nsg ? esc(x.resourceGroup) + ' / ' + esc(x.nsg) + ' · IPv6 ' + esc(x.ipv6Mode) : ''],
    ['gcp', 'Google Cloud', (x) => x.project ? esc(x.project) + ' / ' + esc(x.network) + ' · IPv6 ' + esc(x.ipv6Mode) : ''],
    ['oci', 'OCI', (x) => x.region ? esc(x.region) + ' · portas ' + esc((x.ports || []).join(', ')) : '', 'NSG'],
  ];
  for (const [key, label, meta, groupLabel] of PROVIDERS) {
    const x = r[key];
    if (!x) continue;
    h += '<div class="card"><h2>' + label + ' ' + pill(x.status) + ' <span class="muted">' + meta(x) + '</span></h2>';
    if (x.error) h += '<div class="msg error">' + esc(x.error) + '</div>';
    if (x.warning) h += '<div class="msg" style="color:var(--warn)">' + esc(x.warning) + '</div>';
    if (x.groups) {
      const shared = x.groups[0] && x.groups[0].quota === 'shared';
      const pair = (o) => shared ? String(o.ipv4) : o.ipv4 + ' / ' + o.ipv6;
      h += '<div class="scroll"><table><tr><th>' + groupLabel + '</th><th>Capacidade' + (shared ? '' : ' v4/v6') + '</th><th>Não gerenciadas</th><th>Alocados v4/v6</th><th>Adicionar</th><th>Revogar</th></tr>';
      for (const g of x.groups) {
        const id = g.groupId.length > 24 ? '…' + g.groupId.slice(-16) : g.groupId;
        h += '<tr><td><code title="' + esc(g.groupId) + '">' + esc(id) + '</code><br><span class="muted">' + esc(g.groupName) + '</span></td>'
          + '<td>' + pair(g.capacity) + '</td><td>' + pair(g.unmanagedRules) + '</td>'
          + '<td>' + g.assigned.ipv4 + ' / ' + g.assigned.ipv6 + '</td>'
          + '<td>' + chips(g.add, 'add') + '</td><td>' + chips(g.revoke, 'del') + '</td></tr>';
      }
      h += '</table></div>';
    }
    if (x.rules) {
      h += '<div class="scroll"><table><tr><th>Regra</th><th>Ação</th><th>Prefixos</th><th>Entram</th><th>Saem</th></tr>';
      for (const y of x.rules) {
        h += '<tr><td><code>' + esc(y.name) + '</code></td><td>' + esc(y.action) + (y.provisioningState ? '<br><span class="muted">' + esc(y.provisioningState) + '</span>' : '') + '</td>'
          + '<td>' + y.total + '</td><td>' + chips(y.added, 'add') + '</td><td>' + chips(y.removed, 'del') + '</td></tr>';
      }
      h += '</table></div>';
    }
    h += '</div>';
  }
  h += '<details><summary>JSON completo</summary><pre>' + esc(JSON.stringify(r, null, 2)) + '</pre></details>';
  return h;
}

const inputs = () => [...document.querySelectorAll('[data-key]')];
const LS_KEY = 'originShieldSync.fields';

function collect() {
  const config = {};
  for (const el of inputs()) if (el.value.trim()) config[el.dataset.key] = el.value.trim();
  return config;
}
function updateCounts() {
  for (const el of document.querySelectorAll('[data-count]')) {
    const g = el.dataset.count;
    const n = [...document.querySelectorAll('details[data-group="' + g + '"] [data-key]')].filter((i) => i.value.trim()).length;
    el.textContent = n ? n + ' preenchido(s)' : 'usa o servidor';
    el.className = 'count' + (n ? ' on' : '');
  }
}
function saveRemembered() {
  try {
    if (!$('remember').checked) { localStorage.removeItem(LS_KEY); return; }
    const keep = {};
    for (const el of inputs()) if (!el.dataset.secret && el.value.trim()) keep[el.dataset.key] = el.value.trim();
    localStorage.setItem(LS_KEY, JSON.stringify(keep));
  } catch {}
}
try {
  const saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
  if (saved) {
    $('remember').checked = true;
    for (const el of inputs()) if (!el.dataset.secret && saved[el.dataset.key]) el.value = saved[el.dataset.key];
  }
} catch {}
document.addEventListener('input', (e) => { if (e.target.dataset && e.target.dataset.key) { updateCounts(); saveRemembered(); } });
$('remember').onchange = saveRemembered;

// Lê um arquivo .env no navegador (nada é enviado até clicar em Ver plano/Aplicar).
function parseDotenv(text) {
  const out = {};
  // Barras dobradas: este script está dentro de um template literal do TypeScript.
  for (const line of text.split(/\\r?\\n/)) {
    const m = line.match(/^\\s*(?:export\\s+)?([A-Z0-9_]+)\\s*=\\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if (v.startsWith('"')) { const end = v.lastIndexOf('"'); v = v.slice(1, end > 0 ? end : undefined).replace(/\\\\n/g, '\\n'); }
    else if (v.startsWith("'")) { const end = v.lastIndexOf("'"); v = v.slice(1, end > 0 ? end : undefined); }
    else v = v.replace(/\\s+#.*$/, '').replace(/^#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}
$('loadEnv').onclick = () => $('envFile').click();
$('envFile').onchange = async () => {
  const file = $('envFile').files[0];
  if (!file) return;
  const values = parseDotenv(await file.text());
  let n = 0;
  for (const el of inputs()) if (values[el.dataset.key]) { el.value = values[el.dataset.key]; n++; }
  if (values.SYNC_TOKEN && !$('token').value) $('token').value = values.SYNC_TOKEN;
  $('envFile').value = '';
  for (const d of document.querySelectorAll('details.group')) if (d.querySelector('[data-key]') && [...d.querySelectorAll('[data-key]')].some((i) => i.value)) d.open = true;
  updateCounts(); saveRemembered();
  $('out').innerHTML = '<div class="msg ok">' + n + ' campo(s) carregados de ' + esc(file.name) + '. Nada foi enviado ainda.</div>';
};
$('clearSecrets').onclick = () => { for (const el of inputs()) if (el.dataset.secret) el.value = ''; updateCounts(); };
$('clearAll').onclick = () => { for (const el of inputs()) el.value = ''; updateCounts(); saveRemembered(); };
updateCounts();

async function run(path, method) {
  const token = $('token').value.trim();
  try { sessionStorage.setItem('syncToken', token); } catch {}
  if (method === 'POST' && path === '/sync' && !confirm('Aplicar as mudanças nas regras de firewall de todos os provedores configurados?')) return;
  document.querySelectorAll('button').forEach((b) => (b.disabled = true));
  $('out').innerHTML = '<p class="muted">Consultando…</p>';
  try {
    const res = await fetch(path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: collect() }),
    });
    const body = await res.json().catch(() => ({ error: 'Resposta inválida (' + res.status + ')' }));
    $('out').innerHTML = res.status === 401 ? '<div class="msg error">Token inválido.</div>' : render(body);
  } catch (e) {
    $('out').innerHTML = '<div class="msg error">' + esc(e.message) + '</div>';
  } finally {
    document.querySelectorAll('button').forEach((b) => (b.disabled = false));
  }
}
$('plan').onclick = () => run('/plan', 'POST');
$('sync').onclick = () => run('/sync', 'POST');
$('rotate').onclick = async () => { await fetch('/demo/rotate', { method: 'POST' }); run('/plan', 'POST'); };
fetch('/demo/info').then((r) => r.ok ? r.json() : null).then((d) => {
  if (!d) return;
  $('mode').innerHTML = '<b>Modo demo</b>: APIs simuladas em memória, token <code>' + esc(d.token) + '</code>.';
  $('rotate').hidden = false;
  if (!$('token').value) $('token').value = d.token;
}).catch(() => {});
</script>
</body>
</html>`;
