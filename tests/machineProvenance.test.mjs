import test from 'node:test';
import assert from 'node:assert/strict';
import { machineLifecycleEvents, deviceProvenanceEvents } from '../src/modules/equipment/lib/machineProvenance.js';

const event = { operation_id:'op1', category:'dispenser', old_device_id:'D1', new_device_id:'D2', set_code:'SET-OLD', npp_id:'P1', changed_at:'2026-12-01T12:00:00Z' };
test('device history follows category-qualified immutable ID across sets, not display code', () => {
  const rows = deviceProvenanceEvents('dispenser', {id:'D1', managementCode:'D2'}, [event, {...event,operation_id:'wrong',category:'printer'}], [{id:'P1',name:'Old point'}]);
  assert.equal(rows.length,1); assert.equal(rows[0].title,'Tháo khỏi bộ máy'); assert.equal(rows[0].point,'Old point');
  assert.match(rows[0].detail,/SET-OLD/);
});
test('missing identity or history does not invent origins', () => {
  assert.deepEqual(deviceProvenanceEvents('dispenser',{serial:'D1'},[event]),[]);
  assert.deepEqual(deviceProvenanceEvents('dispenser',{id:'D3',nppId:'P1'},[event]),[]);
  assert.deepEqual(machineLifecycleEvents({managementCode:'SET-OLD'},[],[event]),[]);
});
test('set history excludes other sets and duplicate receipt audit, preserves timezone', () => {
  const rows=machineLifecycleEvents({setCode:'SET-OLD'},[
    {id:'AUDIT-op1',setCode:'SET-OLD'}, {id:'wrong',setCode:'OTHER'},
    {id:'a',setCode:'SET-OLD',timestamp:'2026-12-02T01:00:00Z',type:'VẬN HÀNH BỘ MÁY',notes:'{"warehouse_state":"READY","region":"Miền Nam"}'},
  ],[event,event]);
  assert.equal(rows.length,2); assert.equal(rows[0].at,'2026-12-02T01:00:00Z'); assert.match(rows[0].detail,/Kho miền Nam/);
});
test('malformed historical notes and inaccessible points are explicit', () => {
  const rows=machineLifecycleEvents({setCode:'S'},[{id:'a',setCode:'S',type:'VẬN HÀNH BỘ MÁY',notes:'legacy text',nppId:'hidden'}]);
  assert.equal(rows[0].detail,'legacy text'); assert.match(rows[0].point,/không có trong danh mục/);
});
