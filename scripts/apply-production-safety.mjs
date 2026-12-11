import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { validateStagingDestination, APPROVED_STAGING_REF } from './apply-staging-safety.mjs';

const staging = process.argv.includes('--staging');
const approvedRef = staging ? APPROVED_STAGING_REF : 'tqoxyharlsubyqjxjnfg';
const destination = staging ? validateStagingDestination(process.env) : new URL(process.env.SUPABASE_DB_URL || '');
const api = new URL((staging ? process.env.RLS_TEST_URL : process.env.PRODUCTION_SUPABASE_URL) || '');
const databaseRef = destination.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/)?.[1]
  || (destination.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(destination.username).match(/^postgres\.([a-z0-9]+)$/)?.[1]);
if (!['postgres:', 'postgresql:'].includes(destination.protocol) || databaseRef !== approvedRef
  || api.hostname !== `${approvedRef}.supabase.co` || !destination.password) {
  throw new Error('Production destination does not match the approved project');
}
if (process.argv.includes('--validate-only')) process.exit(0);

const auditOnly = process.argv.includes('--audit-only');
const operational = process.argv.includes('--operational');
const replacement = process.argv.includes('--replacement');
const security = process.argv.includes('--security');
const deviceWarehouse = process.argv.includes('--device-warehouse');
const equipmentCodes = process.argv.includes('--equipment-codes');
const nationalWithdrawal = process.argv.includes('--national-withdrawal');
const usedDeviceCondition = process.argv.includes('--used-device-condition');
const machineSale = process.argv.includes('--multiple-machines-and-sale');
const installationLifecycle = process.argv.includes('--installation-lifecycle');
if ([auditOnly,operational,replacement,security,equipmentCodes,installationLifecycle,deviceWarehouse,machineSale,usedDeviceCondition,nationalWithdrawal].filter(Boolean).length > 1) throw new Error('Choose exactly one migration mode');
const lifecycleMigrations = [
  'migrations/20261209100000_one_set_per_installation_point.sql',
  'migrations/20261209110000_installation_lifecycle.sql',
  'migrations/20261209120000_edit_installation_point_types.sql',
  'migrations/20261209130000_withdrawal_warehouse_selection.sql',
];
const migrations = nationalWithdrawal ? ['migrations/20261211140000_national_technician_withdrawal.sql'] : usedDeviceCondition ? ['migrations/20261211120000_used_device_condition.sql'] : machineSale ? ['migrations/20261211100000_multiple_machines_and_sale.sql'] : deviceWarehouse ? ['migrations/20261210100000_loose_device_warehouse.sql'] : installationLifecycle ? lifecycleMigrations : equipmentCodes ? ['migrations/20261203090000_equipment_management_codes.sql'] : security ? ['migrations/20261020082117_session_upload_privilege_hardening.sql'] : replacement ? ['migrations/20261019074616_equipment_replacement_history.sql'] : operational ? ['migrations/20261017075603_roadmap_operational_integrity.sql'] : auditOnly ? ['audit_logs_append_only.sql'] : ['sensitive_action_reauthentication.sql', 'technical_document_uploads_migration.sql',
  'technical_storage_recent_auth.sql', 'device_edit_atomic.sql', 'optional_device_serial.sql', 'account_npp_integrity.sql', 'technician_region_write_migration.sql', 'technician_national_read_admin_session.sql', 'trusted_session_revocation.sql', 'revoked_session_write_guard.sql'];
// Legacy entry points reapply their authorization contract. Additive DDL must
// preserve the deployed policies, including later regional read migrations.
if (!equipmentCodes && !installationLifecycle && !deviceWarehouse && !machineSale && !usedDeviceCondition && !nationalWithdrawal) {
  if (!migrations.includes('migrations/20261020082117_session_upload_privilege_hardening.sql')) migrations.push('migrations/20261020082117_session_upload_privilege_hardening.sql');
  migrations.push('migrations/20261028015716_security_upgrade_canonical_guards.sql');
  migrations.push('migrations/20261028063410_security_upgrade_internal_rate_limit_grants.sql');
  migrations.push('migrations/20261028063846_security_upgrade_private_realtime_guard.sql');
  migrations.push('migrations/20261029074910_security_upgrade_definer_hardening_20261029.sql');
}
if (security) migrations.push('migrations/20261102063708_release_withdrawn_equipment.sql');
const statements = await Promise.all(migrations.map(async name => (await readFile(`supabase/${name}`, 'utf8'))
  .replace(/^\s*(BEGIN|COMMIT);\s*$/gm, '')));
const securityContract = (await readFile('scripts/verify-security-upgrade-state.sql', 'utf8'))
  .replace(/^BEGIN READ ONLY;\s*$/gm, '').replace(/^COMMIT;\s*$/gm, '');
const snapshot = `
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '120s';
CREATE TEMP TABLE release_baseline (relation regclass, columns text[], content jsonb) ON COMMIT DROP;
DO $$ DECLARE item record; fields text[]; content jsonb; BEGIN
  FOR item IN SELECT c.oid::regclass AS relation FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE c.relkind IN ('r','p') AND (n.nspname='public' OR (n.nspname='auth' AND c.relname='users')
      OR (n.nspname='storage' AND c.relname='objects')) ORDER BY c.oid
  LOOP
    EXECUTE format('LOCK TABLE %s IN SHARE MODE', item.relation);
    SELECT array_agg(attname::text ORDER BY attnum) INTO fields FROM pg_attribute
      WHERE attrelid=item.relation AND attnum>0 AND NOT attisdropped;
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), ''[]''::jsonb) FROM %s t', item.relation) INTO content;
    INSERT INTO release_baseline VALUES (item.relation, fields, content);
  END LOOP;
END $$;
`;
const verify = `
DO $$ DECLARE item record; content jsonb; BEGIN
  FOR item IN SELECT * FROM release_baseline LOOP
    EXECUTE format('SELECT coalesce(jsonb_agg(projected ORDER BY projected::text), ''[]''::jsonb) FROM
      (SELECT (SELECT jsonb_object_agg(key,value) FROM jsonb_each(to_jsonb(t)) WHERE key=ANY($1)) projected FROM %s t) q', item.relation)
      INTO content USING item.columns;
    IF content IS DISTINCT FROM item.content THEN RAISE EXCEPTION 'RELEASE_DATA_PRESERVATION_FAILED'; END IF;
  END LOOP;
END $$;
SELECT pg_notification_queue_usage();
NOTIFY pgrst, 'reload schema';
COMMIT;
`;
const auditVerification = auditOnly ? `
CREATE TEMP TABLE audit_immutability_probe (id integer) ON COMMIT DROP;
INSERT INTO audit_immutability_probe VALUES (1);
CREATE TRIGGER probe_rows BEFORE UPDATE OR DELETE ON audit_immutability_probe
FOR EACH ROW EXECUTE FUNCTION public.reject_audit_log_mutation();
CREATE TRIGGER probe_truncate BEFORE TRUNCATE ON audit_immutability_probe
FOR EACH STATEMENT EXECUTE FUNCTION public.reject_audit_log_mutation();
DO $$ BEGIN
  BEGIN UPDATE audit_immutability_probe SET id=2; RAISE EXCEPTION 'UPDATE_NOT_BLOCKED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM audit_immutability_probe; RAISE EXCEPTION 'DELETE_NOT_BLOCKED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN TRUNCATE audit_immutability_probe; RAISE EXCEPTION 'TRUNCATE_NOT_BLOCKED'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM pg_trigger WHERE tgrelid='public.audit_logs'::regclass AND tgname IN ('audit_logs_append_only','audit_logs_no_truncate') AND tgenabled='O') <> 2 THEN
    RAISE EXCEPTION 'AUDIT_TRIGGERS_NOT_ENABLED';
  END IF;
  IF has_table_privilege('authenticated','public.audit_logs','UPDATE') OR has_table_privilege('authenticated','public.audit_logs','DELETE')
    OR has_table_privilege('anon','public.audit_logs','UPDATE') OR has_table_privilege('anon','public.audit_logs','DELETE') THEN
    RAISE EXCEPTION 'AUDIT_ROLE_PRIVILEGES_NOT_REVOKED';
  END IF;
END $$;
` : '';
const lifecycleVerification = staging && installationLifecycle
  ? '\nSAVEPOINT lifecycle_fixture;\n' + await readFile('scripts/verify-installation-lifecycle.rollback.sql', 'utf8')
    + '\nROLLBACK TO SAVEPOINT lifecycle_fixture;\n'
  : '';
const warehouseVerification = staging && deviceWarehouse
  ? '\nSAVEPOINT warehouse_fixture;\n' + await readFile('scripts/verify-loose-device-warehouse.rollback.sql', 'utf8')
    + '\nROLLBACK TO SAVEPOINT warehouse_fixture;\n'
  : '';
const saleVerification = staging && machineSale
  ? '\nSAVEPOINT sale_fixture;\n' + await readFile('scripts/verify-machine-sale.rollback.sql', 'utf8')
    + '\nROLLBACK TO SAVEPOINT sale_fixture;\n'
  : '';
const conditionVerification = staging && usedDeviceCondition
  ? '\n' + await readFile('scripts/verify-used-device-condition.sql', 'utf8')
  : '';
const nationalWithdrawalVerification = staging && nationalWithdrawal
  ? '\nSAVEPOINT national_withdrawal_fixture;\n' + await readFile('scripts/verify-national-withdrawal.rollback.sql', 'utf8')
    + '\nROLLBACK TO SAVEPOINT national_withdrawal_fixture;\n'
  : '';
const child = spawn('psql', ['--dbname=' + destination.href, '-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
  env: { ...process.env, PGSSLMODE: 'require' }, stdio: ['pipe', 'ignore', (deviceWarehouse || machineSale || usedDeviceCondition || nationalWithdrawal) ? 'pipe' : 'ignore'],
});
child.stdin.on('error', () => {});
if (deviceWarehouse || machineSale || usedDeviceCondition || nationalWithdrawal) {
  let diagnostics = '';
  child.stderr.on('data', chunk => { if (diagnostics.length < 12000) diagnostics += String(chunk); });
  child.on('exit', code => {
    if (!code) return;
    for (const line of diagnostics.split(/\r?\n/)) {
      if (staging && /^ERROR:\s|^CONTEXT:  PL\/pgSQL function/.test(line)) console.error(line.slice(0, 270));
      if (!staging) {
        const state = line.match(/^ERROR:\s+([A-Z0-9]{5}):/)?.[1];
        if (state) {
          const guard = line.match(/\b(?:SECURITY_[A-Z_]+|RELEASE_DATA_PRESERVATION_FAILED)\b/)?.[0];
          console.error('Release migration SQLSTATE ' + state + (guard ? ' (' + guard + ')' : ''));
        }
      }
    }
  });
}
const migrationSql = statements.join('\n');
const stagingMigrationSql = staging && installationLifecycle ? String.raw`
-- Re-run staging validation after a previous successful application.
-- The lifecycle fixtures still run and reject incomplete or incompatible schemas.
SELECT EXISTS (
  SELECT 1 FROM pg_index
  WHERE indexrelid = to_regclass('public.system_sets_one_current_per_point_uidx')
    AND indrelid = 'public.system_sets'::regclass AND indisunique AND indisvalid
) AS lifecycle_present
\gset
\if :lifecycle_present
\else
${migrationSql}
\endif
` : migrationSql;
child.stdin.end(((deviceWarehouse || machineSale || usedDeviceCondition || nationalWithdrawal) ? (staging ? '\\set VERBOSITY terse\n' : '\\set VERBOSITY verbose\n') : '') + snapshot + stagingMigrationSql + lifecycleVerification + warehouseVerification + saleVerification + conditionVerification + nationalWithdrawalVerification + auditVerification + securityContract + verify);
await new Promise((accept, reject) => {
  child.on('error', () => reject(new Error('PostgreSQL client unavailable')));
  child.on('exit', code => code === 0 ? accept() : reject(new Error('Production migration failed; transaction rolled back. Review schema prerequisites.')));
});
console.log('Schema updated. All pre-existing public rows, Auth users and Storage objects matched exactly on original columns.');
