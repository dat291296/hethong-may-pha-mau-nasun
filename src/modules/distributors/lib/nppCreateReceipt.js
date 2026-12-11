import { isTransientMutationError } from '../../../shared/data-access/durableMutation.js';

const receiptFields = [
  'id', 'qr_token', 'npp_code', 'name', 'phone', 'region', 'brand', 'point_type', 'parent_npp_id',
  'contact_person', 'salesperson', 'province', 'address', 'location_coordinates', 'google_maps_url',
  'status', 'photos',
];

function matchesSavedValue(field, expected, actual) {
  if (field === 'npp_code' && !expected) return true; // Assigned by the server.
  return JSON.stringify(expected ?? '') === JSON.stringify(actual ?? '');
}

export async function readNppCreateReceipt(runQuery, payload) {
  if (!payload?.id) return { data: null, error: null };
  const { data, error } = await runQuery(client =>
    client.from('distributors').select(receiptFields.join(',') + ',updated_at').eq('id', payload.id).maybeSingle(),
  );
  if (error || !data) return { data: null, error };
  if (data.id !== payload.id || receiptFields.some(field =>
    Object.hasOwn(payload, field) && !matchesSavedValue(field, payload[field], data[field]),
  )) {
    return { data: null, error: { code: 'WRITE_CONFLICT' } };
  }
  return { data, error: null };
}

export async function createNppWithReceipt(runQuery, payload) {
  const result = await runQuery(client =>
    client.from('distributors').insert(payload).select('id,npp_code,updated_at'),
  );
  if (!result.error && result.data?.length === 1 && result.data[0].id === payload.id) return result;
  const error = result.error || { code: 'QUERY_TIMEOUT', outcomeUnknown: true };
  if (!isTransientMutationError(error) && error.code !== '23505') return result;

  const receipt = await readNppCreateReceipt(runQuery, payload);
  if (receipt.data) return { data: [receipt.data], error: null };
  if (receipt.error?.code === 'WRITE_CONFLICT') return receipt;
  return { data: null, error };
}

export function canVerifyDeferredNppCreate(item) {
  return item.action === 'ADD_NPP' && ['needs_review', 'dead_letter'].includes(item.status)
    && ['QUERY_TIMEOUT', '23505', 'WRITE_CONFLICT'].includes(item.lastErrorCode);
}
