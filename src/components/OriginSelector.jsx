import { useMemo, useState } from 'react';
import { isAzionTarget, isOriginCandidate, stripDot } from '../lib/planner.js';
import { Checkbox } from './ui.jsx';

const TYPES = ['A', 'CNAME'];

// Escolha de quais registros A/CNAME viram Connector. Desmarcado = só o registro DNS é copiado.
export default function OriginSelector({ records, selected, proxiedByHost, setProxiedByHost, zoneDomain }) {
  const [query, setQuery] = useState('');
  const [typeView, setTypeView] = useState('ALL');

  const candidates = useMemo(() => records.filter((r) => isOriginCandidate(r) && selected.has(r.id)), [records, selected]);
  const targetCount = useMemo(() => {
    const c = {};
    for (const r of candidates) {
      const t = stripDot(r.value).toLowerCase();
      c[t] = (c[t] || 0) + 1;
    }
    return c;
  }, [candidates]);

  const zone = stripDot(zoneDomain || '').toLowerCase();
  const inZone = (r) => {
    const t = stripDot(r.value).toLowerCase();
    return r.type === 'CNAME' && zone && (t === zone || t.endsWith(`.${zone}`));
  };

  const q = query.trim().toLowerCase();
  const visible = candidates.filter(
    (r) => (typeView === 'ALL' || r.type === typeView) && (!q || r.name.includes(q) || r.value.toLowerCase().includes(q)),
  );

  const setMany = (rows, on) => {
    const next = { ...proxiedByHost };
    for (const r of rows) next[r.name] = on;
    setProxiedByHost(next);
  };
  const stats = (type) => {
    const rows = candidates.filter((r) => r.type === type);
    return { rows, on: rows.filter((r) => proxiedByHost[r.name]).length };
  };
  const totalOn = candidates.filter((r) => proxiedByHost[r.name]).length;
  const visibleAllOn = visible.length > 0 && visible.every((r) => proxiedByHost[r.name]);

  return (
    <section className="card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-ink-600 px-5 py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-bold">Registros que viram Connector</h1>
            <p className="muted">
              {totalOn} de {candidates.length} registros A/CNAME marcados. Os desmarcados são copiados só como DNS.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {TYPES.map((t) => {
              const { rows, on } = stats(t);
              const all = rows.length > 0 && on === rows.length;
              return (
                <button
                  key={t}
                  type="button"
                  disabled={!rows.length}
                  onClick={() => setMany(rows, !all)}
                  aria-pressed={all}
                  title={all ? `Desmarcar todos os ${t}` : `Marcar todos os ${t}`}
                  className={`btn h-9 gap-2 border px-3 text-xs ${all ? 'border-brand bg-brand-tint text-brand-soft' : 'border-ink-500 bg-ink-900 text-zinc-300 hover:border-zinc-500'}`}
                >
                  <span className="font-mono font-semibold">{t}</span>
                  <span>
                    {on}/{rows.length}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            aria-label="Filtrar registros"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar por nome ou valor"
            className="input h-9 min-w-[220px] flex-1 font-mono text-xs"
          />
          <select aria-label="Tipo exibido" className="input h-9 text-xs" value={typeView} onChange={(e) => setTypeView(e.target.value)}>
            <option value="ALL">A e CNAME</option>
            <option value="A">Só A</option>
            <option value="CNAME">Só CNAME</option>
          </select>
          <button type="button" onClick={() => setMany(visible, !visibleAllOn)} disabled={!visible.length} className="btn-ghost h-9 px-3 text-xs">
            {visibleAllOn ? 'Desmarcar exibidos' : 'Marcar exibidos'}
          </button>
        </div>
      </div>

      <div className="max-h-[420px] overflow-auto">
        <table className="w-full min-w-[680px] text-[13px]">
          <thead className="sticky top-0 bg-ink-800">
            <tr className="border-b border-ink-600 text-left text-xs uppercase tracking-wide text-zinc-400">
              <th scope="col" className="w-11 px-5 py-2.5">
                <span className="sr-only">Criar Connector</span>
              </th>
              <th scope="col" className="px-2 py-2.5 font-medium">Nome</th>
              <th scope="col" className="px-2 py-2.5 font-medium">Tipo</th>
              <th scope="col" className="px-2 py-2.5 font-medium">Target</th>
              <th scope="col" className="px-5 py-2.5 font-medium">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const on = Boolean(proxiedByHost[r.name]);
              const shared = targetCount[stripDot(r.value).toLowerCase()] - 1;
              return (
                <tr key={r.id} className="border-b border-ink-700">
                  <td className="px-5 py-2">
                    <Checkbox checked={on} onChange={(v) => setMany([r], v)} label={`Criar Connector para ${r.name}`} />
                  </td>
                  <td className="px-2 py-2 font-mono">
                    {r.name}
                    {r.proxied === true && <span className="ml-1.5 text-brand-soft" title="Proxied na Cloudflare">●</span>}
                  </td>
                  <td className="px-2 py-2 font-mono font-medium">{r.type}</td>
                  <td className="max-w-[320px] px-2 py-2 font-mono">
                    <span className="block truncate" title={r.value}>
                      {r.value}
                    </span>
                    {(shared > 0 || inZone(r) || isAzionTarget(r.value)) && (
                      <span className="mt-0.5 flex flex-wrap gap-1.5 font-sans text-[11px]">
                        {shared > 0 && <span className="text-zinc-400">mesmo target de +{shared}</span>}
                        {inZone(r) && <span className="text-amber-300">aponta para a própria zona</span>}
                        {isAzionTarget(r.value) && <span className="text-amber-300">já é um domínio da Azion</span>}
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-2">
                    <span className={`rounded-md px-2 py-0.5 text-xs ${on ? 'bg-brand-tint text-brand-soft' : 'bg-ink-700 text-zinc-400'}`}>
                      {on ? 'Connector' : 'Só DNS'}
                    </span>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={5} className="px-5 py-6 text-center text-zinc-500">
                  Nenhum registro A/CNAME com esse filtro.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
