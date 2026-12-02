import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { validateStagingDestination } from './apply-staging-safety.mjs';
import { productionAuthorizationDestination } from './verify-production-authorization.mjs';

const environment = process.env;
const staging = process.argv.includes('--staging');
const destination = staging ? validateStagingDestination(environment) : productionAuthorizationDestination(environment);
const migration = await readFile(new URL('../supabase/migrations/20261202090000_withdrawal_accounts_and_document_preview.sql', import.meta.url), 'utf8');
const sql = migration.replace(/^BEGIN;/, "BEGIN;\nSET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='90s';");
const child = spawn('psql', ['--dbname=' + destination.href, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
  env: { ...environment, PGSSLMODE: 'require' },
  stdio: ['pipe', 'ignore', 'pipe'],
});
let databaseCode = '';
child.stderr.on('data', chunk => {
  databaseCode += String(chunk).slice(0, 2000);
  databaseCode = databaseCode.slice(-4000);
});
child.stdin.on('error', () => {});
child.stdin.end('\\set VERBOSITY sqlstate\n' + sql);
await new Promise((resolve, reject) => {
  child.on('error', () => reject(new Error('PostgreSQL client unavailable')));
  child.on('exit', code => {
    if (code === 0) resolve();
    else reject(new Error('Withdrawal and document migration rolled back. PostgreSQL status: '
      + (databaseCode.match(/ERROR:\s+([A-Z0-9]{5})\b/)?.[1] || 'unavailable')));
  });
});
console.log(`Withdrawal and document schema applied to ${staging ? 'isolated staging' : 'production'}.`);
