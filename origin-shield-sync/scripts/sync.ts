// Execução local, sem servidor: `npm run plan` (dry run) ou `npm run sync` (aplica).
import { loadConfig } from '../src/config.ts';
import { runSync } from '../src/sync.ts';

const apply = process.argv.includes('--apply');
try {
  const report = await runSync(loadConfig((k) => process.env[k]), { apply });
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
} catch (e) {
  console.error(`ERRO  ${(e as Error).message}`);
  process.exit(1);
}
