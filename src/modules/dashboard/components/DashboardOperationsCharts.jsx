import { calendarDaysUntil } from '../../../shared/utils/dateUtils.js';
import { repairProcessingBadge } from '../../repairs/lib/repairClassification.js';

const repairLabels = ['Chưa xử lý', 'Đang xử lý', 'Đã xử lý', 'Trạng thái khác'];
const maintenanceLabels = ['Quá hạn', 'Đến hạn trong 30 ngày', 'Hạn sau 30 ngày', 'Chưa có lịch'];
const tones = ['amber', 'cyan', 'green', 'muted'];

function StatusChart({ title, labels, counts, ready, unit, action, onOpen }) {
  const total = counts.reduce((sum, count) => sum + count, 0);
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
  const repairCounts = [0, 0, 0, 0];
  const maintenanceCounts = [0, 0, 0, 0];
  for (const ticket of tickets) {
    const index = repairLabels.indexOf(repairProcessingBadge(ticket).label);
    repairCounts[index < 0 ? 3 : index]++;
  }
  for (const machine of machines) {
    const days = calendarDaysUntil(machine.nextMaintenanceDue, today);
    if (days === null) maintenanceCounts[3]++;
    else if (days < 0) maintenanceCounts[0]++;
    else if (days <= 30) maintenanceCounts[1]++;
    else maintenanceCounts[2]++;
  }
  return <section className="dashboard-chart-grid dashboard-operation-grid" aria-label="Xử lý máy và lịch bảo trì">
    <StatusChart title="Xử lý máy" labels={repairLabels} counts={repairCounts} ready={repairsReady}
      unit="phiếu sửa và đổi trả" action="Xem lịch sử xử lý" onOpen={onOpenRepairs} />
    <StatusChart title="Lịch bảo trì" labels={maintenanceLabels} counts={maintenanceCounts} ready={machinesReady}
      unit="bộ máy đang lắp" action="Mở lịch bảo trì" onOpen={onOpenMaintenance} />
  </section>;
}
