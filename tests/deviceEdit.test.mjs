import test from 'node:test';
import assert from 'node:assert/strict';
import { canSetDeviceWarehouse, deviceWarehouseChange, prepareDeviceEdit, saveDeviceEdit, findAssignedDevice, requireUniqueDeviceSerial } from '../src/modules/equipment/lib/deviceEdit.js';
import { verifyDeviceEdit } from '../scripts/verify-device-edit.mjs';

test('serial conflicts identify the other device and its distributor without rejecting the original device', () => {
  const devices = [{ id: 'MIX-001', serial: 'SAME', model: 'KMC', setCode: 'SET-1' }];
  const sets = [{ setCode: 'SET-1', nppId: 'NPP-1' }];
  const npps = [{ id: 'NPP-1', name: 'Synthetic distributor' }];
  assert.doesNotThrow(() => requireUniqueDeviceSerial('SAME', 'MIX-001', devices, sets, npps));
  assert.throws(() => requireUniqueDeviceSerial(' same ', 'MIX-002', devices, sets, npps), error =>
    error.code === 'DEVICE_SERIAL_CONFLICT' && error.message.includes('MIX-001') && error.message.includes('Synthetic distributor') && error.message.includes('KMC'));
  assert.throws(() => requireUniqueDeviceSerial('SAME', 'MIX-002', [{ ...devices[0], setCode: null }], [], []), /Trong kho/);
});

test('serial constraint races remain a rejected write with a readable conflict message', async () => {
  await assert.rejects(saveDeviceEdit(async () => ({ error: { code: '23505', message: 'duplicate key value violates unique constraint "mixers_serial_key"' } }), 'mixers', 'MIX-1', { serial: 'SAME' }, '2026-10-14T00:00:00Z'), { code: 'DEVICE_SERIAL_CONFLICT' });
});

test('all device categories preserve identity and explicit assignments', () => {
  for (const category of ['computer', 'dispenser', 'mixer', 'printer']) {
    const result = prepareDeviceEdit(category, { id: 'changed', serial: ' SERIAL ', isAssigned: true, setCode: 'SET-A' }, { id: 'original', serial: 'OLD' });
    assert.equal(result.id, 'original');
    assert.equal(result.sourceId, 'original');
    assert.equal(result.serial, 'SERIAL');
    assert.equal(result.setCode, 'SET-A');
    assert.equal(prepareDeviceEdit(category, { serial: 'SERIAL', isAssigned: false, setCode: 'SET-A' }, { id: 'original' }).setCode, null);
  }
  assert.equal(prepareDeviceEdit('computer', { isAssigned: false }, { id: 'PC', serial: 'PC-OLD' }).serial, 'PC-OLD');
  assert.equal(prepareDeviceEdit('printer', { serial: ' ' }, { id: 'PR' }).serial, null);
});

test('atomic edit sends the original revision and never falls back to partial writes', async () => {
  const revision = '2026-10-08T00:00:00Z';
  let calls = 0;
  const run = result => query => query({ rpc: (name, params) => {
    calls++;
    assert.equal(name, 'edit_device_atomic');
    assert.equal(params.p_expected_updated_at, revision);
    assert.equal(params.p_id, 'PC');
    return result;
  } });
  await saveDeviceEdit(run({ data: [{ id: 'PC' }], error: null }), 'computers', 'PC', { os: 'Windows 11' }, revision);
  for (const code of ['42501', '23505', 'PT409', 'QUERY_TIMEOUT']) {
    await assert.rejects(saveDeviceEdit(run({ error: { code } }), 'computers', 'PC', {}, revision), { code });
  }
  await assert.rejects(saveDeviceEdit(run({ error: { code: 'PGRST202' } }), 'computers', 'PC', {}, revision), { code: 'SCHEMA_MIGRATION_REQUIRED' });
  await assert.rejects(saveDeviceEdit(run({ data: [], error: null }), 'computers', 'PC', {}, revision), { code: 'WRITE_CONFLICT' });
  assert.equal(calls, 7);
  await assert.rejects(saveDeviceEdit(() => assert.fail('must not send a stale draft'), 'computers', 'PC', {}, null), { code: 'REVISION_REQUIRED' });
});

test('form revision is captured when opened rather than replaced by refreshed state', () => {
  const opened = { id: 'PC', serial: 'SERIAL', updatedAt: '2026-10-08T00:00:00Z' };
  const result = prepareDeviceEdit('computer', { expectedRevision: '2026-10-08T01:00:00Z' }, opened);
  assert.equal(result.expectedRevision, opened.updatedAt);
});

test('machine profile resolves the edited device by immutable id and rejects ambiguous legacy links', () => {
  const devices = [{ id: 'PR-1', model: 'Updated model', setCode: 'SET-1' }, { id: 'PR-2', model: 'Other model', setCode: 'SET-2' }];
  assert.equal(findAssignedDevice('printer', devices, { printerId: 'PR-1', setCode: 'SET-1' }).model, 'Updated model');
  assert.equal(findAssignedDevice('printer', devices, { printerId: 'missing', setCode: 'SET-1' }), null);
  assert.equal(findAssignedDevice('printer', [...devices, { id: 'PR-3', setCode: 'SET-1' }], { setCode: 'SET-1' }), null);
});

test('staging cleanup reauthenticates, attempts all synthetic sets and preserves the original failure', async () => {
  const removed = [];
  let refreshed = false;
  const admin = { from: () => ({
    insert: async () => ({ error: new Error('ORIGINAL_FAILURE') }),
    delete: () => ({ eq: async (_field, id) => {
      assert.equal(refreshed, true);
      removed.push(id);
      return { error: new Error('CLEANUP_FAILURE') };
    } }),
  }) };
  await assert.rejects(verifyDeviceEdit(admin, {}, async () => { refreshed = true; }), /ORIGINAL_FAILURE/);
  assert.equal(removed.length, 2);
  assert.ok(removed.every(id => id.startsWith('NASUN-STAGING-EDIT-')));
});

test('unknown serials remain NULL and known serials still require uniqueness', () => {
  for (const category of ['dispenser', 'mixer', 'printer']) {
    assert.equal(prepareDeviceEdit(category, { serial: '' }, { id: 'D1', serial: 'OLD' }).serial, null);
    assert.equal(prepareDeviceEdit(category, { serial: null }, { id: 'D2' }).serial, null);
  }
});

test('stock warehouse updates are restricted to loose inventory with a valid destination', () => {
  const admin = { role: 'admin' };
  const device = { id: 'D1', region: 'Miền Nam' };
  assert.equal(canSetDeviceWarehouse(admin, device, 'dispenser', [{ mixerId: 'D1' }]), true);
  assert.equal(canSetDeviceWarehouse(admin, device, 'dispenser', [{ dispenserId: 'D1' }]), false);
  assert.equal(canSetDeviceWarehouse({ role: 'technician' }, device, 'dispenser', []), false);
  assert.equal(deviceWarehouseChange({ region: 'Miền Bắc' }, device), 'Miền Bắc');
  assert.equal(deviceWarehouseChange({ region: 'Miền Nam' }, device), undefined);
  assert.equal(deviceWarehouseChange({ region: 'Miền Bắc', setCode: 'S1' }, device), undefined);
  assert.throws(() => deviceWarehouseChange({ region: 'Toàn Quốc' }, device), /Chọn kho/);
});

test('warehouse updates use the atomic editor and require a receipt for the selected location', async () => {
  const revision = '2026-12-10T08:00:00.000Z';
  const makeQuery = region => task => task({
    rpc: async (name, payload) => {
      assert.equal(name, 'edit_loose_device_warehouse');
      assert.equal(payload.p_warehouse_region, 'Miền Trung');
      assert.equal(payload.p_expected_updated_at, revision);
      return { data: [{ id: 'D1', updated_at: revision, warehouse_region: region }], error: null };
    },
  });
  await saveDeviceEdit(makeQuery('Miền Trung'), 'dispensers', 'D1', {}, revision, undefined, 'Miền Trung');
  await assert.rejects(saveDeviceEdit(makeQuery('Miền Nam'), 'dispensers', 'D1', {}, revision, undefined, 'Miền Trung'), /chưa xác nhận đúng/);
});
