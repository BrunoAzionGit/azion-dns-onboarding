import { useEffect, useMemo, useState } from 'react';
import { certificateCovers, groupOrigins } from '../lib/planner.js';
import { hasSecurityRules, securityName } from '../lib/security.js';
import { Notice, Spinner, StepFooter } from '../components/ui.jsx';
import { API_VERSIONS } from '../lib/apiVersion.js';

const certLabel = (c) => `${c.name}${c.validity ? ` · até ${String(c.validity).slice(0, 10)}` : ''}`;

export default function Step4Workloads({ client, ingest, zone, selected, proxiedByHost, workloadOptions, setWorkloadOptions, security, apiVersion, onBack, onNext }) {
  // Conta v6: certificados e Firewalls ficam na API v6, que este app ainda não usa. Não consulta.
  const unsupported = !!apiVersion && !API_VERSIONS[apiVersion]?.supported;
  // Sem Firewall existente escolhido, o Workload recebe o Firewall novo da etapa de Segurança (se houver).
  const noneLabel = hasSecurityRules(security) ? `Novo: ${securityName(zone.domain)}` : 'Nenhum';
  const origins = useMemo(() => groupOrigins(ingest.records, proxiedByHost, selected), [ingest.records, proxiedByHost, selected]);
  const [certs, setCerts] = useState(null);
  const [firewalls, setFirewalls] = useState(null);
  const [error, setError] = useState('');
  const [defaults, setDefaults] = useState({ certificateId: '', firewallId: '' });

  useEffect(() => {
    if (unsupported) return undefined;
    let alive = true;
    Promise.all([client.azion_list_certificates(), client.azion_list_firewalls()])
      .then(([c, f]) => {
        if (!alive) return;
        setCerts(c.filter((x) => x.active !== false));
        setFirewalls(f.filter((x) => x.active !== false));
      })
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [client, unsupported]);

  const certById = (id) => certs?.find((c) => String(c.id) === String(id));
  const optsFor = (g) => ({ name: `wl-${g.key}`, certificateId: '', firewallId: '', ...workloadOptions[g.target] });
  const update = (g, patch) => {
    const next = { ...optsFor(g), ...patch };
    next.certificate = certById(next.certificateId) || null;
    setWorkloadOptions({ ...workloadOptions, [g.target]: next });
  };
  const applyAll = () => {
    const next = { ...workloadOptions };
    for (const g of origins) next[g.target] = { ...optsFor(g), ...defaults, certificate: certById(defaults.certificateId) || null };
    setWorkloadOptions(next);
  };

  const names = origins.map((g) => optsFor(g).name.trim());
  const namesOk = names.every((n) => n.length > 0 && n.length <= 100) && new Set(names).size === names.length;
  const loading = !unsupported && !error && (certs == null || firewalls == null);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold">Workloads, certificados e Firewall</h1>
          <p className="muted">
            Um Workload por Connector. Certificado e Firewall são associados no Workload.
            {hasSecurityRules(security) && ' Escolha um Firewall existente só para o Workload que não deve usar o da etapa de Segurança.'}
          </p>
        </div>
        {!unsupported && !loading && !error && origins.length > 1 && (
          <div className="card flex flex-wrap items-end gap-2.5 p-3.5">
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              Certificado padrão
              <select className="input h-10 w-60 text-[13px]" value={defaults.certificateId} onChange={(e) => setDefaults({ ...defaults, certificateId: e.target.value })}>
                <option value="">Azion (padrão)</option>
                {certs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {certLabel(c)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-400">
              Firewall padrão
              <select className="input h-10 w-52 text-[13px]" value={defaults.firewallId} onChange={(e) => setDefaults({ ...defaults, firewallId: e.target.value })}>
                <option value="">{noneLabel}</option>
                {firewalls.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} · ID {f.id}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={applyAll} className="btn-ghost h-10 text-[13px]">
              Aplicar a todos
            </button>
          </div>
        )}
      </div>

      {unsupported && (
        <Notice>
          A conta usa a {API_VERSIONS[apiVersion]?.label || apiVersion}. Por enquanto só zonas e registros DNS são criados nela; Workloads, certificados e Firewall ainda não são suportados.
          {origins.length > 0 && ' Volte à etapa 03 e deixe os hostnames como não proxied.'}
        </Notice>
      )}
      {error && <Notice tone="error">Falha ao consultar certificados e firewalls: {error}</Notice>}
      {loading && (
        <span className="flex items-center gap-2 text-sm text-zinc-400">
          <Spinner /> Consultando certificados e firewalls na conta…
        </span>
      )}
      {origins.length === 0 && <Notice>Nenhum Workload será criado: não há hostnames proxied.</Notice>}

      {!unsupported && !loading && !error && origins.length > 0 && (
        <section className="card overflow-x-auto">
          <table className="w-full min-w-[960px] text-[13px]">
            <thead>
              <tr className="border-b border-ink-600 text-left text-xs uppercase tracking-wide text-zinc-400">
                <th scope="col" className="px-5 py-3 font-medium">Workload</th>
                <th scope="col" className="px-3 py-3 font-medium">Domínios</th>
                <th scope="col" className="px-3 py-3 font-medium">Application · Connector</th>
                <th scope="col" className="px-3 py-3 font-medium">Certificado TLS</th>
                <th scope="col" className="px-5 py-3 font-medium">Firewall</th>
              </tr>
            </thead>
            <tbody>
              {origins.map((g) => {
                const o = optsFor(g);
                const cert = certById(o.certificateId);
                const uncovered = cert?.subject_name?.length ? g.hostnames.filter((h) => !certificateCovers(cert.subject_name, h)) : [];
                return (
                  <tr key={g.target} className="border-b border-ink-700 align-top">
                    <td className="px-5 py-4">
                      <input aria-label="Nome do Workload" maxLength={100} value={o.name} onChange={(e) => update(g, { name: e.target.value })} className="input h-9 w-full font-mono text-[13px]" />
                    </td>
                    <td className="px-3 py-4">
                      <div className="flex flex-wrap gap-1.5">
                        {g.hostnames.map((h) => (
                          <span key={h} className="chip bg-brand-tint text-brand-soft">
                            {h}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-4 font-mono text-xs">
                      <div>app-{g.key}</div>
                      <div className="text-zinc-400">↳ {g.connectorName}</div>
                    </td>
                    <td className="px-3 py-4">
                      <select
                        aria-label="Certificado"
                        className={`input h-9 w-full text-[13px] ${uncovered.length ? 'border-amber-700' : ''}`}
                        value={o.certificateId}
                        onChange={(e) => update(g, { certificateId: e.target.value })}
                      >
                        <option value="">Azion (padrão)</option>
                        {certs.map((c) => (
                          <option key={c.id} value={c.id}>
                            {certLabel(c)}
                          </option>
                        ))}
                      </select>
                      {uncovered.length > 0 && <span className="mt-1 block text-[11px] text-amber-300">Não cobre {uncovered.join(', ')}</span>}
                    </td>
                    <td className="px-5 py-4">
                      <select aria-label="Firewall" className="input h-9 w-full text-[13px]" value={o.firewallId} onChange={(e) => update(g, { firewallId: e.target.value })}>
                        <option value="">{noneLabel}</option>
                        {firewalls.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      {!namesOk && <Notice>Os nomes dos Workloads precisam ser únicos e ter entre 1 e 100 caracteres.</Notice>}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="card flex flex-col gap-2 p-4">
          <span className="text-sm font-semibold">Protocolos do Workload</span>
          <div className="flex flex-wrap gap-1.5 font-mono text-xs">
            <span className="rounded-md bg-green-950 px-2.5 py-1 text-success">HTTP 80</span>
            <span className="rounded-md bg-green-950 px-2.5 py-1 text-success">HTTPS 443</span>
            <span className="rounded-md bg-ink-700 px-2.5 py-1 text-zinc-400">TLS ≥ 1.2</span>
          </div>
        </div>
        <div className="card flex flex-col gap-2 p-4">
          <span className="text-sm font-semibold">Apontamento DNS resultante</span>
          <p className="text-[13px] leading-relaxed text-zinc-400">
            Subdomínios viram <code className="font-mono text-zinc-300">CNAME</code> e a apex vira <code className="font-mono text-zinc-300">ANAME</code> para o domínio do Workload.
          </p>
        </div>
        <div className="card flex flex-col gap-2 p-4">
          <span className="text-sm font-semibold">Dados consultados na conta</span>
          <p className="text-[13px] text-zinc-400">
            {certs ? `${certs.length} certificado(s) e ${firewalls.length} Firewall(s) disponíveis.` : '—'}
          </p>
        </div>
      </div>

      <StepFooter onBack={onBack} onNext={onNext} nextLabel="Revisar provisionamento" nextDisabled={loading || !namesOk} />
    </div>
  );
}
