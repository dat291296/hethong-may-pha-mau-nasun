import test from 'node:test';
import assert from 'node:assert/strict';
import { monthlyTrend, stockOverview, maintenanceBuckets, missingOverviewFields } from '../src/modules/dashboard/lib/overview.js';
import { displayRate, buildSystemHealth } from '../src/modules/dashboard/lib/systemHealth.js';
import { annualMaintenancePlan } from '../src/modules/maintenance/lib/annualMaintenance.js';

test('overview counts overdue and upcoming separately, including today and day 30',()=>{
  const rows=['2026-11-30','2026-12-01','2026-12-31','2027-01-01',null].map(nextMaintenanceDue=>({nextMaintenanceDue}));
  assert.deepEqual(maintenanceBuckets(rows,'2026-12-01'),{late:[rows[0]],soon:rows.slice(1,3)});
});
test('rolling months include empty months, stop on selected day and cross year boundaries',()=>{
  const tickets=['2025-12-31','2026-01-01','2026-12-12','2026-12-13',null].map(date=>({date}));
  const rows=monthlyTrend(tickets,'2026-12-12');
  assert.equal(rows.length,12);
  assert.deepEqual(rows.map(row=>row.total),[1,0,0,0,0,0,0,0,0,0,0,1]);
  assert.equal(rows[11].tickets[0].date,'2026-12-12');
});
test('stock groups exclude sold equipment and retain ambiguous positions',()=>{
  const data={npps:[],systemSets:[{ownership:'CUSTOMER',setCode:'A'},{warehouseState:'WAITING_RECEIPT',setCode:'B'}],
    dispensers:[{id:'1',setCode:'A'},{id:'2',setCode:'B'},{id:'3'},{id:'4',region:'Miền Bắc'}],mixers:[],computers:[],printers:[]};
  const {groups}=stockOverview(data)[0];
  assert.deepEqual(groups.PENDING_RECEIPT.map(d=>d.id),['2']);
  assert.deepEqual(groups.UNKNOWN.map(d=>d.id),['3']);
  assert.deepEqual(groups.STOCK.map(d=>d.id),['4']);
  assert.equal(Object.values(groups).flat().length,3);
});
test('incomplete identification masks affected rates but preserves genuine zero elsewhere',()=>{
  const health=buildSystemHealth({tickets:[{date:'2026-12-01',productCategory:'Máy chiết'}]});
  assert.equal(displayRate(0,health),null);
  assert.equal(displayRate(0,health,'dispenser'),null);
  assert.equal(displayRate(0,health,'printer'),0);
});
test('alternate installation dates are accepted and maintenance excludes warehouse sets',()=>{
  const item={installedDate:'2025-12-02',status:'DA_LAP_DAT',region:'Miền Bắc',nppId:'test',nppName:'Test',lastMaintenanceDate:'2026-01-15'};
  assert.ok(!missingOverviewFields(item).includes('Ngày lắp đặt'));
  assert.ok(missingOverviewFields({...item,installedDate:null}).includes('Ngày lắp đặt'));
  const [north]=annualMaintenancePlan([item,{...item,status:'TRONG_KHO'}],2026);
  assert.equal(north.total,1);
  assert.equal(north.progress,100);
});
