import { azion } from './azion.mjs';
import { apply, diagnose, plan, rollback } from './hardening.mjs';
import { PAGE } from './ui.mjs';

// Pode abrir dentro do portal SE Tools (iframe); fora dele, nenhum outro site.
const FRAME = "frame-ancestors 'self' https://setools.azion.app";
const SEC = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...SEC, 'Content-Type': 'application/json; charset=utf-8', 'Content-Security-Policy': `default-src 'none'; ${FRAME}` } });
const ROUTES = {
  '/api/diagnose': (az) => diagnose(az),
  '/api/plan': (az, b) => plan(az, b),
  '/api/apply': (az, b) => apply(az, b),
  '/api/rollback': (az, b) => rollback(az, b),
};

export async function handleRequest(request, { fetchImpl } = {}) {
  const { pathname } = new URL(request.url);
  if (request.method === 'GET' && pathname === '/') return new Response(PAGE, { headers: { ...SEC, 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'unsafe-inline'; img-src data:; connect-src 'self'; form-action 'none'; base-uri 'none'; ${FRAME}` } });
  if (request.method === 'GET' && pathname === '/health') return json(200, { ok: true });
  const fn = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : null;
  if (!fn || request.method !== 'POST') return json(404, { error: 'Rota inexistente' });
  // Header próprio: um site de terceiros não consegue enviá-lo sem CORS, que esta app não concede.
  const token = request.headers.get('X-Azion-Token')?.trim() ?? '';
  if (!/^[\w.-]{20,200}$/.test(token)) return json(401, { error: 'Informe um personal token da Azion válido' });
  try {
    const raw = await request.text();
    if (raw.length > 300_000) return json(413, { error: 'Corpo grande demais' });
    return json(200, await fn(azion(token, fetchImpl), raw ? JSON.parse(raw) : {}));
  } catch (e) {
    if (e instanceof SyntaxError) return json(400, { error: 'JSON inválido' });
    return json(e.status ?? 502, { error: e.message });
  }
}
