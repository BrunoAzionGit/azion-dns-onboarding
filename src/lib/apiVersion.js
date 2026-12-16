// Versão da API Azion da conta dona de um token (v4 ou v6) e quais versões este app suporta.
// Como a detecção funciona e por quê: docs/api-versions.md.
//
// Resumo: cada conta usa uma versão só. A versão que a conta não usa recusa as rotas de
// configuração com HTTP 400 e código 10111 ("The Edge API v4/v6 feature is not available").
// Por isso as duas leituras abaixo rodam em paralelo e a que responde 200 diz a versão.
// /iam/account responde igual nas duas e não serve para isso; ela só diz qual conta é.

// Versões conhecidas. supported: o app cria e remove recursos nessa versão.
export const API_VERSIONS = {
  v4: { label: 'API v4', supported: true },
  v6: { label: 'API v6', supported: false },
};

export const DEFAULT_API_VERSION = 'v4';
export const VERSION_PROBE = '/workspace/applications?page_size=1';
export const FEATURE_NOT_AVAILABLE = '10111';

// true quando a API recusou a rota porque a conta não usa aquela versão.
export function isFeatureUnavailable(err) {
  const errors = err?.body?.errors;
  return err?.status === 400 && Array.isArray(errors) && errors.some((e) => String(e?.code) === FEATURE_NOT_AVAILABLE);
}

const isAuthError = (err) => err?.status === 401;

// probe: { v4, v6 }, funções request(method, path) de cada versão.
// Devolve { version, detected, reason }:
//   detected true  → a versão veio da resposta da API;
//   detected false → não deu para saber (timeout, 403, 5xx) e ficou a padrão (v4).
// Token inválido (401 nas duas) lança o erro, como a validação de token já fazia.
export async function detectApiVersion(probe) {
  const [v4, v6] = await Promise.allSettled([probe.v4('GET', VERSION_PROBE), probe.v6('GET', VERSION_PROBE)]);
  const ok4 = v4.status === 'fulfilled';
  const ok6 = v6.status === 'fulfilled';
  const off4 = !ok4 && isFeatureUnavailable(v4.reason);
  const off6 = !ok6 && isFeatureUnavailable(v6.reason);

  if (ok4 && off6) return { version: 'v4', detected: true, reason: 'v4 respondeu; v6 recusou com 10111' };
  if (ok6 && off4) return { version: 'v6', detected: true, reason: 'v6 respondeu; v4 recusou com 10111' };
  if (!ok4 && !ok6 && isAuthError(v4.reason) && isAuthError(v6.reason)) throw v4.reason;
  if (ok4 && ok6) return { version: DEFAULT_API_VERSION, detected: false, reason: 'as duas versões responderam' };
  if (ok4) return { version: 'v4', detected: true, reason: 'v4 respondeu' };
  if (ok6) return { version: 'v6', detected: true, reason: 'v6 respondeu' };
  const why = (r) => (r?.status ? `HTTP ${r.status}` : r?.message || 'sem resposta');
  return { version: DEFAULT_API_VERSION, detected: false, reason: `v4: ${why(v4.reason)}; v6: ${why(v6.reason)}` };
}

// Texto curto para a tela de token: "conta 1234x (Loja) · API v6".
export function describeAccount(account, api) {
  const who = account?.client_id ? `client ID ${account.client_id}${account.name ? ` (${account.name})` : ''}` : 'client ID não identificado';
  const ver = api ? `${API_VERSIONS[api.version]?.label || api.version}${api.detected ? '' : ' (presumida)'}` : '';
  return [who, ver].filter(Boolean).join(' · ');
}
