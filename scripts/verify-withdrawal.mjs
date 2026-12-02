import { spawn } from 'node:child_process';
import { validateStagingDestination } from './apply-staging-safety.mjs';

const destination = validateStagingDestination(process.env);
const child = spawn('psql', ['--dbname=' + destination.href, '-X', '-q', '-v', 'ON_ERROR_STOP=1',
  '-f', 'scripts/verify-withdrawal.rollback.sql'], {
  env: {...process.env, PGSSLMODE:'require'}, stdio:['ignore','ignore','pipe'],
});
let diagnostic = '';
child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-8000); });
const errorTag = () => diagnostic.match(/ERROR:\s+([A-Z][A-Z_]+)\s*(?:\r?\n|$)/)?.[1] || 'CHECK_SQL';
const timer = setTimeout(() => child.kill(),90000);
try {
  await new Promise((accept,reject) => {
    child.on('error',()=>reject(new Error('WITHDRAWAL_QUERY_CLIENT_UNAVAILABLE')));
    child.on('exit',code=>code===0?accept():reject(new Error('WITHDRAWAL_ACCEPTANCE_FAILED: ' + errorTag())));
  });
  console.log('Withdrawal acceptance passed: four inventory categories, history and retry receipt; fixtures rolled back.');
} finally { clearTimeout(timer); }
