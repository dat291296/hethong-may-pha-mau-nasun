import test from 'node:test';
import assert from 'node:assert/strict';
import { stockDeviceCondition } from '../src/modules/equipment/lib/stockDeviceCondition.js';

test('stock condition only labels explicitly recorded new or used equipment', () => {
  assert.equal(stockDeviceCondition('Mới 100%').key, 'new');
  assert.equal(stockDeviceCondition('Đã qua sử dụng').key, 'used');
  assert.equal(stockDeviceCondition('Đổi trả máy cũ').key, 'used');
  for (const status of [null, '', 'Đang chạy tốt', 'Cần bảo trì', 'Hỏng nặng']) {
    assert.equal(stockDeviceCondition(status).key, 'unknown');
  }
});
