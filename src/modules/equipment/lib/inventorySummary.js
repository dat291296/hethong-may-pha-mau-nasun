import { nextEquipmentCode } from './equipmentCodes.js';
import { canInstallFromWarehouse } from './machineLifecycle.js';

const categories = { dispensers: 'dispenser', mixers: 'mixer', computers: 'computer', printers: 'printer' };

export function summarizeInventory({ systemSets = [], ...devices }) {
  const stock = {};
  const loose = {};
  for (const [table, category] of Object.entries(categories)) {
    const referenced = new Set(systemSets.map(set => set[`${category}Id`]).filter(Boolean));
    stock[table] = (devices[table] || []).filter(device => !device.isAssigned && !device.setCode && !referenced.has(device.id));
  }
  const completeFromLooseDevices = Math.min(...Object.values(stock).map(rows => rows.length));
  const stockSets = systemSets.filter(set => set.status === 'TRONG_KHO');
  for (const table of Object.keys(categories)) loose[table] = stock[table].slice(completeFromLooseDevices);
  return { stock, stockSets, loose, completeFromLooseDevices,
    totalReadySets: stockSets.filter(canInstallFromWarehouse).length + completeFromLooseDevices,
    totalSets: systemSets.length + completeFromLooseDevices };
}

export const nextWarehouseId = nextEquipmentCode;

export function inventoryLinkIssues({ systemSets = [], ...devices }) {
  const issues = [];
  const parents = new Map(systemSets.map(set => [set.setCode, set]));
  for (const [table, category] of Object.entries(categories)) {
    const rows = devices[table] || [];
    const deviceIds = new Set(rows.map(device => device.id));
    const references = new Map();
    for (const set of systemSets) {
      const id = set[`${category}Id`];
      if (!references.has(id)) references.set(id, []);
      references.get(id).push(set);
    }
    for (const device of rows) {
      const owners = references.get(device.id) || [];
      if (owners.length && (!device.isAssigned || owners.some(set => set.setCode !== device.setCode))) {
        issues.push(`${device.id}: bộ máy ${owners.map(set => set.setCode).join(', ')} tham chiếu nhưng trạng thái hoặc mã bộ trên thiết bị chưa khớp.`);
      }
      if (device.setCode) {
        const parent = parents.get(device.setCode);
        if (!parent || parent[`${category}Id`] !== device.id) {
          issues.push(`${device.id}: khai báo thuộc bộ ${device.setCode}, bộ máy đang liên kết ${parent?.[`${category}Id`] || 'chưa có thiết bị tương ứng'}.`);
        }
      }
    }
    for (const set of systemSets) {
      const id = set[`${category}Id`];
      if (id && !deviceIds.has(id)) issues.push(`${set.setCode}: không tìm thấy thiết bị ${id} trong dữ liệu đã tải.`);
    }
  }
  return issues;
}
