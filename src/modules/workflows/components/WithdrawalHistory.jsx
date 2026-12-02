import React, { useState } from 'react';
import { formatDateVN } from '../../../shared/utils/dateUtils.js';
import { filterWithdrawalHistory } from '../lib/withdrawalHistory.js';
import './withdrawalHistory.css';

const pageSize = 5;

export default function WithdrawalHistory({ history, brand, region, period, initiallyOpen = true }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(pageSize);
  const rows = filterWithdrawalHistory(history.rows, { brand, region, period, search });
  const count = new Set(rows.map(row => row.npp_id)).size;

  return <details className="glass-panel withdrawal-history" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      NPP đã thu hồi thiết bị
      {!history.loading && !history.error && <span> · {count} NPP · {rows.length} lượt</span>}
    </summary>
    {open && <div className="withdrawal-history-content">
      <input className="form-input" aria-label="Tìm trong lịch sử thu hồi"
        placeholder="Tìm tên, mã NPP, bộ máy hoặc kỹ thuật viên" value={search}
        onChange={event => { setSearch(event.target.value); setVisible(pageSize); }} />
      {history.loading && <p role="status">Đang tải lịch sử thu hồi…</p>}
      {history.error && <div role="alert">
        <p>Chưa tải được lịch sử thu hồi. Kiểm tra kết nối rồi thử lại.</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={history.refresh}>Tải lại</button>
      </div>}
      {!history.loading && !history.error && !rows.length && <p>Không có lượt thu hồi phù hợp.</p>}
      {rows.length > 0 && <ul className="withdrawal-history-list">
        {rows.slice(0, visible).map(row => <li key={row.id}>
          <div><strong>{row.npp_name}</strong><small>{[row.npp_id, row.brand, row.region, row.set_code === '—' ? '' : row.set_code].filter(Boolean).join(' · ')}</small></div>
          <div><time dateTime={row.withdrawn_on}>{formatDateVN(row.withdrawn_on)}</time>{row.technician && <small>{row.technician}</small>}</div>
        </li>)}
      </ul>}
      {rows.length > visible && <button type="button" className="btn btn-secondary btn-sm"
        onClick={() => setVisible(previous => previous + pageSize)}>Xem thêm</button>}
    </div>}
  </details>;
}
