export const INSTALLED_SET_STATUSES = Object.freeze(['DA_LAP_DAT', 'BAO_THUONG_BAO_TRI']);

export function assignedSetsForNpp(sets, nppId, exceptSetCode) {
  if (!nppId) return [];
  return sets.filter(item => (item.nppId || item.npp_id) === nppId
    && INSTALLED_SET_STATUSES.includes(item.status)
    && (!exceptSetCode || (item.setCode || item.set_code) !== exceptSetCode));
}
