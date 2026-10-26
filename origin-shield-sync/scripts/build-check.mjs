#!/usr/bin/env node
// Empacota index.ts como o runtime das Functions recebe (ESM, plataforma neutra, sem Node built-ins)
// para garantir que nada depende de APIs do Node. Não publica nada.
import { build } from 'esbuild';

const result = await build({
  entryPoints: [new URL('../index.ts', import.meta.url).pathname],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  write: false,
  logLevel: 'error',
});
const code = result.outputFiles[0].text;
console.log(`Bundle OK: ${(code.length / 1024).toFixed(1)} KiB`);
