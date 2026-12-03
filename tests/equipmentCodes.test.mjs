import test from 'node:test';
import assert from 'node:assert/strict';
import { findEquipmentForImport, nextEquipmentCode, normalizeEquipmentCode, requireAvailableEquipmentCode } from '../src/modules/equipment/lib/equipmentCodes.js';
import { resolveMachineCode } from '../src/modules/equipment/lib/machineWorkspace.js';
import { saveDeviceEdit } from '../src/modules/equipment/lib/deviceEdit.js';

test('machine sets reuse the first free number across years and recognize legacy codes', () => {
  const rows = [{ setCode: 'SET-2023-001' }, { setCode: 'SET-2025-003' }, { setCode: 'SET-007' }];
  assert.match(nextEquipmentCode('set', rows), /^SET-\d{4}-002$/);
  assert.match(nextEquipmentCode('set', [{ ...rows[0], managementCode: 'SET-2023-006' }, ...rows.slice(1)]), /-001$/);
});

test('code edits validate the sequence and keep stable keys distinct from reusable codes', () => {
  const original = { setCode: 'SET-2023-001', managementCode: 'SET-2023-005' };
  const reused = { setCode: 'SET-ID-new', managementCode: 'SET-2023-001' };
  assert.equal(normalizeEquipmentCode('set', '6', original.managementCode), 'SET-2023-006');
  assert.equal(normalizeEquipmentCode('mixer', 'MIX-2', 'MIX-001'), 'MIXE-002');
  for (const code of ['', '000', '1000', 'PC-002']) {
    assert.throws(() => normalizeEquipmentCode('dispenser', code, 'DISP-001'), { code: 'PZ001' });
  }
  assert.throws(() => requireAvailableEquipmentCode('set', 'SET-2025-001', [original, reused], original), { code: 'PZ002' });
  assert.equal(resolveMachineCode([original, reused], 'SET-2023-001'), reused);
  assert.equal(findEquipmentForImport([original], 'SET-2023-005', 'setCode'), original);
  assert.throws(() => findEquipmentForImport([original, reused], 'SET-2023-001', 'setCode'), /đối chiếu/);
});

test('device code edits pass the stable key and the version to the transactional editor', async () => {
  const revision = '2026-12-03T05:00:00Z';
  await saveDeviceEdit(run => run({ rpc: (name, args) => {
    assert.equal(name, 'edit_device_management_code');
    assert.deepEqual(args, { p_table: 'computers', p_id: 'PC-001', p_updates: { os: 'Windows 11' },
      p_expected_updated_at: revision, p_management_code: 'COMP-002' });
    return { data: [{ id: 'PC-001' }], error: null };
  } }), 'computers', 'PC-001', { os: 'Windows 11' }, revision, 'COMP-002');
});
