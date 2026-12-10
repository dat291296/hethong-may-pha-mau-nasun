import { OPERATING_LABELS, WAREHOUSE_LABELS, warehouseLabel } from './machineLifecycle.js';

const time = value => Date.parse(value) || 0;
function uniqueSorted(items) {
  return [...new Map(items.map(item => [item.key, item])).values()]
    .sort((a, b) => time(b.at) - time(a.at) || a.key.localeCompare(b.key));
}

function pointLabel(id, points, snapshot) {
  if (!id || id === '—') return snapshot || 'Điểm chưa xác định';
  return points.find(point => point.id === id)?.name || snapshot || `Điểm ${id} (không có trong danh mục được tải)`;
}

function auditDetail(row) {
  if (row.type !== 'VẬN HÀNH BỘ MÁY') return row.notes || row.reason || 'Chưa có mô tả';
  try {
    const info = JSON.parse(row.notes);
    if (!info || typeof info !== 'object') return row.notes || 'Chưa có mô tả';
    return [OPERATING_LABELS[info.operating_state], WAREHOUSE_LABELS[info.warehouse_state],
      info.warehouse_state && warehouseLabel(info.region), row.reason].filter(Boolean).join(' · ') || 'Cập nhật vận hành';
  } catch { return row.notes || row.reason || 'Chưa có mô tả'; }
}

export function machineLifecycleEvents(machine, auditLogs = [], replacements = [], points = []) {
  if (!machine?.setCode) return [];
  const events = replacements.filter(event => event.set_code === machine.setCode && event.operation_id);
  const operationIds = new Set(events.map(event => `AUDIT-${event.operation_id}`));
  return uniqueSorted([
    ...auditLogs.filter(row => row.setCode === machine.setCode && row.id && !operationIds.has(row.id)).map(row => ({
      key: `audit:${row.id}`, at: row.timestamp, title: row.type || 'Nhật ký bộ máy',
      detail: auditDetail(row), point: pointLabel(row.nppId, points, row.nppName),
      actor: row.technician, evidence: row.id,
    })),
    ...events.map(event => ({ key: `replacement:${event.operation_id}`, at: event.changed_at,
      title: event.action === 'relink' ? 'Đối chiếu liên kết thiết bị' : 'Thay / lắp thiết bị',
      detail: `${event.category}: ${event.old_device_id || 'Chưa gán'} → ${event.new_device_id || 'Chưa xác định'}. ${event.reason || ''}`,
      point: pointLabel(event.npp_id, points), evidence: event.operation_id,
    })),
  ]);
}

// Replacement receipts prove a device was linked at that event, not its entire stay.
// Never infer the device's earlier home from its current set or a matching serial.
export function deviceProvenanceEvents(category, device, replacements = [], points = []) {
  if (!device?.id) return [];
  return uniqueSorted(replacements.filter(event => event.operation_id && event.category === category
    && (event.old_device_id === device.id || event.new_device_id === device.id)).map(event => ({
    key: `replacement:${event.operation_id}`, at: event.changed_at,
    title: event.action === 'relink' ? 'Đối chiếu liên kết' : event.new_device_id === device.id ? 'Lắp vào bộ máy' : 'Tháo khỏi bộ máy',
    detail: `${event.set_code || 'Bộ chưa xác định'} · ${event.reason || 'Chưa ghi nhận lý do'}`,
    point: pointLabel(event.npp_id, points), evidence: event.operation_id,
  })));
}
