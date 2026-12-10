import React, { useState } from 'react';
import { machineLifecycleEvents, deviceProvenanceEvents } from '../lib/machineProvenance.js';
import { EQUIPMENT_SLOTS, resolveEquipmentSlot } from '../lib/equipmentReplacement.js';
import { displayEquipmentCode } from '../lib/equipmentCodes.js';
import { machineLocation, OPERATING_LABELS, WAREHOUSE_LABELS } from '../lib/machineLifecycle.js';
import './machineProvenance.css';

function Timeline({ items }) {
  if (!items.length) return <p className="provenance-empty">Chưa đủ lịch sử để xác định. Chỉ hiển thị các bản ghi liên kết chắc chắn trong phạm vi dữ liệu được phép xem.</p>;
  return <ol className="provenance-timeline">{items.map(item => {
    const date = new Date(item.at);
    const valid = Number.isFinite(date.getTime());
    return <li key={item.key}>
      <time dateTime={valid ? date.toISOString() : undefined}>{valid ? date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Chưa ghi nhận thời gian'}</time>
      <h4>{item.title}</h4><strong>{item.point}</strong><p>{item.detail}</p>
      {item.actor && <p>Người thực hiện: {item.actor}</p>}
      <small>Mã bản ghi: {item.evidence}</small>
    </li>;
  })}</ol>;
}

export default function MachineProvenance({ mode, machine, profile, equipment, points = [], auditLogs = [], replacementEvents = [], historyError = '', loading = false }) {
  const [category, setCategory] = useState('dispenser');
  const slot = resolveEquipmentSlot(machine, category, equipment[category] || []);
  const items = mode === 'lifecycle' ? machineLifecycleEvents(machine, auditLogs, replacementEvents, points)
    : deviceProvenanceEvents(category, slot.device, replacementEvents, points);
  const parent = points.find(point => point.id === profile?.npp?.parentNppId);
  return <section className="machine-provenance" aria-label={mode === 'lifecycle' ? 'Vòng đời bộ máy' : 'Nguồn gốc thiết bị'}>
    <div className="provenance-summary">
      <div><small>Vị trí hiện tại</small><strong>{machineLocation(machine, profile?.npp)}</strong></div>
      <div><small>Điểm lắp / NPP chủ quản</small><strong>{profile?.npp?.pointType === 'C2' ? `C2 · ${parent?.name || profile.npp.parentNppId || 'Chưa xác định NPP'}` : profile?.npp?.name || 'Không có điểm đang lắp'}</strong></div>
      <div><small>Tình trạng hiện tại</small><strong>{WAREHOUSE_LABELS[machine.warehouseState] || OPERATING_LABELS[machine.operatingState] || 'Chưa xác nhận'}</strong></div>
    </div>
    {loading && <p role="status">Đang tải lịch sử…</p>}
    {historyError && <p role="alert" className="provenance-warning">{historyError}</p>}
    <h3>{mode === 'lifecycle' ? 'Hành trình bộ máy' : 'Truy xuất từng thiết bị'}</h3>
    <p className="resource-muted">Mới nhất trước · Chỉ đọc · Lịch sử có thể chưa đầy đủ, không suy diễn các mốc bị thiếu.</p>
    {mode === 'origins' && <>
      <label className="provenance-picker">Thiết bị cần xem<select className="form-select" value={category} onChange={event => setCategory(event.target.value)}>
        {EQUIPMENT_SLOTS.map(spec => <option key={spec.category} value={spec.category}>{spec.label}</option>)}
      </select></label>
      <div className="provenance-device">{slot.device ? <><strong>{displayEquipmentCode(slot.device)} · {slot.device.model || slot.device.type || 'Chưa có model'}</strong><small>Định danh: {slot.device.id} · Hiện thuộc bộ {displayEquipmentCode(machine)}</small></> : <p>{slot.state === 'conflict' ? 'Liên kết chưa khớp — cần đối soát trước khi truy xuất.' : 'Chưa gán thiết bị vào bộ này.'}</p>}</div>
      <p className="provenance-warning">Các mốc dưới đây xác nhận lần lắp / tháo theo lịch sử thay thiết bị. Không khẳng định đây là nguồn gốc đầu tiên; lịch sử bộ máy không tự động trở thành lịch sử của mọi thiết bị đang gắn.</p>
    </>}
    <Timeline items={items} />
  </section>;
}
