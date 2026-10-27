// Servidor local com o mesmo handler da Function (porta 8788).
//   npm run dev        → APIs reais, variáveis do .env
//   npm run dev:demo   → APIs simuladas em memória (sem credenciais); token "demo"
import { createServer } from 'node:http';
import { handleRequest } from '../src/handler.ts';
import { createDemo, demoIps } from '../src/demo.ts';

const PORT = Number(process.env.PORT || 8788);
const demo = process.argv.includes('--demo');

const { cloud, env: demoEnv } = demo ? await createDemo([...demoIps(120), '2804:abcd::/32']) : { cloud: null, env: {} as Record<string, string> };
let rotation = 0;

createServer(async (req, res) => {
  let response: Response;
  if (cloud && req.url === '/demo/info') {
    response = Response.json({ token: demoEnv.SYNC_TOKEN });
  } else if (cloud && req.url === '/demo/rotate' && req.method === 'POST') {
    // A "Azion" troca 5 CIDRs da lista a cada chamada.
    rotation += 5;
    cloud.state.list = [...demoIps(120 - 5, 0), ...demoIps(5, 200 + rotation), '2804:abcd::/32'];
    response = Response.json({ ok: true });
  } else {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const request = new Request(`http://localhost:${PORT}${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks),
    });
    response = await handleRequest(request, {
      getEnv: (k) => (cloud ? demoEnv[k] : process.env[k]),
      fetchImpl: cloud?.fetchImpl,
    });
  }
  // Loga só método, caminho e status: nunca o header Authorization.
  console.log(`${req.method} ${req.url} → ${response.status}`);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () =>
  console.log(`origin-shield-sync em http://localhost:${PORT}${demo ? ' (modo demo, token "demo")' : ''}`),
);
