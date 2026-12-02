import React, { useEffect, useState } from 'react';
import { safeQuery } from '../../../shared/data-access/supabase.js';
import { fetchAllRows } from '../../../shared/data-access/paginatedQuery.js';
import { formatDateVN } from '../../../shared/utils/dateUtils.js';
import { matchesSearch } from '../../../shared/workspace/workspaceFilters.js';
import { filterDashboardRecords } from '../lib/dashboardSummary.js';

const pageSize = 5;

export default function DashboardWithdrawals({ brand, region, period }) {
  const [state, setState] = useState({ loading: true, rows: [], error: false });
  const [retry, setRetry] = useState(0);
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(pageSize);

  useEffect(() => {
    let active = true;
    setState({ loading: true, rows: [], error: false });
    fetchAllRows(sb => sb.rpc('list_dashboard_withdrawals').order('withdrawn_on', { ascending: false })
      .order('recorded_at', { ascending: false }).order('id'), safeQuery, 'dashboardWithdrawals')
      .then(({ data, error }) => {
        if (active) setState({ loading: false, rows: data ?? [], error: Boolean(error) });
      });
    return () => { active = false; };
  }, [retry]);

  useEffect(() => {
    const refresh = () => setRetry(value => value + 1);
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, []);

  useEffect(() => { setVisible(pageSize); }, [brand, region, period, search]);

  const rows = filterDashboardRecords(state.rows, ['withdrawn_on'], period).filter(row =>
    (region === 'ALL' || (row.region || 'UNASSIGNED') === region)
    && (brand === 'ALL' || (row.brand || 'Nasun').trim().toLowerCase() === brand.toLowerCase())
    && matchesSearch(search, [row.npp_name, row.npp_id, row.set_code, row.technician]));

  return <section className="glass-panel dashboard-withdrawals" aria-labelledby="dashboard-withdrawal-title">
    <div className="erp-section-heading">
      <h2 id="dashboard-withdrawal-title">Nhà phân phối đã thu hồi thiết bị</h2>
      {!state.loading && !state.error && <span>{new Set(rows.map(row => row.npp_id)).size} NPP · {rows.length} lượt thu hồi</span>}
    </div>
    <input className="form-input" aria-label="Tìm trong lịch sử thu hồi" placeholder="Tìm tên, mã NPP, bộ máy hoặc kỹ thuật viên"
      value={search} onChange={event => setSearch(event.target.value)} />
    {state.loading && <p role="status">Đang tải lịch sử thu hồi…</p>}
    {state.error && <div role="alert">
      <p>Chưa tải được lịch sử thu hồi. Kiểm tra kết nối rồi thử lại.</p>
      <button className="btn btn-secondary btn-sm" onClick={() => setRetry(value => value + 1)}>Tải lại</button>
    </div>}
    {!state.loading && !state.error && !rows.length && <p>Không có lượt thu hồi phù hợp.</p>}
    {rows.length > 0 && <ul className="dashboard-withdrawal-list">
      {rows.slice(0, visible).map(row => <li key={row.id}>
        <div><strong>{row.npp_name}</strong><small>{[row.npp_id, row.region, row.set_code === '—' ? '' : row.set_code].filter(Boolean).join(' · ')}</small></div>
        <div><time dateTime={row.withdrawn_on}>{formatDateVN(row.withdrawn_on)}</time>{row.technician && <small>{row.technician}</small>}</div>
      </li>)}
    </ul>}
    {rows.length > visible && <button className="btn btn-secondary btn-sm" onClick={() => setVisible(value => value + pageSize)}>Xem thêm</button>}
  </section>;
}
