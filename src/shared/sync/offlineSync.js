import { canVerifyDeferredNppCreate, createNppWithReceipt, readNppCreateReceipt } from '../../modules/distributors/lib/nppCreateReceipt.js';
import { userErrorMessage } from '../security/userError.js';
import {saveSystemSetEdit} from '../../modules/equipment/lib/systemSetEdit.js';
import { normalizeOptionalSerial } from '../../modules/equipment/lib/deviceSerial.js';
import { assertAuditAppendOnly } from '../../modules/audit/lib/auditPolicy.js';
import { supabase, isSupabaseConfigured, safeQuery } from '../data-access/supabase';
import { addToQueue, getQueue, removeFromQueue, clearQueue, setCache, getCache, getOfflineOwner, withOfflineLease } from './offlineDb';
import { createOperationId, migrateQueueItem, classifySyncError, resolveFailureState } from './syncQueue';
import { buildSyncEnvelope, resolveSyncEntity } from './syncContract.js';
import { getTrustedDeviceId, validateTrustedDeviceSession } from '../security/trustedDevice.js';
import { requireReplaySession } from '../security/replaySession.js';
import { requireOfflineReplayPermission } from '../security/offlineReplayPolicy.js';
import { persistQueueReplacement } from '../data-access/durableMutation.js';
import {replayFieldCommand} from '../../modules/fieldwork/lib/fieldCommandClient.js';

let activeSyncPromise = null;
const deviceIdPools = new Map();
const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('nasun-sync-v2') : null;
const SYNC_HISTORY_KEY = 'sync_history:v1';

async function appendSyncHistory(entry) {
  try {
    const owner = getOfflineOwner();
    const history = await getCache(SYNC_HISTORY_KEY, []);
    if (owner !== getOfflineOwner()) return false;
    const next = [{ at: Date.now(), ...entry }, ...(Array.isArray(history) ? history : [])].slice(0, 200);
    return await setCache(SYNC_HISTORY_KEY, next);
  } catch {
    console.warn('[OfflineSync] Could not persist sync history.');
    return false;
  }
}

export async function getSyncHistory() {
  const history = await getCache(SYNC_HISTORY_KEY, []);
  return Array.isArray(history) ? history : [];
}

function emitQueueUpdated(broadcast = true) {
  window.dispatchEvent(new Event('offline-queue-updated'));
  if (broadcast) syncChannel?.postMessage({ type: 'queue-updated', at: Date.now() });
}

if (syncChannel) {
  syncChannel.onmessage = event => {
    if (event.data?.type === 'queue-updated') emitQueueUpdated(false);
  };
}

async function saveQueueState(item, status, error = null) {
  if (status === 'syncing') {
    Object.assign(item, { status, updatedAt: Date.now() });
  } else {
    Object.assign(item, resolveFailureState(item, error));
  }
  if (!await addToQueue(item)) throw new Error('OFFLINE_QUEUE_WRITE_FAILED');
}

const DEVICE_PREFIXES = {
  dispensers: 'DISP',
  mixers: 'MIXE',
  computers: 'COMP',
  printers: 'PRIN'
};

function getActionIdentity(item) {
  const payload = item?.payload || {};
  switch (item?.action) {
    case 'ADD_DEVICE': {
      const deviceId = payload.id || payload.sourceId || payload.managementCode || payload.management_code || payload.code || payload.qlCode || payload.ql_code;
      return deviceId ? `${item.action}:${item.category}:${deviceId}` : null;
    }
    case 'ASSEMBLE_SET': {
      const setCode = payload.set_code || payload.setCode;
      return setCode ? `${item.action}:${setCode}` : null;
    }
    case 'EDIT_DEVICE': return `${item.action}:${item.category}:${payload.id}`;
    case 'EDIT_NPP':
    case 'EDIT_REPAIR':
    case 'UPDATE_AUDIT_LOG': return `${item.action}:${payload.id}`;
    case 'UPDATE_SYSTEM_SET': {
      const setCode = payload.targetSetCode || payload.oldSetCode || payload.previousSetCode ||
        payload.currentSetCode || payload.originalSetCode || payload.old_code ||
        payload.set_code || payload.setCode || payload.data?.set_code || payload.data?.setCode ||
        payload.dbPayload?.set_code || payload.dbPayload?.setCode;
      return setCode ? `${item.action}:${setCode}` : null;
    }
    default: return null;
  }
}

async function resolveDeviceId(table, payload, queueItemId) {
  const existingId = payload?.id || payload?.sourceId || payload?.managementCode ||
    payload?.management_code || payload?.code || payload?.qlCode || payload?.ql_code;
  if (existingId) return String(existingId).trim();

  const prefix = DEVICE_PREFIXES[table] || 'DEV';
  if (!deviceIdPools.has(table)) {
    deviceIdPools.set(table, (async () => {
      const used = new Set();
      const { data, error } = await supabase.from(table).select('id');
      if (error) throw error;
      for (const row of data || []) {
        const match = String(row.id || '').match(new RegExp(`^${prefix}-(\\d{1,3})$`, 'i'));
        if (match) used.add(Number(match[1]));
      }
      return used;
    })());
  }

  const used = await deviceIdPools.get(table);
  for (let number = 1; number <= 999; number += 1) {
    if (!used.has(number)) {
      used.add(number);
      return `${prefix}-${String(number).padStart(3, '0')}`;
    }
  }

  const fallbackToken = String(queueItemId || Date.now()).replace(/[^a-z0-9]/gi, '').slice(-8).toUpperCase();
  return `${prefix}-${fallbackToken}`;
}

async function compactDuplicateCreates(queue) {
  const latestByIdentity = new Map();
  for (const item of queue) {
    if (!['ADD_DEVICE', 'ASSEMBLE_SET'].includes(item.action)) continue;
    const identity = getActionIdentity(item);
    if (identity) latestByIdentity.set(identity, item.id);
  }

  const compacted = [];
  for (const item of queue) {
    const identity = getActionIdentity(item);
    const isDuplicateCreate = ['ADD_DEVICE', 'ASSEMBLE_SET'].includes(item.action) &&
      identity && latestByIdentity.get(identity) !== item.id;
    if (isDuplicateCreate) {
      await removeFromQueue(item.id);
    } else {
      compacted.push(item);
    }
  }
  if (compacted.length !== queue.length) {
    emitQueueUpdated();
  }
  return compacted;
}

function sortQueueByDependency(queue) {
  const priorities = {
    ADD_NPP: 10,
    EDIT_NPP: 20,
    ADD_DEVICE: 30,
    ASSEMBLE_SET: 40,
    EXECUTE_WORKFLOW: 45,
    EDIT_DEVICE: 50,
    UPDATE_SYSTEM_SET: 60,
    ADD_REPAIR: 70,
    EDIT_REPAIR: 80,
    ADD_AUDIT_LOG: 90,
    ADD_QR_AUDIT: 91,
    UPDATE_AUDIT_LOG: 100,
    DELETE_AUDIT_LOG: 110,
    DELETE_REPAIR: 120,
    DELETE_SYSTEM_SET: 130,
    DELETE_DEVICE: 140,
    DELETE_NPP: 150
  };
  return [...queue].sort((a, b) => {
    const priorityDiff = (priorities[a.action] || 999) - (priorities[b.action] || 999);
    return priorityDiff || (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0);
  });
}

function describeQueueError(item, error) {
  const payload = item?.payload || {};
  const recordId = payload.id || payload.set_code || payload.setCode || payload.targetSetCode || 'không có mã';
  return `${item.action}${item.category ? `/${item.category}` : ''} (${recordId}): ${userErrorMessage(error)}`;
}

function normalizeRepairCategory(category, machineModel = '') {
  const raw = String(category || '').trim();
  const allowed = ['Máy chiết', 'Máy lắc', 'Máy tính', 'Máy in', 'Phụ kiện', 'Linh kiện'];
  const exact = allowed.find(value => value.toLocaleLowerCase('vi') === raw.toLocaleLowerCase('vi'));
  if (exact) return exact;

  const hint = `${raw} ${machineModel || ''}`.toLocaleLowerCase('vi');
  if (/chiết|dispenser|satint|hero|first/.test(hint)) return 'Máy chiết';
  if (/lắc|mixer|shaker|ai88|ysa|kmc/.test(hint)) return 'Máy lắc';
  if (/máy tính|computer|\bpc\b|\baio\b|\bcase\b|laptop/.test(hint)) return 'Máy tính';
  if (/máy in|printer|ql700|brother/.test(hint)) return 'Máy in';
  if (/linh kiện|component|spare part/.test(hint)) return 'Linh kiện';
  return 'Phụ kiện';
}

function normalizeRepairPayload(payload, applyDefaults = false, queueItemId = null) {
  const source = payload || {};
  const mappings = {
    ticketCode: 'ticket_code', nppId: 'npp_id', nppName: 'npp_name',
    productCategory: 'product_category', machineModel: 'machine_model', serialNumber: 'serial_number',
    errorDescription: 'error_description', errorCategory: 'error_category',
    actionDirection: 'action_direction', replacementCondition: 'replacement_condition',
    processingStatus: 'processing_status', customerReturnStatus: 'customer_return_status',
    assetCode: 'asset_code', fieldVisitStatus: 'field_visit_status',
    serviceChecklist: 'service_checklist', materialsUsed: 'materials_used',
    beforePhotos: 'before_photos', afterPhotos: 'after_photos',
    nppConfirmation: 'npp_confirmation', slaDueAt: 'sla_due_at', completedAt: 'completed_at',
    createdBy: 'created_by'
  };
  const allowed = new Set([
    'id', 'ticket_code', 'date', 'technician', 'npp_id', 'npp_name', 'product_category',
    'machine_model', 'serial_number', 'error_description', 'error_category', 'action_direction',
    'replacement_condition', 'processing_status', 'customer_return_status', 'notes', 'photos', 'created_by',
    'asset_code', 'field_visit_status', 'service_checklist', 'materials_used', 'before_photos',
    'after_photos', 'npp_confirmation', 'sla_due_at', 'completed_at'
  ]);
  const normalized = {};
  for (const [key, value] of Object.entries(source)) {
    const dbKey = mappings[key] || key;
    if (allowed.has(dbKey) && value !== undefined) normalized[dbKey] = value;
  }

  if ('product_category' in normalized || applyDefaults) {
    normalized.product_category = normalizeRepairCategory(
      normalized.product_category,
      normalized.machine_model
    );
  }

  const exchangeType = source.exchangeType ?? source.exchange_type;
  if (exchangeType !== undefined) {
    const exchangeText = String(exchangeType).toLocaleLowerCase('vi');
    normalized.action_direction = exchangeText.includes('không') ? 'Sửa chữa' : 'Xuất đổi';
    normalized.replacement_condition = exchangeText.includes('cũ')
      ? 'Cũ'
      : (exchangeText.includes('mới') ? 'Mới' : 'N/A');
  }

  if (normalized.date === '' || (typeof normalized.date === 'string' && !normalized.date.trim())) {
    if (applyDefaults) normalized.date = new Date().toISOString().slice(0, 10);
    else delete normalized.date;
  }
  if (normalized.action_direction && !['Sửa chữa', 'Xuất đổi'].includes(normalized.action_direction)) {
    normalized.action_direction = 'Sửa chữa';
  }
  if (normalized.replacement_condition && !['Mới', 'Cũ', 'N/A'].includes(normalized.replacement_condition)) {
    normalized.replacement_condition = 'N/A';
  }
  if (normalized.processing_status && !['Chưa xử lý', 'Đang xử lý', 'Đã xử lý'].includes(normalized.processing_status)) {
    normalized.processing_status = 'Chưa xử lý';
  }
  if (normalized.customer_return_status && !['Chưa gửi trả', 'Đã gửi trả'].includes(normalized.customer_return_status)) {
    normalized.customer_return_status = 'Chưa gửi trả';
  }
  if ('photos' in normalized && !Array.isArray(normalized.photos)) normalized.photos = [];
  if (normalized.field_visit_status && !['scheduled', 'on_site', 'completed', 'customer_confirmed'].includes(normalized.field_visit_status)) {
    normalized.field_visit_status = 'scheduled';
  }
  for (const key of ['materials_used', 'before_photos', 'after_photos']) {
    if (key in normalized && !Array.isArray(normalized[key])) normalized[key] = [];
  }
  for (const key of ['service_checklist', 'npp_confirmation']) {
    if (key in normalized && (!normalized[key] || Array.isArray(normalized[key]) || typeof normalized[key] !== 'object')) normalized[key] = {};
  }
  for (const key of ['sla_due_at', 'completed_at']) {
    if (normalized[key] === '') normalized[key] = null;
  }
  if (applyDefaults) {
    const fallbackId = `TICK-OFFLINE-${String(queueItemId || Date.now()).replace(/[^a-z0-9]/gi, '').slice(-12).toUpperCase()}`;
    normalized.id = normalized.id || normalized.ticket_code || fallbackId;
    normalized.ticket_code = normalized.ticket_code || normalized.id;
    normalized.technician = normalized.technician || 'Chưa cập nhật';
    normalized.npp_name = normalized.npp_name || '';
    normalized.machine_model = normalized.machine_model || 'Chưa cập nhật';
    normalized.serial_number = normalized.serial_number || 'N/A';
    normalized.action_direction = normalized.action_direction || 'Sửa chữa';
    normalized.replacement_condition = normalized.replacement_condition || 'N/A';
    normalized.processing_status = normalized.processing_status || 'Chưa xử lý';
    normalized.customer_return_status = normalized.customer_return_status || 'Chưa gửi trả';
    normalized.photos = Array.isArray(normalized.photos) ? normalized.photos : [];
    normalized.field_visit_status = normalized.field_visit_status || 'scheduled';
    normalized.service_checklist = normalized.service_checklist || {};
    normalized.materials_used = Array.isArray(normalized.materials_used) ? normalized.materials_used : [];
    normalized.before_photos = Array.isArray(normalized.before_photos) ? normalized.before_photos : normalized.photos;
    normalized.after_photos = Array.isArray(normalized.after_photos) ? normalized.after_photos : [];
    normalized.npp_confirmation = normalized.npp_confirmation || {};
  }
  return normalized;
}

function normalizeAuditPayload(payload, queueItemId) {
  const source = payload || {};
  const mappings = {
    setCode: 'set_code', nppId: 'npp_id', nppName: 'npp_name', serialList: 'serial_list',
    userId: 'user_id', targetId: 'target_id'
  };
  const allowed = new Set([
    'id', 'type', 'timestamp', 'set_code', 'npp_id', 'npp_name', 'serial_list',
    'technician', 'reason', 'notes', 'user_id', 'target_id', 'severity'
  ]);
  const normalized = {};
  for (const [key, value] of Object.entries(source)) {
    const dbKey = mappings[key] || key;
    if (allowed.has(dbKey) && value !== undefined) normalized[dbKey] = value;
  }
  if (!normalized.id) {
    const stableToken = String(queueItemId || Date.now()).replace(/[^a-z0-9-]/gi, '').toUpperCase();
    normalized.id = `AUDIT-${stableToken}`;
  }
  normalized.type = normalized.type || 'CẬP NHẬT HỆ THỐNG';
  normalized.set_code = normalized.set_code || '—';
  normalized.npp_id = normalized.npp_id || '—';
  if (!['INFO', 'WARNING', 'CRITICAL'].includes(normalized.severity)) normalized.severity = 'INFO';
  if (!normalized.timestamp || Number.isNaN(new Date(normalized.timestamp).getTime())) {
    normalized.timestamp = new Date().toISOString();
  }
  return normalized;
}

function normalizeSystemSetPayload(payload, applyDefaults = true) {
  const source = payload || {};
  const mappings = {
    setCode: 'set_code', nppId: 'npp_id', nppName: 'npp_name',
    dispenserId: 'dispenser_id', dispenserModel: 'dispenser_model', dispenserSerial: 'dispenser_serial',
    mixerId: 'mixer_id', mixerModel: 'mixer_model', mixerSerial: 'mixer_serial',
    computerId: 'computer_id', computerType: 'computer_type', computerSerial: 'computer_serial', pcType: 'computer_type',
    printerId: 'printer_id', printerSerial: 'printer_serial',
    tintingSoftware: 'tinting_software', softwareVersion: 'software_version',
    installDate: 'install_date', installedDate: 'install_date', lastMaintenanceDate: 'last_maintenance_date',
    nextMaintenanceDue: 'next_maintenance_due', installationPhotos: 'installation_photos'
  };
  const allowed = new Set([
    'set_code', 'npp_id', 'npp_name', 'region', 'province', 'status',
    'dispenser_id', 'dispenser_model', 'dispenser_serial',
    'mixer_id', 'mixer_model', 'mixer_serial',
    'computer_id', 'computer_type', 'computer_serial',
    'printer_id', 'printer_serial', 'tinting_software', 'software_version',
    'install_date', 'last_maintenance_date', 'next_maintenance_due',
    'technician', 'salesperson', 'stabilizer', 'notes', 'installation_photos'
  ]);
  const normalized = {};
  for (const [key, value] of Object.entries(source)) {
    const dbKey = mappings[key] || key;
    if (allowed.has(dbKey) && value !== undefined) normalized[dbKey] = value;
  }
  const dateFields = ['install_date', 'last_maintenance_date', 'next_maintenance_due'];
  for (const field of dateFields) {
    if (field in normalized && (normalized[field] === '' || String(normalized[field]).trim() === '')) {
      normalized[field] = null;
    }
  }
  if (applyDefaults) {
    normalized.npp_name = normalized.npp_name || '';
    const allowedStatuses = ['DA_LAP_DAT', 'TRONG_KHO', 'DA_THU_HOI', 'BAO_THUONG_BAO_TRI'];
    if (!allowedStatuses.includes(normalized.status)) normalized.status = 'TRONG_KHO';
    if (!Array.isArray(normalized.installation_photos)) normalized.installation_photos = [];
  }
  return normalized;
}

async function writeSystemSetStrict(payload, targetSetCode = null) {
  const compatiblePayload = normalizeSystemSetPayload(payload, !targetSetCode);
  const setCode = targetSetCode || compatiblePayload.set_code;
  if (!setCode) return new Error('Thiếu mã bộ máy khi đồng bộ system_sets');
  const requestedSetCode = compatiblePayload.set_code;

  // The primary key is also used as the UPDATE selector. Re-sending the same
  // value is unnecessary, while old queued renames may point at a code that
  // already exists after an earlier action was synchronized.
  if (targetSetCode && requestedSetCode === targetSetCode) {
    delete compatiblePayload.set_code;
  }
  if (targetSetCode && Object.keys(compatiblePayload).length === 0) return null;

  while (true) {
    const { error } = targetSetCode
      ? await supabase.from('system_sets').update(compatiblePayload).eq('set_code', targetSetCode)
      : await supabase.from('system_sets').upsert(compatiblePayload, { onConflict: 'set_code' });
    if (!error) return null;

    const isPrimaryKeyConflict = targetSetCode && requestedSetCode &&
      error.code === '23505' && String(error.message || '').includes('system_sets_pkey');
    if (isPrimaryKeyConflict) {
      const canonicalPayload = { ...compatiblePayload };
      delete canonicalPayload.set_code;
      if (Object.keys(canonicalPayload).length === 0) return null;
      const { error: canonicalError } = await supabase
        .from('system_sets')
        .update(canonicalPayload)
        .eq('set_code', requestedSetCode);
      return canonicalError;
    }

    // Preserve the complete queued payload when the schema is incompatible.
    // The failed item remains available for review instead of losing fields.
    return error;
  }
}

async function resolveSystemSetTarget(queuePayload, updatePayload) {
  const directCode = queuePayload?.targetSetCode || queuePayload?.oldSetCode ||
    queuePayload?.previousSetCode || queuePayload?.currentSetCode || queuePayload?.originalSetCode ||
    queuePayload?.old_code || queuePayload?.set_code ||
    queuePayload?.setCode || updatePayload?.targetSetCode || updatePayload?.oldSetCode ||
    updatePayload?.set_code || updatePayload?.setCode;
  if (directCode) return String(directCode).trim();

  const normalized = normalizeSystemSetPayload(updatePayload, false);
  const lookupFields = ['dispenser_id', 'mixer_id', 'computer_id', 'printer_id'];
  for (const field of lookupFields) {
    if (!normalized[field]) continue;
    const { data, error } = await supabase
      .from('system_sets')
      .select('set_code')
      .eq(field, normalized[field])
      .limit(2);
    if (!error && data?.length === 1) return data[0].set_code;
  }

  const cachedSets = await getCache('system_sets', []);
  if (Array.isArray(cachedSets)) {
    const matches = cachedSets.filter(set => lookupFields.some(field => {
      if (!normalized[field]) return false;
      const camelKey = field.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
      return String(set[field] ?? set[camelKey] ?? '') === String(normalized[field]);
    }));
    if (matches.length === 1) return matches[0].set_code || matches[0].setCode || null;

    const nppName = normalized.npp_name;
    if (nppName) {
      const nppMatches = cachedSets.filter(set => String(set.npp_name || set.nppName || '') === String(nppName));
      if (nppMatches.length === 1) return nppMatches[0].set_code || nppMatches[0].setCode || null;
    }
  }

  return null;
}

async function resolveDeviceLinkTarget(table, deviceId, requestedSetCode) {
  if (requestedSetCode) {
    const { data, error } = await supabase
      .from('system_sets')
      .select('set_code')
      .eq('set_code', requestedSetCode)
      .limit(1);
    if (error) throw error;
    if (data?.length === 1) return requestedSetCode;
  }

  const deviceFieldByTable = {
    dispensers: 'dispenser_id',
    mixers: 'mixer_id',
    computers: 'computer_id',
    printers: 'printer_id'
  };
  const deviceField = deviceFieldByTable[table];
  if (!deviceField || !deviceId) return null;

  const { data, error } = await supabase
    .from('system_sets')
    .select('set_code')
    .eq(deviceField, deviceId)
    .limit(2);
  if (error) throw error;
  return data?.length === 1 ? data[0].set_code : null;
}

async function updateDeviceWithSchemaFallback(table, id, updates) {
  const compatibleUpdates = { ...updates };
  if (table === 'computers') {
    if ('type' in compatibleUpdates) {
      compatibleUpdates.type = compatibleUpdates.type === 'Case' ? 'Case' : 'AIO';
    }
    if ('network' in compatibleUpdates) {
      const allowedNetworks = ['Có mạng LAN', 'Có mạng Wifi', 'Không có mạng'];
      if (!allowedNetworks.includes(compatibleUpdates.network)) compatibleUpdates.network = 'Có mạng LAN';
    }
    if ('os' in compatibleUpdates && !compatibleUpdates.os) compatibleUpdates.os = 'Windows 10 LTSC';
  }
  if ('serial' in compatibleUpdates) {
    const serial = normalizeOptionalSerial(compatibleUpdates.serial);
    compatibleUpdates.serial = serial;
  }
  while (true) {
    const { error } = await supabase.from(table).update(compatibleUpdates).eq('id', id);
    if (!error) return null;
    const match = String(error.message || '').match(/Could not find the '([^']+)' column/i);
    const missingColumn = match?.[1];
    if (missingColumn && missingColumn in compatibleUpdates) {
      console.warn(`[OfflineSync] ${table}.${missingColumn} is absent; retrying with legacy schema.`);
      delete compatibleUpdates[missingColumn];
      continue;
    }
    return error;
  }
}

async function insertDeviceWithSchemaFallback(table, payload, queueItemId) {
  const compatiblePayload = normalizeDevicePayload(payload);
  compatiblePayload.id = await resolveDeviceId(table, payload, queueItemId);
  applyRequiredDeviceDefaults(table, compatiblePayload);
  const deferredLink = compatiblePayload.set_code && compatiblePayload.is_assigned !== false ? {
    table,
    id: compatiblePayload.id,
    set_code: compatiblePayload.set_code,
    is_assigned: compatiblePayload.is_assigned
  } : null;

  // Device tables reference system_sets. Always create the stock device first,
  // then restore its set link in the second pass after all set records exist.
  if (compatiblePayload.set_code) {
    compatiblePayload.set_code = null;
    compatiblePayload.is_assigned = false;
  }

  while (true) {
    const { error } = await supabase.from(table).upsert(compatiblePayload, { onConflict: 'id' });
    if (!error) return { error: null, deferredLink, resolvedId: compatiblePayload.id };
    const match = String(error.message || '').match(/Could not find the '([^']+)' column/i);
    const missingColumn = match?.[1];
    if (missingColumn && missingColumn in compatiblePayload) {
      console.warn(`[OfflineSync] ${table}.${missingColumn} is absent; retrying without it.`);
      delete compatiblePayload[missingColumn];
      continue;
    }


    return { error, deferredLink: null, resolvedId: compatiblePayload.id };
  }
}

/**
 * Push an action to the offline queue
 */
export async function enqueueOfflineAction(action, payload, category = null) {
  assertAuditAppendOnly(action);
  const now = Date.now();
  const entity = resolveSyncEntity(action, payload, category);
  const versionMap = await getCache('sync_entity_versions_v1', {});
  const versionKey = entity.entityId ? `${entity.entityType}:${entity.entityId}` : null;
  const baseVersion = versionKey && Number.isInteger(versionMap?.[versionKey]) ? versionMap[versionKey] : null;
  const newItem = migrateQueueItem({
    id: `action-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    operationId: createOperationId(),
    ownerId: getOfflineOwner(),
    action,
    payload,
    category,
    entityType: entity.entityType,
    entityId: entity.entityId,
    baseVersion,
    status: 'pending',
    attempts: 0,
    nextAttemptAt: 0,
    lastError: null,
    createdAt: now,
    updatedAt: now,
    timestamp: now
  });

  // Collapse consecutive edits to the same record so a weak mobile connection
  // does not replay obsolete intermediate versions.
  const queue = await getQueue();
  const previousItem = queue.at(-1);
  const newIdentity = getActionIdentity(newItem);
  // Persist the replacement before removing the previous durable action.
  await persistQueueReplacement({
    save: addToQueue, remove: removeFromQueue, newItem,
    previousId: previousItem && newIdentity && getActionIdentity(previousItem) === newIdentity ? previousItem.id : null,
  });
  
  // Dispatch custom event to trigger sync warning badge or sync attempt
  emitQueueUpdated();
  
  if (import.meta.env.DEV) console.debug(`[OfflineSync] Enqueued action: ${action}`);
}

/**
 * Get all enqueued offline actions
 */
export async function getOfflineQueue() {
  const queue = await getQueue();
  const migrated = [];
  for (const rawItem of queue) {
    const item = migrateQueueItem(rawItem);
    migrated.push(item);
    if (JSON.stringify(item) !== JSON.stringify(rawItem)) await addToQueue(item);
  }
  return migrated;
}

/**
 * Remove an action from the queue by ID
 */
export async function dequeueOfflineAction(id) {
  if (!await removeFromQueue(id)) throw new Error('OFFLINE_QUEUE_REMOVE_FAILED');
  emitQueueUpdated();
}

/**
 * Clear the entire offline queue
 */
export async function clearOfflineQueue() {
  await clearQueue();
  emitQueueUpdated();
}

/**
 * Process the offline queue and upload all actions to Supabase.
 * Returns true if all synchronized successfully.
 */
async function processOfflineQueue(onStatusChange, assertLease = () => {}) {
  if (!isSupabaseConfigured || !navigator.onLine) {
    return false;
  }

  const ownerId = getOfflineOwner();
  const assertOwner = () => {
    assertLease();
    if (!ownerId || getOfflineOwner() !== ownerId) throw Object.assign(new Error('OFFLINE_OWNER_CHANGED'), { code: 'OFFLINE_OWNER_CHANGED' });
  };
  try {
    await requireReplaySession(supabase, ownerId, getOfflineOwner, validateTrustedDeviceSession);
  } catch {
    onStatusChange?.('error', 0, 'Chưa xác minh được phiên. Dữ liệu chờ gửi được giữ nguyên; hãy đăng nhập lại hoặc kiểm tra kết nối.');
    return false;
  }

  let queue = await getOfflineQueue();
  assertOwner();
  queue = await compactDuplicateCreates(queue);
  queue = sortQueueByDependency(queue);
  if (queue.length === 0) {
    window.dispatchEvent(new CustomEvent('nasun-sync-completed', { detail: { synced: 0 } }));
    return true;
  }

  const totalQueueCount = queue.length;
  const now = Date.now();
  const reviewItems = queue.filter(item => ['needs_review', 'dead_letter'].includes(item.status));
  queue = queue.filter(item => canVerifyDeferredNppCreate(item)
    || (!['needs_review', 'dead_letter'].includes(item.status) && Number(item.nextAttemptAt || 0) <= now));
  if (queue.length === 0) {
    if (reviewItems.length > 0 && onStatusChange) {
      const details = reviewItems.slice(0, 3).map(item => `${item.action}: ${item.lastError || 'Cần kiểm tra dữ liệu'}`).join(' | ');
      onStatusChange('error', totalQueueCount, `${reviewItems.length} mục cần kiểm tra. ${details}`);
    }
    return false;
  }

  if (import.meta.env.DEV) console.debug(`[OfflineSync] Starting sync of ${queue.length}/${totalQueueCount} eligible actions...`);
  if (onStatusChange) onStatusChange('syncing', totalQueueCount);

  let successCount = 0;
  let nppAcknowledged = false;
  const deferredDeviceLinks = [];
  const syncErrors = [];

  for (const item of queue) {
    const verifyOnly = canVerifyDeferredNppCreate(item);
    try {
      assertAuditAppendOnly(item.action);
      assertOwner();
      await requireReplaySession(supabase, ownerId, getOfflineOwner, validateTrustedDeviceSession,20000,scope=>requireOfflineReplayPermission(scope,item));
      assertOwner();
      if (verifyOnly) {
        const receipt = await readNppCreateReceipt(query => safeQuery(query, 'reviewNppCreate'), item.payload);
        assertOwner();
        if (!receipt.data) continue;
        await dequeueOfflineAction(item.id);
        nppAcknowledged = true;
        await appendSyncHistory({ result: 'success', action: item.action });
        successCount++;
        continue;
      }
      await saveQueueState(item, 'syncing');
      assertOwner();
      if (import.meta.env.DEV) console.debug(`[OfflineSync] Syncing action ${item.action}...`);
      let error = null;
      const atomicResult = await executeAtomicSyncMutation(item, assertOwner);

      if (atomicResult.handled) {
        error = atomicResult.error;
        if (atomicResult.deferredLink) deferredDeviceLinks.push({ queueItem: item, ...atomicResult.deferredLink });
      } else {

      switch (item.action) {
        case 'FIELD_OPERATION':
          await replayFieldCommand(item.payload,assertOwner);
          break;
        case 'EDIT_NPP':
          const { error: editNppErr } = await supabase.from('distributors').update(item.payload).eq('id', item.payload.id);
          error = editNppErr;
          break;
        case 'ADD_DEVICE':
          {
            const hadStableId = Boolean(item.payload?.id);
            const result = await insertDeviceWithSchemaFallback(item.category, item.payload, item.id);
            if (!hadStableId && result.resolvedId) {
              item.payload = { ...item.payload, id: result.resolvedId };
              await addToQueue(item);
            }
            error = result.error;
            if (result.deferredLink) {
              deferredDeviceLinks.push({ queueItem: item, ...result.deferredLink });
            }
          }
          break;
        case 'EDIT_DEVICE':
          {
            const devicePayload = normalizeDevicePayload(item.payload);
            const { id, ...deviceUpdates } = devicePayload;
            const deferredLink = deviceUpdates.set_code && deviceUpdates.is_assigned !== false ? {
              queueItem: item,
              table: item.category,
              id,
              set_code: deviceUpdates.set_code,
              is_assigned: deviceUpdates.is_assigned
            } : null;
            if (deviceUpdates.set_code) {
              deviceUpdates.set_code = null;
              deviceUpdates.is_assigned = false;
            }
            error = await updateDeviceWithSchemaFallback(item.category, id, deviceUpdates);
            if (!error && deferredLink) deferredDeviceLinks.push(deferredLink);
          }
          break;
        case 'DELETE_DEVICE':
          const { error: delDevErr } = await supabase.from(item.category).delete().eq('id', item.payload.id);
          error = delDevErr;
          break;
        case 'ASSEMBLE_SET':
          error = await writeSystemSetStrict(item.payload);
          break;
        case 'EXECUTE_WORKFLOW':
          {
            const workflowPayload = item.payload || {};
            if (!workflowPayload.operationId || !workflowPayload.workflow || !workflowPayload.data) {
              throw new Error('Invalid EXECUTE_WORKFLOW queue payload');
            }
            const { error: workflowError } = await supabase.rpc('execute_equipment_workflow', {
              p_operation_id: workflowPayload.operationId,
              p_workflow: workflowPayload.workflow,
              p_payload: workflowPayload.data
            });
            error = workflowError;
          }
          break;
        case 'UPDATE_SYSTEM_SET':
          {
            const updatePayload = item.payload.data || item.payload.dbPayload || item.payload.updates || item.payload.update || item.payload;
            const targetSetCode = await resolveSystemSetTarget(item.payload, updatePayload);
            if (!targetSetCode || !updatePayload || typeof updatePayload !== 'object') {
              throw new Error('Invalid UPDATE_SYSTEM_SET queue payload');
            }
            if (!item.payload.targetSetCode) {
              item.payload = { targetSetCode, data: updatePayload };
              await addToQueue(item);
            }
            error = await writeSystemSetStrict(updatePayload, targetSetCode);
          }
          break;
        case 'DELETE_SYSTEM_SET':
          {
            const setCode = item.payload.set_code || item.payload.setCode;
            if (!setCode) throw new Error('Invalid DELETE_SYSTEM_SET queue payload');
            const { error: deleteSetErr } = await supabase.rpc('delete_system_set_atomic', {
              p_operation_id: item.payload.operationId || item.operationId,
              p_set_code: setCode
            });
            error = deleteSetErr;
          }
          break;
        case 'ADD_REPAIR':
          item.payload = normalizeRepairPayload(item.payload, true, item.id);
          await addToQueue(item);
          const { error: addRepErr } = await supabase.from('repair_tickets').upsert(item.payload, { onConflict: 'id' });
          error = addRepErr;
          break;
        case 'DELETE_NPP':
          const { error: delNppErr } = await supabase.from('distributors').delete().eq('id', item.payload.id);
          error = delNppErr;
          break;
        case 'EDIT_REPAIR':
          {
            const repairPayload = normalizeRepairPayload(item.payload, false);
            const { id, ...repairUpdates } = repairPayload;
            if (!id) throw new Error('Invalid EDIT_REPAIR queue payload');
            item.payload = { id, ...repairUpdates };
            await addToQueue(item);
            const { error: editRepErr } = await supabase.from('repair_tickets').update(repairUpdates).eq('id', id);
            error = editRepErr;
          }
          break;
        case 'DELETE_REPAIR':
          const { data: deletedRepairs, error: delRepErr } = await supabase.from('repair_tickets').delete().eq('id', item.payload.id).select('id');
          error = delRepErr || (!deletedRepairs?.length ? { code: 'PERSISTENCE_DENIED', message: 'Không xác nhận được quyền xóa phiếu. Cần đối chiếu trước khi gửi lại.' } : null);
          break;
        case 'ADD_AUDIT_LOG':
          item.payload = normalizeAuditPayload(item.payload, item.id);
          await addToQueue(item);
          const { error: auditErr } = await supabase.rpc('create_audit_log', { p_payload: item.payload });
          error = auditErr;
          break;
        default:
          throw new Error(`Unknown offline action type: ${item.action}`);
      }
      }

      if (error) {
        throw error;
      }
      assertOwner();

      // A device whose system set is not created yet stays queued until the
      // second pass links it after ASSEMBLE_SET actions have completed.
      if (!deferredDeviceLinks.some(link => link.queueItem.id === item.id)) {
        await dequeueOfflineAction(item.id);
        if (['ADD_NPP', 'EDIT_NPP', 'DELETE_NPP'].includes(item.action)) nppAcknowledged = true;
        await appendSyncHistory({ result: 'success', action: item.action });
        successCount++;
        if (onStatusChange) onStatusChange('syncing', queue.length - successCount);
      }
      
    } catch (err) {
      if (getOfflineOwner() !== ownerId) return false;
      if (verifyOnly) continue;
      console.error(`[OfflineSync] Failed to sync action ${item.id}:`, err);
      await saveQueueState(item, classifySyncError(err), err);
      await appendSyncHistory({ result: 'failure', action: item.action, errorCode: String(err?.code || 'SYNC_OPERATION_FAILED').slice(0, 80) });
      syncErrors.push(describeQueueError(item, err));
      if (onStatusChange) onStatusChange('syncing', queue.length - successCount, userErrorMessage(err));
    }
  }

  for (const link of deferredDeviceLinks) {
    assertOwner();
    let resolvedSetCode = null;
    let linkError = null;
    try {
      resolvedSetCode = await resolveDeviceLinkTarget(link.table, link.id, link.set_code);
      const linkPayload = {
        id: link.id,
        set_code: resolvedSetCode,
        is_assigned: Boolean(resolvedSetCode) && link.is_assigned !== false
      };
      const linkVersionMap = await getCache('sync_entity_versions_v1', {});
      const linkVersionKey = `${link.table}:${link.id}`;
      const linkEnvelope = buildSyncEnvelope({
        operationId: `${link.queueItem.operationId}:link`,
        action: 'LINK_DEVICE',
        category: link.table,
        entityId: link.id,
        baseVersion: Number.isInteger(linkVersionMap[linkVersionKey]) ? linkVersionMap[linkVersionKey] : null,
        payload: linkPayload,
        schemaVersion: link.queueItem.schemaVersion,
        engineVersion: link.queueItem.engineVersion,
        timestamp: link.queueItem.timestamp
      }, await getTrustedDeviceId());
      let { data: atomicLinkData, error: atomicLinkError } = await supabase.rpc('execute_sync_operation_v2', { p_envelope: linkEnvelope });
      const atomicLinkV2Unavailable = ['42883', 'PGRST202'].includes(String(atomicLinkError?.code || '')) ||
        /execute_sync_operation_v2.*does not exist|schema cache/i.test(String(atomicLinkError?.message || ''));
      if (atomicLinkV2Unavailable) {
        ({ data: atomicLinkData, error: atomicLinkError } = await supabase.rpc('execute_sync_operation', { p_envelope: linkEnvelope }));
      }
      const atomicLinkUnavailable = ['42883', 'PGRST202'].includes(String(atomicLinkError?.code || '')) ||
        /execute_sync_operation.*does not exist|schema cache/i.test(String(atomicLinkError?.message || ''));
      linkError = atomicLinkUnavailable
        ? await updateDeviceWithSchemaFallback(link.table, link.id, linkPayload)
        : atomicLinkError;
      if (!linkError && Number.isInteger(atomicLinkData?.currentVersion)) {
        linkVersionMap[linkVersionKey] = atomicLinkData.currentVersion;
        await setCache('sync_entity_versions_v1', linkVersionMap);
      }
    } catch (err) {
      linkError = err;
    }
    if (linkError) {
      console.error(`[OfflineSync] Failed to link ${link.table}.${link.id} to ${link.set_code}:`, linkError);
      await saveQueueState(link.queueItem, classifySyncError(linkError), linkError);
      syncErrors.push(`LINK_DEVICE/${link.table} (${link.id}): ${linkError.message}`);
      continue;
    }
    if (!resolvedSetCode) {
      console.warn(`[OfflineSync] Set ${link.set_code} no longer exists; ${link.table}.${link.id} remains free in stock.`);
    } else if (resolvedSetCode !== link.set_code) {
      console.info(`[OfflineSync] Relinked ${link.table}.${link.id} from ${link.set_code} to ${resolvedSetCode}.`);
    }
    await dequeueOfflineAction(link.queueItem.id);
    await appendSyncHistory({ result: 'success', action: link.queueItem.action });
    successCount++;
  }

  if (nppAcknowledged) window.dispatchEvent(new Event('nasun-npp-sync-acknowledged'));
  const remainingQueue = await getOfflineQueue();
  if (syncErrors.length > 0 || remainingQueue.length > 0) {
    const storedErrors = remainingQueue
      .filter(item => item.lastError)
      .slice(0, 3)
      .map(item => `${item.action}: ${item.lastError}`);
    const errorDetails = syncErrors.length > 0 ? syncErrors.slice(0, 3) : storedErrors;
    const summary = `${remainingQueue.length} mục chưa đồng bộ. ${errorDetails.join(' | ')}`;
    console.error('[OfflineSync] Partial sync completed:', summary);
    if (onStatusChange) onStatusChange('error', remainingQueue.length, summary);
    window.dispatchEvent(new CustomEvent('nasun-sync-partial', {
      detail: { synced: successCount, remaining: remainingQueue.length, errors: syncErrors.slice(0, 10) }
    }));
    return false;
  }

  if (import.meta.env.DEV) console.debug(`[OfflineSync] Sync complete: ${successCount} actions.`);
  if (onStatusChange) onStatusChange('idle', 0);
  window.dispatchEvent(new CustomEvent('nasun-sync-completed', { detail: { synced: successCount } }));
  return true;
}

const ATOMIC_SYNC_ACTIONS = new Set([
  'EDIT_NPP', 'DELETE_NPP',
  'ADD_DEVICE', 'EDIT_DEVICE', 'DELETE_DEVICE', 'LINK_DEVICE',
  'ASSEMBLE_SET', 'UPDATE_SYSTEM_SET', 'DELETE_SYSTEM_SET',
  'ADD_REPAIR', 'EDIT_REPAIR', 'DELETE_REPAIR',
  'ADD_AUDIT_LOG', 'ADD_QR_AUDIT', 'UPDATE_AUDIT_LOG', 'DELETE_AUDIT_LOG'
]);

async function executeAtomicSyncMutation(item, assertOwner = () => {}) {
  if (item.action === 'ADD_QR_AUDIT') {
    const { error } = await supabase.rpc('record_qr_audit', item.payload || {});
    assertOwner();
    return { handled: true, error, deferredLink: null };
  }
  if(item.action==='ASSEMBLE_SET') {
    const payload=normalizeSystemSetPayload(item.payload,true);
    if(!['dispenser_id','mixer_id','computer_id','printer_id'].every(key=>payload[key])) return {handled:true,error:{code:'PERSISTENCE_DENIED',message:'Bản ráp bộ cũ thiếu mã bốn thiết bị. Giữ hàng đợi để đối chiếu.'},deferredLink:null};
    const result=await supabase.rpc('assemble_system_set_atomic',{p_operation_id:item.operationId||item.id,p_payload:payload});
    assertOwner();
    if(['42883','PGRST202'].includes(result.error?.code)) return {handled:true,error:{code:'SCHEMA_MIGRATION_REQUIRED',message:'Cần cập nhật giao dịch ráp bộ trước khi đồng bộ. Hàng đợi được giữ nguyên.'},deferredLink:null};
    return {handled:true,error:result.error,deferredLink:null};
  }

  if(item.action==='UPDATE_SYSTEM_SET' && item.payload?.expectedRevision) {
    try {
      const result=await saveSystemSetEdit(query=>query(supabase),item.payload.targetSetCode,item.payload.data,item.payload.expectedRevision);
      assertOwner();return {handled:true,error:result.error,deferredLink:null};
    } catch(error) {return {handled:true,error,deferredLink:null};}
  }

  // Set deletion must include device release and audit in the dedicated transaction.
  if (item.action === 'DELETE_SYSTEM_SET') return { handled: false, error: null, deferredLink: null };
  if (item.action === 'ADD_NPP') {
    const runQuery = query => safeQuery(query, 'replayNppCreate');
    const receipt = await readNppCreateReceipt(runQuery, item.payload);
    assertOwner();
    if (receipt.data || receipt.error) return { handled: true, error: receipt.error, deferredLink: null };
    // INSERT cannot overwrite a row whose original request commits during replay.
    const result = await createNppWithReceipt(runQuery, item.payload);
    assertOwner();
    return { handled: true, error: result.error, deferredLink: null };
  }
  if (!ATOMIC_SYNC_ACTIONS.has(item.action)) return { handled: false, error: null, deferredLink: null };

  const originalPayload = item.payload || {};
  let payload = originalPayload;
  let deferredLink = item.pendingLink || null;
  let entityId = item.entityId || null;

  if (item.action === 'ADD_DEVICE') {
    payload = normalizeDevicePayload(payload);
    payload.id = await resolveDeviceId(item.category, payload, item.id);
    applyRequiredDeviceDefaults(item.category, payload);
    if (payload.set_code && payload.is_assigned !== false) {
      deferredLink = { table: item.category, id: payload.id, set_code: payload.set_code, is_assigned: payload.is_assigned };
      item.pendingLink = deferredLink;
      payload.set_code = null;
      payload.is_assigned = false;
    }
  } else if (item.action === 'EDIT_DEVICE' || item.action === 'LINK_DEVICE') {
    payload = normalizeDevicePayload(payload);
    const id = payload.id;
    if (payload.set_code && payload.is_assigned !== false) {
      deferredLink = { table: item.category, id, set_code: payload.set_code, is_assigned: payload.is_assigned };
      item.pendingLink = deferredLink;
      payload.set_code = null;
      payload.is_assigned = false;
    }
  } else if (item.action === 'ASSEMBLE_SET') {
    payload = normalizeSystemSetPayload(payload, true);
  } else if (item.action === 'UPDATE_SYSTEM_SET') {
    const updatePayload = payload.data || payload.dbPayload || payload.updates || payload.update || payload;
    entityId = await resolveSystemSetTarget(payload, updatePayload);
    if (!entityId) throw new Error('Invalid UPDATE_SYSTEM_SET queue payload');
    payload = normalizeSystemSetPayload(updatePayload, false);
    if (payload.set_code === entityId) delete payload.set_code;
  } else if (item.action === 'ADD_REPAIR') {
    payload = normalizeRepairPayload(payload, true, item.id);
  } else if (item.action === 'EDIT_REPAIR') {
    payload = normalizeRepairPayload(payload, false);
  } else if (item.action === 'ADD_AUDIT_LOG') {
    payload = normalizeAuditPayload(payload, item.id);
  }

  item.payload = payload;
  const resolvedId = entityId || payload.id || payload.set_code || payload.setCode || item.entityId;
  const envelope = buildSyncEnvelope({ ...item, entityId: resolvedId }, await getTrustedDeviceId());
  assertOwner();
  if (!await addToQueue(item)) throw new Error('OFFLINE_QUEUE_WRITE_FAILED');
  assertOwner();
  let { data, error } = await supabase.rpc('execute_sync_operation_v2', { p_envelope: envelope });
  const v2Unavailable = ['42883', 'PGRST202'].includes(String(error?.code || '')) ||
    /execute_sync_operation_v2.*does not exist|schema cache/i.test(String(error?.message || ''));
  if (v2Unavailable) {
    assertOwner();
    ({ data, error } = await supabase.rpc('execute_sync_operation', { p_envelope: envelope }));
  }
  assertOwner();
  const unavailable = ['42883', 'PGRST202'].includes(String(error?.code || '')) ||
    /execute_sync_operation.*does not exist|schema cache/i.test(String(error?.message || ''));
  if (unavailable) {
    item.payload = originalPayload;
    await addToQueue(item);
    return { handled: false, error: null, deferredLink: null };
  }
  if (!error && Number.isInteger(data?.currentVersion) && envelope.entityId) {
    const versionMap = await getCache('sync_entity_versions_v1', {});
    versionMap[`${envelope.entityType}:${envelope.entityId}`] = data.currentVersion;
    await setCache('sync_entity_versions_v1', versionMap);
  }
  return { handled: true, error, deferredLink };
}

export function syncOfflineQueue(onStatusChange) {
  if (activeSyncPromise) return activeSyncPromise;
  const runSync = () => processOfflineQueue(onStatusChange);
  const syncTask = navigator.locks?.request
    ? navigator.locks.request('nasun-offline-sync', { mode: 'exclusive', ifAvailable: true }, lock => {
      if (!lock) {
        onStatusChange?.('error', 0, 'Một cửa sổ khác đang đồng bộ. Đóng cửa sổ trùng rồi thử lại; dữ liệu chưa gửi vẫn được giữ nguyên.');
        return false;
      }
      return runSync();
    })
    : withOfflineLease('queue-sync', assertLease => processOfflineQueue(onStatusChange, assertLease)).then(result => {
      if (!result.acquired) onStatusChange?.('error', 0, 'Một cửa sổ khác đang đồng bộ. Hàng chờ được giữ nguyên.');
      return result.acquired ? result.value : false;
    });
  activeSyncPromise = syncTask
    .finally(() => {
      activeSyncPromise = null;
    });
  return activeSyncPromise;
}

/**
 * Cache list data for offline reading
 */
export function cacheOfflineData(key, data) {
  return setCache(key, data);
}

/**
 * Retrieve cached list data for offline reading
 */
export async function getCachedOfflineData(key, fallback = []) {
  return await getCache(key, fallback);
}

function normalizeDevicePayload(payload) {
  const { isAssigned, setCode, createdAt, updatedAt, isNew, isUpdated, sourceId, ...dbPayload } = payload || {};
  if (isAssigned !== undefined) dbPayload.is_assigned = Boolean(isAssigned);
  if (setCode !== undefined) dbPayload.set_code = setCode || null;
  return dbPayload;
}

function applyRequiredDeviceDefaults(table, payload) {
  const serial = normalizeOptionalSerial(payload.serial);
  payload.serial = serial;
  payload.is_assigned = Boolean(payload.is_assigned);

  if (table === 'dispensers') {
    payload.model = payload.model || 'Satint';
    const allowedStatuses = ['Mới 100%', 'Đang chạy tốt', 'Cần bảo trì', 'Hỏng đầu phun', 'Hỏng nặng'];
    if (!allowedStatuses.includes(payload.status)) payload.status = 'Đang chạy tốt';
    return;
  }

  if (table === 'mixers') {
    payload.model = payload.model || 'Satint ST-50';
    const allowedTypes = ['Lắc xoay khép kín', 'Lắc rung đứng', 'Lắc rung ngang', 'Lắc mâm xoay'];
    if (!allowedTypes.includes(payload.type)) payload.type = 'Lắc xoay khép kín';
    const allowedStatuses = ['Mới 100%', 'Đang chạy tốt', 'Cần bảo trì', 'Hỏng motor', 'Hỏng nặng', 'Hỏng đầu phun'];
    if (!allowedStatuses.includes(payload.status)) payload.status = 'Đang chạy tốt';
    return;
  }

  if (table === 'computers') {
    payload.type = payload.type === 'Case' ? 'Case' : 'AIO';
    payload.os = payload.os || 'Windows 10 LTSC';
    payload.specs = payload.specs || '';
    const allowedNetworks = ['Có mạng LAN', 'Có mạng Wifi', 'Không có mạng'];
    if (!allowedNetworks.includes(payload.network)) payload.network = 'Có mạng LAN';
    if (!payload.status) payload.status = 'Đang chạy tốt';
    return;
  }

  if (table === 'printers') {
    payload.model = payload.model || 'QL700';
    const allowedConnections = ['USB', 'LAN', 'Bluetooth', 'Wifi'];
    if (!allowedConnections.includes(payload.connection)) payload.connection = 'USB';
    const allowedStatuses = ['Mới 100%', 'Đang chạy tốt', 'Cần bảo trì', 'Hỏng đầu in', 'Hỏng đầu phun', 'Hỏng nặng'];
    if (!allowedStatuses.includes(payload.status)) payload.status = 'Đang chạy tốt';
  }
}
