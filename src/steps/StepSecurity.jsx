// Etapa de segurança: o mesmo Firewall do POC Deploy (repositório poc-deploy, src/steps/Security.jsx),
// um para a zona inteira. Vale para os Workloads que não tiverem um Firewall existente escolhido.
import { Notice, Segmented, StepFooter, Toggle } from '../components/ui.jsx';
import { API_VERSIONS } from '../lib/apiVersion.js';
import { isValidRegex } from '../components/DeliverySettings.jsx';
import { DEFAULT_WAF_EXCLUDE, TOR_LIST, securityName } from '../lib/security.js';

const SENSITIVITY = [
  { value: 'lowest', label: 'Mínima' },
  { value: 'low', label: 'Baixa' },
  { value: 'medium', label: 'Média' },
  { value: 'high', label: 'Alta' },
  { value: 'highest', label: 'Máxima' },
];

function RuleCard({ index, title, enabled, onToggle, criteria, behavior, children }) {
  return (
    <div className={`card flex flex-col gap-3 p-5 ${enabled ? '' : 'opacity-60'}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex items-center gap-2.5">
            <span className="font-mono text-xs text-zinc-500">0{index}</span>
            <span className="text-[15px] font-semibold">{title}</span>
          </span>
          <span className="break-words font-mono text-xs text-zinc-400">
            <span className="text-zinc-500">if</span> {criteria}
          </span>
          <span className="font-mono text-xs text-zinc-400">
            <span className="text-zinc-500">then</span> <span className="text-brand-soft">{behavior}</span>
          </span>
        </div>
        <div className="w-12 shrink-0">
          <Toggle checked={enabled} onChange={onToggle} label={<span className="sr-only">Ativar {title}</span>} />
        </div>
      </div>
      {enabled && children}
    </div>
  );
}

export default function StepSecurity({ zone, apiVersion, security, setSecurity, onBack, onNext }) {
  const unsupported = !!apiVersion && !API_VERSIONS[apiVersion]?.supported;
  const name = securityName(zone.domain);
  const { rateLimit: rl, waf } = security;
  const setRl = (patch) => setSecurity({ ...security, rateLimit: { ...rl, ...patch } });
  const setWaf = (patch) => setSecurity({ ...security, waf: { ...waf, ...patch } });

  const on = security.enabled;
  const rateOk = !on || !rl.enabled || (Number(rl.rate) >= 1 && (!rl.burst || Number(rl.burst) >= 1));
  const regexOk = !on || !waf.enabled || (waf.exclude.trim() && isValidRegex(waf.exclude));
  const anyRule = security.tor || rl.enabled || waf.enabled;
  const rules = [security.tor, rl.enabled, waf.enabled];
  const pos = (i) => rules.slice(0, i + 1).filter(Boolean).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
        <section className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5">
              <h1 className="text-2xl font-bold">Firewall</h1>
              <p className="muted">As regras rodam nesta ordem, antes da Application. Só as ativas são criadas.</p>
            </div>
            <div className="w-64">
              <Toggle
                checked={on}
                onChange={(v) => setSecurity({ ...security, enabled: v })}
                label="Criar Firewall da migração"
                hint="Desligado, os Workloads usam o Firewall escolhido na próxima etapa, ou nenhum"
              />
            </div>
          </div>

          {unsupported && (
            <Notice>
              A conta usa a {API_VERSIONS[apiVersion]?.label || apiVersion}. Por enquanto só zonas e registros DNS são criados nela; o Firewall ainda não é suportado e fica de fora.
            </Notice>
          )}
          {!on && <Notice tone="info">Nenhum Firewall novo. Na etapa de Workloads dá para associar um Firewall que já existe na conta.</Notice>}
          {on && (
            <>
              <RuleCard
                index={pos(0) || '–'}
                title="Bloquear rede TOR"
                enabled={security.tor}
                onToggle={(v) => setSecurity({ ...security, tor: v })}
                criteria={
                  <>
                    {'${network}'} is_in_list “{TOR_LIST}”
                  </>
                }
                behavior="drop"
              >
                <span className="text-xs text-zinc-400">
                  Lista mantida pela Azion em toda conta: não é criada, só referenciada. Drop fecha a conexão sem resposta.
                </span>
              </RuleCard>

              <RuleCard
                index={pos(1) || '–'}
                title="Rate limit do site"
                enabled={rl.enabled}
                onToggle={(v) => setRl({ enabled: v })}
                criteria={<>{'${request_uri}'} starts_with /</>}
                behavior={`set_rate_limit ${rl.rate || '?'} req/s por ${rl.limitBy === 'global' ? 'site' : 'IP'}`}
              >
                <div className="flex flex-wrap items-end gap-4">
                  <label className="flex flex-col gap-1 text-xs text-zinc-400">
                    Requisições por segundo
                    <input
                      inputMode="numeric"
                      className="input h-10 w-28 font-mono text-[13px]"
                      value={rl.rate}
                      onChange={(e) =>
                        setRl({
                          rate: e.target.value.replace(/\D/g, '').slice(0, 7),
                        })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-zinc-400">
                    Burst (opcional)
                    <input
                      inputMode="numeric"
                      className="input h-10 w-28 font-mono text-[13px]"
                      value={rl.burst ?? ''}
                      placeholder="—"
                      onChange={(e) =>
                        setRl({
                          burst: e.target.value.replace(/\D/g, '').slice(0, 7) || null,
                        })
                      }
                    />
                  </label>
                  <div className="flex flex-col gap-1 text-xs text-zinc-400">
                    Contar por
                    <Segmented
                      label="Contar rate limit por"
                      value={rl.limitBy}
                      onChange={(v) => setRl({ limitBy: v })}
                      options={[
                        { value: 'client_ip', label: 'IP do cliente' },
                        { value: 'global', label: 'Site inteiro' },
                      ]}
                    />
                  </div>
                </div>
                {rl.limitBy === 'global' ? (
                  <Notice>Site inteiro: {rl.rate} req/s somando todos os visitantes. Um teste de carga ou um pico normal derruba o site com 429.</Notice>
                ) : (
                  <span className="text-xs text-zinc-400">Cada IP pode fazer até {rl.rate} req/s em qualquer caminho do site.</span>
                )}
              </RuleCard>

              <RuleCard
                index={pos(2) || '–'}
                title={`WAF ${name}`}
                enabled={waf.enabled}
                onToggle={(v) => setWaf({ enabled: v })}
                criteria={<>{'${request_uri}'} does_not_match estáticos</>}
                behavior={`set_waf ${waf.mode}`}
              >
                <div className="flex flex-wrap items-end gap-4">
                  <div className="flex flex-col gap-1 text-xs text-zinc-400">
                    Modo
                    <Segmented
                      label="Modo do WAF"
                      value={waf.mode}
                      onChange={(v) => setWaf({ mode: v })}
                      options={[
                        { value: 'logging', label: 'Logging' },
                        { value: 'blocking', label: 'Blocking' },
                      ]}
                    />
                  </div>
                  <label className="flex flex-col gap-1 text-xs text-zinc-400">
                    Sensibilidade
                    <select className="input h-10 text-[13px]" value={waf.sensitivity} onChange={(e) => setWaf({ sensitivity: e.target.value })}>
                      {SENSITIVITY.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <span className="text-xs text-zinc-400">
                  {waf.mode === 'logging'
                    ? 'Logging é o modo de aprendizado: registra o que bloquearia, sem bloquear. A API v4 não tem um modo chamado learning.'
                    : 'Blocking bloqueia desde a virada do DNS. Use depois de revisar os eventos em logging.'}
                </span>
                <label className="flex flex-col gap-1.5 text-sm" htmlFor="waf-exclude">
                  <span className="flex justify-between gap-2">
                    Estáticos fora do WAF
                    {waf.exclude !== DEFAULT_WAF_EXCLUDE && (
                      <button type="button" onClick={() => setWaf({ exclude: DEFAULT_WAF_EXCLUDE })} className="text-xs text-brand-soft hover:underline">
                        Restaurar padrão
                      </button>
                    )}
                  </span>
                  <textarea
                    id="waf-exclude"
                    rows={3}
                    value={waf.exclude}
                    onChange={(e) => setWaf({ exclude: e.target.value })}
                    className="resize-y break-all rounded-lg border border-ink-500 bg-ink-900 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-300 outline-none focus:border-brand"
                  />
                  {!regexOk && <span className="text-xs text-amber-300">Regex inválida.</span>}
                </label>
              </RuleCard>
            </>
          )}
        </section>

        <aside className={`card flex flex-col gap-4 p-5 ${on ? '' : 'opacity-60'}`}>
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">Firewall {name}</h2>
            <p className="text-[13px] text-zinc-400">
              Criado na sua conta e associado a todos os Workloads da migração que não tiverem outro Firewall escolhido na próxima etapa.
            </p>
          </div>
          <Toggle
            checked={security.debug}
            onChange={(v) => setSecurity({ ...security, debug: v })}
            label="Debug Rules"
            hint="Mostra no Real-Time Events quais regras do Firewall rodaram"
          />
          <hr className="border-ink-600" />
          <div className="flex flex-col gap-2 text-[13px]">
            <span className="text-sm font-medium">Módulos</span>
            <span className="flex justify-between">
              Network Shield <span className="font-mono text-xs text-zinc-400">{security.tor || rl.enabled ? 'ativo' : 'desligado'}</span>
            </span>
            <span className="flex justify-between">
              Web Application Firewall <span className="font-mono text-xs text-zinc-400">{waf.enabled ? 'ativo' : 'desligado'}</span>
            </span>
            <span className="text-[11px] text-zinc-400">
              Os dois módulos precisam estar contratados na conta. Sem eles, a criação do Firewall falha; o dry run mostra antes.
            </span>
          </div>
          {on && !anyRule && <Notice>Sem regras ativas, a migração sai sem Firewall novo.</Notice>}
        </aside>
      </div>

      <StepFooter onBack={onBack} onNext={onNext} nextDisabled={!rateOk || !regexOk} />
    </div>
  );
}
