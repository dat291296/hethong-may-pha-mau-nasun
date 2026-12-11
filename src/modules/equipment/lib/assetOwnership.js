import { normalizeRegion } from '../../../shared/workspace/regions.js';

export const isSoldMachine = machine => machine?.ownership === 'CUSTOMER' || machine?.status === 'DA_BAN';

export const equipmentSlots = {
  dispensers: 'dispenserId', mixers: 'mixerId', computers: 'computerId', printers: 'printerId',
};

export function managedInventory(data) {
  const sold = data.systemSets.filter(isSoldMachine);
  const soldCodes = new Set(sold.map(set => set.setCode).filter(Boolean));
  const result = { systemSets: data.systemSets.filter(set => !isSoldMachine(set)) };
  for (const [category, slot] of Object.entries(equipmentSlots)) {
    const soldIds = new Set(sold.map(set => set[slot]).filter(Boolean));
    result[category] = data[category].filter(item => !soldCodes.has(item.setCode) && !soldIds.has(item.id));
  }
  return result;
}

export function machinePosition(machine, points) {
  if (machine.warehouseState === 'WAITING_RECEIPT') return 'PENDING_RECEIPT';
  if (machine.operatingState === 'EXTERNAL_REPAIR') return 'EXTERNAL_REPAIR';
  if (machine.status === 'TRONG_KHO') return normalizeRegion(machine.region) ? 'STOCK' : 'UNKNOWN';
  return machine.nppId && points.has(machine.nppId) ? 'INSTALLED' : 'UNKNOWN';
}

export function indexEquipmentPositions(data) {
  const points = new Map(data.npps.map(point => [point.id, point]));
  const setsByCode = new Map(data.systemSets.filter(set => set.setCode).map(set => [set.setCode, set]));
  const slots = Object.fromEntries(Object.entries(equipmentSlots).map(([category, slot]) => [
    category, new Map(data.systemSets.filter(set => set[slot]).map(set => [set[slot], set])),
  ]));
  const owner = (category, item) => slots[category]?.get(item.id) || setsByCode.get(item.setCode);
  return {
    searchContext(category, item) {
      const set = owner(category, item);
      const point = points.get(set?.nppId);
      return [set?.setCode, set?.managementCode, point?.name, point?.code, set?.nppName];
    },
    region(category, item) {
      const set = category === 'comboSets' ? item : owner(category, item);
      return normalizeRegion(points.get(set?.nppId)?.region || set?.region || item.region) || 'UNASSIGNED';
    },
    position(category, item) {
      const set = category === 'comboSets' ? item : owner(category, item);
      if (set) return machinePosition(set, points);
      return item.isAssigned || item.setCode || !normalizeRegion(item.region) ? 'UNKNOWN' : 'STOCK';
    },
  };
}
