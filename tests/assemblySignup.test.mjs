import test from 'node:test';
import assert from 'node:assert/strict';
import { assignedSetsForNpp } from '../src/modules/equipment/lib/assemblyGuard.js';
import { registerEmailAccount } from '../src/shared/security/authEmailFlows.js';
import { getAuthErrorMessage } from '../src/shared/security/authFeedback.js';

test('one NPP or C2 can list multiple installed machines without counting sold or historic sets', () => {
  const sets = [
    { nppId: 'NPP-1', setCode: 'SET-001', status: 'DA_LAP_DAT' },
    { npp_id: 'NPP-1', set_code: 'SET-002', status: 'BAO_THUONG_BAO_TRI' },
    { nppId: 'NPP-1', setCode: 'SET-003', status: 'DA_THU_HOI' },
    { nppId: 'NPP-1', setCode: 'SET-004', status: 'TRONG_KHO' },
    { nppId: 'NPP-1', setCode: 'SET-005', status: 'DA_BAN' },
  ];
  assert.deepEqual(assignedSetsForNpp(sets, 'NPP-1'), sets.slice(0, 2));
  assert.deepEqual(assignedSetsForNpp(sets, 'NPP-1', 'SET-001'), [sets[1]]);
  assert.deepEqual(assignedSetsForNpp(sets, ''), []);
});

test('signup bounds waiting without retrying or claiming an uncertain request succeeded', async () => {
  let calls = 0;
  await assert.rejects(registerEmailAccount({ signUp: () => { calls++; return new Promise(() => {}); } }, { email: 'test@example.com' }, 5), { code: 'AUTH_RESPONSE_TIMEOUT' });
  assert.equal(calls, 1);
  assert.match(getAuthErrorMessage({ status: 504 }), /Máy chủ chưa xác nhận/);
  const data = await registerEmailAccount({ signUp: async input => ({ data: { email: input.email }, error: null }) }, { email: ' TEST@EXAMPLE.COM ' });
  assert.equal(data.email, 'test@example.com');
  await assert.rejects(registerEmailAccount({ signUp: async () => ({ error: Object.assign(new Error('timeout'), { status: 504 }) }) }, { email: 'test@example.com' }), { status: 504 });
});
