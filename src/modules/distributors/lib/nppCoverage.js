export function assignedNppSets(npp, sets) {
  return sets.filter(set => String(set.nppId || '') === String(npp.id) && !['DA_THU_HOI', 'TRONG_KHO', 'DA_BAN'].includes(set.status));
}
export function nppCoverage(npps, sets, auditLogs = []) {
  const assignedNppIds = new Set();
  const recalledIds = new Set(auditLogs.filter(log => log.type?.toUpperCase().startsWith('THU HỒI') && log.nppId).map(log => String(log.nppId)));
  for (const set of sets) {
    if (!['DA_THU_HOI', 'TRONG_KHO', 'DA_BAN'].includes(set.status) && set.nppId != null) {
      assignedNppIds.add(String(set.nppId));
    }
    const previousPoint = set.withdrawnPointId || (set.status === 'DA_THU_HOI' ? set.nppId : null);
    if (previousPoint) recalledIds.add(String(previousPoint));
  }
  const assigned = npps.filter(npp => assignedNppIds.has(String(npp.id)));
  const withdrawn = npps.filter(npp => !assignedNppIds.has(String(npp.id)) && recalledIds.has(String(npp.id)));
  const unassigned = npps.filter(npp => !assignedNppIds.has(String(npp.id)) && !recalledIds.has(String(npp.id)));
  return { assigned, unassigned, withdrawn };
}
