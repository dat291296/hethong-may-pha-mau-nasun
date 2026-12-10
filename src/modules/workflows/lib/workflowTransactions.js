import { isSupabaseConfigured, isDevelopmentFallback } from '../../../shared/data-access/supabase.js';
import { submitFieldCommand } from '../../fieldwork/lib/fieldCommandClient.js';

export async function executeWorkflowTransaction(workflow, data) {
  if (isDevelopmentFallback) return { demo: true, queued: false };
  if (!isSupabaseConfigured) throw Object.assign(new Error('SCHEMA_MIGRATION_REQUIRED'), { code: 'SCHEMA_MIGRATION_REQUIRED' });
  if (!navigator.onLine || data.confirmedOnline !== true) {
    throw Object.assign(new Error('ONLINE_CONFIRMATION_REQUIRED'), { code: 'ONLINE_CONFIRMATION_REQUIRED' });
  }
  const { operationId, expectedRevision, confirmedOnline, ...payload } = data;
  return submitFieldCommand({ kind: workflow, entityId: data.setCode, expected: expectedRevision, payload, operationId },
    { confirmed: confirmedOnline });
}
