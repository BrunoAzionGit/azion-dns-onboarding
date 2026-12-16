import { useMemo } from 'react';
import { groupOrigins, isOriginCandidate } from '../lib/planner.js';
import { Notice, StepFooter, Toggle } from '../components/ui.jsx';
import { API_VERSIONS } from '../lib/apiVersion.js';
import { CacheSettingsPanel, HeaderHardening, isValidRegex } from '../components/DeliverySettings.jsx';
import OriginSelector from '../components/OriginSelector.jsx';

const TRANSPORTS = [
  { value: 'force_https', label: 'HTTPS' },
  { value: 'force_http', label: 'HTTP' },
  { value: 'preserve', label: 'Preservar' },
];

export default function Step3Origins({
  ingest,
  zone,
  selected,
  proxiedByHost,
  setProxiedByHost,
  options,
  setOptions,
  connectorOptions,
  setConnectorOptions,
  appDebug,
  setAppDebug,
  apiVersion,
  onBack,
  onNext,
}) {
  const { records } = ingest;
  const unsupported = !!apiVersion && !API_VERSIONS[apiVersion]?.supported;
  const origins = useMemo(() => groupOrigins(records, proxiedByHost, selected), [records, proxiedByHost, selected]);
  const candidates = records.filter((r) => isOriginCandidate(r) && selected.has(r.id));
  const notProxied = candidates.filter((r) => !proxiedByHost[r.name]);
  const { cache } = options;

  const setConn = (target, patch) =>
    setConnectorOptions({ ...connectorOptions, [target]: { transport: 'force_https', httpPort: 80, httpsPort: 443, host: '${host}', ...connectorOptions[target], ...patch } });
  const setProxied = (host, on) => setProxiedByHost({ ...proxiedByHost, [host]: on });

  const regexOk = isValidRegex(cache.staticRegex) && isValidRegex(cache.imageRegex);
  const sampleDomain = origins[0]?.hostnames[0] || ingest.origin;

  return (
    <div className="flex flex-col gap-6">
      <OriginSelector
        records={records}
        selected={selected}
        proxiedByHost={proxiedByHost}
        setProxiedByHost={setProxiedByHost}
        zoneDomain={zone?.domain || ingest.origin}
      />

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_440px]">
        <section className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-xl font-bold">Connectors deduplicados</h2>
              <p className="muted">
                {candidates.length - notProxied.length} hostnames proxied · {origins.length} targets únicos → {origins.length} Connectors
              </p>
            </div>
          </div>

          {unsupported && (
            <Notice>
              A conta usa a {API_VERSIONS[apiVersion]?.label || apiVersion}. Por enquanto só zonas e registros DNS são criados nela; deixe os hostnames como não proxied (Connectors e Applications ainda não são suportados).
            </Notice>
          )}
          {origins.length === 0 && <Notice>Nenhum registro marcado para virar Connector. Só os registros DNS serão criados.</Notice>}

          {origins.map((g) => {
            const co = { transport: 'force_https', httpPort: 80, httpsPort: 443, host: '${host}', ...connectorOptions[g.target] };
            return (
              <div key={g.target} className="card flex flex-col gap-3 p-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex items-center gap-2.5">
                      <span className="truncate font-mono text-[15px] font-medium">{g.connectorName}</span>
                      <span className="rounded-md bg-ink-700 px-2 py-0.5 text-xs text-zinc-400">{g.kind}</span>
                    </div>
                    <span className="text-[13px] text-zinc-400">
                      Target: <span className="font-mono text-zinc-300">{g.target}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="flex flex-col gap-1 text-xs text-zinc-400">
                      Protocolo
                      <select className="input h-9 text-[13px]" value={co.transport} onChange={(e) => setConn(g.target, { transport: e.target.value })}>
                        {TRANSPORTS.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-zinc-400">
                      Porta HTTPS
                      <input
                        inputMode="numeric"
                        className="input h-9 w-20 font-mono text-[13px]"
                        value={co.httpsPort}
                        onChange={(e) => setConn(g.target, { httpsPort: e.target.value.replace(/\D/g, '').slice(0, 5) })}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-zinc-400">
                      Host header
                      <select className="input h-9 text-[13px]" value={co.host} onChange={(e) => setConn(g.target, { host: e.target.value })}>
                        <option value="${host}">{'${host}'}</option>
                        <option value="target">Target</option>
                      </select>
                    </label>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-zinc-400">Hostnames</span>
                  {g.hostnames.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setProxied(h, false)}
                      title="Remover do proxy (fica só no DNS)"
                      className="chip bg-brand-tint text-brand-soft hover:ring-1 hover:ring-brand"
                    >
                      {h} ×
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {origins.length > 0 && (
            <div className="card flex flex-col gap-1 p-5">
              <div className="flex items-center gap-2.5">
                <span className="text-[15px] font-medium">Applications</span>
                <span className="rounded-md bg-ink-700 px-2 py-0.5 text-xs text-zinc-400">{origins.length}</span>
              </div>
              <Toggle
                checked={appDebug}
                onChange={setAppDebug}
                label="Debug Rules"
                hint="Mostra no Real-Time Events quais regras do Rules Engine rodaram em cada requisição. Vale para todas as Applications da migração."
              />
            </div>
          )}
        </section>

        <CacheSettingsPanel options={options} setOptions={setOptions} />
      </div>

      <HeaderHardening
        options={options}
        setOptions={setOptions}
        sampleDomain={sampleDomain}
        domainHint="é trocado pelo primeiro domínio de cada Workload no provisionamento."
      />

      <StepFooter onBack={onBack} onNext={onNext} nextDisabled={!regexOk} />
    </div>
  );
}
