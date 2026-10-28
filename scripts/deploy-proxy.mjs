#!/usr/bin/env node
// Etapa 2 do deploy: empacota edge/proxy-function.js e publica como Function em /api/*.
//
//   AZION_TOKEN=... node scripts/deploy-proxy.mjs            # simulação (só leituras)
//   AZION_TOKEN=... node scripts/deploy-proxy.mjs --apply    # publica
//   AZION_TOKEN=... node scripts/deploy-proxy.mjs --detach --apply
//       # antes da etapa 1: remove só a regra do proxy, para o azion deploy conseguir ordenar as regras
//
// A Application vem de azion/azion.json (escrito pela etapa 1) ou de --app-id <id>.
// O token só é lido da variável de ambiente, nunca de argumento ou arquivo.
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { createAzionClient, createRestTransport } from '../src/lib/azionClient.js';
import { deployProxy, detachProxyRule } from './proxyDeploy.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const detach = args.includes('--detach');
const appIdArg = args.includes('--app-id') ? Number(args[args.indexOf('--app-id') + 1]) : null;

const token = process.env.AZION_TOKEN;
if (!token) {
  console.error('Defina AZION_TOKEN com um personal token da Azion.');
  process.exit(1);
}

const project = JSON.parse(await readFile(new URL('../azion/azion.json', import.meta.url), 'utf8'));
const appId = appIdArg || project.application?.id || null;

const bundle = await build({
  entryPoints: [new URL('../edge/proxy-function.js', import.meta.url).pathname],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  write: false,
  logLevel: 'silent',
});
const code = bundle.outputFiles[0].text;

const client = createAzionClient(createRestTransport({ token, baseUrl: 'https://api.azion.com/v4' }));

try {
  const log = (line) => console.log(line);
  if (detach) await detachProxyRule({ client, appId, appName: project.name, apply, log });
  else await deployProxy({ client, appId, appName: project.name, code, apply, log });
} catch (err) {
  console.error(`ERRO     ${err.message}`);
  process.exit(1);
}
