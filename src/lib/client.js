import { createAzionClient, createRestTransport } from './azionClient.js';
import { createMockTransport } from './mockTransport.js';

export const MOCK = import.meta.env.VITE_AZION_MOCK === '1';
const API_BASE = import.meta.env.VITE_AZION_PROXY_URL || '/api/v4';

// Ponto único de criação do cliente: REST via proxy ou mock local.
// No mock, cada token é uma conta separada (o POC Deploy usa duas: a do analista e a do cliente).
export function makeClient(token) {
  return createAzionClient(MOCK ? createMockTransport({ accountKey: token }) : createRestTransport({ token, baseUrl: API_BASE }));
}
