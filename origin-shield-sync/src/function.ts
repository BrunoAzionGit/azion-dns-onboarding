// Entrada da Azion Function. Cada variável é procurada, nesta ordem:
//   1. nos args da Function Instance (ctx.args), com as mesmas chaves do .env;
//   2. nas Environment Variables da conta (Azion.env.get).
// Assim cada instância pode ter seus SGs/NSG próprios nos args, e as credenciais podem ficar
// nos args ou, de preferência, como variáveis secret da conta (ver README).
import { handleRequest } from './handler.ts';
import { argsGetter } from './config.ts';

declare const Azion: { env: { get(key: string): string | undefined } } | undefined;

export default {
  // O runtime da Azion recusa handler que não seja `async` ("fetch handler must be an async function").
  async fetch(request: Request, env?: Record<string, string | undefined>, ctx?: { args?: Record<string, unknown> }) {
    const fromArgs = argsGetter(ctx?.args);
    return handleRequest(request, {
      getEnv: (key) => fromArgs(key) ?? env?.[key] ?? (typeof Azion !== 'undefined' ? Azion?.env?.get?.(key) : undefined),
    });
  },
};
