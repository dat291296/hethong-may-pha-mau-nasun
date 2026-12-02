import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { filterWithdrawalHistory } from '../src/modules/workflows/lib/withdrawalHistory.js';
import { dashboardPeriod } from '../src/modules/dashboard/lib/dashboardSummary.js';

const appUrl = new URL('../src/app/App.jsx', import.meta.url);

test('workflow page does not embed the operational audit-log component', async () => {
  const source = await readFile(appUrl, 'utf8');
  const workflowSection = source.slice(
    source.indexOf("{activeTab === 'workflows'"),
    source.indexOf("{activeTab === 'maintenance'"),
  );
  assert.doesNotMatch(workflowSection, /<AuditLogs/);
  assert.match(workflowSection, /workflowResult/);
  assert.match(workflowSection, /<WithdrawalHistory[^>]+brand=\{brand\}[^>]+region=\{workspaceRegion\}/);
  assert.match(workflowSection, /Chi tiết tác vụ đã được lưu tại mục Nhật Ký Tác Nghiệp/);
});

test('withdrawal views hide the orphan demo and keep historic distributor IDs by brand and region', () => {
  const nguyenLinh = { npp_id: 'NPP-MT-004', npp_name: 'Nguyên Linh', set_code: 'SET-2026-104', brand: 'Nasun', region: 'Miền Trung', withdrawn_on: '2026-11-02' };
  const demo = { npp_id: 'NPP-KH-001', npp_name: 'Đại Lý Sơn Nha Trang Green', set_code: 'SET-2023-005', withdrawn_on: '2025-02-10' };
  const other = { npp_id: 'SYN-NPP', npp_name: 'Hồ sơ thử nghiệm', brand: 'Natos', region: 'Miền Bắc', withdrawn_on: '2026-10-01' };
  const unknown = { npp_id: 'SYN-OLD', npp_name: 'Hồ sơ cũ', withdrawn_on: '2025-04-01' };
  const rows = [nguyenLinh, demo, other, unknown];
  assert.deepEqual(filterWithdrawalHistory(rows, { brand: 'ALL', region: 'ALL' }), [nguyenLinh, other, unknown]);
  assert.deepEqual(filterWithdrawalHistory(rows, { brand: 'Nasun', region: 'ALL', search: 'nguyen linh' }), [nguyenLinh]);
  assert.deepEqual(filterWithdrawalHistory(rows, { brand: 'Natos', region: 'ALL' }), [other]);
  assert.deepEqual(filterWithdrawalHistory(rows, { brand: 'Nasun', region: 'Miền Bắc' }), []);
  assert.deepEqual(filterWithdrawalHistory(rows, { brand: 'ALL', region: 'ALL', period: dashboardPeriod('MONTH', '2026-11') }), [nguyenLinh]);
});

test('all three workflows retain audit persistence and show an NPP result', async () => {
  const source = await readFile(appUrl, 'utf8');
  assert.match(source, /executeWorkflowTransaction\('INSTALL'/);
  assert.match(source, /executeWorkflowTransaction\('WITHDRAW'/);
  assert.match(source, /executeWorkflowTransaction\('TRANSFER'/);
  assert.doesNotMatch(source, /fallbackRequired/);
  assert.match(source, /mode: 'INSTALL'[\s\S]{0,180}destinationNpp/);
  assert.match(source, /mode: 'WITHDRAW'[\s\S]{0,260}sourceNpp/);
  assert.match(source, /mode: 'TRANSFER'[\s\S]{0,260}sourceNpp/);
});
