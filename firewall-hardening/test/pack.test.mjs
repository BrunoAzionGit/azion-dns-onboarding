import test from 'node:test'; import assert from 'node:assert/strict';
import { buildRules, ci, crit, cleanText, PACK_NAMES } from '../src/pack.mjs';
import { parseIps } from '../src/ips.mjs';

test('ci troca letras por classes e respeita escapes e colchetes', () => {
  assert.equal(ci('artex'), '[aA][rR][tT][eE][xX]');
  assert.equal(ci('a\\.b'), '[aA]\\.[bB]');
  assert.equal(ci('[a-z]x'), '[a-zA-Z][xX]');
  assert.equal(ci('[^ab]'), '[^aAbB]');
  for (const p of ['sqlmap|nikto', '(^|/)\\.env(\\.[^/]*)?(/|$)', 'shared(%20|\\+| )+sub']) {
    const re = new RegExp(ci(p));
    assert.ok(re.test(p.includes('env') ? '/.ENV' : p.startsWith('shared') ? 'SHARED+Sub' : 'SQLMAP'), p);
  }
});
test('nenhuma expressão usa (?i) e toda barra vai escapada', () => {
  for (const r of buildRules(9)) for (const c of r.criteria.flat()) if (c.operator === 'matches') {
    assert.ok(!c.argument.includes('(?i)'), r.name);
    assert.ok(!/(^|[^\\])\//.test(c.argument), `${r.name}: ${c.argument}`);
    assert.doesNotThrow(() => new RegExp(c.argument), r.name);
  }
});
test('expressões pegam o ataque e deixam o legítimo passar', () => {
  const m = (name, s) => buildRules().find((r) => r.name.includes(name)).criteria[0].some((c) => new RegExp(c.argument).test(s));
  assert.ok(m('07', '/app/.env')); assert.ok(m('07', '/.git/config')); assert.ok(!m('07', '/environment'));
  assert.ok(m('12', '/(X(A))/default.aspx')); assert.ok(m('12', '/a%E2%80%A8b')); assert.ok(!m('12', '/produtos/tv-50'));
  assert.ok(m('03', 'Mozilla/5.0 Nuclei')); assert.ok(!m('03', 'Mozilla/5.0 (Windows NT 10.0) Chrome/120'));
});
test('nomes limpos, únicos e iguais aos do script', () => {
  assert.equal(PACK_NAMES.size, 12);
  assert.ok(PACK_NAMES.has('ARTEX 06 - Testes de autenticacao'));
  assert.ok(PACK_NAMES.has('NEMESIIS 12 - CVE-2026-142748 RCE IIS ASP.NET'));
  assert.equal(cleanText(`a&b<c>"d'`), 'abcd');
  assert.equal(buildRules(42)[0].criteria[0][0].argument, 42);
  assert.deepEqual(crit('${request_uri}', 'matches', '/a/b'), { variable: '${request_uri}', conditional: 'if', operator: 'matches', argument: '\\/a\\/b' });
});
test('IPs colados: aceita público, recusa privado, largo e lixo', () => {
  const r = parseIps('203.0.113.10\n10.1.2.3, 192.168.0.1 8.8.0.0/16\n1.1.1.0/24 # ok\n2804:14c::1 ::1 fe80::1 2001:db8::/32 xyz 300.1.1.1');
  assert.deepEqual(r.ok, ['203.0.113.10', '1.1.1.0/24', '2804:14c::1']);
  assert.equal(r.bad.length, 8);
});
