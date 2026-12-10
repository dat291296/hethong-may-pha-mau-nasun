import { normalizeRegion } from './regions.js';

export const WORKSPACE_REGIONS = ['Miền Bắc', 'Miền Trung', 'Miền Nam'];
export function defaultWorkspaceRegion(user) {
  return user?.role === 'technician' ? normalizeRegion(user.managedRegion) || 'NO_REGION' : 'ALL';
}

export function selectedWorkspaceRegion(user, selection) {
  if (user?.role === 'technician') return defaultWorkspaceRegion(user);
  return ['ALL', 'UNASSIGNED', ...WORKSPACE_REGIONS].includes(selection) ? selection : 'ALL';
}

export function resolveWorkspaceRegion(item, npps = [], systemSets = []) {
  const machine = systemSets.find(set => (item.setCode && set.setCode === item.setCode) || ['dispenserId', 'mixerId', 'computerId', 'printerId'].some(key => item.id && set[key] === item.id));
  const distributor = npps.find(npp => npp.id === (item.nppId || machine?.nppId));
  // The distributor owns the current region after a move between regions.
  return normalizeRegion(distributor?.region || machine?.region || item.region) || 'UNASSIGNED';
}

export function scopeWorkspace(data, region) {
  if (region === 'ALL') return data;
  if (region === 'NO_REGION') return Object.fromEntries(Object.keys(data).map(key => [key, []]));
  const { npps = [], systemSets = [] } = data;
  const distributors = new Map(npps.map(item => [item.id, item]));
  const machines = new Map(systemSets.map(item => [item.setCode, item]));
  const slotByTable = { dispensers: 'dispenserId', mixers: 'mixerId', computers: 'computerId', printers: 'printerId' };
  const devices = new Map(Object.values(slotByTable).map(slot => [slot, new Map()]));
  for (const machine of systemSets) {
    for (const [slot, index] of devices) {
      if (machine[slot]) index.set(machine[slot], machine);
    }
  }
  const matches = (item, table) => {
    const machine = machines.get(item.setCode) || devices.get(slotByTable[table])?.get(item.id);
    const distributor = distributors.get(item.nppId || machine?.nppId);
    return (normalizeRegion(distributor?.region || machine?.region || item.region) || 'UNASSIGNED') === region;
  };
  return Object.fromEntries(Object.entries(data).map(([key, rows]) => [key, rows.filter(item => matches(item, key))]));
}

export function scopeBrand(data, brand) {
  if (brand === 'ALL') return data;
  const npps = data.npps.filter(row => (row.brand || 'Nasun').trim().toLowerCase() === brand.toLowerCase());
  const owners = new Set(npps.map(row => row.id));
  const systemSets = data.systemSets.filter(row => owners.has(row.nppId) || (!row.nppId && owners.has(row.withdrawnPointId)));
  const codes = new Set(systemSets.map(row => row.setCode).filter(Boolean));
  const scoped = { npps, systemSets };
  for (const category of ['dispenser', 'mixer', 'computer', 'printer']) {
    const ids = new Set(systemSets.map(row => row[category + 'Id']).filter(Boolean));
    scoped[category + 's'] = data[category + 's'].filter(row => row.setCode ? codes.has(row.setCode) : ids.has(row.id));
  }
  for (const key of ['repairTickets', 'auditLogs', 'tintingLogs', 'replacementEvents']) {
    scoped[key] = (data[key] || []).filter(row => {
      const owner = row.nppId || row.npp_id;
      return owner && owner !== '—' ? owners.has(owner) : codes.has(row.setCode || row.set_code);
    });
  }
  return scoped;
}
