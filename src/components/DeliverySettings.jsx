// Painéis de Cache Settings e Hardening de headers, usados pelo wizard de DNS (tela 03) e pelo POC Deploy.
import { TTL_CHOICES } from '../lib/planner.js';
import { Checkbox, ChipInput, Segmented, Toggle } from './ui.jsx';

export function isValidRegex(s) {
  try {
    new RegExp(s);
    return true;
  } catch {
    return false;
  }
}

function TtlSelect({ id, value, onChange }) {
  return (
    <select id={id} className="input h-10 w-44" value={value == null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      {TTL_CHOICES.map((c) => (
        <option key={c.label} value={c.value == null ? '' : c.value}>
          {c.label}
        </option>
      ))}
    </select>
  );
}

export function CacheSettingsPanel({ options, setOptions, subtitle = 'Aplicado a todas as Applications criadas.', children }) {
  const { cache, headers } = options;
  const setCache = (patch) => setOptions({ ...options, cache: { ...cache, ...patch } });
  const setHeaders = (patch) => setOptions({ ...options, headers: { ...headers, ...patch } });
  const regexOk = isValidRegex(cache.staticRegex) && isValidRegex(cache.imageRegex);

  return (
    <aside className="card flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Cache Settings</h2>
        <p className="text-[13px] text-zinc-400">{subtitle}</p>
      </div>

      <label className="flex items-center justify-between gap-3 text-sm" htmlFor="ttl-static">
        <span className="flex flex-col">
          Estáticos<span className="font-mono text-[11px] text-zinc-400">regex abaixo</span>
        </span>
        <TtlSelect id="ttl-static" value={cache.staticTtl} onChange={(v) => setCache({ staticTtl: v })} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm" htmlFor="ttl-img">
        <span className="flex flex-col">
          Imagens<span className="font-mono text-[11px] text-zinc-400">png jpg webp avif gif svg</span>
        </span>
        <TtlSelect id="ttl-img" value={cache.imageTtl} onChange={(v) => setCache({ imageTtl: v })} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm" htmlFor="ttl-html">
        <span className="flex flex-col">
          HTML e demais<span className="font-mono text-[11px] text-zinc-400">padrão</span>
        </span>
        <TtlSelect id="ttl-html" value={cache.htmlTtl} onChange={(v) => setCache({ htmlTtl: v })} />
      </label>

      <label className="flex flex-col gap-1.5 text-sm" htmlFor="regex">
        <span className="flex justify-between">
          Regex de arquivos estáticos <span className="text-[11px] text-zinc-400">{'${request_uri}'} matches</span>
        </span>
        <textarea
          id="regex"
          rows={5}
          value={cache.staticRegex}
          onChange={(e) => setCache({ staticRegex: e.target.value })}
          className="resize-y break-all rounded-lg border border-ink-500 bg-ink-900 p-2.5 font-mono text-[11px] leading-relaxed text-zinc-300 outline-none focus:border-brand"
        />
        {!regexOk && <span className="text-xs text-amber-300">Regex inválida.</span>}
      </label>

      <hr className="border-ink-600" />

      <div className="flex flex-col gap-2.5">
        <Toggle
          checked={cache.forwardCookies}
          onChange={(v) => setCache({ forwardCookies: v })}
          label="Forward Cookies"
          hint="Envia Cookie à origem e devolve o Set-Cookie · forward_cookies"
        />
        {!cache.forwardCookies && (
          <span className="text-[11px] text-amber-300">Sem Forward Cookies, login, carrinho e sessões da origem param de funcionar.</span>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-col text-sm font-medium">
            Variar cache por cookie<span className="text-[11px] font-normal text-zinc-400">Cache Key · cookies que separam o cache</span>
          </span>
          <Segmented
            label="Cookies na Cache Key"
            value={cache.cookieMode}
            onChange={(v) => setCache({ cookieMode: v })}
            options={[
              { value: 'none', label: 'Nenhum' },
              { value: 'list', label: 'Lista' },
              { value: 'all', label: 'Todos' },
            ]}
          />
        </div>
        {cache.cookieMode === 'list' && (
          <ChipInput
            label="Nome do cookie"
            placeholder="nome_do_cookie"
            values={cache.cookies}
            onChange={(v) => setCache({ cookies: v })}
            validate={(v) => (/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(v) ? '' : 'Nome de cookie inválido')}
          />
        )}
        <span className="text-[11px] text-zinc-400">
          {cache.cookieMode === 'all'
            ? 'Todos os cookies variam o cache: hit ratio baixo.'
            : cache.cookieMode === 'none'
              ? 'Cookies ignorados na Cache Key.'
              : 'Só estes cookies entram na Cache Key (ativa o Application Accelerator).'}
        </span>
      </div>

      <hr className="border-ink-600" />

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Bypass cache</span>
        <ChipInput
          label="Rota de bypass"
          placeholder="/checkout/*"
          values={cache.bypass}
          onChange={(v) => setCache({ bypass: v })}
          validate={(v) => (v.startsWith('/') ? '' : 'A rota deve começar com /')}
        />
      </div>

      <hr className="border-ink-600" />

      <div className="flex flex-col">
        <span className="text-sm font-medium">Compressão e transporte</span>
        <Toggle checked={cache.gzip} onChange={(v) => setCache({ gzip: v })} label="Gzip" hint="Response phase · enable_gzip" />
        <Toggle
          checked={headers.httpsRedirect}
          onChange={(v) => setHeaders({ httpsRedirect: v })}
          label="Redirect HTTP → HTTPS"
          hint="Request phase · recomendado com HSTS"
        />
        <span className="text-[11px] text-zinc-400">Brotli não tem behavior na API v4 e não é configurado por aqui.</span>
      </div>
      {children}
    </aside>
  );
}

export function HeaderHardening({ options, setOptions, sampleDomain, domainHint }) {
  const { headers } = options;
  const setHeaders = (patch) => setOptions({ ...options, headers: { ...headers, ...patch } });
  const preview = [
    ...headers.filter.map((h) => ({ line: `${h.name}: ${{ Server: 'nginx/1.24', 'X-Powered-By': 'PHP/8.2' }[h.name] || '…'}`, removed: h.enabled })),
    ...headers.secure.filter((h) => h.enabled).map((h) => ({ line: `${h.name}: ${h.value.replaceAll('${domain}', sampleDomain)}`, added: true })),
  ];

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-xl font-bold">Hardening de headers</h2>
        <p className="muted">Regras na Response Phase de cada Application. Tudo vem marcado por padrão.</p>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_380px]">
        <section className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-ink-600 px-5 py-4">
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold">Secure Headers</span>
              <span className="text-xs text-zinc-400">
                Adicionados à resposta · <code className="font-mono">add_response_header</code>
              </span>
            </div>
            <span className="text-[13px] text-zinc-400">
              {headers.secure.filter((h) => h.enabled).length} de {headers.secure.length} ativos
            </span>
          </div>
          {headers.secure.map((h, i) => (
            <div key={h.name} className="grid grid-cols-[32px_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 border-b border-ink-700 px-5 py-2.5 sm:grid-cols-[32px_230px_minmax(0,1fr)]">
              <Checkbox
                checked={h.enabled}
                label={`Injetar ${h.name}`}
                onChange={(v) => setHeaders({ secure: headers.secure.map((x, j) => (j === i ? { ...x, enabled: v } : x)) })}
              />
              <span className={`font-mono text-[13px] ${h.enabled ? '' : 'text-zinc-500'}`}>{h.name}</span>
              <input
                aria-label={`Valor de ${h.name}`}
                value={h.value}
                disabled={!h.enabled}
                onChange={(e) => setHeaders({ secure: headers.secure.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}
                className="input col-start-2 h-9 font-mono text-xs disabled:text-zinc-600 sm:col-start-auto"
              />
            </div>
          ))}
          <p className="px-5 py-3 text-xs text-zinc-400">
            <code className="font-mono text-brand-soft">{'${domain}'}</code> {domainHint}
          </p>
        </section>

        <div className="flex flex-col gap-4">
          <section className="card flex flex-col gap-3 p-5">
            <div className="flex flex-col">
              <span className="text-[15px] font-semibold">Filter Headers</span>
              <span className="text-xs text-zinc-400">
                Removidos da resposta da origem · <code className="font-mono">filter_response_header</code>
              </span>
            </div>
            {headers.filter.map((h, i) => (
              <label key={h.name} className="flex h-11 cursor-pointer items-center gap-3 rounded-lg border border-ink-600 bg-ink-900 px-3">
                <Checkbox
                  checked={h.enabled}
                  label={`Remover ${h.name}`}
                  onChange={(v) => setHeaders({ filter: headers.filter.map((x, j) => (j === i ? { ...x, enabled: v } : x)) })}
                />
                <span className={`font-mono text-[13px] ${h.enabled ? '' : 'text-zinc-500'}`}>{h.name}</span>
              </label>
            ))}
          </section>

          <section className="card flex flex-col gap-2 p-5">
            <span className="text-[15px] font-semibold">Prévia da resposta</span>
            <div className="flex flex-col gap-0.5 rounded-lg bg-ink-950 p-3 font-mono text-[11px] leading-relaxed">
              <span className="text-zinc-400">HTTP/2 200</span>
              {preview.map((p) => (
                <span key={p.line} className={`truncate ${p.removed ? 'text-red-400 line-through' : p.added ? 'text-green-400' : 'text-zinc-400'}`}>
                  {p.added ? '+ ' : ''}
                  {p.line}
                </span>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
