import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultWorkspaceRegion, selectedWorkspaceRegion, resolveWorkspaceRegion, scopeWorkspace } from '../src/shared/workspace/regionalWorkspace.js';
import { inManagedRegion, isAssignedTo } from '../src/modules/fieldwork/lib/teamWorkspace.js';
import { canEditRegion } from '../src/shared/workspace/workspaceFilters.js';

const npps = [{ id: 'north', region: 'Miền Bắc' }, { id: 'central', region: 'Miền Trung' }, { id: 'south', region: 'Miền Nam' }];
const systemSets = [{ setCode: 'A', nppId: 'central', region: 'Miền Bắc', mixerId: 'm1' }, { setCode: 'B', nppId: 'south' }];
test('technicians default to their assigned region while admin and viewer keep national scope', () => {
  for (const region of npps.map(item => item.region)) {
    assert.equal(defaultWorkspaceRegion({ role: 'technician', managedRegion: region }), region);
    for (const role of ['admin', 'viewer']) assert.equal(defaultWorkspaceRegion({ role, managedRegion: region }), 'ALL');
  }
});
test('related devices, repairs and logs follow the current distributor region; loose stock stays separate', () => {
  assert.equal(resolveWorkspaceRegion({ id: 'm1' }, npps, systemSets), 'Miền Trung');
  const data = { npps, systemSets, mixers: [{ id: 'm1' }, { id: 'loose' }], repairTickets: [{ nppId: 'central' }, { setCode: 'B' }], auditLogs: [{ setCode: 'A' }] };
  const scoped = scopeWorkspace(data, 'Miền Trung');
  assert.equal(scoped.npps.length, 1);
  assert.equal(scoped.systemSets.length, 1);
  assert.deepEqual(scoped.mixers, [{ id: 'm1' }]);
  assert.equal(scoped.repairTickets.length, 1);
  assert.equal(scoped.auditLogs.length, 1);
  assert.deepEqual(scopeWorkspace(data, 'UNASSIGNED').mixers, [{ id: 'loose' }]);
  assert.equal(scopeWorkspace(data, 'ALL'), data);
  assert.equal(data.mixers.length, 2);
});
test('my work requires both regional ownership and explicit account assignment', () => {
  const user = { id: 'tech', name: 'An', role: 'technician', managedRegion: 'Miền Trung' };
  const own = { nppId: 'central', assignedUserId: 'tech' };
  assert.equal(inManagedRegion(own, user, npps, systemSets) && isAssignedTo(own, user), true);
  assert.equal(inManagedRegion({ nppId: 'south', assignedUserId: 'tech' }, user, npps, systemSets), false);
  assert.equal(isAssignedTo({ ...own, assignedUserId: 'other', technician: 'An' }, user), false);
  assert.equal(inManagedRegion(systemSets[0], user, npps, systemSets), true);
  assert.equal(canEditRegion(user, 'Miền Trung'), true);
  assert.equal(canEditRegion(user, 'Miền Bắc'), false);
  assert.equal(canEditRegion(user, 'Miền Nam'), false);
  assert.equal(canEditRegion({ role: 'viewer' }, 'Miền Trung'), false);
});

test('technician region is locked for every selection and missing assignments fail closed', () => {
  const points = ['Miền Bắc', 'Miền Trung', 'Miền Nam'].map(region => ({ id: region, region }));
  for (const { region } of points) {
    const user = { role: 'technician', managedRegion: region };
    for (const selection of ['ALL', 'UNASSIGNED', ...points.map(point => point.region)]) {
      assert.equal(selectedWorkspaceRegion(user, selection), region);
      assert.deepEqual(scopeWorkspace({ npps: points }, selectedWorkspaceRegion(user, selection)).npps, [{ id: region, region }]);
    }
  }
  const missing = { role: 'technician', managedRegion: 'Toàn Quốc' };
  assert.deepEqual(scopeWorkspace({ npps: points }, selectedWorkspaceRegion(missing, 'ALL')).npps, []);
  assert.equal(selectedWorkspaceRegion({ role: 'admin' }, 'Miền Trung'), 'Miền Trung');
});

test('loose devices keep their warehouse when identities overlap between categories', () => {
  const data = {
    systemSets: [{ setCode: 'S1', mixerId: '001', region: 'Miền Bắc' }],
    dispensers: [{ id: '001', region: 'Miền Nam' }],
    mixers: [{ id: '001', setCode: 'S1' }],
  };
  assert.deepEqual(scopeWorkspace(data, 'Miền Nam').dispensers, data.dispensers);
  assert.deepEqual(scopeWorkspace(data, 'Miền Bắc').mixers, data.mixers);
  assert.deepEqual(scopeWorkspace(data, 'Miền Bắc').dispensers, []);
});
