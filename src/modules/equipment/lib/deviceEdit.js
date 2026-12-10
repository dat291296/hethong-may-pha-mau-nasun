import { WAREHOUSE_REGIONS } from './machineLifecycle.js';
import { normalizeOptionalSerial } from './deviceSerial.js';
import { requireCompleteWrite } from '../../../shared/data-access/guardedWrite.js';

export function requireUniqueDeviceSerial(serial, originalId, devices, sets, npps = []) {
  const normalized = value => String(value || '').trim().toLocaleUpperCase('en');
  const conflicts = devices.filter(device => device.id !== originalId && normalized(device.serial) === normalized(serial));
  if (!normalized(serial) || !conflicts.length) return;
  const details = conflicts.map(device => {
    const machine = sets.find(set => set.setCode === device.setCode);
    const npp = npps.find(item => item.id === machine?.nppId);
    const owner = npp?.name || machine?.nppName || (device.setCode ? `Bộ máy ${device.setCode}` : 'Trong kho');
    return `Thiết bị ${device.id} · ${device.model || device.type || 'Chưa có model'} · Serial: ${device.serial}\nNPP: ${owner}${device.setCode ? ` · Bộ máy: ${device.setCode}` : ''}`;
  }).join('\n\n');
  throw Object.assign(new Error(`Serial đã được sử dụng:\n\n${details}\n\nHãy nhập đúng serial của thiết bị đang sửa. Nội dung chưa được lưu.`), { code: 'DEVICE_SERIAL_CONFLICT' });
}

export function findAssignedDevice(category, devices, machine) {
  if (!machine) return null;
  const id = machine[`${category}Id`];
  const matches = devices.filter(device => id ? device.id === id : device.setCode === machine.setCode);
  return matches.length === 1 ? matches[0] : null;
}

export function prepareDeviceEdit(category, form, original) {
  if (!original?.id) throw new Error('Không tìm thấy mã thiết bị gốc.');
  const inputSerial = form.serial?.trim();
  const serial = inputSerial && inputSerial === original.serial?.trim() ? original.serial
    : category === 'computer' ? (inputSerial || original.serial) : inputSerial;

  const isAssigned = Boolean(form.isAssigned && form.setCode);
  return { ...form, id: original.id, sourceId: original.id, expectedRevision: original.updatedAt, originalSerial: original.serial, serial: category === 'computer' ? serial || null : normalizeOptionalSerial(serial),
    isAssigned, setCode: isAssigned ? form.setCode : null };
}

export function canSetDeviceWarehouse(user, device, category, sets) {
  return user?.role === 'admin' && !device.isAssigned && !device.setCode
    && !sets.some(set => set[category + 'Id'] === device.id);
}

export function deviceWarehouseChange(form, original) {
  const region = form.region;
  if (!region || region === original.region || form.isAssigned || form.setCode) return undefined;
  if (!WAREHOUSE_REGIONS.includes(region)) throw new Error('Chọn kho miền Bắc, Trung hoặc Nam.');
  return region;
}

export async function saveDeviceEdit(runQuery, table, id, updates, revision, managementCode, warehouseRegion) {
  if (!revision || !Number.isFinite(Date.parse(revision))) {
    throw Object.assign(new Error('Tải lại thiết bị để lấy phiên bản mới trước khi lưu.'), { code: 'REVISION_REQUIRED' });
  }
  const result = await runQuery(client => client.rpc(warehouseRegion ? 'edit_loose_device_warehouse' : managementCode ? 'edit_device_management_code' : 'edit_device_atomic', {
    p_table: table, p_id: id, p_updates: updates, p_expected_updated_at: revision,
    ...(managementCode ? { p_management_code: managementCode } : {}),
    ...(warehouseRegion ? { p_warehouse_region: warehouseRegion } : {}),
  }));
  if (['PGRST202', '42883'].includes(result.error?.code)) {
    throw Object.assign(new Error('Database chưa có migration sửa thiết bị an toàn. Nội dung chưa được lưu.'), { code: 'SCHEMA_MIGRATION_REQUIRED' });
  }
  if (result.error?.code === '23505' && /serial_key/.test(result.error.message || '')) {
    throw Object.assign(new Error('Số serial này đã được sử dụng cho thiết bị khác. Hãy giữ serial gốc hoặc nhập đúng serial của máy. Nội dung chưa được lưu.'), { code: 'DEVICE_SERIAL_CONFLICT' });
  }
  const acknowledgement = requireCompleteWrite(result);
  const row = acknowledgement.data?.[0];
  if (warehouseRegion && (acknowledgement.data?.length !== 1 || row?.id !== id || row.warehouse_region !== warehouseRegion || !row.updated_at)) {
    throw new Error('Máy chủ chưa xác nhận đúng vị trí kho. Tải lại thiết bị trước khi lưu lại.');
  }
  return acknowledgement;
}
