import { useRef, useState } from 'react';
import { MOCK, inspectToken } from '../lib/client.js';
import { API_VERSIONS, describeAccount } from '../lib/apiVersion.js';
import { FORMATS, parseZoneFile } from '../lib/parsers.js';
import { Icon, Notice, Spinner, icons } from '../components/ui.jsx';

const MAX_FILE = 5 * 1024 * 1024;

export default function Step1Ingest({ initialToken, initialInfo, onDone }) {
  const [token, setToken] = useState(initialToken || (MOCK ? 'demo' : ''));
  const [tokenState, setTokenState] = useState(initialToken ? 'ok' : 'idle'); // idle | checking | ok | error
  const [tokenError, setTokenError] = useState('');
  // { api: { version, detected, reason }, account } da conta do token (docs/api-versions.md)
  const [tokenInfo, setTokenInfo] = useState(initialToken ? initialInfo || null : null);
  const [format, setFormat] = useState('cloudflare');
  const [origin, setOrigin] = useState('');
  const [file, setFile] = useState(null); // { name, size, text }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  const validateToken = async () => {
    setTokenState('checking');
    setTokenError('');
    try {
      const info = await inspectToken(token.trim());
      setTokenInfo(info);
      setTokenState('ok');
      return true;
    } catch (err) {
      setTokenState('error');
      setTokenError(err.status === 401 || err.status === 403 ? 'Token inválido ou sem permissão.' : `Não foi possível validar: ${err.message}`);
      return false;
    }
  };

  const loadFile = async (f) => {
    setError('');
    if (!f) return;
    if (f.size > MAX_FILE) return setError('Arquivo maior que 5 MB.');
    const text = await f.text();
    setFile({ name: f.name, size: f.size, text });
    if (f.name.toLowerCase().endsWith('.csv')) setFormat('route53');
  };

  const process = async () => {
    setError('');
    setBusy(true);
    try {
      if (tokenState !== 'ok' && !(await validateToken())) return;
      const result = parseZoneFile(file.text, format, { origin });
      if (!result.records.length) {
        setError('Nenhum registro reconhecido. Confira o formato selecionado.');
        return;
      }
      if (!result.origin) {
        setError('Não foi possível descobrir o domínio da zona. Preencha o campo "Domínio da zona".');
        return;
      }
      onDone({ ...result, format, fileName: file.name }, token.trim(), tokenInfo);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1.55fr_1fr]">
      <section className="card flex flex-col gap-7 p-6 sm:p-8">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-bold tracking-tight">Configuração inicial</h1>
          <p className="muted">Conecte sua conta Azion e envie o arquivo de zona que será migrado.</p>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="token" className="label">
            Azion API Token
          </label>
          <div className="flex gap-2">
            <input
              id="token"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setTokenState('idle');
                setTokenInfo(null);
              }}
              placeholder="azion…"
              className="input flex-1 font-mono"
            />
            <button type="button" onClick={validateToken} disabled={!token.trim() || tokenState === 'checking'} className="btn-ghost">
              {tokenState === 'checking' ? <Spinner /> : 'Validar'}
            </button>
          </div>
          {tokenState === 'ok' && (
            <span className="flex items-center gap-1.5 text-sm text-success">
              <Icon d={icons.check} className="h-3.5 w-3.5" strokeWidth={2.5} /> Token válido
              {tokenInfo && <span className="text-zinc-400">· {describeAccount(tokenInfo.account, tokenInfo.api)}</span>}
            </span>
          )}
          {tokenState === 'ok' && tokenInfo && !API_VERSIONS[tokenInfo.api.version]?.supported && (
            <Notice>
              Esta conta usa a {API_VERSIONS[tokenInfo.api.version]?.label || tokenInfo.api.version}. Zonas e registros DNS funcionam; Connectors, Applications, Firewall e
              Workloads ainda não. Deixe os hostnames como não proxied: a execução recusa planos com esses recursos.
            </Notice>
          )}
          {tokenState === 'error' && <span className="text-sm text-danger">{tokenError}</span>}
        </div>

        <div className="flex flex-col gap-2.5">
          <span className="label" id="format-label">
            Origem / formato do arquivo
          </span>
          <div role="radiogroup" aria-labelledby="format-label" className="grid gap-2.5 sm:grid-cols-2">
            {FORMATS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={format === f.id}
                onClick={() => setFormat(f.id)}
                className={`flex flex-col items-start gap-1 rounded-xl border px-4 py-3.5 text-left transition ${
                  format === f.id ? 'border-brand bg-brand-tint' : 'border-ink-600 bg-ink-900 hover:border-ink-500'
                }`}
              >
                <span className="text-sm font-semibold">{f.label}</span>
                <span className="font-mono text-xs text-zinc-400">{f.ext}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <span className="label">Arquivo de zona</span>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              loadFile(e.dataTransfer.files[0]);
            }}
            className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-dashed border-zinc-600 bg-ink-900 px-5 py-4"
          >
            <div className="flex items-center gap-3.5">
              <Icon d={icons.file} className="h-7 w-7 text-brand" strokeWidth={1.8} />
              {file ? (
                <div className="flex flex-col">
                  <span className="font-mono text-sm">{file.name}</span>
                  <span className="text-[13px] text-zinc-400">{(file.size / 1024).toFixed(1)} KB</span>
                </div>
              ) : (
                <span className="text-sm text-zinc-400">Arraste o arquivo aqui ou escolha no computador</span>
              )}
            </div>
            <button type="button" onClick={() => inputRef.current?.click()} className="btn-ghost h-10 px-3.5 text-[13px]">
              {file ? 'Trocar arquivo' : 'Escolher arquivo'}
            </button>
            <input
              ref={inputRef}
              type="file"
              accept=".zone,.txt,.db,.csv,text/plain,text/csv"
              className="hidden"
              onChange={(e) => loadFile(e.target.files[0])}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label htmlFor="origin" className="label">
            Domínio da zona <span className="font-normal text-zinc-400">(opcional, para arquivos sem $ORIGIN)</span>
          </label>
          <input id="origin" value={origin} onChange={(e) => setOrigin(e.target.value.trim())} placeholder="example.com" className="input font-mono" />
        </div>

        {error && <Notice tone="error">{error}</Notice>}

        <div className="flex justify-end">
          <button type="button" onClick={process} disabled={!file || !token.trim() || busy} className="btn-primary">
            {busy ? <Spinner /> : null}
            Processar arquivo
            <Icon d={icons.arrow} />
          </button>
        </div>
      </section>

      <aside className="flex flex-col gap-4">
        <div className="card flex flex-col gap-3 p-6">
          <h2 className="text-[15px] font-semibold">O que o parser extrai</h2>
          <ul className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-zinc-300">
            <li>
              <b className="font-medium text-zinc-100">BIND</b> · $ORIGIN, $TTL, nomes relativos e @, registros multilinha com parênteses
            </li>
            <li>
              <b className="font-medium text-zinc-100">Cloudflare</b> · export BIND com <code className="font-mono text-xs">cf_tags=cf-proxied:true</code>
            </li>
            <li>
              <b className="font-medium text-zinc-100">Akamai</b> · master file do Edge DNS (BIND)
            </li>
            <li>
              <b className="font-medium text-zinc-100">Route 53</b> · CSV com Name, Type, TTL, Value e Alias
            </li>
          </ul>
        </div>
        <Notice tone="info">
          <b className="font-semibold text-zinc-100">Segurança do token.</b> Mantido só em memória durante a sessão. Nunca vai para
          disco, localStorage, URL ou logs.
        </Notice>
      </aside>
    </div>
  );
}
