// Entry da Function publicada na Azion. Só recebe /api/* (regra no azion.config.mjs);
// a SPA é servida direto do Storage pelas regras do preset react.
import { handleRequest } from '../proxy/handler.js';

export default {
  fetch: async (request, env) => {
    // ALLOWED_ORIGIN só é necessário se a SPA for servida de outro domínio.
    const allowedOrigin = env?.ALLOWED_ORIGIN || globalThis.Azion?.env?.get?.('ALLOWED_ORIGIN') || '';
    return handleRequest(request, { allowedOrigin });
  },
};
