import { useMemo } from 'react';
import { buildSystemHealth, countIncidentsByEquipment } from '../lib/systemHealth.js';

const rateFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });

function EquipmentChart({ title, description, ready, rows, maximum, action, onOpen }) {
  return <article className="glass-panel dashboard-operation-chart">
    <h3>{title}</h3>
    <p className="resource-muted">{description}</p>
    {ready ? <ul>{rows.map(({ label, value, display }) => <li key={label}>
      <span>{label}</span><strong>{display}</strong>
      <span className="dashboard-operation-track" aria-hidden="true">
        <i className="dashboard-operation-fill tone-cyan" style={{ width: `${(value ?? 0) / maximum * 100}%` }} />
      </span>
    </li>)}</ul> : <p role="status">Đang tải số liệu…</p>}
    <button type="button" className="btn btn-secondary" disabled={!ready} onClick={onOpen}>{action}</button>
  </article>;
}

export default function DashboardReliabilityCharts({ machines, devices, tickets, incidentsReady, ratesReady, onOpenRepairs, onOpenHealth }) {
  const counts = useMemo(() => countIncidentsByEquipment(tickets), [tickets]);
  const rates = useMemo(() => ratesReady ? buildSystemHealth({ machines, devices, tickets }).operatingStats : [],
    [machines, devices, tickets, ratesReady]);
  return <section className="dashboard-chart-grid dashboard-operation-grid" aria-label="Sự cố và tỷ lệ hỏng hóc">
    <EquipmentChart title="Số sự cố theo loại thiết bị" description="Số phiếu sửa chữa và đổi trả theo bộ lọc đang chọn."
      ready={incidentsReady} rows={counts.map(({ label, count }) => ({ label, value: count, display: count }))}
      maximum={Math.max(1, ...counts.map(row => row.count))} action="Xem lịch sử xử lý" onOpen={onOpenRepairs} />
    <EquipmentChart title="Tỷ lệ hỏng hóc theo loại thiết bị" description="Thiết bị có phiếu trong kỳ trên số thiết bị đã lắp đủ liên kết."
      ready={ratesReady} rows={rates.map(row => ({
        label: row.name, value: row.rate,
        display: row.rate == null ? 'Chưa đủ dữ liệu' : `${rateFormat.format(row.rate)}% · ${row.faulty}/${row.operating}`,
      }))} maximum={100} action="Xem sức khỏe bộ máy" onOpen={onOpenHealth} />
  </section>;
}
