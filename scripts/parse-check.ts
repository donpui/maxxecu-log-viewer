// Parses every log in a folder and prints a summary. Usage: npm run test:parse [-- dir]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseAnyLog } from '../src/parser.ts';

const dir = process.argv[2] ?? readdirSync('.').find((n) => n.startsWith('log_')) ?? '.';
let failed = 0;
for (const f of readdirSync(dir).filter((n) => /\.(MaxxECU-Zip-log|maxxlog)$/i.test(n)).sort()) {
  try {
    for (const log of parseAnyLog(new Uint8Array(readFileSync(join(dir, f))), f)) {
      const rpm = log.channels.find((c) => c.name === 'RPM');
      const max = rpm ? Math.max(...rpm.data) : NaN;
      console.log(`${f}  ch=${log.channels.length} rows=${log.rows} dur=${log.time[log.rows - 1].toFixed(2)}s rpmMax=${max} hw=${log.tune?.hardware} fw=${log.tune?.firmware}`);
    }
  } catch (e) {
    failed++;
    console.error(`FAIL ${f}: ${(e as Error).message}`);
  }
}
process.exit(failed ? 1 : 0);
