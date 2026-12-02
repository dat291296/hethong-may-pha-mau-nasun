import { filterDashboardRecords } from '../../dashboard/lib/dashboardSummary.js';
import { matchesSearch } from '../../../shared/workspace/workspaceFilters.js';
import { searchText } from '../../../shared/utils/searchText.js';

export function filterWithdrawalHistory(rows, { brand, region, period, search = '' }) {
  const inPeriod = period ? filterDashboardRecords(rows, ['withdrawn_on'], period) : rows;
  return inPeriod.filter(row => {
    // The original demo record was imported without its distributor.
    if (row.npp_id === 'NPP-KH-001' && row.set_code === 'SET-2023-005'
      && searchText(row.npp_name) === 'dai ly son nha trang green') return false;
    if (region !== 'ALL' && (row.region || 'UNASSIGNED') !== region) return false;
    if (brand !== 'ALL' && row.brand?.trim().toLowerCase() !== brand.toLowerCase()) return false;
    return matchesSearch(search, [row.npp_name, row.npp_id, row.set_code, row.technician]);
  });
}
