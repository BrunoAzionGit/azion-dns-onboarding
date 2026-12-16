import { createAzionClient, createRestTransport } from './azionClient.js';
import { createMockTransport } from './mockTransport.js';
import { detectApiVersion } from './apiVersion.js';

export const MOCK = import.meta.env.VITE_AZION_MOCK === '1';
const API_BASE = import.meta.env.VITE_AZION_PROXY_URL || '/api/v4';
// O proxy atende /api/v4 e /api/v6 lado a lado (proxy/handler.js).
const API_BASE_V6 = API_BASE.replace(/\/v4\/?$/, '/v6');

function transport(token, version = 'v4') {
  if (MOCK) return createMockTransport({ accountKey: token, apiVersion: version });
  return createRestTransport({ token, baseUrl: version === 'v6' ? API_BASE_V6 : API_BASE });
}

// Ponto único de criação do cliente: REST via proxy ou mock local.
// No mock, cada token é uma conta separada (o POC Deploy usa duas: a do analista e a do cliente);
// um token com "v6" no nome vira uma conta v6.
export function makeClient(token) {
  return createAzionClient(transport(token));
}

// Tela de token: valida o token e diz qual conta é (client ID) e qual versão da API ela usa.
// As duas coisas rodam em paralelo. Token inválido lança o erro (status 401).
// Sem permissão para ler a conta, account vem null e o resto segue.
export async function inspectToken(token) {
  const [api, account] = await Promise.all([
    detectApiVersion({ v4: transport(token, 'v4'), v6: transport(token, 'v6') }),
    makeClient(token)
      .azion_get_account()
      .catch(() => null),
  ]);
  return { api, account };
}
