import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { userErrorMessage } from '../../../shared/security/userError.js';
import React, { useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../shared/context/AuthContext';
import { useFormDraft } from '../../../shared/hooks/useFormDraft';
import DraftNotice from '../../../shared/components/DraftNotice';
import SafePortal from '../../../shared/components/SafePortal';
import { maintenanceNotes, maintenanceSteps } from '../../equipment/lib/machineWorkspace';
import { compressImage } from '../../../shared/utils/imageCompressor';
import { mapWithConcurrency } from '../../../shared/utils/mapWithConcurrency.js';
import { validateDocumentFile } from '../../handbook/lib/technicalResources';
import {validateMaintenanceChecklist} from '../../fieldwork/lib/fieldCommands.js';

export default function MaintenanceChecklist({ onReturnToProfile, machine, onSave, onClose }) {
  const operationId = useRef(crypto.randomUUID());
  const steps = maintenanceSteps(machine.dispenserModel);
  const [results, setResults] = useState(steps.map(() => ''));
  const [date, setDate] = useState(new Date().toLocaleDateString('en-CA'));
  const [parts, setParts] = useState('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState({ before: [], after: [] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { user } = useAuth();
  const [expectedRevision,setExpectedRevision]=useState(machine.dbRevision||machine.updatedAt||null);
  const draftValue = useMemo(() => ({ model: machine.dispenserModel, serial: machine.dispenserSerial, expectedRevision, operationId: operationId.current, results, date, parts, notes, photos }), [machine.dispenserModel, machine.dispenserSerial, expectedRevision, results, date, parts, notes, photos]);
  const draft = useFormDraft(`${user.id}:maintenance:${machine.setCode}`, draftValue, true, saved => {
    if (saved.results?.length !== steps.length || saved.model !== machine.dispenserModel || saved.serial !== machine.dispenserSerial) {
      setError('Thông tin máy đã thay đổi từ lúc lưu nháp. Hãy đánh giá lại checklist cho đúng máy.'); return false;
    }
    operationId.current = saved.operationId || crypto.randomUUID();
    setExpectedRevision(saved.expectedRevision||null);
    setResults(saved.results); setDate(saved.date); setParts(saved.parts || ''); setNotes(saved.notes || ''); setPhotos(saved.photos || { before: [], after: [] });
  });
  async function selectPhotos(event, phase) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    setError(''); setBusy(true);
    try {
      if (files.length > 3) throw new Error('Tối đa 3 ảnh cho mỗi giai đoạn.');
      const images = await mapWithConcurrency(files, 2, async file => {
        await validateDocumentFile(file);
        return compressImage(file);
      });
      setPhotos(previous => ({ ...previous, [phase]: images }));
    } catch (err) { setError(userErrorMessage(err)); } finally { setBusy(false); }
  }
  async function save(event) {
    event.preventDefault(); if (busy) return;
    setError(''); setBusy(true);
    try {
      const next = new Date(`${date}T12:00:00`);
      if (!date || Number.isNaN(next.getTime()) || date > new Date().toLocaleDateString('en-CA')) throw new Error('Ngày bảo trì không hợp lệ hoặc nằm trong tương lai.');
      next.setFullYear(next.getFullYear() + 1);
      const offset = (machine.installationPhotos || []).length;
      const indexes = (start, count) => Array.from({ length: count }, (_, index) => `#${start + index + 1}`).join(', ');
      const summary = `Ảnh trong hồ sơ: trước ${indexes(offset, photos.before.length) || 'chưa có'}; sau ${indexes(offset + photos.before.length, photos.after.length) || 'chưa có'}.`;
      const checklist={version:1,model:machine.dispenserModel||'',serial:machine.dispenserSerial||'',steps:steps.map((label,index)=>({id:String(index+1),label,result:results[index]}))};
      validateMaintenanceChecklist(checklist);
      await draft.flush();
      const outcome=await onSave({ operationId: operationId.current, expectedRevision, checklist, setCode: machine.setCode, lastMaintenanceDate: date, nextMaintenanceDue: next.toLocaleDateString('en-CA'), notes: maintenanceNotes(machine.dispenserModel, results, parts, notes, summary), photos: [...photos.before, ...photos.after], hasIssues: results.includes('ISSUE') });
      if(outcome?.queued)window.dispatchEvent(new CustomEvent('nasun-field-notice',{detail:'Checklist đã lưu trên thiết bị, đang chờ server xác nhận. Chưa cập nhật lịch bảo trì.'}));
      await draft.clear().catch(() => console.warn('[MaintenanceChecklist] Draft cleanup failed'));
      onClose();
    } catch (err) { console.error('[MaintenanceChecklist] Save failed', err.code || err.name); setError(userErrorMessage(err) || 'Không lưu được bảo trì.'); } finally { setBusy(false); }
  }
  return <SafePortal><div className="modal-overlay"><div className="modal-content machine-checklist"><div className="modal-header"><h3>Bảo trì · {displayEquipmentCode(machine)}</h3><button className="btn btn-secondary" disabled={busy} onClick={async () => { try { await draft.flush(); onClose(); } catch(err) { setError(userErrorMessage(err)); } }}>{onReturnToProfile ? '← Quay lại hồ sơ máy' : 'Đóng'}</button></div><form onSubmit={save}><div className="modal-body"><DraftNotice draft={draft} /><p>{machine.nppName} · {machine.dispenserModel} · {machine.dispenserSerial}</p><p className="resource-muted">Đối chiếu hướng dẫn hãng trước khi thao tác. Có lỗi sẽ giữ trạng thái cần bảo trì.</p>{error && <p role="alert" className="resource-error">{error}</p>}<label>Ngày bảo trì<input type="date" className="form-input" required value={date} disabled={busy || Boolean(draft.existing)} onChange={event => setDate(event.target.value)} /></label>{steps.map((step, index) => <label className="checklist-row" key={step}><span>{index + 1}. {step}</span><select aria-label={step} className="form-select" required disabled={busy || Boolean(draft.existing)} value={results[index]} onChange={event => setResults(previous => previous.map((value, position) => position === index ? event.target.value : value))}><option value="">Chưa đánh giá</option><option value="PASS">Đạt</option><option value="ISSUE">Có lỗi</option><option value="NA">Không áp dụng</option></select></label>)}<label>Vật tư sử dụng<input className="form-input" maxLength={500} disabled={busy || Boolean(draft.existing)} value={parts} onChange={event => setParts(event.target.value)} /></label><label>Ghi chú<textarea className="form-textarea" maxLength={1500} disabled={busy || Boolean(draft.existing)} value={notes} onChange={event => setNotes(event.target.value)} /></label>{['before', 'after'].map(phase => <label className="checklist-row" key={phase}><span>Ảnh {phase === 'before' ? 'trước' : 'sau'} bảo trì ({photos[phase].length}/3)</span><input type="file" accept=".jpg,.jpeg,.png,.webp" multiple disabled={busy || Boolean(draft.existing)} onChange={event => selectPhotos(event, phase)} /><div className="checklist-photos">{photos[phase].map((url, index) => <img key={index} src={url} alt={`${phase === 'before' ? 'Trước' : 'Sau'} bảo trì ${index + 1}`} />)}</div></label>)}</div><div className="modal-footer"><button className="btn btn-primary" disabled={busy || Boolean(draft.existing)}>{busy ? 'Đang lưu...' : 'Lưu checklist bảo trì'}</button></div></form></div></div></SafePortal>;
}
