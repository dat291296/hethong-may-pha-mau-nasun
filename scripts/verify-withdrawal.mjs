import { spawn } from 'node:child_process';
import { validateStagingDestination } from './apply-staging-safety.mjs';

const destination = validateStagingDestination(process.env);
const child = spawn('psql', ['--dbname=' + destination.href, '-X', '-q', '-v', 'ON_ERROR_STOP=1',
  '-v', 'VERBOSITY=verbose', '-f', 'scripts/verify-withdrawal.rollback.sql'], {
  env: {...process.env, PGSSLMODE:'require'}, stdio:['ignore','ignore','pipe'],
});
let diagnostic = '';
child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-8000); });
const errorTag = () => {
  const error = diagnostic.match(/ERROR:\s+([0-9A-Z]{5}):\s+([^\r\n]*)/);
  if (!error) return 'CHECK_SQL';
  const tag = /^[A-Z][A-Z_]+$/.test(error[2].trim()) ? error[2].trim() : 'CHECK_SQL';
  const line = diagnostic.match(/(?:LINE |function inline_code_block line )(\d+)/)?.[1];
  return [tag, error[1], line && 'line ' + line].filter(Boolean).join(' · ');
};
const timer = setTimeout(() => child.kill(),90000);
try {
  await new Promise((accept,reject) => {
    child.on('error',()=>reject(new Error('WITHDRAWAL_QUERY_CLIENT_UNAVAILABLE')));
    child.on('exit',code=>code===0?accept():reject(new Error('WITHDRAWAL_ACCEPTANCE_FAILED: ' + errorTag())));
  });
  console.log('Withdrawal acceptance passed: four inventory categories, history and retry receipt; fixtures rolled back.');
} finally { clearTimeout(timer); }
