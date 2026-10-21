import { useState } from 'react';

export function Icon({ d, className = 'h-4 w-4', strokeWidth = 2 }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {[].concat(d).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

export const icons = {
  check: 'M20 6 9 17l-5-5',
  arrow: ['M5 12h14', 'M13 6l6 6-6 6'],
  x: ['M6 6l12 12', 'M18 6 6 18'],
  warn: ['M12 9v4', 'M12 17h.01', 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z'],
  file: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'],
  lock: ['M8 11V7a4 4 0 0 1 8 0v4', 'M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z'],
  download: ['M12 4v12', 'M6 10l6 6 6-6', 'M4 20h16'],
};

export function Checkbox({ checked, onChange, label, disabled, className = '' }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] border transition disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? 'border-brand bg-brand text-ink-900' : 'border-zinc-600 bg-transparent'
      } ${className}`}
    >
      {checked && <Icon d={icons.check} className="h-3 w-3" strokeWidth={3.5} />}
    </button>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-4 text-left text-sm text-zinc-100 disabled:opacity-50"
    >
      <span className="flex flex-col">
        {label}
        {hint && <span className="text-xs text-zinc-400">{hint}</span>}
      </span>
      <span className={`flex h-[22px] w-[38px] shrink-0 rounded-full p-[3px] transition ${checked ? 'justify-end bg-brand' : 'justify-start bg-zinc-700'}`}>
        <span className="h-4 w-4 rounded-full bg-white" />
      </span>
    </button>
  );
}

export function Segmented({ value, onChange, options, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg border border-ink-600 bg-ink-900 p-[3px]">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`h-8 rounded-md px-3 text-xs font-medium transition ${value === o.value ? 'bg-ink-600 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// Lista editável de valores curtos (rotas, cookies).
export function ChipInput({ values, onChange, placeholder, label, validate }) {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const commit = () => {
    const v = draft.trim();
    if (!v) return;
    const err = validate?.(v);
    if (err) return setError(err);
    if (!values.includes(v)) onChange([...values, v]);
    setDraft('');
    setError('');
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {values.map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => onChange(values.filter((x) => x !== v))}
            aria-label={`Remover ${v}`}
            className="chip border border-ink-500 bg-ink-900 text-zinc-100 hover:border-zinc-500"
          >
            {v}
            <Icon d={icons.x} className="h-3 w-3 text-zinc-400" strokeWidth={2.5} />
          </button>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())}
          placeholder={placeholder}
          className="input h-9 flex-1 font-mono text-xs"
        />
        <button type="button" onClick={commit} className="btn-ghost h-9 px-3 text-xs">
          Adicionar
        </button>
      </div>
      {error && <span className="text-xs text-amber-300">{error}</span>}
    </div>
  );
}

export function Notice({ tone = 'warn', children }) {
  const tones = {
    warn: 'border-amber-900/70 bg-amber-950/40 text-amber-200',
    error: 'border-red-900/70 bg-red-950/40 text-red-200',
    info: 'border-ink-500 bg-ink-800 text-zinc-300',
  };
  return (
    <div className={`flex gap-2.5 rounded-lg border px-4 py-3 text-sm leading-relaxed ${tones[tone]}`}>
      <Icon d={tone === 'info' ? icons.lock : icons.warn} className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function StepFooter({ onBack, onNext, nextLabel = 'Continuar', nextDisabled, children }) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
      {onBack ? (
        <button type="button" onClick={onBack} className="btn-ghost">
          Voltar
        </button>
      ) : (
        <span />
      )}
      <div className="flex items-center gap-3">
        {children}
        {onNext && (
          <button type="button" onClick={onNext} disabled={nextDisabled} className="btn-primary">
            {nextLabel}
            <Icon d={icons.arrow} />
          </button>
        )}
      </div>
    </div>
  );
}

export function Spinner({ className = 'h-4 w-4' }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} aria-hidden="true" />;
}
