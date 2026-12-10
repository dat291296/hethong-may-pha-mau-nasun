import { useContext, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, ChevronRight, MapPin, QrCode, RefreshCw, Wrench } from 'lucide-react';
import { useAuth } from '../../../shared/context/AuthContext.jsx';
import { WorkspaceRegionContext } from '../../../shared/hooks/useWorkspaceState.js';
import { useVietnamDate } from '../../../shared/hooks/useVietnamDate.js';
import { calendarDaysUntil } from '../../../shared/utils/dateUtils.js';
import { isUnknownSerial } from '../../equipment/lib/deviceSerial.js';
import './TechnicianWorkQueue.css';
import { inManagedRegion, isAssignedTo, repairNeedsAction, taskPriority, normalizeRegion } from '../lib/teamWorkspace.js';

function dateLabel(value) {
  if (!value) return 'Chưa đặt hạn';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function taskDescription(task) {
  if (task.label === 'Sửa chữa') return 'Kiểm tra lỗi và cập nhật kết quả xử lý';
  if (task.label === 'Chờ gửi trả') return 'Liên hệ NPP, giao trả và xác nhận hoàn tất';
  return 'Hẹn NPP, kiểm tra máy và cập nhật lịch bảo trì';
}

const EMPTY_ROWS = [];

export default function TechnicianWorkQueue({ repairTickets = EMPTY_ROWS, systemSets = EMPTY_ROWS, machinesReady = true, pointsReady = true, dataReady = true, attentionSets = EMPTY_ROWS, onOpenMachineProfile, npps = [], teamUsers = [], onNavigate, onOpenQrScan, onOpenRouteMap, onRefresh }) {
  const { user } = useAuth();
  const workspaceRegion = useContext(WorkspaceRegionContext);
  const [scope, setScope] = useState(user?.role === 'technician' ? 'MINE' : 'ALL');
  const [filter, setFilter] = useState('ALL');
  const today = useVietnamDate();

  const tasks = useMemo(() => [
    ...repairTickets.filter(repairNeedsAction).map(item => ({
      item,
      tab: 'repairs',
      code: item.ticketCode || item.id,
      title: item.nppName || 'Chưa có NPP',
      nppId: item.nppId || item.npp_id,
      npp: npps.find(npp => String(npp.id) === String(item.nppId || item.npp_id)),
      due: item.assignmentDueDate || item.slaDueAt?.slice(0, 10),
      label: item.processingStatus === 'Đã xử lý' ? 'Chờ gửi trả' : 'Sửa chữa',
      icon: Wrench,
    })),
    ...systemSets
      .filter(item => ['DA_LAP_DAT', 'BAO_THUONG_BAO_TRI'].includes(item.status) && item.nextMaintenanceDue && calendarDaysUntil(item.nextMaintenanceDue, today) != null && calendarDaysUntil(item.nextMaintenanceDue, today) <= 30)
      .map(item => ({
        item,
        tab: 'maintenance',
        code: item.setCode,
        title: item.nppName || 'Chưa có NPP',
        nppId: item.nppId || item.npp_id,
        npp: npps.find(npp => String(npp.id) === String(item.nppId || item.npp_id)),
        due: item.nextMaintenanceDue,
        label: 'Bảo trì',
        icon: CalendarClock,
      })),
  ].filter(task => inManagedRegion(task.item, user, npps, systemSets))
    .sort((a, b) => taskPriority(a, today) - taskPriority(b, today) || (a.due || '9999').localeCompare(b.due || '9999')), [repairTickets, systemSets, user, npps, today]);

  const scopedTasks = tasks.filter(task => scope !== 'MINE' || isAssignedTo(task.item, user));
  const filteredTasks = scopedTasks.filter(task => {
    if (filter === 'TODAY') return task.due === today;
    if (filter === 'OVERDUE') return task.due && task.due < today;
    if (filter === 'UPCOMING') return task.due && task.due > today;
    if (filter === 'MAINTENANCE') return task.label === 'Bảo trì';
    if (filter === 'REPAIR') return task.label !== 'Bảo trì';
    return true;
  });

  const attentionCodes = new Set(attentionSets.map(machine => machine.setCode));
  const incomplete = systemSets.filter(machine => inManagedRegion(machine, user, npps)).map(machine => {
    const npp = npps.find(item => item.id === machine.nppId);
    const fields = [];
    if (['DA_LAP_DAT', 'BAO_THUONG_BAO_TRI'].includes(machine.status)) {
      if (isUnknownSerial(machine.dispenserSerial)) fields.push('Seri máy chiết');
      if (isUnknownSerial(machine.mixerSerial)) fields.push('Seri máy lắc');
      if (isUnknownSerial(machine.printerSerial)) fields.push('Seri máy in');
      if (!machine.nextMaintenanceDue) fields.push('Hạn bảo trì');
      if (pointsReady && !npp?.phone) fields.push('Liên hệ NPP');
      if (pointsReady && !npp?.address) fields.push('Địa chỉ');
    }
    return { machine, fields, attention: attentionCodes.has(machine.setCode) };
  }).filter(item => item.fields.length || item.attention);

  const counts = {
    all: tasks.length,
    mine: tasks.filter(task => isAssignedTo(task.item, user)).length,
    overdue: scopedTasks.filter(task => task.due && task.due < today).length,
    today: scopedTasks.filter(task => task.due === today).length,
  };
  const regionLabel = user?.role === 'technician' ? normalizeRegion(user.managedRegion) || 'Chưa phân công miền' : workspaceRegion === 'ALL' ? 'Toàn quốc' : workspaceRegion;

  return (
    <section className="technician-work-queue" aria-labelledby="technician-work-queue-title">
      <header className="work-queue-hero glass-panel">
        <div>
          <h1 id="technician-work-queue-title">Việc hôm nay</h1>
          <p>{dateLabel(today)} · {user?.name || 'Kỹ thuật viên'} · {regionLabel}</p>
        </div>
        <div className="work-queue-hero-actions">
          {onOpenQrScan && <button type="button" className="btn btn-primary" onClick={onOpenQrScan}><QrCode size={18} /> Quét QR</button>}
          {onRefresh && <button type="button" className="btn btn-secondary" onClick={onRefresh} aria-label="Tải lại công việc"><RefreshCw size={18} /> Tải lại</button>}
        </div>
      </header>

      <div className="work-queue-stats" aria-label="Lọc nhanh công việc">
        {[
          ['OVERDUE', 'Quá hạn', counts.overdue, dataReady],
          ['TODAY', 'Đến hạn hôm nay', counts.today, dataReady],
          ['ALL', 'Tất cả việc', scopedTasks.length, dataReady],
          ['QUALITY', 'Hồ sơ cần bổ sung', incomplete.length, machinesReady && pointsReady],
        ].map(([key, label, count, ready]) => <button key={key} type="button" className={`work-queue-stat ${key === 'OVERDUE' && count ? 'is-danger' : ''}`} aria-pressed={filter === key} onClick={() => setFilter(key)}><strong>{ready ? count : '—'}</strong><span>{label}</span></button>)}
      </div>

      <div className="work-queue-toolbar" role="group" aria-label="Lọc công việc" hidden={filter === 'QUALITY'}>
        <div className="work-queue-segments">
          <button type="button" aria-pressed={scope === 'MINE'} onClick={() => setScope('MINE')}>Việc của tôi{dataReady && ` (${counts.mine})`}</button>
          <button type="button" aria-pressed={scope === 'ALL'} onClick={() => setScope('ALL')}>{['admin', 'viewer'].includes(user?.role) ? 'Toàn đội' : 'Trong miền'}{dataReady && ` (${counts.all})`}</button>
        </div>
        <select className="form-select" aria-label="Lọc loại công việc" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="ALL">Tất cả việc</option>
          <option value="TODAY">Hôm nay</option>
          <option value="OVERDUE">Quá hạn</option>
          <option value="UPCOMING">Sắp tới</option>
          <option value="REPAIR">Sửa chữa / gửi trả</option>
          <option value="MAINTENANCE">Bảo trì</option>
        </select>
      </div>

      {filter !== 'QUALITY' && <div className="work-queue-list" aria-live="polite">
        <div className="work-queue-list-heading"><h2>Việc cần xử lý</h2><span>{dataReady ? `${filteredTasks.length} việc` : 'Đang tải…'}</span></div>
        {filteredTasks.map(task => {
          const Icon = task.icon;
          const overdue = task.due && task.due < today;
          const owner = task.item.assignedUserId ? teamUsers.find(person => person.id === task.item.assignedUserId)?.name : task.item.technician;
          return <article className={`work-queue-card ${overdue ? 'is-overdue' : ''}`} key={`${task.tab}:${task.code}`}>
            <div className="work-queue-card-icon"><Icon size={21} aria-hidden="true" /></div>
            <div className="work-queue-card-main">
              <div className="work-queue-card-top"><span className={`badge ${overdue ? 'badge-danger' : task.due === today ? 'badge-warning' : 'badge-info'}`}>{task.label}{overdue ? ' · Quá hạn' : ''}</span><time dateTime={task.due || undefined}>{dateLabel(task.due)}</time></div>
              <h2>{task.title}</h2>
              <p><strong>{task.code}</strong> · {taskDescription(task)}</p>
              <small>Phụ trách: {owner || 'Chưa phân công'}</small>
            </div>
            <div className="work-queue-actions">
              {task.npp?.phone && <a className="btn btn-secondary" href={`tel:${task.npp.phone}`} aria-label={`Gọi ${task.title}`}>Gọi NPP</a>}
              {task.nppId && onOpenRouteMap && <button type="button" className="btn btn-secondary" onClick={() => onOpenRouteMap()}><MapPin size={16} /> Bản đồ</button>}
              <button type="button" className="btn btn-primary work-queue-open" onClick={() => onNavigate?.(task.tab, task.code)}><span>Mở việc</span><ChevronRight size={18} aria-hidden="true" /></button>
            </div>
          </article>;
        })}
        {dataReady && !filteredTasks.length && <div className="work-queue-empty glass-panel"><CheckCircle2 size={34} aria-hidden="true" /><h2>Không có việc cần xử lý</h2><p>Thử chuyển sang “Trong miền” hoặc đổi bộ lọc để xem các công việc khác.</p></div>}
      </div>}

      {filter === 'QUALITY' && <section className="work-queue-list" aria-label="Hồ sơ cần bổ sung">
        <div className="work-queue-list-heading"><h2>Hồ sơ cần bổ sung</h2><span>{regionLabel}</span></div>
        {(!machinesReady || !pointsReady) && <p role="status">Đang tải thông tin bộ máy và điểm lắp…</p>}
        {machinesReady && pointsReady && !incomplete.length && <p className="work-queue-empty glass-panel">Không có hồ sơ cần bổ sung trong phạm vi đang xem.</p>}
        {incomplete.map(({ machine, fields, attention }) => <article className="work-queue-quality-card glass-panel" key={machine.setCode}>
          <div><h3>{machine.nppName || 'Chưa xác định điểm lắp'}</h3><p>{machine.setCode}</p>
            <ul>{fields.map(field => <li key={field}>{field}</li>)}{attention && <li>Chưa ghi nhận ổn áp</li>}</ul>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => onOpenMachineProfile ? onOpenMachineProfile(machine) : onNavigate?.('assets', machine.setCode)}>Mở hồ sơ <ChevronRight size={16} aria-hidden="true" /></button>
        </article>)}
      </section>}
      {filter !== 'QUALITY' && onOpenRouteMap && filteredTasks.some(task => task.nppId) && <button type="button" className="btn btn-secondary work-queue-route" onClick={() => onOpenRouteMap()}><MapPin size={18} /> Lập tuyến công việc</button>}
    </section>
  );
}
