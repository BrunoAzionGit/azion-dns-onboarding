// Diagnóstico, plano, criação (sempre desligada) e desfazer. Só API v4. O plano é refeito no servidor a cada chamada:
// a tela nunca manda as regras, só os IDs dos Firewalls escolhidos.
import { ApiError } from './azion.mjs';
import { KNOWN_IPS, LIST_NAME, MAX_ITEMS, MODULE_LABEL, PACK_NAMES, PACK_VERSION, buildRules, neededModules, ruleBody, usesNetwork } from './pack.mjs';
import { parseIps } from './ips.mjs';

export const modOn = (fw, name) => { const v = fw.modules?.[name]; return v && typeof v === 'object' ? Boolean(v.enabled) : Boolean(v); };
const isActive = (fw) => fw.active !== false;
const newId = (j) => j?.data?.id ?? j?.results?.id ?? j?.id;

/** Regras do Firewall que aplicam WAF, com modo e cobertura. */
export function wafStatus(rules) {
  const found = [];
  for (const r of rules) {
    for (const b of r.behaviors || []) {
      if (!b || typeof b !== 'object' || !String(b.type || '').toLowerCase().includes('waf')) continue;
      const attr = b.attributes || {}, mode = String(attr.mode || attr.waf_mode || '').toLowerCase();
      const crits = (r.criteria || []).flatMap((x) => (Array.isArray(x) ? x : [x]));
      const whole = crits.length === 1 && crits[0].variable === '${request_uri}' && crits[0].operator === 'starts_with' && crits[0].argument === '/';
      found.push({
        regra: r.name, ativa: r.active !== false, wafId: attr.waf_id ?? attr.id ?? null,
        modo: ['logging', 'learning', 'counting'].includes(mode) ? 'LEARNING' : mode === 'blocking' ? 'BLOCKING' : mode || 'desconhecido',
        trafegoTodo: whole,
        criterio: crits.map((c) => `${c.variable} ${c.operator} ${c.argument ?? ''}`).join('; ').slice(0, 160),
      });
    }
  }
  return found;
}

/** Resumo do WAF em uma frase e um nível (ok, atencao, critico). */
export function wafVerdict(fw, st) {
  if (!modOn(fw, 'waf')) return { nivel: 'critico', texto: 'Módulo Web Application Firewall desligado neste Firewall.' };
  if (!st.length) return { nivel: 'critico', texto: 'Nenhuma regra aplica WAF: as requisições não passam pelo WAF.' };
  const ativas = st.filter((s) => s.ativa);
  if (!ativas.length) return { nivel: 'critico', texto: 'Há regra de WAF, mas nenhuma está ativa.' };
  const parcial = ativas.some((s) => !s.trafegoTodo) ? ' Parte das regras vale só para o critério delas: confira se cobre todo o tráfego dinâmico.' : '';
  if (ativas.every((s) => s.modo === 'LEARNING')) return { nivel: 'atencao', texto: 'WAF em LEARNING: ataques são registrados, mas não bloqueados.' + parcial };
  if (ativas.some((s) => s.modo === 'LEARNING')) return { nivel: 'atencao', texto: 'Parte do tráfego em LEARNING e parte em BLOCKING.' + parcial };
  return { nivel: parcial ? 'atencao' : 'ok', texto: 'Regras de WAF ativas em BLOCKING.' + parcial };
}

/** Lista os Firewalls com módulos e diagnóstico do WAF. Só GET. */
export async function diagnose(az) {
  const fws = await az.list('/workspace/firewalls');
  const out = [];
  for (const fw of fws) {
    const rules = await az.list(`/workspace/firewalls/${fw.id}/request_rules`);
    const st = wafStatus(rules);
    const pack = rules.filter((r) => PACK_NAMES.has(r.name));
    out.push({
      id: fw.id, name: fw.name, active: isActive(fw),
      modules: { waf: modOn(fw, 'waf'), network_protection: modOn(fw, 'network_protection'), functions: modOn(fw, 'functions') },
      regras: rules.length, waf: st, veredito: wafVerdict(fw, st),
      pacote: { existentes: pack.length, ativas: pack.filter((r) => r.active !== false).length },
    });
  }
  return { packVersion: PACK_VERSION, firewalls: out, rules: buildRules().map((r) => ({ name: r.name, description: r.description, theme: r.theme, risk: r.risk, behavior: r.behaviors[0].type, modules: neededModules(r).map((m) => MODULE_LABEL[m]) })) };
}

const pickIds = (body) => {
  const ids = Array.isArray(body?.firewallIds) ? body.firewallIds.map(String).filter((x) => /^\d{1,20}$/.test(x)) : [];
  if (!ids.length) throw new ApiError(400, 'Escolha ao menos um Firewall');
  if (ids.length > 50) throw new ApiError(400, 'No máximo 50 Firewalls por vez');
  return [...new Set(ids)];
};

/** Plano: para cada Firewall escolhido, o que criar, o que já existe e o que pular por módulo desligado. Só GET. */
export async function plan(az, body) {
  const ids = pickIds(body);
  const want = Array.isArray(body?.rules) ? new Set(body.rules.map(String)) : PACK_NAMES;
  const fws = await az.list('/workspace/firewalls');
  const lists = await az.list('/workspace/network_lists');
  const list = lists.find((l) => l.name === LIST_NAME) || null;
  const { ok: extra, bad } = parseIps(body?.extraIps);
  const ips = [...new Set([...KNOWN_IPS, ...extra])].slice(0, MAX_ITEMS);
  const firewalls = [];
  for (const id of ids) {
    const fw = fws.find((f) => String(f.id) === id);
    if (!fw) throw new ApiError(404, `O Firewall ${id} não está nesta conta`);
    const existing = new Set((await az.list(`/workspace/firewalls/${fw.id}/request_rules`)).map((r) => r.name));
    const items = buildRules(list?.id ?? 0).filter((r) => want.has(r.name)).map((r) => {
      const missing = neededModules(r).filter((m) => !modOn(fw, m));
      const acao = existing.has(r.name) ? 'existe' : missing.length ? 'pular' : 'criar';
      return { name: r.name, acao, behavior: r.behaviors[0].type, motivo: acao === 'pular' ? `módulo ${missing.map((m) => MODULE_LABEL[m]).join(', ')} desligado` : null };
    });
    firewalls.push({ id: fw.id, name: fw.name, active: isActive(fw), items });
  }
  const needList = firewalls.some((f) => f.items.some((i) => i.acao === 'criar' && usesNetwork(buildRules().find((r) => r.name === i.name))));
  return {
    packVersion: PACK_VERSION, firewalls,
    total: firewalls.reduce((n, f) => n + f.items.filter((i) => i.acao === 'criar').length, 0),
    networkList: list ? { acao: 'reaproveitar', id: list.id, name: LIST_NAME } : needList ? { acao: 'criar', name: LIST_NAME, itens: ips.length } : { acao: 'nenhuma' },
    ips: { publicados: KNOWN_IPS.length, colados: extra.length, recusados: bad, total: ips.length },
    preview: buildRules(list?.id ?? 0).filter((r) => want.has(r.name)).map(ruleBody),
  };
}

/** Cria a Network List (se precisar) e as regras, todas desligadas. Devolve o registro para desfazer. */
export async function apply(az, body) {
  if (body?.confirm !== 'CRIAR') throw new ApiError(400, 'Para criar, digite CRIAR');
  const p = await plan(az, body);
  const record = { tool: 'firewall-hardening', packVersion: PACK_VERSION, criadoEm: new Date().toISOString(), networkList: null, firewalls: [], falhas: [] };
  let listId = p.networkList.id ?? null;
  if (p.networkList.acao === 'reaproveitar') record.networkList = { id: listId, name: LIST_NAME, criadaPelaFerramenta: false };
  if (p.networkList.acao === 'criar') {
    const { ok: extra } = parseIps(body?.extraIps);
    const items = [...new Set([...KNOWN_IPS, ...extra])].slice(0, MAX_ITEMS);
    try {
      listId = newId(await az.call('POST', '/workspace/network_lists', { name: LIST_NAME, type: 'ip_cidr', items, active: true }));
      record.networkList = { id: listId, name: LIST_NAME, criadaPelaFerramenta: true, itens: items.length };
    } catch (e) {
      record.falhas.push({ networkList: LIST_NAME, erro: e.message });
    }
  }
  const rules = new Map(buildRules(listId ?? 0).map((r) => [r.name, r]));
  for (const fw of p.firewalls) {
    const group = { firewallId: fw.id, firewall: fw.name, regras: [] };
    for (const item of fw.items.filter((i) => i.acao === 'criar')) {
      const r = rules.get(item.name);
      if (usesNetwork(r) && !listId) { record.falhas.push({ firewallId: fw.id, name: r.name, erro: 'sem Network List' }); continue; }
      try {
        const id = newId(await az.call('POST', `/workspace/firewalls/${fw.id}/request_rules`, ruleBody(r)));
        group.regras.push({ id, name: r.name });
      } catch (e) {
        record.falhas.push({ firewallId: fw.id, name: r.name, erro: e.message });
      }
    }
    record.firewalls.push(group);
  }
  return record;
}

/** Apaga só o que o registro diz que esta ferramenta (ou o script) criou: confere o nome de cada regra antes de apagar. */
export async function rollback(az, body) {
  const rec = body?.record;
  if (!rec || !Array.isArray(rec.firewalls)) throw new ApiError(400, 'Registro inválido: envie o JSON baixado após a criação');
  const out = [];
  for (const g of rec.firewalls) {
    for (const r of g.regras || []) {
      const path = `/workspace/firewalls/${Number(g.firewallId)}/request_rules/${Number(r.id)}`;
      try {
        const cur = await az.get(path);
        if (!PACK_NAMES.has(cur?.name)) { out.push({ ...r, firewallId: g.firewallId, resultado: 'mantida: o nome não é de uma regra do pacote' }); continue; }
        await az.call('DELETE', path);
        out.push({ ...r, firewallId: g.firewallId, resultado: 'apagada' });
      } catch (e) {
        out.push({ ...r, firewallId: g.firewallId, resultado: e.status === 404 ? 'já não existia' : `erro: ${e.message}` });
      }
    }
  }
  const nl = rec.networkList;
  if (nl?.criadaPelaFerramenta && nl.name === LIST_NAME) {
    const path = `/workspace/network_lists/${Number(nl.id)}`;
    try {
      const cur = await az.get(path);
      if (cur?.name !== LIST_NAME) out.push({ networkList: nl.id, resultado: 'mantida: o nome mudou' });
      else { await az.call('DELETE', path); out.push({ networkList: nl.id, resultado: 'apagada' }); }
    } catch (e) {
      out.push({ networkList: nl.id, resultado: e.status === 404 ? 'já não existia' : `erro: ${e.message}` });
    }
  }
  return { resultados: out };
}
