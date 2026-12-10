import { calendarDaysUntil } from '../../../shared/utils/dateUtils.js';
import { repairQueueCounts, REPAIR_AWAITING_RETURN_LABEL } from '../../repairs/lib/repairClassification.js';

const repairLabels = ['Chờ sửa / đang xử lý', REPAIR_AWAITING_RETURN_LABEL, 'Phiếu xuất đổi máy'];
const maintenanceLabels = ['Quá hạn', 'Đến hạn trong 30 ngày', 'Hạn sau 30 ngày', 'Chưa có lịch'];
const tones = ['amber', 'cyan', 'green', 'muted'];

function StatusChart({ title, labels, counts, total = counts.reduce((sum, count) => sum + count, 0), ready, unit, action, onOpen }) {
  return (
    <article className="glass-panel dashboard-operation-chart">
      <h3>{title}</h3>
      {ready ? <p className="resource-muted">{total ? `${total} ${unit}` : `Không có ${unit} trong phạm vi lọc.`}</p> :
        <p className="resource-muted" role="status">Đang tải số liệu…</p>}
      {ready && total > 0 && <ul>
        {labels.map((label, index) => <li key={label}>
          <span>{label}</span><strong>{counts[index]}</strong>
          <span className="dashboard-operation-track" aria-hidden="true">
            <i className={`dashboard-operation-fill tone-${tones[index]}`} style={{ width: `${counts[index] / total * 100}%` }} />
          </span>
        </li>)}
      </ul>}
      <button type="button" className="btn btn-secondary" disabled={!ready} onClick={onOpen}>{action}</button>
    </article>
  );
}

export default function DashboardOperationsCharts({ machines, tickets, machinesReady, repairsReady, today, onOpenRepairs, onOpenMaintenance }) {
  const repairs = repairQueueCounts(tickets);
  const maintenanceCounts = [0, 0, 0, 0];
  for (const machine of machines) {
    const days = calendarDaysUntil(machine.nextMaintenanceDue, today);
    if (days === null) maintenanceCounts[3]++;
    else if (days < 0) maintenanceCounts[0]++;
    else if (days <= 30) maintenanceCounts[1]++;
    else maintenanceCounts[2]++;
  }
  return <section className="dashboard-chart-grid dashboard-operation-grid" aria-label="Xử lý máy và lịch bảo trì">
    <StatusChart title="Tổng phiếu xử lý, sửa chữa" labels={repairLabels} counts={[repairs.pending, repairs.awaitingReturn, repairs.exchanges]} total={repairs.total} ready={repairsReady}
      unit="phiếu" action="Xem lịch sử xử lý" onOpen={onOpenRepairs} />
    <StatusChart title="Lịch bảo trì" labels={maintenanceLabels} counts={maintenanceCounts} ready={machinesReady}
      unit="bộ máy đang lắp" action="Mở lịch bảo trì" onOpen={onOpenMaintenance} />
  </section>;
}
