import { getSystemSetMissingFields } from '../../equipment/utils/systemSetValidation.js';
import { missingMachineFields } from '../../fieldwork/lib/teamWorkspace.js';
import { managedInventory, indexEquipmentPositions, equipmentSlots } from '../../equipment/lib/assetOwnership.js';
import { dashboardRecordDate } from './dashboardSummary.js';
import { calendarDaysUntil } from '../../../shared/utils/dateUtils.js';

export const positionLabels = { INSTALLED:'Tại điểm', STOCK:'Trong kho', EXTERNAL_REPAIR:'Sửa ngoài điểm', PENDING_RECEIPT:'Chờ nhận', UNKNOWN:'Chưa rõ vị trí' };

export function stockOverview(data) {
  const inventory = managedInventory(data);
  const positions = indexEquipmentPositions(data);
  return Object.keys(equipmentSlots).map(category => {
    const groups = Object.fromEntries(Object.keys(positionLabels).map(key => [key, []]));
    for (const item of inventory[category]) groups[positions.position(category, item)].push(item);
    return { category, groups };
  });
}

export function maintenanceBuckets(machines, today) {
  const groups = { late: [], soon: [] };
  for (const machine of machines) {
    const days = calendarDaysUntil(machine.nextMaintenanceDue, today);
    if (days === null) continue;
    if (days < 0) groups.late.push(machine);
    else if (days <= 30) groups.soon.push(machine);
  }
  return groups;
}

export function monthlyTrend(tickets, end) {
  const [year, month] = end.split('-').map(Number);
  const months = new Map();
  for (let i = 11; i >= 0; i--) {
    const id = new Date(Date.UTC(year, month - 1 - i, 1)).toISOString().slice(0,7);
    months.set(id, { id, name:id.slice(5) + '/' + id.slice(2,4), total:0, repairs:0, exchanges:0, tickets:[] });
  }
  for (const ticket of tickets) {
    const date = dashboardRecordDate(ticket.date);
    const row = months.get(date?.slice(0,7));
    if (!row || date > end) continue;
    row.total++;
    row[ticket.actionDirection === 'Xuất đổi' ? 'exchanges' : 'repairs']++;
    row.tickets.push(ticket);
  }
  return [...months.values()];
}

export function installationDate(machine) {
  return dashboardRecordDate(machine.installDate || machine.installedDate || machine.install_date || machine.installed_date);
}

export function missingOverviewFields(machine) {
  const installDate = installationDate(machine);
  const fields = new Set([...getSystemSetMissingFields({...machine,installDate}), ...missingMachineFields(machine)]);
  if (!installDate) fields.add('Ngày lắp đặt');
  return [...fields];
}
