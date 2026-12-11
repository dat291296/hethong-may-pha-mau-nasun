import assert from 'node:assert/strict';
import test from 'node:test';
import { indexEquipmentPositions, managedInventory } from '../src/modules/equipment/lib/assetOwnership.js';
import { filterAssetDevices } from '../src/modules/equipment/lib/assetFilters.js';

const data = {
  npps: [{ id: 'north', name: 'NPP An Phú', region: 'Miền Bắc' }],
  systemSets: [
    { setCode: 'SOLD', ownership: 'CUSTOMER', nppId: 'north', dispenserId: 'device-1' },
    { setCode: 'COMPANY', ownership: 'COMPANY', nppId: 'north', mixerId: 'device-1', region: 'Miền Nam' },
    { setCode: 'PENDING', status: 'TRONG_KHO', warehouseState: 'WAITING_RECEIPT', region: 'Miền Trung' },
    { setCode: 'UNKNOWN', status: 'TRONG_KHO' },
  ],
  dispensers: [{ id: 'device-1' }, { id: 'loose', region: 'Miền Nam' }],
  mixers: [{ id: 'device-1' }], computers: [],
  printers: [{ id: 'by-set-code', setCode: 'SOLD' }],
};

test('a distributor can have both a purchased machine and a company-managed machine', () => {
  const managed = managedInventory(data);
  assert.deepEqual(managed.systemSets.map(set => set.setCode), ['COMPANY', 'PENDING', 'UNKNOWN']);
  assert.deepEqual(managed.dispensers.map(device => device.id), ['loose']);
  assert.equal(managed.mixers.length, 1);
  assert.equal(managed.printers.length, 0);
});

test('locations distinguish linked NPPs, loose stock, pending receipt, and an unspecified warehouse', () => {
  const positions = indexEquipmentPositions(data);
  assert.equal(positions.region('mixers', data.mixers[0]), 'Miền Bắc');
  assert.equal(positions.position('mixers', data.mixers[0]), 'INSTALLED');
  assert.equal(positions.position('dispensers', data.dispensers[1]), 'STOCK');
  assert.equal(positions.position('comboSets', data.systemSets[2]), 'PENDING_RECEIPT');
  assert.equal(positions.position('comboSets', data.systemSets[3]), 'UNKNOWN');
  const matches = filterAssetDevices(data.mixers, 'An Phu', 'ALL', 'DEFAULT', item => positions.searchContext('mixers', item));
  assert.deepEqual(matches, data.mixers);
});
