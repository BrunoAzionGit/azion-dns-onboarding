// Entrada da Azion Function. Cada variável é procurada nos args da Function Instance (ctx.args)
// e depois nas Environment Variables da conta (Azion.env.get).
import { handleRequest } from './handler.ts';

declare const Azion: { env: { get(key: string): string | undefined } } | undefined;

export default {
  // O runtime da Azion recusa handler que não seja `async` ("fetch handler must be an async function").
  async fetch(request: Request, env?: Record<string, string | undefined>, ctx?: { args?: Record<string, unknown> }) {
    return handleRequest(request, {
      getEnv: (key) => {
        const arg = ctx?.args?.[key];
        if (arg !== undefined && arg !== null && arg !== '') return String(arg);
        return env?.[key] ?? (typeof Azion !== 'undefined' ? Azion?.env?.get?.(key) : undefined);
      },
    });
  },
};
