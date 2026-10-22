// Código da Azion Function do proxy (etapa 2 do deploy). Só recebe /api/*, pela regra
// "Proxy da API v4"; a SPA é servida direto do Storage pelas regras do preset react.
import { handleRequest } from '../proxy/handler.js';

export default {
  fetch: async (request, env) => {
    // ALLOWED_ORIGIN só é necessário se a SPA for servida de outro domínio.
    const allowedOrigin = env?.ALLOWED_ORIGIN || globalThis.Azion?.env?.get?.('ALLOWED_ORIGIN') || '';
    return handleRequest(request, { allowedOrigin });
  },
};
