import { useEffect, useMemo, useState } from 'react';
import { isManagedByAzion, stripDot } from '../lib/planner.js';
import { Checkbox, Notice, Spinner, StepFooter } from '../components/ui.jsx';

const NEW_ZONE = '__new__';

export default function Step2Zone({ client, ingest, zone, setZone, selected, setSelected, onBack, onNext, onDnsOnly }) {
  const { records, warnings, origin } = ingest;
  const [zones, setZones] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');

  useEffect(() => {
    let alive = true;
    client
      .azion_list_dns_zones()
      .then((list) => {
        if (!alive) return;
        setZones(list);
        if (!zone) {
          const match = list.find((z) => [z.domain, z.name].some((v) => stripDot(v || '').toLowerCase() === origin));
          setZone(match ? { id: match.id, domain: match.domain || match.name, name: match.name } : { create: true, domain: origin });
        }
      })
      .catch((err) => alive && setLoadError(err.message));
    return () => {
      alive = false;
    };
  }, [client]);

  const zoneDomain = zone?.domain ? stripDot(zone.domain).toLowerCase() : origin;
  const managed = useMemo(() => new Set(records.filter((r) => isManagedByAzion(r, zoneDomain)).map((r) => r.id)), [records, zoneDomain]);
  const importable = records.filter((r) => !managed.has(r.id));
  const nSelected = importable.filter((r) => selected.has(r.id)).length;
  const allOn = nSelected === importable.length;

  const counts = useMemo(() => {
    const c = {};
    for (const r of records) c[r.type] = (c[r.type] || 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [records]);

  const visible = typeFilter === 'ALL' ? records : records.filter((r) => r.type === typeFilter);
  const zoneMismatch = zone && !zone.create && stripDot(zone.domain).toLowerCase() !== origin;

  const toggle = (id, on) => {
    const next = new Set(selected);
    on ? next.add(id) : next.delete(id);
    setSelected(next);
  };
  const toggleAll = () => setSelected(allOn ? new Set() : new Set(importable.map((r) => r.id)));

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
      <aside className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold">Zona de destino</h1>
          <p className="muted">Escolha em qual DNS Zone da Azion os registros serão criados.</p>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="zone" className="label">
            DNS Zone
          </label>
          {zones == null && !loadError && (
            <span className="flex items-center gap-2 text-sm text-zinc-400">
              <Spinner /> Consultando zonas na conta…
            </span>
          )}
          {loadError && <Notice tone="error">Falha ao listar zonas: {loadError}</Notice>}
          {zones && (
            <>
              <select
                id="zone"
                className="input"
                value={zone?.create ? NEW_ZONE : String(zone?.id ?? '')}
                onChange={(e) => {
                  if (e.target.value === NEW_ZONE) return setZone({ create: true, domain: origin });
                  const z = zones.find((x) => String(x.id) === e.target.value);
                  setZone({ id: z.id, domain: z.domain || z.name, name: z.name });
                }}
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.domain} · ID {z.id}
                  </option>
                ))}
                <option value={NEW_ZONE}>+ Criar nova zona {origin}</option>
              </select>
              <span className="text-xs text-zinc-400">{zones.length} zona(s) encontrada(s) na conta</span>
            </>
          )}
          {zoneMismatch && (
            <Notice>
              A zona escolhida ({zone.domain}) é diferente do domínio do arquivo ({origin}). Registros fora da zona serão ignorados.
            </Notice>
          )}
        </div>

        <div className="card flex flex-col gap-2.5 p-4">
          <h2 className="text-sm font-semibold">Resumo do arquivo</h2>
          <div className="grid grid-cols-3 gap-2">
            {counts.map(([type, n]) => (
              <button
                key={type}
                type="button"
                onClick={() => setTypeFilter(typeFilter === type ? 'ALL' : type)}
                aria-pressed={typeFilter === type}
                className={`flex flex-col rounded-lg p-2.5 text-left transition ${typeFilter === type ? 'bg-brand-tint ring-1 ring-brand' : 'bg-ink-900 hover:bg-ink-700'}`}
              >
                <span className="font-mono text-xs text-zinc-400">{type}</span>
                <span className="text-xl font-semibold">{n}</span>
              </button>
            ))}
          </div>
        </div>

        {managed.size > 0 && <Notice>SOA e NS da apex são ignorados: a Azion gerencia esses registros na zona.</Notice>}
        {warnings.length > 0 && (
          <Notice>
            <details>
              <summary className="cursor-pointer">{warnings.length} aviso(s) do parser</summary>
              <ul className="mt-2 flex flex-col gap-1 font-mono text-xs">
                {warnings.map((w, i) => (
                  <li key={i}>
                    linha {w.line}: {w.message}
                  </li>
                ))}
              </ul>
            </details>
          </Notice>
        )}
      </aside>

      <section className="flex min-w-0 flex-col gap-4">
        <div className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-600 px-5 py-4">
            <div className="flex items-center gap-3">
              <label className="btn-ghost h-9 cursor-pointer gap-2.5 px-3 text-[13px]">
                <Checkbox checked={allOn} onChange={toggleAll} label="Provisionar em lote" />
                Provisionar em lote
              </label>
              <span className="text-[13px] text-zinc-400">
                {nSelected} de {importable.length} registros selecionados
              </span>
            </div>
            {ingest.format === 'cloudflare' && (
              <div className="flex gap-1.5 font-mono text-xs">
                <span className="rounded-md bg-brand-tint px-2 py-1 text-brand-soft">● proxied</span>
                <span className="rounded-md bg-ink-700 px-2 py-1 text-zinc-400">○ DNS only</span>
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead>
                <tr className="border-b border-ink-600 text-left text-xs uppercase tracking-wide text-zinc-400">
                  <th className="w-11 px-5 py-2.5" scope="col">
                    <span className="sr-only">Incluir</span>
                  </th>
                  <th className="px-2 py-2.5 font-medium" scope="col">Nome</th>
                  <th className="px-2 py-2.5 font-medium" scope="col">Tipo</th>
                  <th className="px-2 py-2.5 font-medium" scope="col">Valor</th>
                  <th className="px-2 py-2.5 font-medium" scope="col">TTL</th>
                  <th className="px-5 py-2.5 font-medium" scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const isManaged = managed.has(r.id);
                  const on = !isManaged && selected.has(r.id);
                  return (
                    <tr key={r.id} className={`border-b border-ink-700 ${isManaged ? 'text-zinc-500' : ''}`}>
                      <td className="px-5 py-2">
                        <Checkbox checked={on} disabled={isManaged} onChange={(v) => toggle(r.id, v)} label={`Incluir ${r.name} ${r.type}`} />
                      </td>
                      <td className="px-2 py-2 font-mono">{r.name}</td>
                      <td className="px-2 py-2 font-mono font-medium">{r.type}</td>
                      <td className="max-w-[360px] truncate px-2 py-2 font-mono" title={r.value}>
                        {r.proxied === true && <span className="mr-1.5 text-brand-soft">●</span>}
                        {r.value}
                      </td>
                      <td className="px-2 py-2 font-mono text-zinc-400">{r.ttl}</td>
                      <td className="px-5 py-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-xs ${
                            isManaged ? 'bg-ink-700 text-zinc-400' : on ? 'bg-green-950 text-success' : 'bg-ink-700 text-zinc-400'
                          }`}
                        >
                          {isManaged ? 'Ignorado' : on ? 'Importar' : 'Excluído'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        <StepFooter onBack={onBack} onNext={onNext} nextDisabled={!zone || nSelected === 0}>
          <button
            type="button"
            onClick={onDnsOnly}
            disabled={!zone || nSelected === 0}
            className="btn-ghost"
            title="Cria só a zona e os registros DNS, sem Connectors, Firewall e Workloads"
          >
            Importar apenas DNS
          </button>
        </StepFooter>
      </section>
    </div>
  );
}
