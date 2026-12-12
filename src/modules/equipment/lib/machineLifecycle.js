import { isSoldMachine } from './assetOwnership.js';
import { INSTALLED_SET_STATUSES } from './assemblyGuard.js';
import { normalizeRegion } from '../../../shared/workspace/regions.js';

export const WAREHOUSE_REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];

export function warehouseLabel(region) {
  const normalized = normalizeRegion(region);
  return normalized ? `Kho miền ${normalized.slice(5)}` : 'Kho chưa rõ miền';
}

export function withdrawalWarehouseOptions(user, sourceRegion) {
  return user?.role === 'admin' ? WAREHOUSE_REGIONS : WAREHOUSE_REGIONS.filter(region => region === normalizeRegion(sourceRegion));
}

export const OPERATING_LABELS = {
  RUNNING: 'Hoạt động bình thường',
  DEGRADED: 'Hoạt động có sự cố',
  STOPPED: 'Tạm ngừng do hỏng',
  EXTERNAL_REPAIR: 'Đang sửa ngoài điểm',
};

export const WAREHOUSE_LABELS = {
  WAITING_RECEIPT: 'Chờ bảo dưỡng · Chưa nhận thực tế',
  WAITING_SERVICE: 'Chờ bảo dưỡng · Đã nhận thực tế',
  SERVICING: 'Đang bảo dưỡng',
  READY: 'Sẵn sàng lắp',
  REJECTED: 'Chưa đạt kiểm tra',
};

export const hasInstalledPoint = set => Boolean(set.nppId && INSTALLED_SET_STATUSES.includes(set.status));

export function machineLocation(set, point, { showRegion = true } = {}) {
  if (set.operatingState === 'EXTERNAL_REPAIR') return 'Đang sửa ngoài điểm';
  if (set.status === 'TRONG_KHO' || (set.status === 'DA_THU_HOI' && set.warehouseState)) {
    return warehouseLabel(set.region);
  }
  if (set.status === 'DA_THU_HOI') return 'Chưa xác nhận kho nhận';
  const region = normalizeRegion(point?.region || set.region);
  const name = point?.name || set.nppName || 'Chưa xác nhận điểm lắp';
  return showRegion && region ? `${name} · ${region}` : name;
}

export function machineWarehouseRegion(set) {
  if (set.operatingState === 'EXTERNAL_REPAIR') return '';
  if (set.status === 'TRONG_KHO' || (set.status === 'DA_THU_HOI' && set.warehouseState)) {
    return normalizeRegion(set.region) || 'UNASSIGNED';
  }
  return set.status === 'DA_THU_HOI' ? 'UNASSIGNED' : '';
}

export function deviceWarehouseRegion(device, set) {
  if (set) return machineWarehouseRegion(set);
  if (device.isAssigned || device.setCode) return '';
  return normalizeRegion(device.region) || 'UNASSIGNED';
}

export function deviceLocation(device, set, point, options) {
  if (set) return machineLocation(set, point, options);
  if (device.isAssigned || device.setCode) return 'Chưa xác nhận vị trí';
  return warehouseLabel(device.region);
}

export const canInstallFromWarehouse = set => Boolean(set && set.status === 'TRONG_KHO'
  && !set.nppId && set.ownership !== 'CUSTOMER'
  && (!set.warehouseState || (set.warehouseState === 'READY'
    && ['dispenserId', 'mixerId', 'computerId', 'printerId'].every(key => Boolean(set[key])))));

export function downtimeLabel(set, now = Date.now()) {
  const start = Date.parse(set.stoppedAt);
  if (!Number.isFinite(start)) return 'Chưa xác định';
  const end = set.restoredAt ? Date.parse(set.restoredAt) : now;
  const minutes = Math.max(0, Math.floor((end - start) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [days && `${days} ngày`, hours && `${hours} giờ`, `${minutes % 60} phút`].filter(Boolean).join(' ');
}

export function operatingState(set) {
  return set.operatingState || 'UNKNOWN';
}

export function summarizeInstalledFleet(sets, points, parentId = '') {
  const byId = new Map(points.map(point => [point.id, point]));
  const counts = { NPP: 0, C2: 0, RUNNING: 0, DEGRADED: 0, STOPPED: 0, EXTERNAL_REPAIR: 0, UNKNOWN: 0 };
  const regions = new Map(['Miền Bắc', 'Miền Trung', 'Miền Nam'].map(name => [name, { name, count: 0, installed: 0 }]));
  const models = new Map();
  const installedByType = { NPP: 0, C2: 0 };
  const pointIds = new Set();
  const installed = sets.filter(set => {
    const point = byId.get(set.nppId);
    return !isSoldMachine(set) && hasInstalledPoint(set) && point && point.pointType !== 'DEALER'
      && (!parentId || point.id === parentId || point.parentNppId === parentId);
  });
  for (const set of installed) {
    if (!pointIds.has(set.nppId)) counts[byId.get(set.nppId)?.pointType === 'C2' ? 'C2' : 'NPP']++;
    installedByType[byId.get(set.nppId)?.pointType === 'C2' ? 'C2' : 'NPP']++;
    pointIds.add(set.nppId);
    counts[operatingState(set)]++;
    const region = regions.get(byId.get(set.nppId)?.region || set.region);
    if (region) { region.count++; region.installed++; }
    const model = set.dispenserModel || 'Khác';
    models.set(model, (models.get(model) || 0) + 1);
  }
  return {
    ...counts, installed, installedByType, active: counts.RUNNING + counts.DEGRADED,
    regionalCounts: [...regions.values()],
    modelChartData: Array.from(models, ([name, value]) => ({ name, value })),
  };
}
