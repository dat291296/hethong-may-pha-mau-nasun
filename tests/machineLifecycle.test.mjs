import test from 'node:test';
import assert from 'node:assert/strict';
import { installationPointName } from '../src/modules/distributors/lib/pointTypes.js';
import { canInstallFromWarehouse, deviceLocation, deviceWarehouseRegion, downtimeLabel, machineWarehouseRegion, machineLocation, summarizeInstalledFleet } from '../src/modules/equipment/lib/machineLifecycle.js';

test('warehouse location follows the machine region even if an old point is still linked', () => {
  for (const region of ['Bắc', 'Trung', 'Nam']) {
    assert.equal(machineLocation({ status: 'TRONG_KHO', region: `Miền ${region}` }, { region: 'Miền Nam' }), `Kho miền ${region}`);
  }
  assert.equal(machineLocation({ status: 'DA_THU_HOI', region: 'Miền Bắc' }), 'Chưa xác nhận kho nhận');
});

test('post-withdrawal sets need a completed warehouse inspection and all linked devices', () => {
  const machine = { status: 'TRONG_KHO', ownership: 'COMPANY', dispenserId: 'D1', mixerId: 'M1', computerId: 'C1', printerId: 'P1' };
  for (const warehouseState of ['WAITING_RECEIPT', 'WAITING_SERVICE', 'SERVICING', 'REJECTED']) {
    assert.equal(canInstallFromWarehouse({ ...machine, warehouseState }), false);
  }
  assert.equal(canInstallFromWarehouse({ ...machine, warehouseState: 'READY', printerId: null }), false);
  assert.equal(canInstallFromWarehouse({ ...machine, warehouseState: 'READY' }), true);
  assert.equal(canInstallFromWarehouse({ ...machine, ownership: 'CUSTOMER' }), false);
  assert.equal(canInstallFromWarehouse({ ...machine, status: 'DA_THU_HOI' }), false);
});

test('fleet counts actual installation points without attributing C2 sets twice', () => {
  const points = [
    { id: 'PARENT', region: 'Miền Bắc' },
    { id: 'C2-1', pointType: 'C2', parentNppId: 'PARENT', region: 'Miền Trung' },
    { id: 'C2-2', pointType: 'C2', parentNppId: 'PARENT', region: 'Miền Bắc' },
    { id: 'OTHER', region: 'Miền Nam' },
  ];
  const sets = [
    { status: 'DA_LAP_DAT', nppId: 'C2-1', operatingState: 'RUNNING' },
    { status: 'DA_LAP_DAT', nppId: 'C2-2', operatingState: 'STOPPED' },
    { status: 'DA_LAP_DAT', nppId: 'OTHER', operatingState: 'EXTERNAL_REPAIR' },
    { status: 'DA_THU_HOI', nppId: 'PARENT' },
    { status: 'TRONG_KHO', operatingState: 'RUNNING' },
  ];
  const result = summarizeInstalledFleet(sets, points, 'PARENT');
  assert.equal(result.installed.length, 2);
  assert.equal(result.NPP, 0);
  assert.equal(result.C2, 2);
  assert.equal(result.active, 1);
  assert.equal(result.STOPPED, 1);
  assert.equal(summarizeInstalledFleet(sets, points).active, 1);
});

test('downtime freezes at the recorded restoration and stays unknown if start is missing', () => {
  assert.equal(downtimeLabel({}), 'Chưa xác định');
  const stoppedAt = '2026-12-09T01:00:00Z';
  assert.equal(downtimeLabel({ stoppedAt }, Date.parse('2026-12-09T03:05:00Z')), '2 giờ 5 phút');
  assert.equal(downtimeLabel({ stoppedAt, restoredAt: '2026-12-09T02:00:00Z' }, Date.parse('2026-12-10T02:00:00Z')), '1 giờ 0 phút');
});

test('device locations use confirmed warehouse data without guessing from a withdrawal or a missing link', () => {
  assert.equal(deviceLocation({ region: 'Miền Trung' }), 'Kho miền Trung');
  assert.equal(deviceLocation({}), 'Kho chưa rõ miền');
  assert.equal(deviceLocation({ isAssigned: true, region: 'Miền Bắc' }), 'Chưa xác nhận vị trí');
  assert.equal(deviceLocation({ region: 'Miền Bắc' }, { status: 'TRONG_KHO', region: 'Miền Nam' }), 'Kho miền Nam');
  assert.equal(deviceLocation({}, { status: 'DA_THU_HOI', region: 'Miền Bắc' }), 'Chưa xác nhận kho nhận');
});

test('warehouse filtering keeps installed sets and unmatched assigned equipment out of regional stock', () => {
  assert.equal(machineWarehouseRegion({ status: 'DA_LAP_DAT', region: 'Miền Bắc' }), '');
  assert.equal(machineWarehouseRegion({ status: 'DA_THU_HOI', region: 'Miền Bắc' }), 'UNASSIGNED');
  assert.equal(machineWarehouseRegion({ status: 'TRONG_KHO', region: 'Miền Trung' }), 'Miền Trung');
  assert.equal(deviceWarehouseRegion({ region: 'Miền Bắc' }, { status: 'TRONG_KHO', region: 'Miền Nam' }), 'Miền Nam');
  assert.equal(deviceWarehouseRegion({ isAssigned: true, region: 'Miền Bắc' }), '');
  assert.equal(deviceWarehouseRegion({}), 'UNASSIGNED');
});

test('C2 can save a custom point name or keep the existing unnamed fallback', () => {
  const point = { pointType: 'C2', parentNppId: 'NPP-01', contactPerson: 'Lan', address: 'Hà Nội' };
  assert.equal(installationPointName({ ...point, name: '  Điểm Đông Anh  ' }), 'Điểm Đông Anh');
  assert.equal(installationPointName({ ...point, name: ' ' }), 'Lan · Hà Nội');
  assert.equal(installationPointName({ pointType: 'C2' }), 'Điểm C2');
  assert.equal(installationPointName({ pointType: 'NPP', name: '  NPP Minh Phát  ' }), 'NPP Minh Phát');
});

test('inventory locations show only the point name and retain the warehouse name', () => {
  const options = { showRegion: false };
  const set = { status: 'DA_LAP_DAT', region: 'Miền Bắc', nppName: 'Tên điểm cũ' };
  for (const pointType of ['NPP', 'C2', 'DEALER']) {
    const point = { name: 'Điểm pha màu', region: 'Miền Bắc', pointType };
    assert.equal(machineLocation(set, point, options), point.name);
    assert.equal(deviceLocation({}, set, point, options), point.name);
  }
  assert.equal(machineLocation(set, null, options), set.nppName);
  assert.equal(deviceLocation({}, { status: 'TRONG_KHO', region: 'Miền Nam' }, null, options), 'Kho miền Nam');
});
