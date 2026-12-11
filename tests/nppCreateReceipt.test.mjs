import assert from 'node:assert/strict';
import test from 'node:test';
import { persistMutation } from '../src/shared/data-access/durableMutation.js';
import { createNppWithReceipt, readNppCreateReceipt, canVerifyDeferredNppCreate } from '../src/modules/distributors/lib/nppCreateReceipt.js';

const payload = { id: 'NPP-ID', qr_token: 'same-token', npp_code: null, name: 'NPP mẫu', region: 'Miền Bắc' };
const saved = { ...payload, npp_code: 'NPP-MB-081', updated_at: '2026-12-11T01:00:00Z' };
const timeout = { data: null, error: { code: 'QUERY_TIMEOUT' } };

function fakeDatabase({ insertResult = timeout, savedRow = saved } = {}) {
  const requests = [];
  const run = async makeQuery => makeQuery({ from(table) {
    assert.equal(table, 'distributors');
    return {
      insert(data) {
        assert.deepEqual(data, payload);
        requests.push('insert');
        return { select: () => insertResult };
      },
      select() {
        return { eq(key, value) {
          assert.equal(key, 'id');
          assert.equal(value, payload.id);
          requests.push('read');
          return { maybeSingle: () => ({ data: savedRow, error: null }) };
        } };
      },
    };
  } });
  return { requests, run };
}

test('timeout after commit returns the same saved NPP and its allocated code', async () => {
  const db = fakeDatabase();
  const result = await persistMutation({
    online: true, write: () => createNppWithReceipt(db.run, payload),
    queue: () => assert.fail('must not queue a confirmed insert'),
  });
  assert.deepEqual(result, { queued: false, data: [saved] });
  assert.deepEqual(db.requests, ['insert', 'read']);
});

test('unconfirmed timeout keeps the original create in the queue', async () => {
  const db = fakeDatabase({ savedRow: null });
  const queue = [];
  const result = await persistMutation({
    online: true, write: () => createNppWithReceipt(db.run, payload), queue: () => queue.push(payload),
  });
  assert.equal(result.queued, true);
  assert.deepEqual(queue, [payload]);
});

test('duplicate response accepts the same write but preserves mismatches for review', async () => {
  const insertResult = { data: null, error: { code: '23505' } };
  assert.deepEqual(await createNppWithReceipt(fakeDatabase({ insertResult }).run, payload), { data: [saved], error: null });
  const db = fakeDatabase({ insertResult, savedRow: { ...saved, name: 'Một NPP khác' } });
  assert.equal((await createNppWithReceipt(db.run, payload)).error.code, 'WRITE_CONFLICT');
  assert.equal((await readNppCreateReceipt(db.run, payload)).data, null);
});

test('empty write receipt cannot clear a queued creation', async () => {
  const db = fakeDatabase({ insertResult: { data: [], error: null }, savedRow: null });
  const result = await createNppWithReceipt(db.run, payload);
  assert.equal(result.error.code, 'QUERY_TIMEOUT');
  assert.deepEqual(db.requests, ['insert', 'read']);
});

test('deferred review is limited to ambiguous NPP creates', () => {
  assert.equal(canVerifyDeferredNppCreate({ action: 'ADD_NPP', status: 'dead_letter', lastErrorCode: 'QUERY_TIMEOUT' }), true);
  assert.equal(canVerifyDeferredNppCreate({ action: 'ADD_NPP', status: 'needs_review', lastErrorCode: '42501' }), false);
  assert.equal(canVerifyDeferredNppCreate({ action: 'EDIT_NPP', status: 'dead_letter', lastErrorCode: 'QUERY_TIMEOUT' }), false);
});
