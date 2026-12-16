import test from 'node:test'; import assert from 'node:assert/strict';
import { handleRequest } from '../src/handler.mjs'; import { createDemo } from '../src/demo.mjs';
const T = 'demo-token-demo-token';
const go = async (d, p, b, t = T) => { const r = await handleRequest(new Request('http://x/api/' + p, { method: 'POST', headers: { 'X-Azion-Token': t }, body: JSON.stringify(b ?? {}) }), { fetchImpl: d.fetchImpl }); return { s: r.status, j: await r.json() }; };
const writes = (d) => d.log.filter((x) => x.method !== 'GET');

test('token ausente ou recusado; rota GET desconhecida', async () => {
  const d = createDemo();
  assert.equal((await go(d, 'diagnose', {}, 'x')).s, 401);
  assert.equal((await go(d, 'diagnose', {}, 'outro-token-qualquer-123')).s, 401);
  assert.equal((await handleRequest(new Request('http://x/api/diagnose'))).status, 404);
});
test('diagnóstico lê o WAF sem escrever nada', async () => {
  const d = createDemo(); const { s, j } = await go(d, 'diagnose');
  assert.equal(s, 200);
  const by = Object.fromEntries(j.firewalls.map((f) => [f.name, f]));
  assert.match(by['fw-loja'].veredito.texto, /LEARNING/);
  assert.equal(by['fw-api'].veredito.nivel, 'atencao'); // BLOCKING, mas só em /api
  assert.equal(by['fw-sem-waf'].veredito.nivel, 'critico');
  assert.equal(by['fw-antigo'].active, false);
  assert.equal(by['fw-api'].pacote.existentes, 1);
  assert.equal(writes(d).length, 0);
});
test('plano: cria, pula por módulo e reconhece o que já existe, sem escrever', async () => {
  const d = createDemo(); const { j } = await go(d, 'plan', { firewallIds: [10, 11], extraIps: '203.0.113.9\n10.0.0.1' });
  const f10 = j.firewalls.find((f) => f.id === 10), f11 = j.firewalls.find((f) => f.id === 11);
  assert.equal(f10.items.filter((i) => i.acao === 'criar').length, 12);
  assert.equal(f11.items.find((i) => i.name.startsWith('ARTEX 01')).acao, 'pular'); // Network Shield desligado
  assert.equal(f11.items.find((i) => i.name.startsWith('ARTEX 03')).acao, 'existe');
  assert.equal(j.networkList.acao, 'criar'); assert.equal(j.ips.colados, 1); assert.equal(j.ips.recusados.length, 1);
  assert.ok(j.preview.every((r) => r.active === false));
  assert.equal(writes(d).length, 0);
});
test('aplicar exige CRIAR, cria tudo desligado e o desfazer apaga só o que criou', async () => {
  const d = createDemo();
  assert.equal((await go(d, 'apply', { firewallIds: [10] })).s, 400);
  assert.equal(writes(d).length, 0);
  const rec = (await go(d, 'apply', { firewallIds: [10, 12], confirm: 'CRIAR', rules: ['ARTEX 01 - IPs publicados e observados', 'ARTEX 07 - Arquivos sensiveis'] })).j;
  // fw-sem-waf: a 03 (user-agent) seria pulada; as duas escolhidas não exigem WAF
  assert.equal((await go(d, 'plan', { firewallIds: [12], rules: ['ARTEX 03 - User-agent de scanners'] })).j.firewalls[0].items[0].acao, 'pular');
  const posts = writes(d).filter((x) => x.path.endsWith('/request_rules'));
  assert.ok(posts.length > 0 && posts.every((x) => x.body.active === false));
  assert.equal(rec.networkList.criadaPelaFerramenta, true);
  assert.equal(rec.firewalls.find((g) => g.firewallId === 10).regras.length, 2);
  assert.equal(rec.firewalls.find((g) => g.firewallId === 12).regras.length, 2); // ${request_uri} não exige o módulo WAF
  const listId = rec.networkList.id;
  assert.equal(d.db['/workspace/firewalls/10/request_rules'].find((r) => r.name.startsWith('ARTEX 01')).criteria[0][0].argument, listId);
  // segunda vez: nada novo
  const again = (await go(d, 'plan', { firewallIds: [10] })).j;
  assert.equal(again.firewalls[0].items.filter((i) => i.name.match(/0[17] /) && i.acao === 'existe').length, 2);
  assert.equal(again.networkList.acao, 'reaproveitar');
  // desfazer: uma regra renomeada no Console fica
  const fw10 = d.db['/workspace/firewalls/10/request_rules']; fw10.find((r) => r.name.startsWith('ARTEX 07')).name = 'Minha regra';
  const u = (await go(d, 'rollback', { record: rec })).j.resultados;
  assert.ok(u.some((x) => x.resultado.startsWith('mantida')));
  assert.equal(fw10.filter((r) => r.name.startsWith('ARTEX')).length, 0);
  assert.equal(fw10.some((r) => r.name === 'Minha regra'), true);
  assert.equal(d.db['/workspace/network_lists'].some((l) => l.id === listId), false);
  assert.ok(fw10.some((r) => r.id === 1001)); // a regra de WAF do cliente segue lá
});
test('plano recusa Firewall de outra conta e lista vazia', async () => {
  const d = createDemo();
  assert.equal((await go(d, 'plan', { firewallIds: [999] })).s, 404);
  assert.equal((await go(d, 'plan', { firewallIds: [] })).s, 400);
});
