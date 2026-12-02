import assert from 'node:assert/strict';
import test from 'node:test';
import { annualMaintenancePlan, countMaintenanceNpps } from '../src/modules/maintenance/lib/annualMaintenance.js';

test('annual maintenance counts each assigned distributor once when at least one machine is pending', () => {
  const first = { setCode: 'SET-1', nppId: 'SYN-A', nppName: 'NPP A', status: 'DA_LAP_DAT', region: 'Miền Bắc' };
  const rows = [
    first,
    { ...first, setCode: 'SET-2', status: 'BAO_THUONG_BAO_TRI', lastMaintenanceDate: '2025-12-31' },
    { ...first, setCode: 'SET-3', lastMaintenanceDate: '01/01/2026' },
    { ...first, setCode: 'SET-4', nppId: 'SYN-B', region: 'Miền Nam' },
    { ...first, setCode: 'SET-5', nppId: 'SYN-C', status: 'DA_THU_HOI' },
    { ...first, setCode: 'SET-6', nppId: null, nppName: 'Kho miền' },
  ];
  const plan = annualMaintenancePlan(rows, 2026);
  assert.deepEqual(plan[0].pending.map(set => set.setCode), ['SET-1', 'SET-2']);
  assert.deepEqual(plan[0].maintained.map(set => set.setCode), ['SET-3']);
  assert.equal(countMaintenanceNpps(plan[0].pending), 1);
  assert.equal(countMaintenanceNpps(plan.flatMap(region => region.pending)), 2);
  assert.deepEqual(annualMaintenancePlan(rows, 2025)[0].maintained.map(set => set.setCode), ['SET-2']);
});
