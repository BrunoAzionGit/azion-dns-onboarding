import { useMemo, useState } from 'react';
import { MOCK, makeClient } from './lib/client.js';
import { DEFAULT_OPTIONS, defaultProxied, isManagedByAzion } from './lib/planner.js';
import { DEFAULT_SECURITY } from './lib/security.js';
import { API_VERSIONS } from './lib/apiVersion.js';
import Step1Ingest from './steps/Step1Ingest.jsx';
import Step2Zone from './steps/Step2Zone.jsx';
import Step3Origins from './steps/Step3Origins.jsx';
import StepSecurity from './steps/StepSecurity.jsx';
import Step4Workloads from './steps/Step4Workloads.jsx';
import Step5Execute from './steps/Step5Execute.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { CommunityBrand, CommunityFooter } from './components/Community.jsx';

const NO_PROXIED = {};

const STEPS = ['Ingestão', 'DNS Zone', 'Connectors', 'Segurança', 'Workloads', 'Execução'];

export default function App() {
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);

  // O token vive só neste estado: nunca vai para storage, URL ou logs.
  const [token, setToken] = useState('');
  // Conta e versão da API do token (client ID, v4/v6), da tela de ingestão.
  const [tokenInfo, setTokenInfo] = useState(null);
  const client = useMemo(() => (token ? makeClient(token) : null), [token]);

  const [ingest, setIngest] = useState(null); // { format, fileName, records, warnings, origin }
  const [zone, setZone] = useState(null); // { id, domain, name } | { create: true, domain }
  const [selected, setSelected] = useState(new Set());
  const [proxiedByHost, setProxiedByHost] = useState({});
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [connectorOptions, setConnectorOptions] = useState({});
  const [workloadOptions, setWorkloadOptions] = useState({});
  const [security, setSecurity] = useState(DEFAULT_SECURITY);
  // Debug Rules nas Applications, ligado por padrão como no POC Deploy.
  const [appDebug, setAppDebug] = useState(true);
  // "Importar apenas DNS": pula Connectors, Segurança e Workloads e cria só a zona e os registros.
  const [dnsOnly, setDnsOnly] = useState(false);

  const go = (n) => {
    setStep(n);
    setMaxStep((m) => Math.max(m, n));
    window.scrollTo({ top: 0 });
  };

  const onIngested = (result, newToken, info) => {
    setToken(newToken);
    setTokenInfo(info || null);
    setIngest(result);
    const { records } = result;
    setSelected(new Set(records.filter((r) => !isManagedByAzion(r, result.origin || '')).map((r) => r.id)));
    const proxied = {};
    // Conta numa versão da API ainda não suportada (v6): começa só com DNS, nenhum hostname proxied.
    const dnsOnly = info?.api && !API_VERSIONS[info.api.version]?.supported;
    if (!dnsOnly) for (const r of records) if (defaultProxied(r, records, result.origin)) proxied[r.name] = true;
    setProxiedByHost(proxied);
    setZone(null);
    setConnectorOptions({});
    setWorkloadOptions({});
    setDnsOnly(false);
    setMaxStep(1);
    go(1);
  };

  const apiVersion = tokenInfo?.api?.version;
  // Só DNS: nenhum hostname proxied no plano, sem mexer nas escolhas feitas (voltam se seguir o fluxo completo).
  const shared = { client, ingest, zone, selected, proxiedByHost: dnsOnly && step === 5 ? NO_PROXIED : proxiedByHost, options, connectorOptions, workloadOptions, security, appDebug, apiVersion };

  return (
    <div className="flex min-h-screen flex-col bg-ink-900 font-sans text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-header-border bg-header">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
          <CommunityBrand appName="DNS Onboarding">
            {MOCK && <span className="rounded-md bg-violet-950 px-2 py-0.5 text-xs font-medium text-violet-300">modo demo</span>}
          </CommunityBrand>
          <nav aria-label="Etapas" className="flex flex-wrap gap-1">
            {STEPS.map((label, i) => (
              <button
                key={label}
                type="button"
                disabled={i > maxStep || (dnsOnly && i >= 2 && i <= 4)}
                onClick={() => go(i)}
                aria-current={i === step ? 'step' : undefined}
                aria-label={`Etapa ${i + 1}: ${label}`}
                className={`flex items-center gap-2 rounded-full px-3 py-2 text-[13px] transition disabled:cursor-not-allowed ${
                  i === step ? 'bg-brand text-white' : i <= maxStep ? 'text-zinc-100 hover:bg-ink-700' : 'text-zinc-500'
                }`}
              >
                <span className="font-mono">0{i + 1}</span>
                <span className="hidden md:inline">{label}</span>
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-8">
        {step === 0 && <Step1Ingest initialToken={token} initialInfo={tokenInfo} onDone={onIngested} />}
        {step === 1 && (
          <Step2Zone
            {...shared}
            setZone={setZone}
            setSelected={setSelected}
            onBack={() => go(0)}
            onNext={() => {
              setDnsOnly(false);
              go(2);
            }}
            onDnsOnly={() => {
              setDnsOnly(true);
              go(5);
            }}
          />
        )}
        {step === 2 && (
          <Step3Origins
            {...shared}
            setProxiedByHost={setProxiedByHost}
            setOptions={setOptions}
            setConnectorOptions={setConnectorOptions}
            setAppDebug={setAppDebug}
            onBack={() => go(1)}
            onNext={() => go(3)}
          />
        )}
        {step === 3 && <StepSecurity zone={zone} apiVersion={apiVersion} security={security} setSecurity={setSecurity} onBack={() => go(2)} onNext={() => go(4)} />}
        {step === 4 && (
          <Step4Workloads {...shared} setWorkloadOptions={setWorkloadOptions} onBack={() => go(3)} onNext={() => go(5)} />
        )}
        {step === 5 && (
          <ErrorBoundary onBack={() => go(dnsOnly ? 1 : 4)}>
            <Step5Execute {...shared} dnsOnly={dnsOnly} onBack={() => go(dnsOnly ? 1 : 4)} />
          </ErrorBoundary>
        )}
      </main>
      <CommunityFooter repository="https://github.com/BrunoAzionGit/azion-dns-onboarding" />
    </div>
  );
}
