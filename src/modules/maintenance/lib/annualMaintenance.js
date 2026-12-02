import { REGIONS } from '../../../shared/workspace/workspaceFilters.js';
import { normalizeRegion } from '../../../shared/workspace/regions.js';
import { normalizeCalendarDate } from '../../../shared/utils/dateUtils.js';

export function countMaintenanceNpps(sets) {
  return new Set(sets.map(set => set.nppId).filter(Boolean)).size;
}

function compareMaintenanceDue(a, b) {
  const aTime = Date.parse(a.nextMaintenanceDue) || 0;
  const bTime = Date.parse(b.nextMaintenanceDue) || 0;
  return aTime - bTime || String(a.setCode).localeCompare(String(b.setCode), 'vi', { numeric: true });
}

export function annualMaintenancePlan(systemSets, year) {
  return REGIONS.map(region => {
    const sets = systemSets.filter(set => set.nppId && set.nppName
      && ['DA_LAP_DAT', 'BAO_THUONG_BAO_TRI'].includes(set.status) && normalizeRegion(set.region) === region);
    const maintained = [];
    const pending = [];
    for (const set of sets) {
      let maintenanceDate;
      try { maintenanceDate = normalizeCalendarDate(set.lastMaintenanceDate || set.last_maintenance_date); }
      catch { maintenanceDate = null; }
      const group = maintenanceDate?.startsWith(year + '-') ? maintained : pending;
      group.push(set);
    }
    return {
      region,
      total: sets.length,
      maintained,
      pending: pending.sort(compareMaintenanceDue),
      progress: sets.length ? Math.round(maintained.length / sets.length * 100) : 0,
    };
  });
}
