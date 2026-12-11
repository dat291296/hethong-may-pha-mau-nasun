import { useState } from 'react';
import { Wrench } from 'lucide-react';
import { calendarDaysUntil, formatDateVN } from '../../../shared/utils/dateUtils.js';
import { displayEquipmentCode } from '../lib/equipmentCodes.js';

function maintenanceState(days) {
  if (days === null) return ['Chưa có lịch', 'neutral'];
  if (days < 0) return ['Quá hạn', 'danger'];
  if (days <= 30) return ['Sắp đến hạn', 'warning'];
  return ['Còn hạn', 'success'];
}

export default function SoldMachineMaintenance({ machines, points, onMaintenance, canMaintain }) {
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const lastPage = Math.max(1, Math.ceil(machines.length / pageSize));
  const visiblePage = Math.min(page, lastPage);
  const today = new Date().toLocaleDateString('en-CA');
  return <section className="glass-panel sold-machine-maintenance" aria-labelledby="sold-machine-title">
    <h3 id="sold-machine-title">Máy đã bán · Bảo dưỡng</h3>
    <div className="sold-machine-cards">
      {machines.slice((visiblePage - 1) * pageSize, visiblePage * pageSize).map(machine => {
        const [label, style] = maintenanceState(calendarDaysUntil(machine.nextMaintenanceDue, today));
        return <article key={machine.setCode} className="sold-machine-card">
          <div className="sold-machine-card-heading">
            <div>
              <h4>{points.get(machine.nppId)?.name || machine.nppName || 'Chưa rõ NPP'}</h4>
              <span className="resource-muted">{displayEquipmentCode(machine)}</span>
            </div>
            <div className="filter-quick"><span className="badge badge-warning">Đã bán</span><span className={`badge badge-${style}`}>{label}</span></div>
          </div>
          <dl>
            <div><dt>Bảo dưỡng gần nhất</dt><dd>{formatDateVN(machine.lastMaintenanceDate) || '—'}</dd></div>
            <div><dt>Kỳ tiếp theo</dt><dd>{formatDateVN(machine.nextMaintenanceDue) || '—'}</dd></div>
          </dl>
          {canMaintain(machine) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onMaintenance(machine)}>
            <Wrench size={16} aria-hidden="true" /> Bảo dưỡng
          </button>}
        </article>;
      })}
    </div>
    {lastPage > 1 && <nav className="sold-machine-pages" aria-label="Trang máy đã bán">
      <button type="button" className="btn btn-secondary" disabled={visiblePage === 1} onClick={() => setPage(visiblePage - 1)}>Trang trước</button>
      <span>Trang {visiblePage} / {lastPage}</span>
      <button type="button" className="btn btn-secondary" disabled={visiblePage === lastPage} onClick={() => setPage(visiblePage + 1)}>Trang sau</button>
    </nav>}
  </section>;
}
