import { useEffect, useState } from 'react';
import { userErrorMessage } from '../../../shared/security/userError.js';
import { displayEquipmentCode } from '../lib/equipmentCodes.js';
import { downtimeLabel, hasInstalledPoint, machineLocation, OPERATING_LABELS, warehouseLabel, WAREHOUSE_LABELS, WAREHOUSE_REGIONS } from '../lib/machineLifecycle.js';
import { normalizeRegion } from '../../../shared/workspace/regions.js';
import './machineLifecycleWorkspace.css';

const vietnamTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
const inputTime = value => value ? vietnamTime.format(new Date(value)).replace(' ', 'T') : '';
const parseTime = value => value ? new Date(`${value}:00+07:00`).toISOString() : null;
const formatTime = value => value ? vietnamTime.format(new Date(value)) : 'Chưa hẹn';
const warehouseActions = {
  WAITING_RECEIPT: [['WAITING_SERVICE', 'Xác nhận đã nhận']],
  WAITING_SERVICE: [['SERVICING', 'Bắt đầu bảo dưỡng']],
  REJECTED: [['SERVICING', 'Bảo dưỡng lại']],
  SERVICING: [['READY', 'Xác nhận kiểm tra đạt'], ['REJECTED', 'Ghi nhận chưa đạt']],
};

function LifecycleEditor({ set, technicians, onSave, onClose }) {
  const [ownership, setOwnership] = useState(set.ownership || '');
  const [condition, setCondition] = useState(set.operatingState || '');
  const [technician, setTechnician] = useState(set.serviceTechnician || '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const installed = hasInstalledPoint(set);
  const wasDown = ['STOPPED', 'EXTERNAL_REPAIR'].includes(set.operatingState);
  const isDown = ['STOPPED', 'EXTERNAL_REPAIR'].includes(condition);
  const recovered = wasDown && ['RUNNING', 'DEGRADED'].includes(condition);
  const nextActions = warehouseActions[set.warehouseState] || [];

  async function save(event) {
    event.preventDefault();
    if (saving) return;
    const values = new FormData(event.currentTarget);
    const appointment = values.get('appointment') || '';
    const warehouseState = event.nativeEvent.submitter?.value || undefined;
    if ((warehouseState || appointment !== inputTime(set.serviceAppointmentAt)) && !note.trim()) {
      setMessage('Nhập lý do đổi hẹn hoặc kết quả thực hiện.');
      return;
    }
    setSaving(true);
    setMessage('');
    try {
      const start = isDown || recovered ? parseTime(values.get('stoppedAt')) : set.stoppedAt;
      const end = recovered && start ? parseTime(values.get('restoredAt')) : isDown ? null : set.restoredAt;
      if (recovered && start && (!end || end < start)) throw new Error('Nhập thời điểm máy chạy lại sau mốc ngừng máy.');
      if (isDown && set.operatingState === 'EXTERNAL_REPAIR' && condition === 'STOPPED' && !note.trim()) throw new Error('Ghi nhận máy đã được trả về điểm và lý do còn ngừng.');
      if ([start, end].some(value => value && Date.parse(value) > Date.now())) throw new Error('Thời điểm ngừng hoặc chạy lại phải là thời gian đã xảy ra.');
      const updates = { ownership: ownership || null, lifecycleNote: note.trim() };
      if (warehouseState) updates.warehouseState = warehouseState;
      if (installed) Object.assign(updates, {
        operatingState: condition || null, stoppedAt: start, restoredAt: end,
        serviceAppointmentAt: parseTime(appointment), serviceTechnician: technician,
      });
      await onSave(set, updates);
      onClose();
    } catch (error) {
      setMessage(userErrorMessage(error, 'Chưa lưu được. Tải lại hồ sơ để đối chiếu rồi thử lại.'));
    } finally {
      setSaving(false);
    }
  }

  return <form className="lifecycle-editor" onSubmit={save}>
    <div className="responsive-form-grid">
      <label>Hình thức sở hữu
        <select className="form-select" value={ownership} onChange={event => setOwnership(event.target.value)} disabled={Boolean(set.ownership)}>
          <option value="">Chưa xác nhận</option><option value="COMPANY">Công ty cấp</option><option value="CUSTOMER">Khách đã mua</option>
        </select>
      </label>
      {installed && <>
        <label>Tình trạng vận hành
          <select className="form-select" value={condition} onChange={event => setCondition(event.target.value)}>
            <option value="">Chưa xác nhận</option>
            {Object.entries(OPERATING_LABELS).filter(([value]) => value !== 'EXTERNAL_REPAIR' || ownership === 'CUSTOMER')
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {(isDown || recovered) && <label>Bắt đầu ngừng máy (giờ Việt Nam)
          <input className="form-input" type="datetime-local" name="stoppedAt" defaultValue={wasDown ? inputTime(set.stoppedAt) : ''} />
        </label>}
        {recovered && <label>Hoạt động trở lại (giờ Việt Nam)
          <input className="form-input" type="datetime-local" name="restoredAt" defaultValue={inputTime(set.restoredAt)} />
        </label>}
        <label>Ngày giờ hẹn xử lý (giờ Việt Nam)
          <input className="form-input" type="datetime-local" name="appointment" defaultValue={inputTime(set.serviceAppointmentAt)} />
        </label>
        <label>Kỹ thuật viên xử lý
          <select className="form-select" value={technician} onChange={e => setTechnician(e.target.value)}>
            <option value="">Chưa phân công</option>
            {technician && !technicians.some(item => item.name === technician) && <option value={technician}>{technician}</option>}
            {technicians.map(item => <option key={item.id || item.name} value={item.name}>{item.name}</option>)}
          </select>
        </label>
      </>}
    </div>
    <label>Ghi chú xử lý, lý do đổi hẹn hoặc kết quả kiểm tra
      <textarea className="form-input" maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
    </label>
    {message && <p role="alert" className="resource-error">{message}</p>}
    <div className="lifecycle-actions">
      {nextActions.map(([state, label]) => <button className="btn btn-primary" key={state} value={state} disabled={saving}>{label}</button>)}
      {(installed || !set.ownership) && <button className="btn btn-primary" disabled={saving}>Lưu cập nhật</button>}
      <button className="btn btn-secondary" type="button" onClick={onClose} disabled={saving}>Đóng</button>
    </div>
  </form>;
}

export default function MachineLifecycleWorkspace({ sets, warehouseSets = sets, points, auditLogs, technicians, onSave, canEdit, demo, loading, error }) {
  const [view, setView] = useState('installed');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('ALL');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const pointById = new Map(points.map(point => [point.id, point]));
  const setByCode = new Map(warehouseSets.map(set => [set.setCode, set]));
  const rows = view === 'installed' ? sets.filter(hasInstalledPoint) : warehouseSets.filter(set =>
    set.status === 'TRONG_KHO' && (warehouseFilter === 'ALL' || normalizeRegion(set.region) === warehouseFilter));
  const matches = values => values.some(value => String(value || '').toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  const visibleRows = rows.filter(set => matches([displayEquipmentCode(set), set.nppName, set.region, pointById.get(set.nppId)?.name]));
  const withdrawals = auditLogs.filter(log => log.type?.startsWith('THU HỒI') && matches([log.setCode, log.nppName, log.nppId]));
  const installedPoints = new Set(sets.filter(hasInstalledPoint).map(set => set.nppId));

  return <section className="glass-panel lifecycle-workspace">
    <h2>Vòng đời bộ máy</h2>
    {demo && <p role="status">Bản local · Dữ liệu mẫu</p>}
    {error && <p role="alert" className="resource-error">{error}</p>}
    <div className="lifecycle-actions" aria-label="Xem vòng đời bộ máy">
      {[['installed', 'Tại điểm lắp'], ['stock', 'Kho ba miền'], ['history', 'Lịch sử thu hồi']].map(([key, label]) =>
        <button key={key} type="button" className={view === key ? 'btn btn-primary' : 'btn btn-secondary'}
          aria-pressed={view === key} onClick={() => { setView(key); setEditing(''); }}>{label}</button>)}
    </div>
    {view === 'stock' && <div className="lifecycle-actions" role="group" aria-label="Lọc theo kho nhận">
      {[['ALL', 'Tất cả'], ...WAREHOUSE_REGIONS.map(region => [region, warehouseLabel(region)]), ['', 'Chưa rõ kho']].map(([value, label]) =>
        <button type="button" key={value} className={warehouseFilter === value ? 'btn btn-primary' : 'btn btn-secondary'}
          aria-pressed={warehouseFilter === value} onClick={() => { setWarehouseFilter(value); setEditing(''); }}>{label}</button>)}
    </div>}
    <input type="search" aria-label="Tìm trong vòng đời bộ máy" className="form-input" placeholder="Tìm mã bộ máy, điểm lắp…" value={search} onChange={e => setSearch(e.target.value)} />
    {loading && <p role="status">Đang tải hồ sơ…</p>}
    {view === 'history' ? (
      withdrawals.length ? <ul className="lifecycle-list">{withdrawals.map(log => {
        const set = setByCode.get(log.setCode);
        const recordedRegion = log.notes?.match(/^Kho miền (Bắc|Trung|Nam) ·/)?.[1];
        const destination = (recordedRegion ? warehouseLabel(`Miền ${recordedRegion}`) : '')
          || (set?.withdrawnPointId === log.nppId && set.warehouseState ? warehouseLabel(set.region) : '');
        return <li key={log.id}><strong>{log.nppName || log.nppId} · {set ? displayEquipmentCode(set) : log.setCode}</strong>
          <div>{log.timestamp ? formatTime(log.timestamp) : 'Chưa rõ thời điểm'} · {installedPoints.has(log.nppId) ? 'Điểm đang có máy' : 'Điểm không còn bộ máy'}{destination && ` · ${destination}`}</div>
          <div>{log.reason}</div></li>;
      })}</ul> : <p>Chưa có phiếu thu hồi phù hợp.</p>
    ) : visibleRows.length ? <ul className="lifecycle-list">{visibleRows.map(set => {
      const overdue = set.serviceAppointmentAt && Date.parse(set.serviceAppointmentAt) < now;
      const down = ['STOPPED', 'EXTERNAL_REPAIR'].includes(set.operatingState);
      return <li key={set.setCode}>
        <div className="lifecycle-item-heading">
          <strong>{displayEquipmentCode(set)} · {machineLocation(set, pointById.get(set.nppId))}</strong>
          {canEdit(set) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(editing === set.setCode ? '' : set.setCode)}>Cập nhật bộ máy {displayEquipmentCode(set)}</button>}
        </div>
        <div>{view === 'stock' ? WAREHOUSE_LABELS[set.warehouseState] || 'Chưa lắp' : OPERATING_LABELS[set.operatingState] || 'Chưa xác nhận vận hành'} · {set.ownership === 'CUSTOMER' ? 'Khách đã mua' : set.ownership === 'COMPANY' ? 'Công ty cấp' : 'Chưa xác nhận sở hữu'}</div>
        {set.lifecycleNote && <div>{set.lifecycleNote}</div>}
        {view === 'installed' && <>
          {(down || set.restoredAt) && <div>{down ? 'Đang ngừng' : 'Lần ngừng gần nhất'} · {downtimeLabel(set, now)}</div>}
          <div>Hẹn xử lý · {formatTime(set.serviceAppointmentAt)}{overdue && ' · Quá hẹn'}{set.serviceTechnician && ` · ${set.serviceTechnician}`}</div>
        </>}
        {editing === set.setCode && <LifecycleEditor key={set.setCode} set={set} technicians={technicians} onSave={onSave} onClose={() => setEditing('')} />}
      </li>;
    })}</ul> : <p>Chưa có bộ máy phù hợp.</p>}
  </section>;
}
