// Executa um plano do planner, resolvendo referências entre passos.
// Antes de criar, cada passo procura um recurso existente com o mesmo nome (step.lookup) e o reutiliza:
// rodar o mesmo plano de novo completa o que faltou em vez de duplicar.
// Em dry run nada é escrito: só essas leituras são feitas, e cada passo novo recebe um id simbólico.

const FAKE_PREFIX = '<';

function resolve(value, results) {
  if (Array.isArray(value)) return value.map((v) => resolve(v, results));
  if (value && typeof value === 'object') {
    if ('$ref' in value) {
      const res = results.get(value.$ref);
      if (!res) throw new Error(`Dependência ${value.$ref} não foi criada`);
      const v = res[value.field];
      if (v == null) throw new Error(`Campo ${value.field} ausente na resposta de ${value.$ref}`);
      return value.suffix && !String(v).endsWith(value.suffix) ? `${v}${value.suffix}` : v;
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, results)]));
  }
  return value;
}

function fakeResult(step) {
  const key = step.id.replace(/[^a-z0-9]+/gi, '-');
  return { id: `${FAKE_PREFIX}${step.id}>`, workload_domain: `${FAKE_PREFIX}${key}>.map.azionedge.net`, planned: true };
}

const isFake = (v) => typeof v === 'string' && v.startsWith(FAKE_PREFIX);
const norm = (v) => (typeof v === 'string' ? v.toLowerCase().replace(/\.$/, '') : v);

// Dependentes de um passo que falhou também são pulados.
function dependsOnFailed(value, failed) {
  if (Array.isArray(value)) return value.some((v) => dependsOnFailed(v, failed));
  if (value && typeof value === 'object') {
    if ('$ref' in value) return failed.has(value.$ref);
    return Object.values(value).some((v) => dependsOnFailed(v, failed));
  }
  return false;
}

function sameRdata(a = [], b = []) {
  const x = a.map(norm).sort();
  const y = b.map(norm).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export async function executePlan(plan, { client, dryRun = true, onEvent = () => {}, signal } = {}) {
  const results = new Map();
  const failed = new Set();
  const created = [];
  const reused = [];
  const listCache = new Map();

  // Busca um recurso existente que case com step.lookup. null = não existe (ou o pai ainda vai ser criado).
  async function findExisting(step) {
    const { lookup } = step;
    if (!lookup || typeof client?.[lookup.tool] !== 'function') return null;
    const args = resolve(lookup.args, results);
    if (args.some(isFake)) return null;
    const key = `${lookup.tool}:${JSON.stringify(args)}`;
    if (!listCache.has(key)) listCache.set(key, client[lookup.tool](...args));
    const items = await listCache.get(key);
    return items.find((item) => lookup.match.some((m) => Object.entries(m).every(([k, v]) => norm(item[k]) === norm(v)))) || null;
  }

  onEvent({
    level: 'info',
    message: dryRun
      ? `Dry run de ${plan.steps.length} passos. Só leituras: nada será criado.`
      : `Executando ${plan.steps.length} passos na conta. Recursos que já existem são reutilizados.`,
  });

  for (const [index, step] of plan.steps.entries()) {
    if (signal?.aborted) {
      onEvent({ level: 'warn', message: 'Execução interrompida pelo usuário.' });
      break;
    }
    const progress = { index, total: plan.steps.length, step };
    if (dependsOnFailed(step.args, failed)) {
      failed.add(step.id);
      onEvent({ level: 'skip', message: `${step.label}: pulado (dependência falhou)`, ...progress });
      continue;
    }
    let args;
    try {
      // Referências sempre apontam para passos anteriores, já presentes em results.
      args = resolve(step.args, results);
    } catch (err) {
      failed.add(step.id);
      onEvent({ level: 'error', message: `${step.label}: ${err.message}`, ...progress });
      continue;
    }

    let existing = null;
    try {
      existing = await findExisting(step);
    } catch (err) {
      onEvent({ level: 'warn', message: `${step.label}: não foi possível verificar se já existe (${err.message})`, ...progress });
    }
    if (existing) {
      results.set(step.id, existing);
      reused.push({ step, result: existing });
      const body = args[args.length - 1];
      if (step.lookup.compare && !sameRdata(existing[step.lookup.compare], body[step.lookup.compare])) {
        onEvent({
          level: 'warn',
          message: `${step.label}: já existe com outro valor (${(existing.rdata || []).join(', ')}); não alterado`,
          payload: args,
          ...progress,
        });
      } else {
        onEvent({ level: 'reuse', message: `${step.label}: já existe · id=${existing.id} (reutilizado)`, ...progress });
      }
      continue;
    }

    // Recurso que só pode ser encontrado (ex.: Network List mantida pela Azion): ausente é erro, também no dry run.
    if (step.lookup?.mustExist) {
      failed.add(step.id);
      onEvent({ level: 'error', message: `${step.label}: não encontrado na conta`, ...progress });
      continue;
    }

    if (dryRun) {
      results.set(step.id, fakeResult(step));
      onEvent({ level: 'dry', message: `${step.tool} · ${step.label}`, payload: args, ...progress });
      continue;
    }

    try {
      const res = await client[step.tool](...args);
      results.set(step.id, res);
      created.push({ step, result: res });
      const extra = res?.workload_domain ? ` · ${res.workload_domain}` : '';
      onEvent({ level: 'ok', message: `${step.label} · id=${res?.id ?? '?'}${extra}`, result: res, ...progress });
    } catch (err) {
      failed.add(step.id);
      onEvent({ level: 'error', message: `${step.label}: ${err.message}`, status: err.status, payload: args, ...progress });
    }
  }

  const summary = {
    ok: dryRun ? results.size - reused.length : created.length,
    reused: reused.length,
    failed: failed.size,
    total: plan.steps.length,
  };
  onEvent({
    level: 'done',
    message: dryRun
      ? `Dry run: ${summary.ok} a criar, ${summary.reused} já existem, ${summary.failed} com erro. Nada foi criado.`
      : `Concluído: ${summary.ok} criados, ${summary.reused} reutilizados, ${summary.failed} com erro ou pulados.`,
  });
  return { results, created, reused, failed, summary };
}
