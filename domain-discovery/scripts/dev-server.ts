// Servidor local com o mesmo handler da Function (porta 8790).
//   npm run dev        → consultas reais (crt.sh, Cert Spotter, DoH, HTTP dos hosts); DISCOVERY_TOKEN do .env
//   npm run dev:demo   → tudo simulado em memória, para qualquer domínio digitado; token "demo"
import { createServer } from 'node:http';
import { handleRequest } from '../src/handler.ts';
import { createDemoFetch } from '../src/demo.ts';

const PORT = Number(process.env.PORT || 8790);
const demo = process.argv.includes('--demo');
const DEMO_TOKEN = 'demo';

createServer(async (req, res) => {
  let response: Response;
  if (demo && req.url === '/demo/info') {
    response = Response.json({ token: DEMO_TOKEN, domain: 'exemplo.com.br' });
  } else {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    // No demo, o fetch falso precisa saber o domínio para montar os hosts do prospect fictício.
    let fetchImpl;
    if (demo) {
      let domain = 'exemplo.com.br';
      try { domain = String(JSON.parse(body.toString() || '{}').domain || domain).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#:].*$/, ''); } catch {}
      fetchImpl = createDemoFetch(domain).fetchImpl;
    }
    const request = new Request(`http://localhost:${PORT}${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : body,
    });
    response = await handleRequest(request, {
      getEnv: (k) => (demo ? (k === 'DISCOVERY_TOKEN' ? DEMO_TOKEN : undefined) : process.env[k]),
      fetchImpl,
    });
  }
  // Loga só método, caminho e status: nunca o header Authorization.
  console.log(`${req.method} ${req.url} → ${response.status}`);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`domain-discovery em http://localhost:${PORT}${demo ? ' (modo demo, token "demo")' : ''}`));
