import { useMemo, useRef, useState } from 'react';
import { buildPlan } from '../lib/planner.js';
import { executePlan } from '../lib/executor.js';
import { Checkbox, Icon, Notice, Segmented, Spinner, icons } from '../components/ui.jsx';
import { API_VERSIONS } from '../lib/apiVersion.js';

// Passos que funcionam em qualquer versão da API: o DNS responde na v4 também para conta v6 (docs/api-versions.md).
const ANY_VERSION_TOOLS = new Set(['azion_create_dns_zone', 'azion_create_dns_record']);

const LEVEL = {
  info: { tag: 'INFO', cls: 'text-blue-400' },
  dry: { tag: 'DRY', cls: 'text-violet-300' },
  ok: { tag: 'OK', cls: 'text-success' },
  warn: { tag: 'WARN', cls: 'text-amber-400' },
  skip: { tag: 'SKIP', cls: 'text-zinc-400' },
  reuse: { tag: 'REUSO', cls: 'text-sky-300' },
  error: { tag: 'ERRO', cls: 'text-danger' },
  done: { tag: 'FIM', cls: 'text-brand-soft' },
};

const KIND_LABEL = {
  connector: 'Connector',
  application: 'Application',
  cache: 'Cache',
  rule: 'Regra',
  workload: 'Workload',
  dns: 'DNS',
  firewall: 'Firewall',
  waf: 'WAF',
  fwrule: 'Regra FW',
  netlist: 'Network List',
};

function Tag({ kind }) {
  return <span className="rounded bg-ink-700 px-1.5 py-0.5 font-sans text-[11px] text-zinc-400">{KIND_LABEL[kind]}</span>;
}

export default function Step5Execute({ client, ingest, zone, selected, proxiedByHost, options, connectorOptions, workloadOptions, security, appDebug, apiVersion, dnsOnly, onBack }) {
  const plan = useMemo(() => {
    const wo = Object.fromEntries(
      Object.entries(workloadOptions).map(([k, v]) => [k, { ...v, certificateId: v.certificateId || null, firewallId: v.firewallId || null }]),
    );
    return buildPlan({ records: ingest.records, zone, selected, proxiedByHost, connectorOptions, workloadOptions: wo, options, security, applicationDebug: appDebug });
  }, [ingest, zone, selected, proxiedByHost, options, connectorOptions, workloadOptions, security, appDebug]);
  const planKey = useMemo(() => JSON.stringify(plan.steps), [plan]);

  const [mode, setMode] = useState('dry');
  const [logs, setLogs] = useState([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null);
  const [dryRunKey, setDryRunKey] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [liveDone, setLiveDone] = useState(false);
  const abortRef = useRef(null);
  const logRef = useRef(null);

  const dryRunValid = dryRunKey === planKey;
  // Conta numa versão da API ainda não suportada: só planos de DNS passam (dry run incluído, que já lê a conta).
  const unsupported = apiVersion && !API_VERSIONS[apiVersion]?.supported ? plan.steps.filter((s) => !ANY_VERSION_TOOLS.has(s.tool)) : [];
  const canRun = !running && !unsupported.length && (mode === 'dry' || (dryRunValid && confirmed && !liveDone));

  const run = async () => {
    const dryRun = mode === 'dry';
    setLogs([]);
    setRunning(true);
    abortRef.current = new AbortController();
    const started = new Date();
    let hadError = false;
    try {
      const out = await executePlan(plan, {
        client,
        dryRun,
        signal: abortRef.current.signal,
        onEvent: (e) => {
          if (e.level === 'error') hadError = true;
          if (e.total) setProgress({ done: e.index + 1, total: e.total });
          setLogs((l) => [...l, { ...e, t: new Date().toLocaleTimeString('pt-BR') }]);
          requestAnimationFrame(() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight }));
        },
      });
      if (dryRun && !hadError) setDryRunKey(planKey);
      if (!dryRun) {
        setConfirmed(false);
        // Com falhas, libera nova tentativa após outro dry run (os já criados serão reutilizados).
        if (out.summary.failed) setDryRunKey(null);
        else setLiveDone(true);
      }
    } finally {
      setRunning(false);
    }
  };

  const exportPlan = () => {
    const blob = new Blob([JSON.stringify({ zone, steps: plan.steps, warnings: plan.warnings }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `azion-plan-${zone.domain}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const groups = plan.origins.map((g) => ({ ...g, steps: plan.steps.filter((s) => s.group === g.key) }));
  // Só registros: com "Criar nova zona" o plano também tem o passo da zona, que não tem rdata.
  const dnsSteps = plan.steps.filter((s) => s.tool === 'azion_create_dns_record');
  const copiedCount = dnsSteps.filter((s) => !s.args[1].rdata.some((r) => r?.$ref)).length;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold">Árvore de dependências</h1>
          <p className="muted">
            {plan.summary.total} chamadas · {plan.summary.connectors} Connector(s) · {plan.summary.rulesPerApplication} regras por Application ·{' '}
            {plan.summary.dnsRecords} registros DNS em {zone.create ? `nova zona ${zone.domain}` : zone.domain}
            {plan.summary.firewall ? ` · Firewall com ${plan.summary.firewallRules} regras` : ''}
          </p>
        </div>

        {dnsOnly && (
          <Notice tone="info">Importar apenas DNS: só a zona e os registros são criados. Connectors, Segurança e Workloads ficaram de fora; para incluí-los, volte e use Continuar.</Notice>
        )}

        {plan.summary.firewall && (
          <div className="card flex flex-col gap-1.5 p-4 font-mono text-xs">
            <div className="flex items-center gap-2">
              <Tag kind="firewall" /> {plan.summary.firewall}
              <span className="text-zinc-400">· {security.debug ? 'debug on' : 'debug off'}</span>
            </div>
            {plan.steps
              .filter((s) => s.kind === 'fwrule')
              .map((s) => (
                <div key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-4">
                  <span className="text-zinc-600">├</span>
                  <Tag kind="fwrule" /> {s.args[1].name}
                </div>
              ))}
          </div>
        )}

        {groups.map((g) => {
          const rules = g.steps.filter((s) => s.kind === 'rule');
          const wl = g.steps.find((s) => s.tool === 'azion_create_workload');
          const dep = g.steps.find((s) => s.tool === 'azion_create_workload_deployment');
          const dns = dnsSteps.filter((s) => s.args[1].rdata.some((r) => r?.$ref === wl.id));
          return (
            <div key={g.key} className="card flex flex-col gap-1.5 p-4 font-mono text-xs">
              <div className="flex items-center gap-2">
                <Tag kind="connector" /> {g.connectorName}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-4">
                <span className="text-zinc-600">└</span>
                <Tag kind="application" /> app-{g.key}
                <span className="text-zinc-400">
                  · 3 cache settings · {rules.length} regras · {appDebug ? 'debug on' : 'debug off'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-8">
                <span className="text-zinc-600">└</span>
                <Tag kind="workload" /> {wl.args[0].name}
                <span className="text-zinc-400">
                  · {wl.args[0].tls ? 'TLS próprio' : 'TLS Azion'} ·{' '}
                  {dep.args[1].strategy.attributes.firewall?.$ref ? plan.summary.firewall : dep.args[1].strategy.attributes.firewall ? `Firewall ${dep.args[1].strategy.attributes.firewall}` : 'sem Firewall'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-12">
                <span className="text-zinc-600">└</span>
                <span className="rounded bg-brand-tint px-1.5 py-0.5 font-sans text-[11px] text-brand-soft">DNS</span>
                {dns.map((s) => `${s.args[1].name} ${s.args[1].type}`).join(', ')}
              </div>
            </div>
          );
        })}

        <div className="flex items-center gap-2 rounded-xl border border-dashed border-ink-500 p-4 text-[13px] text-zinc-400">
          <Tag kind="dns" />
          {copiedCount} registros copiados como estão{zone.create ? ` · zona ${zone.domain} criada antes` : ''}
        </div>

        {plan.warnings.length > 0 && (
          <Notice>
            <ul className="flex flex-col gap-1">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Notice>
        )}

        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={onBack} className="btn-ghost" disabled={running}>
            Voltar
          </button>
          <button type="button" onClick={exportPlan} className="btn-ghost">
            <Icon d={icons.download} /> Exportar plano (JSON)
          </button>
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-4">
        <div className="card flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented
              label="Modo de execução"
              value={mode}
              onChange={(v) => !running && setMode(v)}
              options={[
                { value: 'dry', label: 'Dry run' },
                { value: 'live', label: 'Executar na conta' },
              ]}
            />
            <button type="button" onClick={run} disabled={!canRun} className="btn-primary">
              {running && <Spinner />}
              {running ? 'Executando…' : mode === 'dry' ? 'Simular provisionamento' : 'Executar provisionamento na Azion'}
            </button>
            {running && (
              <button type="button" onClick={() => abortRef.current?.abort()} className="btn-ghost">
                Parar
              </button>
            )}
          </div>
          {unsupported.length > 0 && (
            <Notice>
              A conta usa a {API_VERSIONS[apiVersion]?.label || apiVersion}, ainda não suportada para Connectors, Applications, Firewall e Workloads ({unsupported.length}{' '}
              passo(s) deste plano). Volte e deixe os hostnames como não proxied para migrar só o DNS.
            </Notice>
          )}
          {mode === 'live' && !dryRunValid && <Notice>Rode o dry run deste plano sem erros antes de executar na conta.</Notice>}
          {mode === 'live' && dryRunValid && !liveDone && (
            <label className="flex cursor-pointer items-start gap-3 text-[13px] text-zinc-300">
              <Checkbox checked={confirmed} onChange={setConfirmed} label="Confirmar execução" className="mt-0.5" />
              Entendo que isso cria {plan.summary.total} recursos na minha conta Azion e altera a zona {zone.domain}.
            </label>
          )}
          {liveDone && <Notice tone="info">Execução concluída. Para rodar de novo, ajuste o plano e repita o dry run.</Notice>}
        </div>

        <div className="flex min-h-[420px] flex-1 flex-col overflow-hidden rounded-xl border border-ink-600 bg-ink-950">
          <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2.5 text-xs text-zinc-400">
            <span>Console de provisionamento</span>
            <span className="font-mono">{progress ? `${progress.done} / ${progress.total}` : `0 / ${plan.summary.total}`}</span>
          </div>
          <div ref={logRef} role="log" aria-live="polite" className="flex max-h-[640px] flex-col gap-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
            {logs.length === 0 && <span className="text-zinc-500">Aguardando execução. Comece com o dry run: ele só faz leituras e mostra o que já existe e o que será criado.</span>}
            {logs.map((l, i) => (
              <div key={i} className="flex flex-col">
                <div className="flex gap-2.5">
                  <span className="shrink-0 text-zinc-600">{l.t}</span>
                  <span className={`w-12 shrink-0 ${LEVEL[l.level].cls}`}>{LEVEL[l.level].tag}</span>
                  <span className="min-w-0 break-words text-zinc-300">{l.message}</span>
                </div>
                {l.payload && (
                  <details className="ml-[122px] text-zinc-500">
                    <summary className="cursor-pointer select-none hover:text-zinc-300">payload</summary>
                    <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all rounded bg-ink-900 p-2 text-[11px] text-zinc-300">
                      {JSON.stringify(l.payload, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
