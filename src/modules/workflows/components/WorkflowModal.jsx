import { isSoldMachine } from '../../equipment/lib/assetOwnership.js';
import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { normalizeRegion } from '../../../shared/workspace/regions.js';
import { canInstallFromWarehouse, warehouseLabel, withdrawalWarehouseOptions, WAREHOUSE_REGIONS } from '../../equipment/lib/machineLifecycle.js';
import { userErrorMessage } from '../../../shared/security/userError.js';
import React, { useEffect, useState, useRef, useMemo } from 'react';
import { isDevelopmentFallback } from '../../../shared/data-access/supabase.js';
import { useFormDraft } from '../../../shared/hooks/useFormDraft.js';
import DraftNotice from '../../../shared/components/DraftNotice.jsx';
import { validateDocumentFile } from '../../handbook/lib/technicalResources.js';
import { ArrowLeftRight, Printer, Camera, X, Search } from 'lucide-react';
import { compressImage } from '../../../shared/utils/imageCompressor.js';
import { mapWithConcurrency } from '../../../shared/utils/mapWithConcurrency.js';
import { fetchAllRows } from '../../../shared/data-access/paginatedQuery.js';
import { safeQuery } from '../../../shared/data-access/supabase.js';
import { canEditRegion } from '../../../shared/workspace/workspaceFilters.js';
import { useAuth } from '../../../shared/context/AuthContext.jsx';
import { useModalScrollLock } from '../../../shared/hooks/useModalScrollLock.js';

export default function WorkflowModal({
  brand = 'ALL',
  mode, // 'INSTALL' | 'WITHDRAW' | 'TRANSFER'
  systemSets,
  npps,
  onClose,
  onSubmitInstall,
  onSubmitWithdraw,
  onSubmitTransfer,
  onPrintProtocol,
  isDateLocked = () => false
}) {
  useModalScrollLock(true);
  const { user } = useAuth();
  const isRegionRestricted = ['manager', 'technician', 'qc'].includes(user?.role) && user?.managedRegion !== 'Toàn Quốc';
  const myRegion = user?.managedRegion;

  // Filter lists based on region restriction
  const filteredNpps = isRegionRestricted 
    ? npps.filter(n => n.region === myRegion) 
    : npps;

  const filteredSets = systemSets.filter(set => !isSoldMachine(set) && (!isRegionRestricted || set.region === myRegion));
  // Common states
  const [selectedSetCode, setSelectedSetCode] = useState('');
  const [requestedWarehouse, setRequestedWarehouse] = useState('');
  const checkWithdrawalCatalog = mode === 'WITHDRAW' && ['technician', 'admin'].includes(user?.role) && !isDevelopmentFallback;
  const [withdrawalCatalogUnavailable, setWithdrawalCatalogUnavailable] = useState(false);
  const nationalWithdrawal = checkWithdrawalCatalog && user?.role === 'technician' && !withdrawalCatalogUnavailable;
  const [nationalMachines, setNationalMachines] = useState(null);
  const [machineListError, setMachineListError] = useState(false);
  const [confirmedCompanyOwnership, setConfirmedCompanyOwnership] = useState(false);
  useEffect(() => {
    if (!checkWithdrawalCatalog) return;
    let active = true;
    void fetchAllRows(client => client.rpc('list_withdrawal_machines').order('setCode'),
      safeQuery, 'withdrawalMachines', { key: 'setCode' }).then(({ data, error }) => {
        if (active) {
          const catalogMissing = error?.code === 'PGRST202';
          setWithdrawalCatalogUnavailable(catalogMissing);
          setNationalMachines(data || []);
          setMachineListError(Boolean(error) && !catalogMissing);
        }
      }).catch(() => { if (active) setMachineListError(true); });
    return () => { active = false; };
  }, [checkWithdrawalCatalog]);

  const withdrawalMachines = nationalWithdrawal
    ? (nationalMachines || []).filter(set => brand === 'ALL' || set.brand === brand)
    : systemSets;
  const selectedSet = (mode === 'WITHDRAW' ? withdrawalMachines : systemSets).find(set => set.setCode === selectedSetCode);
  const sourcePoint = npps.find(point => point.id === selectedSet?.nppId)
    || (nationalWithdrawal && selectedSet ? { id: selectedSet.nppId, name: selectedSet.nppName, region: selectedSet.region } : null);
  const sourceRegion = normalizeRegion(sourcePoint?.region || selectedSet?.region);
  const withdrawalRegion = mode === 'WITHDRAW' ? normalizeRegion(sourcePoint?.region) : '';
  const [technicianId, setTechnicianId] = useState('');
  const [directory, setDirectory] = useState(null);
  const [directoryRetry, setDirectoryRetry] = useState(0);
  const currentDirectory = directory?.region === withdrawalRegion ? directory : null;
  const isCurrentOperator = user?.role === 'technician'
    || (user?.role === 'admin' && (isDevelopmentFallback || (nationalMachines !== null && !withdrawalCatalogUnavailable)));
  const withdrawalTechnician = isCurrentOperator
    ? { id: user.id, full_name: user.name || user.full_name }
    : currentDirectory?.rows.find(row => row.id === technicianId);
  useEffect(() => {
    if (!withdrawalRegion || isCurrentOperator) return;
    let active = true;
    const loadDirectory = async () => {
      const demoRows = [{ id: `00000000-0000-4000-8000-00000000000${WAREHOUSE_REGIONS.indexOf(withdrawalRegion) + 1}`,
        full_name: `Kỹ thuật viên mẫu · ${withdrawalRegion}` }];
      try {
        const { data, error } = isDevelopmentFallback ? { data: demoRows } :
          await fetchAllRows(client => client.rpc('list_withdrawal_technicians', { p_region: withdrawalRegion })
            .order('full_name').order('id'), safeQuery, 'withdrawalTechnicians', { key: 'id' });
        if (error) throw error;
        if (active) setDirectory({ region: withdrawalRegion, rows: data || [], failed: false });
      } catch {
        if (active) setDirectory({ region: withdrawalRegion, rows: [], failed: true });
      }
    };
    void loadDirectory();
    return () => { active = false; };
  }, [withdrawalRegion, directoryRetry, isCurrentOperator]);
  const warehouseOptions = withdrawalWarehouseOptions(user, sourceRegion);
  const warehouseRegion = warehouseOptions.includes(requestedWarehouse) ? requestedWarehouse : sourceRegion;
  const [targetNppId, setTargetNppId] = useState('');
  const [technician, setTechnician] = useState(user?.name || user?.full_name || '');
  const [handoverDate, setHandoverDate] = useState(new Date().toISOString().split('T')[0]);
  const [reason, setReason] = useState('');
  const [withdrawNppSearch, setWithdrawNppSearch] = useState('');
  const [transferSourceSearch, setTransferSourceSearch] = useState('');
  const [transferTargetSearch, setTransferTargetSearch] = useState('');
  const [notes, setNotes] = useState('');
  const [stabilizerBrand, setStabilizerBrand] = useState('Lioa 2000VA');
  const [hasStabilizer, setHasStabilizer] = useState(true);

  // Photos captured/uploaded by technician during installation/withdrawal
  const [photos, setPhotos] = useState([]);

  // For withdrawal
  const [deviceCondition, setDeviceCondition] = useState('Bình thường - Đang chạy tốt');
  const operationId = useRef(crypto.randomUUID());
  const submitting = useRef(false);
  const [busy,setBusy] = useState(false);
  const [saveError,setSaveError] = useState('');
  const [confirmedContext,setConfirmedContext]=useState('');
  const selectedRevision = selectedSet?.dbRevision || selectedSet?.updatedAt || null;
  const confirmationContext=JSON.stringify([mode,selectedSetCode,selectedRevision,targetNppId,handoverDate,warehouseRegion,withdrawalTechnician?.id || technicianId,confirmedCompanyOwnership]);
  const draftValue = useMemo(() => ({operationId:operationId.current,selectedSetCode,targetNppId,technician,technicianId,handoverDate,reason,notes,stabilizerBrand,hasStabilizer,photos,deviceCondition,requestedWarehouse}),
    [selectedSetCode,targetNppId,technician,technicianId,handoverDate,reason,notes,stabilizerBrand,hasStabilizer,photos,deviceCondition,requestedWarehouse]);
  const draft = useFormDraft(`${user?.id}:workflow:${mode}`,draftValue,true,saved=>{
    if ((saved.selectedSetCode && !(mode === 'WITHDRAW' ? withdrawalMachines : filteredSets).some(item=>item.setCode===saved.selectedSetCode)) ||
      (saved.targetNppId && !filteredNpps.some(item=>item.id===saved.targetNppId))) {
      setSaveError('Máy hoặc NPP của bản nháp không còn trong phạm vi được phép. Giữ bản nháp để đối chiếu.'); return false;
    }
    operationId.current=saved.operationId || crypto.randomUUID();
    setSelectedSetCode(saved.selectedSetCode || '');setTargetNppId(saved.targetNppId || '');setTechnician(saved.technician || '');setTechnicianId(saved.technicianId || '');
    setHandoverDate(saved.handoverDate || '');setReason(saved.reason || '');setNotes(saved.notes || '');
    setStabilizerBrand(saved.stabilizerBrand || '');setHasStabilizer(Boolean(saved.hasStabilizer));setPhotos(saved.photos || []);
    setDeviceCondition(saved.deviceCondition || '');setRequestedWarehouse(saved.requestedWarehouse || '');return true;
  });
  const closeSafely = async()=>{if(submitting.current)return;try {await draft.flush();onClose();}catch(error){setSaveError(userErrorMessage(error));}};

  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files);
    if (files.length + photos.length > 6) { setSaveError('Tối đa 6 ảnh cho một nghiệp vụ.'); return; }
    const outcomes = await mapWithConcurrency(files, 2, async file => {
      try {
        const checked = await validateDocumentFile(file);
        if (!checked.mime.startsWith('image/')) throw new Error('Chỉ nhận tệp ảnh.');
        return { image: await compressImage(file), file };
      } catch (err) {
        return { error: err, file };
      }
    });
    const images = outcomes.filter(outcome => outcome.image).map(outcome => outcome.image);
    if (images.length) setPhotos(previous => [...previous, ...images]);
    for (const { error, file } of outcomes.filter(outcome => outcome.error)) {
      console.error('Error compressing image:', error);
      alert(`Không thể thêm ảnh ${file.name}: ${userErrorMessage(error)}`);
    }
  };

  const handleRemovePhoto = (index) => {
    setPhotos(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting.current || draft.existing) return;
    submitting.current=true;setBusy(true);setSaveError('');
    try {
    if(!navigator.onLine||confirmedContext!==confirmationContext)throw new Error('Kết nối mạng, đối chiếu bộ máy/NPP rồi tích xác nhận trước khi thực hiện.');
    await draft.flush();

    if (isDateLocked(handoverDate)) {
      alert(`Thao tác bị khóa: Tháng ${handoverDate.substring(0, 7)} đã chốt sổ kế toán!`);
      return;
    }

    if (isSoldMachine(selectedSet)) throw new Error('Máy đã bán chỉ theo dõi bảo dưỡng.');
    if (mode === 'INSTALL') {
      if (!selectedSetCode || !targetNppId) {
        alert('Vui lòng chọn đầy đủ Bộ máy và Nhà Phân Phối!');
        return;
      }
      const dateObj = new Date(handoverDate);
      dateObj.setFullYear(dateObj.getFullYear() + 1);
      const nextDue = dateObj.toISOString().split('T')[0];

      await onSubmitInstall({
        expectedRevision:selectedRevision,confirmedOnline:true,
        operationId:operationId.current,
        setCode: selectedSetCode,
        nppId: targetNppId,
        technician,
        installedDate: handoverDate,
        nextMaintenanceDue: nextDue,
        stabilizer: hasStabilizer ? `${stabilizerBrand} (NPP tự mua)` : 'Chưa có ổn áp (Cảnh báo)',
        notes,
        installationPhotos: photos
      });
    } else if (mode === 'WITHDRAW') {
      if (!warehouseOptions.includes(warehouseRegion)) throw new Error('Chọn kho miền nhận bộ máy trước khi xác nhận.');
      if (!withdrawalTechnician) throw Object.assign(new Error('WITHDRAW_TECHNICIAN_REQUIRED'), { code: 'NWT01' });
      if (!selectedSetCode || !reason) {
        alert('Vui lòng chọn Bộ máy cần thu hồi và nhập Lý do thu hồi!');
        return;
      }
      if (!nationalWithdrawal && (!canEditRegion(user, withdrawalRegion) || !canEditRegion(user, selectedSet?.region))) {
        throw new Error('Chọn tài khoản kỹ thuật viên đang hoạt động trong miền của NPP.');
      }
      if (selectedSet?.ownership == null && !confirmedCompanyOwnership) {
        throw new Error('Xác nhận bộ máy thuộc công ty trước khi thu hồi.');
      }
      await onSubmitWithdraw({
        expectedRevision:selectedRevision,confirmedOnline:true,
        operationId:operationId.current,
        setCode: selectedSetCode,
        reason,
        deviceCondition,
        warehouseRegion,
        technician: withdrawalTechnician.full_name,
        technicianId: withdrawalTechnician.id,
        confirmedCompanyOwnership,
        sourceRegion: selectedSet.region,
        sourceNppId: selectedSet.nppId,
        sourceNppName: sourcePoint?.name || selectedSet.nppName,
        withdrawDate: handoverDate,
        notes,
        photos
      });
    } else if (mode === 'TRANSFER') {
      if (!selectedSetCode || !targetNppId) {
        alert('Vui lòng chọn Bộ máy và Nhà Phân Phối đích!');
        return;
      }
      await onSubmitTransfer({
        expectedRevision:selectedRevision,confirmedOnline:true,
        operationId:operationId.current,
        setCode: selectedSetCode,
        newNppId: targetNppId,
        reason,
        technician,
        transferDate: handoverDate,
        notes,
        photos
      });
    }
    await draft.clear().catch(() => console.warn('[Workflow] Draft cleanup failed after submission'));
    onClose();
    } catch(error) {setSaveError(userErrorMessage(error) || 'Không lưu được nghiệp vụ. Bản nháp được giữ nguyên.');}
    finally {submitting.current=false;setBusy(false);}
  };

  const targetNpp = npps.find(n => n.id === targetNppId);
  const naturalCompare = (a, b, key) => String(a?.[key] || '').localeCompare(String(b?.[key] || ''), undefined, { numeric: true, sensitivity: 'base' });
  const compareSystemByNpp = (a, b) => {
    const nppIdDelta = naturalCompare(a, b, 'nppId');
    if (nppIdDelta !== 0) return nppIdDelta;
    const nppNameDelta = naturalCompare(a, b, 'nppName');
    return nppNameDelta !== 0 ? nppNameDelta : naturalCompare(a, b, 'setCode');
  };
  const matchesSearch = (item, query, fields) => {
    const normalizedQuery = query.trim().toLowerCase();
    if (!normalizedQuery) return true;
    return fields.some(field => String(item?.[field] || '').toLowerCase().includes(normalizedQuery));
  };
  const eligibleWithdrawalNpps = new Set(npps.filter(npp => canEditRegion(user, npp.region)).map(npp => npp.id));
  const withdrawalSetOptions = withdrawalMachines
    .filter(set => (set.status === 'DA_LAP_DAT' || set.status === 'BAO_THUONG_BAO_TRI')
      && !isSoldMachine(set)
      && (nationalWithdrawal || (eligibleWithdrawalNpps.has(set.nppId) && canEditRegion(user, set.region))))
    .filter(set => set.setCode === selectedSetCode || matchesSearch(set, withdrawNppSearch, ['nppName', 'nppId', 'managementCode', 'setCode', 'region', 'province']))
    .sort(compareSystemByNpp);
  const transferSourceOptions = filteredSets
    .filter(set => set.status === 'DA_LAP_DAT')
    .filter(set => matchesSearch(set, transferSourceSearch, ['nppName', 'nppId', 'managementCode', 'setCode', 'region', 'province']))
    .sort(compareSystemByNpp);
  const transferTargetOptions = filteredNpps
    .filter(npp => npp.status === 'Đang hợp tác' && npp.pointType !== 'DEALER')
    .filter(npp => String(npp.id) !== String(selectedSet?.nppId || selectedSet?.npp_id || ''))
    .filter(npp => matchesSearch(npp, transferTargetSearch, ['name', 'id', 'region', 'province', 'address']))
    .sort((a, b) => naturalCompare(a, b, 'id'));

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: '680px' }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ArrowLeftRight size={20} color="var(--accent-cyan)" />
            <h3 style={{ fontWeight: '800' }}>
              {mode === 'INSTALL' && 'Nghiệp Vụ Lắp Đặt / Cấp Phát Mới Cho NPP'}
              {mode === 'WITHDRAW' && 'Nghiệp Vụ Thu Hồi Thiết Bị Từ NPP'}
              {mode === 'TRANSFER' && 'Nghiệp Vụ Điều Chuyển Bộ Máy Giữa Các NPP'}
            </h3>
          </div>
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={closeSafely}>✕</button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body"><DraftNotice draft={draft}/>{saveError && <p role="alert" className="resource-error">{saveError}</p>}
            
            {/* INSTALLATION FORM */}
            {mode === 'INSTALL' && (
              <>
                <div style={{ padding: '12px', background: 'rgba(16, 185, 129, 0.1)', border: '1px solid var(--accent-emerald)', borderRadius: '8px', marginBottom: '16px', fontSize: '0.825rem', color: '#34d399' }}>
                  Máy lắp lần đầu có lịch bảo trì theo chu kỳ hiện hành. Máy tái lắp giữ lịch bảo trì đã ghi nhận.
                </div>

                <div className="form-group">
                  <label className="form-label">1. Chọn Bộ Máy Pha Màu (Đang Trong Kho) *</label>
                  <select className="form-select" required value={selectedSetCode} onChange={e => setSelectedSetCode(e.target.value)}>
                    <option value="">-- Chọn bộ máy từ kho --</option>
                    {filteredSets.filter(canInstallFromWarehouse).map(s => (
                      <option key={s.setCode} value={s.setCode}>
                        [{displayEquipmentCode(s)}] Chiết: {s.dispenserModel} | Lắc: {s.mixerModel} | PC: {s.pcType} | In: QL700
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">2. Chọn Nhà Phân Phối Nhận Bàn Giao *</label>
                  <select className="form-select" required value={targetNppId} onChange={e => setTargetNppId(e.target.value)}>
                    <option value="">-- Chọn NPP bàn giao --</option>
                    {filteredNpps.filter(n => n.status === 'Đang hợp tác' && n.pointType !== 'DEALER').map(n => (
                      <option key={n.id} value={n.id}>[{n.code || n.id}] {n.pointType === 'C2' && 'C2 · '}{n.name} - Khu vực: {n.region}</option>
                    ))}
                  </select>
                </div>

                <div className="responsive-form-grid">
                  <div className="form-group">
                    <label className="form-label">Ngày Bàn Giao Lắp Đặt *</label>
                    <input type="date" className="form-input" value={handoverDate} onChange={e => setHandoverDate(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Kỹ Thuật Viên Phụ Trách *</label>
                    <input type="text" className="form-input" required value={technician} onChange={e => setTechnician(e.target.value)} />
                  </div>
                </div>

                {/* Voltage Stabilizer Check */}
                <div style={{ padding: '14px', background: 'var(--bg-main)', border: '1px solid var(--border-color)', borderRadius: '8px', marginBottom: '16px' }}>
                  <div style={{ fontSize: '0.85rem', fontWeight: '700', marginBottom: '8px', color: 'var(--accent-cyan)' }}>
                    ⚡ Kiểm Tra Ổn Áp Điện Tại NPP (Ổn áp NPP tự mua)
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '8px' }}>
                    <label style={{ fontSize: '0.825rem', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                      <input type="radio" checked={hasStabilizer} onChange={() => setHasStabilizer(true)} />
                      NPP đã trang bị Ổn áp
                    </label>
                    <label style={{ fontSize: '0.825rem', display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                      <input type="radio" checked={!hasStabilizer} onChange={() => setHasStabilizer(false)} />
                      NPP chưa có Ổn áp (Báo cảnh báo)
                    </label>
                  </div>
                  {hasStabilizer && (
                    <input type="text" className="form-input" placeholder="Tên thương hiệu & công suất VA (vd: Lioa 2000VA, Standa 3000VA...)" value={stabilizerBrand} onChange={e => setStabilizerBrand(e.target.value)} />
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label">Ghi Chú Bàn Giao / Tình Trạng Ban Đầu</label>
                  <textarea className="form-textarea" rows={2} placeholder="NPP đã ký biên bản bàn giao, máy chạy thử 20L mượt mà..." value={notes} onChange={e => setNotes(e.target.value)} />
                </div>
              </>
            )}

            {/* WITHDRAWAL FORM */}
            {mode === 'WITHDRAW' && (
              <>
                <div style={{ padding: '12px', background: 'rgba(244, 63, 94, 0.1)', border: '1px solid var(--accent-rose)', borderRadius: '8px', marginBottom: '16px', fontSize: '0.825rem', color: '#fb7185' }}>
                  Chọn kho nhận. Bộ máy sẽ chờ bảo dưỡng sau khi thu hồi.
                </div>

                <div className="form-group">
                  <label className="form-label" htmlFor="withdrawal-set">1. Chọn Bộ Máy Cần Thu Hồi Từ NPP *</label>
                  <div style={{ position: 'relative', marginBottom: '7px' }}>
                    <Search size={15} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input className="form-input" value={withdrawNppSearch} onChange={e => setWithdrawNppSearch(e.target.value)} placeholder="Tìm tên/mã NPP, mã bộ máy, khu vực..." style={{ paddingLeft: '34px' }} />
                  </div>
                  <select id="withdrawal-set" className="form-select" required value={selectedSetCode} onChange={e => { setSelectedSetCode(e.target.value); setRequestedWarehouse(''); setTechnicianId(''); setConfirmedCompanyOwnership(false); }}>
                    <option value="">-- Chọn bộ máy đang lắp đặt tại NPP ({withdrawalSetOptions.length}) --</option>
                    {withdrawalSetOptions.map(s => (
                      <option key={s.setCode} value={s.setCode}>
                        [{displayEquipmentCode(s)}] tại {s.nppName}{s.ownership == null ? ' · Cần xác nhận máy thuộc công ty' : ''}
                      </option>
                    ))}
                  </select>
                  {machineListError && <p role="alert">Chưa tải được danh sách bộ máy. Đóng và mở lại phiếu để thử lại.</p>}
                  {nationalWithdrawal && nationalMachines === null && !machineListError && <p role="status">Đang tải bộ máy đủ điều kiện thu hồi…</p>}
                  {selectedSet && selectedSet.ownership == null && <label>
                    <input type="checkbox" checked={confirmedCompanyOwnership} onChange={event => setConfirmedCompanyOwnership(event.target.checked)} />
                    Tôi đã đối chiếu và xác nhận bộ máy thuộc công ty.
                  </label>}
                </div>

                <label className="form-group">Thu hồi về kho nào?
                  <select className="form-select" required value={warehouseRegion} onChange={event => setRequestedWarehouse(event.target.value)}>
                    <option value="">Chọn kho nhận</option>
                    {WAREHOUSE_REGIONS.map(region => <option key={region} value={region} disabled={!warehouseOptions.includes(region)}>{warehouseLabel(region)}</option>)}
                  </select>
                </label>

                <div className="form-group">
                  <label className="form-label">2. Lý Do Thu Hồi *</label>
                  <select className="form-select" required value={reason} onChange={e => setReason(e.target.value)}>
                    <option value="">-- Chọn lý do thu hồi --</option>
                    <option value="NPP ngưng hợp tác phân phối">NPP ngưng hợp tác phân phối</option>
                    <option value="Hết thời hạn hợp đồng mượn máy">Hết thời hạn hợp đồng mượn máy</option>
                    <option value="NPP nợ cước / Không đạt sản lượng chỉ tiêu">NPP nợ cước / Không đạt chỉ tiêu</option>
                    <option value="Thu hồi về kho để sửa chữa nâng cấp lớn">Thu hồi về kho sửa chữa nâng cấp</option>
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">3. Đánh Giá Tình Trạng Thiết Bị Khi Nhận Về *</label>
                  <input type="text" className="form-input" placeholder="Ví dụ: Máy chiết nghẹt 1 vòi, máy lắc hoạt động tốt..." value={deviceCondition} onChange={e => setDeviceCondition(e.target.value)} />
                </div>

                <div className="responsive-form-grid">
                  <div className="form-group">
                    <label className="form-label">Ngày Thu Hồi *</label>
                    <input type="date" className="form-input" value={handoverDate} onChange={e => setHandoverDate(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label htmlFor="withdrawal-technician" className="form-label">Kỹ thuật viên thu hồi *</label>
                    {isCurrentOperator ? <input id="withdrawal-technician" className="form-input" readOnly value={withdrawalTechnician.full_name || ''} /> : <>
                    <select id="withdrawal-technician" className="form-select" required value={withdrawalTechnician?.id || ''}
                      disabled={busy || !currentDirectory?.rows.length} onChange={event => setTechnicianId(event.target.value)}>
                      <option value="">Chọn tài khoản kỹ thuật viên</option>
                      {currentDirectory?.rows.map(row => <option key={row.id} value={row.id}>{row.full_name}</option>)}
                    </select>
                    {withdrawalRegion && <small role="status">{!currentDirectory ? 'Đang tải tài khoản kỹ thuật viên…'
                      : currentDirectory.failed ? 'Chưa tải được danh sách kỹ thuật viên.'
                      : currentDirectory.rows.length ? `Tài khoản hoạt động tại ${withdrawalRegion}`
                      : `Chưa có tài khoản kỹ thuật viên hoạt động tại ${withdrawalRegion}.`}</small>}
                    {currentDirectory?.failed && <button type="button" className="btn btn-secondary btn-sm"
                      onClick={() => { setDirectory(null); setDirectoryRetry(value => value + 1); }}>Tải lại danh sách</button>}
                    </>}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Ghi Chú Biên Bản Thu Hồi</label>
                  <textarea className="form-textarea" rows={2} placeholder="NPP đã niêm phong máy và ký xác nhận thu hồi..." value={notes} onChange={e => setNotes(e.target.value)} />
                </div>
              </>
            )}

            {/* TRANSFER FORM */}
            {mode === 'TRANSFER' && (
              <>
                <div className="form-group">
                  <label className="form-label">1. Chọn Bộ Máy Cần Điều Chuyển *</label>
                  <div style={{ position: 'relative', marginBottom: '7px' }}>
                    <Search size={15} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input className="form-input" value={transferSourceSearch} onChange={e => setTransferSourceSearch(e.target.value)} placeholder="Tìm NPP đang giữ máy, mã bộ máy, khu vực..." style={{ paddingLeft: '34px' }} />
                  </div>
                  <select className="form-select" required value={selectedSetCode} onChange={e => setSelectedSetCode(e.target.value)}>
                    <option value="">-- Chọn bộ máy cần điều chuyển ({transferSourceOptions.length}) --</option>
                    {transferSourceOptions.map(s => (
                      <option key={s.setCode} value={s.setCode}>
                        [{displayEquipmentCode(s)}] Đang ở: {s.nppName} ({s.region})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">2. Chọn NPP Đích Nhận Điều Chuyển *</label>
                  <div style={{ position: 'relative', marginBottom: '7px' }}>
                    <Search size={15} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
                    <input className="form-input" value={transferTargetSearch} onChange={e => setTransferTargetSearch(e.target.value)} placeholder="Tìm tên/mã NPP đích, tỉnh hoặc khu vực..." style={{ paddingLeft: '34px' }} />
                  </div>
                  <select className="form-select" required value={targetNppId} onChange={e => setTargetNppId(e.target.value)}>
                    <option value="">-- Chọn NPP nhận điều chuyển ({transferTargetOptions.length}) --</option>
                    {transferTargetOptions.map(n => (
                      <option key={n.id} value={n.id}>[{n.id}] {n.name} ({n.region})</option>
                    ))}
                  </select>
                </div>

                <div className="form-group">
                  <label className="form-label">3. Lý Do Điều Chuyển</label>
                  <input type="text" className="form-input" placeholder="Tối ưu sản lượng khu vực, NPP A nhượng lại cho NPP B..." value={reason} onChange={e => setReason(e.target.value)} />
                </div>

                <div className="responsive-form-grid">
                  <div className="form-group">
                    <label className="form-label">Ngày Thực Hiện *</label>
                    <input type="date" className="form-input" value={handoverDate} onChange={e => setHandoverDate(e.target.value)} />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Kỹ Thuật Viên Phụ Trách *</label>
                    <input type="text" className="form-input" required value={technician} onChange={e => setTechnician(e.target.value)} />
                  </div>
                </div>
              </>
            )}

            {/* Photo Capture Section for Technician */}
            <div style={{ marginTop: '16px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
              <label className="form-label" style={{ marginBottom: '8px' }}>
                <span>📸 Kỹ Thuật Viên Chụp Hình Minh Họa Thực Tế Tại NPP</span>
              </label>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                  <Camera size={16} />
                  <span>Chụp / Tải Ảnh Hiện Trường</span>
                  <input type="file" accept="image/*" capture="environment" multiple style={{ display: 'none' }} onChange={handlePhotoUpload} />
                </label>
              </div>

              {photos.length > 0 && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: '8px' }}>
                  {photos.map((url, idx) => (
                    <div key={idx} style={{ position: 'relative', width: '100%', height: '70px', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
                      <img src={url} alt="Installation photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(idx)}
                        style={{ position: 'absolute', top: '2px', right: '2px', background: 'rgba(0,0,0,0.7)', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>

          <div className="modal-footer">
            <label style={{flexBasis:'100%',display:'flex',gap:10,alignItems:'center'}}><input type="checkbox" checked={confirmedContext===confirmationContext} disabled={busy||!selectedSetCode||!navigator.onLine} onChange={event=>setConfirmedContext(event.target.checked?confirmationContext:'')} />Tôi đã đối chiếu đúng bộ máy, NPP và ngày thực hiện khi có mạng. Thay đổi lựa chọn phải xác nhận lại.</label>
            {selectedSet && (mode !== 'WITHDRAW' || withdrawalTechnician) && (
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => onPrintProtocol({ set: selectedSet, npp: mode === 'WITHDRAW' ? sourcePoint : targetNpp, mode,
                  technician: mode === 'WITHDRAW' ? withdrawalTechnician?.full_name : technician, date: handoverDate, notes, reason, photos, warehouseRegion })}
              >
                <Printer size={16} />
                <span>Xem & In Biên Bản</span>
              </button>
            )}
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={closeSafely}>Hủy</button>
            <button type="submit" className="btn btn-primary" disabled={busy || Boolean(draft.existing) || (mode === 'WITHDRAW' && (!withdrawalTechnician?.id || (selectedSet?.ownership == null && !confirmedCompanyOwnership)))}>
              {busy ? 'Đang lưu…' : 'Xác Nhận Thực Hiện'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
