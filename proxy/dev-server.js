// Proxy local para desenvolvimento: `npm run dev:proxy` (porta 8787). O Vite encaminha /api para cá.
import { createServer } from 'node:http';
import { handleRequest } from './handler.js';

const PORT = Number(process.env.PORT || 8787);

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${PORT}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  const response = await handleRequest(request, { allowedOrigin: '*' });
  // Loga só método, caminho e status: nunca o header Authorization.
  console.log(`${req.method} ${req.url} → ${response.status}`);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, () => console.log(`Proxy Azion em http://localhost:${PORT}/api/v4`));
