export const PAGE = /* html */ `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Firewall Hardening · Azion Community</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap">
<style>
:root{--bg:#0a0a0a;--card:#141414;--sunk:#1c1c1c;--line:#2a2a2a;--in:#3e3e3e;--fg:#fafafa;--mut:#a1a1aa;--brand:#f3652b;--brand-h:#e0541c;--ok:#22c55e;--warn:#fb923c;--err:#f87171;--info:#60a5fa;color-scheme:dark}
*{box-sizing:border-box}html,body{margin:0;min-height:100%}body{display:flex;flex-direction:column;min-height:100vh;background:var(--bg);color:var(--fg);font:14px/1.55 Sora,system-ui,sans-serif}
header{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:12px;height:56px;padding:0 16px;background:#111;border-bottom:1px solid var(--in)}
.brand{display:flex;align-items:center;gap:8px;color:var(--fg);text-decoration:none}.brand .c{color:var(--brand);font-weight:500;font-size:14px}.pipe{color:var(--in);font-size:20px}.app{font-weight:500}
main{flex:1;width:100%;max-width:1080px;margin:0 auto;padding:24px 16px 48px}h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:0 0 10px}h3{font-size:13px;margin:16px 0 6px;color:var(--mut);font-weight:500}
p{margin:4px 0 10px}.mut{color:var(--mut)}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;margin-top:16px}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:end}label.f{display:flex;flex-direction:column;gap:6px;flex:1 1 260px;font-size:13px;color:var(--mut)}
input,textarea,button{font:inherit;color:var(--fg)}input[type=password],input[type=text],textarea{padding:9px 12px;background:var(--bg);border:1px solid var(--in);border-radius:6px;font-family:"JetBrains Mono",monospace;font-size:13px}
textarea{width:100%;min-height:90px;resize:vertical}input:focus,textarea:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 3px #f3652b33}
button{cursor:pointer;padding:9px 16px;border-radius:6px;border:1px solid var(--in);background:transparent;font-weight:500}button:hover{background:var(--sunk)}
button.p{background:var(--brand);border-color:var(--brand);color:#fff}button.p:hover{background:var(--brand-h)}button:disabled{opacity:.45;cursor:not-allowed}
:focus-visible{outline:2px solid var(--brand);outline-offset:2px}.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:var(--mut);font-weight:500}code,pre,.mono{font-family:"JetBrains Mono",monospace;font-size:12px}pre{overflow:auto;max-height:320px;background:var(--bg);padding:12px;border-radius:6px;border:1px solid var(--line)}
.ok{color:var(--ok)}.warn{color:var(--warn)}.err{color:var(--err)}.info{color:var(--info)}.tag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;border:1px solid var(--line)}
.tag.criar{color:var(--ok);border-color:#22c55e55}.tag.existe{color:var(--mut)}.tag.pular{color:var(--warn);border-color:#fb923c55}.note{border-left:3px solid var(--warn);padding:8px 12px;background:#fb923c11;border-radius:4px}
details summary{cursor:pointer;color:var(--mut);font-size:12px;margin-top:6px}ol{margin:6px 0;padding-left:20px}[hidden]{display:none!important}
footer{border-top:1px solid var(--line);background:var(--card);font-size:12px;color:var(--mut)}footer .in{max-width:1080px;margin:0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 24px;padding:14px 16px}
footer a{color:var(--mut);text-decoration:none;margin-left:16px}footer a:first-child{margin-left:0}footer a:hover{color:var(--fg);text-decoration:underline}
</style></head><body>
<header><span id="brand"><a class="brand" href="https://community.azion.app/" target="_blank" rel="noopener"><svg width="72" height="14" viewBox="0 0 90 18" fill="none" role="img" aria-label="Azion"><path fill-rule="evenodd" clip-rule="evenodd" d="M86.637 0L85.1445 7.79033L87.861 11.1671L90 0H86.637ZM72.5099 0L69.1465 17.561H72.5111L74.8163 5.52224L84.5333 17.561H86.637L87.0518 15.4112L74.6131 0H72.5099Z" fill="currentColor"/><path fill-rule="evenodd" clip-rule="evenodd" d="M51.6563 0L48.293 17.561H65.7833L69.1466 0H51.6563ZM54.3884 3.31794H65.1392L63.0467 14.243H52.296L54.3884 3.31794Z" fill="currentColor"/><path fill-rule="evenodd" clip-rule="evenodd" d="M45.0001 0L41.707 17.561H44.9994L48.2924 0H45.0001Z" fill="currentColor"/><path fill-rule="evenodd" clip-rule="evenodd" d="M24.217 0L23.5814 3.31801H35.1962L21.3511 14.9756L20.8535 17.561H38.3437L38.9793 14.243H27.3646L41.2126 2.58289L41.7072 0H24.217Z" fill="currentColor"/><path fill-rule="evenodd" clip-rule="evenodd" d="M18.2868 0L0.490892 14.9821L0 17.561H2.5639L16.349 5.96141L14.1271 17.561H17.4898L20.8537 0H18.2868Z" fill="currentColor"/></svg><span class="c">community</span></a></span><span class="pipe" id="pipe" aria-hidden="true">|</span><span class="app">Firewall Hardening</span></header>
<main>
<h1>Firewall Hardening</h1><p class="mut">Diagnostica o WAF dos Firewalls da conta e prepara, desligadas, regras contra ferramentas de ataque, scanners, exposição de arquivos e CVEs. Nada passa a bloquear: o cliente revisa e ativa cada regra no Console. O token fica só na memória desta aba.</p>
<section><h2>1. Conta</h2><form id="f1" class="row"><label class="f">Personal token da Azion (API v4)<input id="tok" type="password" autocomplete="off" spellcheck="false" required></label><button class="p">Diagnosticar</button></form></section>
<section id="s2" hidden><h2>2. Diagnóstico do WAF</h2><p class="mut">Só leitura. Marque os Firewalls que vão receber as regras.</p>
<div class="scroll"><table><thead><tr><th><input type="checkbox" id="all" aria-label="Marcar todos os Firewalls ativos"><th>Firewall<th>WAF<th>Network Shield<th>Situação<th>Pacote já criado</tr></thead><tbody id="fwt"></tbody></table></div></section>
<section id="s3" hidden><h2>3. Regras</h2><p class="mut">Pacote <span id="pv" class="mono"></span>. Todas nascem desligadas. Risco "revisar" e "ajustar": conferir no log antes de ativar.</p>
<div class="scroll"><table><thead><tr><th><th>Regra<th>Ação<th>Risco<th>Exige</tr></thead><tbody id="rt"></tbody></table></div>
<h3>IPs a somar na Network List (opcional)</h3><p class="mut">Um por linha, IP ou CIDR. Faixas privadas, reservadas ou largas (menores que /24 ou /48) são recusadas. A lista já traz os endereços publicados no pacote.</p>
<textarea id="ips" spellcheck="false" placeholder="203.0.113.10&#10;198.51.100.0/24"></textarea>
<div class="row" style="margin-top:12px"><button id="bplan" class="p">Ver plano</button></div></section>
<section id="s4" hidden><h2>4. Plano</h2><div id="plan"></div>
<div class="row" style="margin-top:14px"><label class="f">Para criar, digite CRIAR<input id="conf" type="text" autocomplete="off"></label><button id="bapply" class="p" disabled>Criar regras desligadas</button></div></section>
<section id="s5" hidden><h2>5. Resultado</h2><div id="res"></div></section>
<section><h2>Desfazer</h2><p class="mut">Envie o registro baixado após a criação. Só são apagadas as regras do registro cujo nome ainda é de uma regra do pacote, e a Network List só se esta ferramenta a criou.</p>
<div class="row"><label class="f">Registro (.json)<input id="recf" type="file" accept="application/json,.json"></label><button id="bundo">Desfazer</button></div><div id="undo"></div></section>
<p id="msg" role="status" aria-live="polite"></p>
</main>
<footer id="foot"><div class="in"><div>© <span id="yr"></span> Azion Community. Built on the Azion Platform. Not maintained or supported by Azion.</div>
<nav aria-label="Footer"><a href="https://community.azion.app/" target="_blank" rel="noopener">Community apps</a><a href="https://console.azion.com/" target="_blank" rel="noopener">Azion Console</a><a href="https://status.azion.com/" target="_blank" rel="noopener">Platform status</a></nav></div></footer>
<script>
const $=i=>document.getElementById(i);let D=null,P=null,REC=null,gen=0;
$('yr').textContent=new Date().getFullYear();
// Dentro do portal SE Tools o portal já mostra a marca e o aviso legal.
if(window.self!==window.top){$('brand').hidden=$('pipe').hidden=$('foot').hidden=true}
const el=(t,x,c)=>{const e=document.createElement(t);if(x!=null)e.textContent=x;if(c)e.className=c;return e};
const td=(x,c)=>{const t=el('td',null,c);t.append(x);return t};
const msg=(t,c)=>{$('msg').textContent=t;$('msg').className=c||''};
async function api(p,b){msg('Processando...');const bs=[...document.querySelectorAll('button')];bs.forEach(x=>{x.dataset.d=x.disabled?1:'';x.disabled=true});
 try{const r=await fetch('/api/'+p,{method:'POST',headers:{'Content-Type':'application/json','X-Azion-Token':$('tok').value.trim()},body:JSON.stringify(b||{})}),j=await r.json();
  if(!r.ok)throw new Error(j.error||('HTTP '+r.status));msg('');return j}catch(e){msg(e.message,'err');throw e}finally{bs.forEach(x=>{x.disabled=!!x.dataset.d})}}
const guard=f=>e=>{e&&e.preventDefault();f().catch(()=>{})};
const stale=()=>{gen++;P=null;$('s4').hidden=true;$('bapply').disabled=true;$('conf').value=''};
const chosen=()=>[...document.querySelectorAll('.fw:checked')].map(c=>c.value);
const rules=()=>[...document.querySelectorAll('.rl:checked')].map(c=>c.value);
const yn=v=>el('span',v?'ligado':'desligado',v?'ok':'warn');
$('tok').oninput=()=>{D=null;$('s2').hidden=$('s3').hidden=$('s5').hidden=true;stale()};
$('f1').onsubmit=guard(async()=>{D=await api('diagnose');stale();
 $('fwt').replaceChildren(...D.firewalls.map(f=>{const tr=el('tr'),c=el('input');c.type='checkbox';c.className='fw';c.value=f.id;c.disabled=!f.active;c.setAttribute('aria-label','Escolher '+f.name);c.oninput=stale;
  const name=el('div');name.append(el('div',f.name),el('div','ID '+f.id+(f.active?'':' · inativo')+' · '+f.regras+' regra(s)','mut mono'));
  const sit=el('div');sit.append(el('div',f.veredito.texto,f.veredito.nivel==='ok'?'ok':f.veredito.nivel==='critico'?'err':'warn'));
  if(f.waf.length){const d=el('details');d.append(el('summary','Regras de WAF ('+f.waf.length+')'));f.waf.forEach(w=>d.append(el('div',w.regra+': '+w.modo+(w.ativa?'':' · inativa')+' · '+w.criterio,'mono mut')));sit.append(d)}
  tr.append(td(c),td(name),td(yn(f.modules.waf)),td(yn(f.modules.network_protection)),td(sit),td(el('span',f.pacote.existentes+' de '+D.rules.length+(f.pacote.ativas?' · '+f.pacote.ativas+' ativa(s)':''),'mono')));return tr}));
 $('all').checked=false;$('all').oninput=()=>{document.querySelectorAll('.fw:not(:disabled)').forEach(c=>c.checked=$('all').checked);stale()};
 $('pv').textContent=D.packVersion;
 $('rt').replaceChildren(...D.rules.map(r=>{const tr=el('tr'),c=el('input');c.type='checkbox';c.className='rl';c.value=r.name;c.checked=true;c.oninput=stale;c.setAttribute('aria-label','Incluir '+r.name);
  const n=el('div');n.append(el('div',r.name),el('div',r.description,'mut'));
  tr.append(td(c),td(n),td(el('span',r.behavior,'mono')),td(el('span',r.risk,r.risk==='baixo'?'ok':'warn')),td(r.modules.join(', ')||'-'));return tr}));
 $('s2').hidden=$('s3').hidden=false;if(!D.firewalls.length)msg('Nenhum Firewall nesta conta','warn')});
$('ips').oninput=stale;
$('bplan').onclick=guard(async()=>{const ids=chosen();if(!ids.length){msg('Marque ao menos um Firewall','warn');return}if(!rules().length){msg('Marque ao menos uma regra','warn');return}
 const g=gen;const p=await api('plan',{firewallIds:ids,rules:rules(),extraIps:$('ips').value});if(g!==gen){msg('A seleção mudou: veja o plano de novo.','warn');return}P=p;
 const b=$('plan');b.replaceChildren();
 const nl=p.networkList;b.append(el('p','Network List "'+(nl.name||'')+'": '+(nl.acao==='criar'?'criar com '+nl.itens+' endereço(s)':nl.acao==='reaproveitar'?'já existe (id '+nl.id+'), reaproveitada sem alteração':'não é necessária'),'mono'));
 if(p.ips.recusados.length)b.append(el('p','IPs recusados: '+p.ips.recusados.map(x=>x.item+' ('+x.motivo+')').join(', '),'warn'));
 p.firewalls.forEach(f=>{b.append(el('h3','Firewall '+f.name+' · ID '+f.id));const ul=el('div');f.items.forEach(i=>{const d=el('div');d.append(el('span',i.acao==='existe'?'já existe':i.acao,'tag '+i.acao),' ',el('span',i.name),i.motivo?el('span',' · '+i.motivo,'mut'):'');ul.append(d)});b.append(ul)});
 b.append(el('p',p.total+' regra(s) a criar, todas desligadas.',p.total?'ok':'mut'));
 const d=el('details');d.append(el('summary','JSON das regras'),el('pre',JSON.stringify(p.preview,null,1)));b.append(d);
 $('s4').hidden=false;$('bapply').disabled=!p.total&&nl.acao!=='criar'});
$('conf').oninput=()=>{};
$('bapply').onclick=guard(async()=>{if(!P)return;if($('conf').value.trim()!=='CRIAR'){msg('Digite CRIAR para confirmar','warn');return}
 const rec=await api('apply',{firewallIds:chosen(),rules:rules(),extraIps:$('ips').value,confirm:'CRIAR'});REC=rec;stale();
 const b=$('res');b.replaceChildren();const n=rec.firewalls.reduce((a,g)=>a+g.regras.length,0);
 b.append(el('p',n+' regra(s) criada(s), todas desligadas'+(rec.falhas.length?'; '+rec.falhas.length+' falha(s).':'.'),rec.falhas.length?'warn':'ok'));
 rec.firewalls.forEach(g=>{b.append(el('h3','Firewall '+g.firewall+' · ID '+g.firewallId));g.regras.forEach(r=>b.append(el('div','✓ id '+r.id+'  '+r.name,'mono')))});
 rec.falhas.forEach(f=>b.append(el('div','✗ '+(f.name||f.networkList)+': '+f.erro,'err mono')));
 const dl=el('button','Baixar registro (para desfazer)');dl.onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(REC,null,1)],{type:'application/json'}));a.download='firewall-hardening_'+REC.criadoEm.replace(/[:.]/g,'-')+'.json';a.click()};
 b.append(dl);const nx=el('div','note');nx.style.marginTop='14px';nx.append(el('b','Próximos passos no Console (Firewall > Rules Engine)'));const ol=el('ol');
 ['Mova as regras ARTEX e NEMESIIS para antes das regras de WAF e de liberação.','Ative primeiro 01, 02, 03, 05 e 06 (risco baixo).','Ative a NEMESIIS 12 depois de conferir no log que os acertos são só ataque: ela devolve 403.','Ative 04, 07, 08, 09 e 10 depois de conferir no log; ajuste a 11 às rotas reais antes de ativar.'].forEach(t=>ol.append(el('li',t)));
 nx.append(ol);b.append(nx);$('s5').hidden=false});
$('bundo').onclick=guard(async()=>{const f=$('recf').files[0];if(!f){msg('Escolha o arquivo de registro','warn');return}
 let rec;try{rec=JSON.parse(await f.text())}catch{msg('Arquivo não é um JSON válido','err');return}
 const n=(rec.firewalls||[]).reduce((a,g)=>a+(g.regras||[]).length,0);if(!confirm('Apagar '+n+' regra(s)'+(rec.networkList&&rec.networkList.criadaPelaFerramenta?' e a Network List':'')+' criadas em '+(rec.criadoEm||'?')+'? Não dá para desfazer.'))return;
 const r=await api('rollback',{record:rec});$('undo').replaceChildren(...r.resultados.map(x=>el('div',(x.networkList?'Network List '+x.networkList:'Firewall '+x.firewallId+' · regra '+x.id+' '+x.name)+': '+x.resultado,'mono '+(x.resultado==='apagada'?'ok':'mut'))));stale()});
</script></body></html>`;
