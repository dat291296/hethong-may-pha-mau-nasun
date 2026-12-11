import { generateQrToken } from '../lib/qrPayload.js';
import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { isSoldMachine } from '../../equipment/lib/assetOwnership.js';
import { WORKSPACE_REGIONS } from '../../../shared/workspace/regionalWorkspace.js';
import { hasInstalledPoint } from '../../equipment/lib/machineLifecycle.js';
import './nppNetwork.css';
import { displaySetCode } from '../../equipment/lib/equipmentCodes.js';
import { colorantDevice, hasColorantLayout, supportsColorantSlots } from '../../equipment/lib/colorantSlots.js';
import ColorantSlots from '../../equipment/components/ColorantSlots.jsx';
import { canEditRegion } from '../../../shared/workspace/workspaceFilters.js';
import { installationPointName, POINT_TYPE_LABELS, pointType } from '../lib/pointTypes.js';
import { pageWindow } from '../../../shared/data-access/pageWindow.js';
import { DataLoadingState, EmptyState, InputFeedback } from '../../../shared/components/DataState.jsx';
import { validatePhone } from '../../../shared/security/sanitize.js';
import { userErrorMessage } from '../../../shared/security/userError.js';
import { missingNppFields } from '../../equipment/lib/dataCompleteness.js';
import { isSupabaseConfigured } from '../../../shared/data-access/supabase.js';
import { nextNppCode, validateNppCode } from '../lib/nppCodes.js';
import { nppCoverage } from '../lib/nppCoverage.js';
import WorkspaceFilterBar from '../../../shared/components/WorkspaceFilterBar.jsx';
import { matchesSearch, matchesDateRange, uniqueOptions } from '../../../shared/workspace/workspaceFilters.js';
import { useWorkspaceState, useWorkspaceScroll } from '../../../shared/hooks/useWorkspaceState.js';
import React, { useState, useEffect } from 'react';
import { Search, Phone, MapPin, Cpu, Edit3, Trash2, Camera, ExternalLink, Eye, X, Image as ImageIcon, Layers, UserPlus } from 'lucide-react';

import { compressImage } from '../../../shared/utils/imageCompressor.js';
import { useAuth } from '../../../shared/context/AuthContext.jsx';
import { getRobustUserLocation, fetchIpLocation } from '../../../shared/utils/gpsHelper.js';
import GpsPermissionModal from '../../../shared/components/GpsPermissionModal.jsx';
import SafePortal from '../../../shared/components/SafePortal.jsx';
import { useModalScrollLock } from '../../../shared/hooks/useModalScrollLock.js';
import { exportExcel } from '../../../shared/utils/excelExport.js';
import FloatingActionButton from '../../../shared/components/FloatingActionButton.jsx';
import { confirmAction } from '../../../shared/utils/confirmDialog.js';

export default function NppManagement({ workspaceBrand = 'ALL', workspaceRegion = 'ALL', onBrandChange, onRegionChange, codeCatalog, slotDispensers = null, onSaveSlots, globalSearch = '', loading = false, loadError = '', pendingCount = 0, onReload, coverageFilter = 'ALL', onCoverageFilterChange = () => {}, pointTypeFilter = 'ALL', onPointTypeFilterChange = () => {}, auditLogs, npps, systemSets, networkPoints = npps, networkSets = systemSets, devices = [], systemSetsReady = true, replacementEvents = [], onAddNpp, onEditNpp, onDeleteNpp, onLoadNppPhotos, onOpenImportModal, onOpenQrScan, onReissueQrToken, onOpenMachineProfile, onRequestWorkProgress, qrLookupTarget }) {
  const { user, can } = useAuth();
  const [searchTerm, setSearchTerm] = useWorkspaceState('npps:search', '');
  useEffect(() => { if (globalSearch) setSearchTerm(globalSearch); }, [globalSearch, setSearchTerm]);
  useWorkspaceScroll('npps');
  const [customCode, setCustomCode] = useState(false);
  const coverage = React.useMemo(() => nppCoverage(npps, systemSets, auditLogs), [npps, systemSets, auditLogs]);
  const pointCatalog = codeCatalog || npps;
  const pointsById = React.useMemo(() => new Map(pointCatalog.map(point => [point.id, point])), [pointCatalog]);
  const network = React.useMemo(() => {
    const installed = new Map();
    for (const set of networkSets) {
      if (hasInstalledPoint(set)) installed.set(set.nppId, (installed.get(set.nppId) || 0) + 1);
    }
    const children = new Map();
    for (const point of networkPoints) {
      if (pointType(point) !== 'C2' || !point.parentNppId) continue;
      const row = children.get(point.parentNppId) || { points: 0, machines: 0 };
      row.points++;
      row.machines += installed.get(point.id) || 0;
      children.set(point.parentNppId, row);
    }
    return { installed, children };
  }, [networkPoints, networkSets]);
  const dealerCount = npps.filter(point => pointType(point) === 'DEALER').length;
  const coverageIds = React.useMemo(() => ({
    ASSIGNED: new Set(coverage.assigned.map(item => String(item.id))),
    UNASSIGNED: new Set(coverage.unassigned.map(item => String(item.id))),
    WITHDRAWN: new Set(coverage.withdrawn.map(item => String(item.id))),
  }), [coverage]);
  const [statusFilter, setStatusFilter] = useWorkspaceState('npps:status', 'ALL');
  const defaultBrand = workspaceBrand === 'Natos' ? 'Natos' : 'Nasun';
  const [selectedNpp, setSelectedNpp] = useState(null);
  const [reissueBusy, setReissueBusy] = useState(false);
  const [reissueMessage, setReissueMessage] = useState('');
  const setsByNppId = React.useMemo(() => {
    const index = new Map();
    for (const item of systemSets || []) {
      const key = String(item.nppId ?? item.npp_id ?? '');
      if (!key) continue;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(item);
    }
    return index;
  }, [systemSets]);
  const devicesBySerial = React.useMemo(() => {
    const index = new Map();
    for (const device of devices || []) {
      const key = String(device.serial || '').trim().toLocaleLowerCase('vi');
      if (!key) continue;
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(device);
    }
    return index;
  }, [devices]);
  const selectedNppSets = selectedNpp ? setsByNppId.get(String(selectedNpp.id)) || [] : [];
  
  // Pagination State
  const [currentPage, setCurrentPage] = useWorkspaceState('npps:page', 1);
  const [provinceFilter, setProvinceFilter] = useWorkspaceState('npps:province', 'ALL');
  const [ownerFilter, setOwnerFilter] = useWorkspaceState('npps:owner', 'ALL');
  const [dateFrom, setDateFrom] = useWorkspaceState('npps:from', '');
  const [dateTo, setDateTo] = useWorkspaceState('npps:to', '');
  const [pageSize, setPageSize] = useState(12);
  const exportNpps = () => exportExcel(npps, [
    { key: 'code', label: 'Mã NPP' }, { key: 'name', label: 'Tên Nhà Phân Phối' }, { key: 'phone', label: 'Số Điện Thoại' },
    { key: 'brand', label: 'Hãng' }, { key: 'contactPerson', label: 'Người Liên Hệ' }, { key: 'region', label: 'Khu Vực' },
    { key: 'province', label: 'Tỉnh Thành' }, { key: 'address', label: 'Địa Chỉ' }, { key: 'status', label: 'Trạng Thái' }
  ], 'Nha_Phan_Phoi', 'NPP');

  const filterSignature = [coverageFilter,pointTypeFilter,searchTerm,statusFilter,provinceFilter,ownerFilter,dateFrom,dateTo].join('|');
  const previousFilters = React.useRef(filterSignature);
  useEffect(() => { if (previousFilters.current !== filterSignature) { previousFilters.current = filterSignature; setCurrentPage(1); } }, [filterSignature, setCurrentPage]);

  // Modal states
  const [showAddModal, setShowAddModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const createIdentity = React.useRef(null);
  const [editingNpp, setEditingNpp] = useState(null); // NPP object being edited

  // Lock body scroll & reset modal-body scrollTop to 0 when modal opens
  useModalScrollLock(showAddModal || !!editingNpp || !!selectedNpp);

  // Form State (For both Add & Edit)
  const [formData, setFormData] = useState({
    name: '',
    phone: '',
    brand: defaultBrand,
    region: 'Miền Bắc',
    province: 'Hà Nội',
    address: '',
    locationCoordinates: '',
    contactPerson: '',
    salesperson: '',
    status: 'Đang hợp tác',
    photos: []
  });

  const filteredNpps = React.useMemo(() => npps.filter(npp => {
    const parent = pointsById.get(npp.parentNppId);
    const found = matchesSearch(searchTerm, [npp.name,npp.code,npp.id,npp.phone,npp.address,npp.salesperson,npp.province,npp.region,npp.contactPerson,parent?.name,parent?.code]);
    const owners = systemSetsReady ? (setsByNppId.get(String(npp.id)) || []).map(machine => machine.technician) : [];
    const matchesExtra = (provinceFilter === 'ALL' || npp.province === provinceFilter) && (!systemSetsReady || ownerFilter === 'ALL' || owners.includes(ownerFilter)) && matchesDateRange(npp.createdAt,dateFrom,dateTo);
    const matchesStatus = statusFilter === 'ALL' || npp.status === statusFilter;
    return found && matchesExtra && matchesStatus && (pointTypeFilter === 'ALL' || pointType(npp) === pointTypeFilter)
      && (coverageFilter === 'ALL' || (pointType(npp) !== 'DEALER' && systemSetsReady && coverageIds[coverageFilter]?.has(String(npp.id))));
  }), [npps, setsByNppId, pointsById, systemSetsReady, searchTerm, provinceFilter, ownerFilter, dateFrom, dateTo, statusFilter, coverageFilter, coverageIds, pointTypeFilter]);

  const nppPage = pageWindow(filteredNpps.length, currentPage, pageSize);

  const isRegionAllowed = (nppRegion) => {
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (['manager', 'qc', 'technician'].includes(user.role)) {
      return ['Miền Bắc', 'Miền Trung', 'Miền Nam'].includes(user.managedRegion) && user.managedRegion === nppRegion;
    }
    return false;
  };

  const handleOpenAdd = () => {
    createIdentity.current = null;
    const defaultRegion = (['manager', 'qc', 'technician'].includes(user?.role) && user?.managedRegion !== 'Toàn Quốc') ? user.managedRegion : 'Miền Bắc';
    setSaveNotice('');
    setCustomCode(false);
    setFormData({
      code: nextNppCode(defaultRegion, codeCatalog || npps),
      name: '',
      pointType: 'NPP',
      parentNppId: '',
      phone: '',
      brand: defaultBrand,
      region: defaultRegion,
      province: 'Hà Nội',
      address: '',
      locationCoordinates: '',
      contactPerson: '',
      salesperson: '',
      status: 'Đang hợp tác',
      photos: []
    });
    setShowAddModal(true);
  };

  const handleOpenEdit = async (npp) => {
    if (!isRegionAllowed(npp.region)) {
      alert(`Bạn không có quyền chỉnh sửa NPP ở khu vực ${npp.region}!`);
      return;
    }
    let photos = npp.photos || [];
    if (onLoadNppPhotos) {
      try { photos = await onLoadNppPhotos(npp.id); }
      catch { alert('Chưa tải được ảnh NPP. Không mở biểu mẫu để tránh ghi đè mất ảnh hiện có.'); return; }
    }
    setSaveNotice('');
    setEditingNpp(npp);
    setCustomCode(false);
    setFormData({
      code: validateNppCode(npp.code || npp.id, npp.region) ? npp.code || npp.id : nextNppCode(npp.region, codeCatalog || npps),
      name: npp.name || '',
      pointType: npp.pointType || 'NPP',
      parentNppId: npp.parentNppId || '',
      phone: npp.phone || '',
      brand: npp.brand || 'Nasun',
      region: npp.region || 'Miền Bắc',
      province: npp.province || 'Hà Nội',
      address: npp.address || '',
      locationCoordinates: npp.locationCoordinates || '',
      contactPerson: npp.contactPerson || '',
      salesperson: npp.salesperson || '',
      status: npp.status || 'Đang hợp tác',
      photos
    });
  };

  const handleOpenDetails = async npp => {
    setSelectedNpp(npp);
    if (!onLoadNppPhotos) return;
    try {
      const photos = await onLoadNppPhotos(npp.id);
      setSelectedNpp(current => current?.id === npp.id ? { ...current, photos } : current);
    } catch {
      alert('Chưa tải được thư viện ảnh NPP. Thông tin NPP vẫn được giữ nguyên.');
    }
  };
  const openedQrScanId = React.useRef('');
  useEffect(() => {
    if (!qrLookupTarget?.scanId || openedQrScanId.current === qrLookupTarget.scanId) return;
    const match = npps.find(item => String(item.id) === String(qrLookupTarget.nppId));
    if (!match) return;
    openedQrScanId.current = qrLookupTarget.scanId;
    setSelectedNpp(match);
  }, [qrLookupTarget?.scanId, qrLookupTarget?.nppId, npps]);

  const handlePhotoUpload = async (e) => {
    const files = Array.from(e.target.files);
    for (const file of files) {
      try {
        const compressedBase64 = await compressImage(file);
        setFormData(prev => ({
          ...prev,
          photos: [...(prev.photos || []), compressedBase64]
        }));
      } catch (err) {
        console.error('Error compressing image:', err);
        alert(`Không thể thêm ảnh ${file.name}: ${userErrorMessage(err)}`);
      }
    }
  };

  const handleRemovePhoto = (index) => {
    setFormData(prev => ({
      ...prev,
      photos: prev.photos.filter((_, i) => i !== index)
    }));
  };

  // GPS & Permission states
  const [isGpsLoading, setIsGpsLoading] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');
  const [showGpsPermissionModal, setShowGpsPermissionModal] = useState(false);
  const [isNonSecureContext, setIsNonSecureContext] = useState(false);

  const handleGetLocation = async (e) => {
    if (e) e.preventDefault();
    setIsGpsLoading(true);
    setGpsStatusMsg('Đang lấy vị trí...');

    const res = await getRobustUserLocation({ allowIpFallback: false });
    setIsGpsLoading(false);

    if (res.success && res.lat && res.lng) {
      setFormData(prev => ({
        ...prev,
        locationCoordinates: `${res.lat}, ${res.lng}`
      }));

      let sourceName = 'GPS Phần Cứng';
      if (res.source === 'GPS_LOW') sourceName = 'GPS Chuẩn (Cellular/Wi-Fi)';
      if (res.source === 'IP_FALLBACK') sourceName = 'Định Vị IP Dự Phòng';

      setGpsStatusMsg(`📍 Tự động ghi nhận (${sourceName})`);
    } else {
      if (res.isPermissionDenied || res.isNonSecureContext) {
        setIsNonSecureContext(res.isNonSecureContext);
        setShowGpsPermissionModal(true);
      } else {
        alert(res.errorMessage || 'Không thể lấy vị trí định vị.');
      }
      setGpsStatusMsg('');
    }
  };

  const handleRetryIpFallback = async () => {
    setIsGpsLoading(true);
    setGpsStatusMsg('Đang định vị qua IP dự phòng...');
    const ipRes = await fetchIpLocation('Người dùng chọn định vị IP dự phòng.');
    setIsGpsLoading(false);

    if (ipRes.success && ipRes.lat && ipRes.lng) {
      setFormData(prev => ({
        ...prev,
        locationCoordinates: `${ipRes.lat}, ${ipRes.lng}`
      }));
      setGpsStatusMsg('📍 Đã cập nhật vị trí IP dự phòng');
    } else {
      alert(ipRes.errorMessage || 'Không thể định vị qua IP dự phòng.');
      setGpsStatusMsg('');
    }
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    const isC2 = formData.pointType === 'C2';
    if (!formData.phone || (isC2 ? !formData.parentNppId : !formData.name.trim())) {
      alert(isC2 ? 'Vui lòng chọn NPP chủ quản và nhập số điện thoại.' : 'Vui lòng nhập tên NPP và số điện thoại.');
      return;
    }

    if (!isRegionAllowed(formData.region)) {
      alert(`Bạn không có quyền thêm NPP mới ở khu vực ${formData.region}!`);
      return;
    }

    if (customCode && !validateNppCode(formData.code, formData.region)) { setSaveNotice('Mã NPP phải đúng miền, ví dụ NPP-MB-060.'); return; }
    createIdentity.current ??= { id: crypto.randomUUID(), qrToken: generateQrToken() };
    const mapsUrl = formData.locationCoordinates 
      ? `https://maps.google.com/?q=${encodeURIComponent(formData.locationCoordinates)}`
      : '';

    setIsSaving(true);
    try {
    const result = await onAddNpp({
      ...formData,
      name: installationPointName(formData),
      ...createIdentity.current,
      previewCode: formData.code,
      code: customCode ? formData.code.trim() : (isSupabaseConfigured ? null : nextNppCode(formData.region, codeCatalog || npps)),
      googleMapsUrl: mapsUrl,
      createdAt: new Date().toISOString().split('T')[0]
    });

    setSaveNotice(result?.queued ? '' : 'Đã lưu NPP trên hệ thống.');
    setShowAddModal(false);
    } catch (error) {
      console.error('[NppManagement] Create failed:', error.code || error.name);
      setSaveNotice(userErrorMessage(error) || 'Chưa lưu được NPP. Nội dung được giữ nguyên.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!editingNpp || isSaving) return;
    if (formData.pointType === 'C2' && !formData.parentNppId) { setSaveNotice('Chọn NPP chủ quản cho C2.'); return; }

    if (!isRegionAllowed(formData.region)) {
      alert(`Bạn không có quyền chuyển đổi NPP sang khu vực ${formData.region}!`);
      return;
    }
    if (!isRegionAllowed(editingNpp.region)) {
      alert(`Bạn không có quyền chỉnh sửa NPP ở khu vực ${editingNpp.region}!`);
      return;
    }

    const mapsUrl = formData.locationCoordinates 
      ? `https://maps.google.com/?q=${encodeURIComponent(formData.locationCoordinates)}`
      : '';

    setIsSaving(true);
    try {
      const result = await onEditNpp({
        ...editingNpp,
        ...formData,
        name: installationPointName(formData),
        code: customCode ? formData.code.trim() : editingNpp.region !== formData.region ? (isSupabaseConfigured ? null : nextNppCode(formData.region, codeCatalog || npps)) : (editingNpp.storedCode || null),
        googleMapsUrl: mapsUrl
      });
      setSaveNotice(result?.queued ? 'Đã lưu trên thiết bị, đang chờ đồng bộ NPP.' : 'Đã cập nhật NPP trên hệ thống.');
      setEditingNpp(null);
    } catch (err) {
      console.error('[NppManagement] Update failed:', err.code || 'WRITE_FAILED');
      setSaveNotice(userErrorMessage(err) || 'Không lưu được. Nội dung đang nhập được giữ lại.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (npp) => {
    if (!isRegionAllowed(npp.region)) {
      alert(`Bạn không có quyền xóa NPP ở khu vực ${npp.region}!`);
      return;
    }
    if (await confirmAction(`Bạn có chắc chắn muốn xóa Nhà Phân Phối "${npp.name}" (${npp.id}) khỏi hệ thống?`, { title: 'Xác nhận xóa NPP', confirmLabel: 'Xóa NPP', danger: true })) {
      try {
        const result = await onDeleteNpp(npp.id);
        if (result) setSaveNotice(result.queued ? 'Đã lưu yêu cầu xóa NPP, đang chờ đồng bộ.' : 'Đã xóa NPP trên hệ thống.');
      } catch (error) {
        console.error('[NppManagement] Delete failed:', error.code || error.name);
      }
    }
  };

  return (
    <div className="workspace-screen nppmanagement-screen" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {!systemSetsReady && <p role="status" className="resource-muted">Danh sách NPP đã tải; thông tin bộ máy liên kết đang được đồng bộ.</p>}
      {loading && npps.length === 0 && <DataLoadingState label="Đang tải danh sách NPP…" />}
      {loadError && <div role="alert" className="resource-error">{loadError}<button className="btn btn-secondary" disabled={loading} onClick={onReload}>Thử tải lại</button></div>}
      {!loading && !loadError && filteredNpps.length === 0 && <EmptyState title="Chưa có NPP phù hợp" description="Bỏ bộ lọc hoặc chọn Thêm NPP để tạo nhà phân phối trong miền được phân công." onAction={() => { setSearchTerm(''); setStatusFilter('ALL'); setProvinceFilter('ALL'); setOwnerFilter('ALL'); setDateFrom(''); setDateTo(''); onCoverageFilterChange('ALL'); onPointTypeFilterChange('ALL'); }} />}
      {pendingCount > 0 && !loadError && <p role="status" className="resource-muted">{pendingCount} thay đổi NPP đã lưu trên thiết bị, đang chờ máy chủ xác nhận.</p>}
      {saveNotice && !showAddModal && !editingNpp && <div role="status" className="glass-panel" style={{ padding: '12px' }}>{saveNotice}</div>}
      <div className="npp-qr-toolbar">{can('qr:scan') && <button type="button" className="btn btn-secondary" style={{ minHeight: 48 }} onClick={onOpenQrScan}><Camera size={17}/> Quét QR</button>}{qrLookupTarget && <span role="status">Đang xem kết quả quét · bộ máy {qrLookupTarget.highlightedSetCode || 'chưa chọn'}</span>}</div>
      
      <section className="npp-filter-panel" aria-label="Bộ lọc NPP">
        <div className="npp-filter-controls">
          <label className="npp-filter-search">Tìm điểm
            <span><Search size={17} aria-hidden="true" /><input type="search" className="form-input" aria-label="Tìm điểm" placeholder="Tên, mã hoặc NPP chủ quản" value={searchTerm} onChange={event => setSearchTerm(event.target.value)} /></span>
          </label>
          <label>Loại điểm<select className="form-select" value={pointTypeFilter} onChange={event => onPointTypeFilterChange(event.target.value)}><option value="ALL">Tất cả loại</option>{Object.entries(POINT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label>Ghép bộ<select className="form-select" value={coverageFilter} onChange={event => onCoverageFilterChange(event.target.value)}><option value="ALL">Tất cả</option><option value="ASSIGNED">Đã ghép bộ</option><option value="UNASSIGNED">Chưa ghép bộ</option><option value="WITHDRAWN">Đã thu hồi</option></select></label>
          <label>Miền{onRegionChange ? <select className="form-select" value={workspaceRegion} onChange={event => onRegionChange(event.target.value)}><option value="ALL">Toàn quốc</option>{WORKSPACE_REGIONS.map(value => <option key={value}>{value}</option>)}<option value="UNASSIGNED">Chưa rõ miền</option></select> : <span className="npp-fixed-region">{workspaceRegion === 'NO_REGION' ? 'Chưa được phân miền' : workspaceRegion}</span>}</label>
          <label>Hãng<select className="form-select" value={workspaceBrand} onChange={event => onBrandChange(event.target.value)}><option value="ALL">Tất cả hãng</option><option value="Nasun">NASUN</option><option value="Natos">NATOS</option></select></label>
        </div>
      <WorkspaceFilterBar showSearch={false} search={searchTerm} onSearch={setSearchTerm} placeholder="Tìm mã, tên NPP, điện thoại…" count={filteredNpps.length} fields={[{key:'province',label:'Tỉnh / thành',value:provinceFilter,onChange:setProvinceFilter,options:uniqueOptions(npps.map(item=>item.province))},{key:'owner',label:'Kỹ thuật viên phụ trách bộ máy',value:ownerFilter,onChange:setOwnerFilter,options:uniqueOptions(systemSets.map(item=>item.technician))},{key:'status',label:'Trạng thái',value:statusFilter,onChange:setStatusFilter,options:uniqueOptions(['Đang hợp tác','Đã ngưng hợp tác'])},{key:'from',label:'Ngày tạo NPP · từ',type:'date',defaultValue:'',value:dateFrom,onChange:setDateFrom},{key:'to',label:'Ngày tạo NPP · đến',type:'date',defaultValue:'',value:dateTo,onChange:setDateTo}]} onReset={() => { onRegionChange?.('ALL'); onBrandChange?.('ALL'); onCoverageFilterChange('ALL'); onPointTypeFilterChange('ALL'); setSearchTerm(''); setStatusFilter('ALL'); setProvinceFilter('ALL'); setOwnerFilter('ALL'); setDateFrom(''); setDateTo(''); }} extraActive={coverageFilter !== 'ALL' || pointTypeFilter !== 'ALL' || workspaceBrand !== 'ALL' || Boolean(onRegionChange && workspaceRegion !== 'ALL')} actions={<><details className="filter-more-actions"><summary>Thao tác khác</summary><div><button className="btn btn-secondary" onClick={onOpenImportModal}>Nhập Excel</button><button className="btn btn-secondary" onClick={exportNpps}>Xuất Excel</button></div></details><button className="btn btn-primary" onClick={handleOpenAdd}>Thêm NPP</button></>}/>
      </section>

      <p className="npp-coverage-summary">{systemSetsReady ? `${coverage.assigned.length} đã ghép · ${coverage.unassigned.length} chưa ghép · ${coverage.withdrawn.length} đã thu hồi` : 'Đang tải thống kê bộ máy liên kết…'}</p>
      {/* NPP Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: '20px' }}>
        {filteredNpps
          .slice(nppPage.start, nppPage.end)
          .map((npp) => {
          const linkedSets = systemSetsReady ? setsByNppId.get(String(npp.id)) || [] : [];
          const assignedSets = systemSetsReady ? linkedSets.filter(set => !isSoldMachine(set) && !['DA_THU_HOI', 'TRONG_KHO'].includes(set.status)) : [];
          const soldCount = linkedSets.filter(isSoldMachine).length;
          const hasMissingLayout = slotDispensers && assignedSets.some(machine => {
            const device = colorantDevice(machine, slotDispensers);
            return device && supportsColorantSlots(device.model) && !hasColorantLayout(device.colorantSlots);
          });
          const isWithdrawn = systemSetsReady && coverageIds.WITHDRAWN.has(String(npp.id));
          const isInactive = String(npp.status || '').toLowerCase().includes('ngưng') || isWithdrawn;
          const parent = pointsById.get(npp.parentNppId);
          return (
            <div key={npp.id} className={`glass-panel glass-panel-hover${isInactive ? ' npp-card-withdrawn' : ''}`} style={{ padding: '20px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: isInactive ? '2px solid rgba(239,68,68,0.75)' : undefined, background: isInactive ? 'linear-gradient(135deg, rgba(127,29,29,0.32), rgba(15,23,42,0.95))' : undefined, boxShadow: isInactive ? '0 0 0 1px rgba(239,68,68,0.18), 0 10px 26px rgba(127,29,29,0.22)' : undefined }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span className="badge badge-info" style={{ fontFamily: 'var(--font-mono)' }}>{npp.code || npp.id}</span>
                    <span className="badge" style={{
                      background: (npp.brand || 'Nasun') === 'Natos' ? 'rgba(168, 85, 247, 0.18)' : 'rgba(6, 182, 212, 0.18)',
                      color: (npp.brand || 'Nasun') === 'Natos' ? '#c084fc' : '#22d3ee',
                      border: (npp.brand || 'Nasun') === 'Natos' ? '1px solid rgba(168, 85, 247, 0.4)' : '1px solid rgba(6, 182, 212, 0.4)',
                      fontWeight: '700'
                    }}>
                      {npp.brand || 'Nasun'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {isWithdrawn ? (<span className="badge badge-danger">↩ Đã thu hồi bộ máy</span>) : npp.status === 'Đang hợp tác' ? (
                      <span className="badge badge-success">✓ Đang hợp tác</span>
                    ) : (
                      <span className="badge badge-danger">⚠ Đã ngưng hợp tác</span>
                    )}

                    {/* Edit & Delete Action Buttons */}
                    {isRegionAllowed(npp.region) ? (
                      <>
                        <button 
                          className="btn btn-secondary btn-sm" 
                          style={{ padding: '4px 8px' }}
                          title="Sửa thông tin NPP"
                          onClick={() => handleOpenEdit(npp)}
                        >
                          <Edit3 size={14} color="var(--accent-cyan)" />
                        </button>
                        <button 
                          className="btn btn-danger btn-sm" 
                          style={{ padding: '4px 8px' }}
                          title="Xóa NPP"
                          onClick={() => handleDelete(npp)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </>
                    ) : (
                      <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }} title="Không phụ trách khu vực này">
                        🔒 {npp.region}
                      </span>
                    )}
                  </div>
                </div>

                <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-main)', marginBottom: '8px' }}>
                  <span className={`point-type-badge point-type-${pointType(npp).toLowerCase()}`}>{POINT_TYPE_LABELS[pointType(npp)]}</span>{npp.name}
                  {soldCount > 0 && <span className="badge badge-info" style={{ marginInlineStart: 8 }}>Đã mua {soldCount} bộ</span>}
                  {missingNppFields(npp).length>0 && <small className="repair-missing-fields">⚠ Cần bổ sung: {missingNppFields(npp).join(' · ')}</small>}
                </h3>

                {hasMissingLayout && <div className="colorant-notice">⚠ Máy chưa có sơ đồ ống màu</div>}

                {pointType(npp) === 'NPP' && <div className="npp-network">
                  <div className="npp-installed-count">
                    <span>Tổng số bộ máy đã lắp</span>
                    <strong>{systemSetsReady ? (network.installed.get(npp.id) ?? 0) + (network.children.get(npp.id)?.machines ?? 0) : '—'}</strong>
                  </div>
                  <details className="npp-network-details">
                    <summary>Chi tiết C2 và đại lý</summary>
                    <dl>
                      <div><dt>Bộ lắp trực tiếp tại NPP</dt><dd>{systemSetsReady ? network.installed.get(npp.id) ?? 0 : '—'}</dd></div>
                      <div><dt>C2 trực thuộc</dt><dd>{network.children.get(npp.id)?.points ?? 0}</dd></div>
                      <div><dt>Bộ lắp tại C2</dt><dd>{systemSetsReady ? network.children.get(npp.id)?.machines ?? 0 : '—'}</dd></div>
                      <div><dt>Đại lý trực thuộc</dt><dd>Chưa có liên kết</dd></div>
                      <div><dt>Đại lý trong phạm vi đang xem</dt><dd>{dealerCount}</dd></div>
                    </dl>
                  </details>
                </div>}
                {pointType(npp) === 'C2' && <div className="npp-card-parent">
                  <strong>NPP chủ quản</strong> · {parent ? `${parent.name} (${parent.code || parent.id})` : 'Chưa xác định'}
                </div>}
                {isInactive && (
                  <div style={{ padding: '8px 10px', marginBottom: '10px', borderRadius: '7px', background: 'rgba(239,68,68,0.16)', border: '1px solid rgba(239,68,68,0.4)', color: '#fecaca', fontSize: '0.76rem', fontWeight: '700' }}>
                    {isWithdrawn ? 'Điểm đã thu hồi và hiện không còn bộ máy.' : 'Điểm đã ngưng hợp tác.'}
                  </div>
                )}

                <div style={{ fontSize: '0.825rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Phone size={14} color="var(--accent-cyan)" />
                    <span>{npp.phone} ({npp.contactPerson || 'Đại diện'})</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <MapPin size={14} color="var(--accent-cyan)" style={{ flexShrink: 0, marginTop: '2px' }} />
                    <span>{npp.province} ({npp.region})</span>
                  </div>

                  {/* Salesperson */}
                  {npp.salesperson && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.8rem' }}>💼</span>
                      <span style={{ color: 'var(--accent-emerald)', fontWeight: '600' }}>KD: {npp.salesperson}</span>
                    </div>
                  )}

                  {/* Location Coordinates & Google Maps Link */}
                  {npp.locationCoordinates && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                      <span className="badge badge-purple" style={{ fontSize: '0.675rem' }}>📍 {npp.locationCoordinates}</span>
                      <a 
                        href={npp.googleMapsUrl || `https://maps.google.com/?q=${encodeURIComponent(npp.locationCoordinates)}`} 
                        target="_blank" 
                        rel="noreferrer"
                        style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', display: 'flex', alignItems: 'center', gap: '2px', textDecoration: 'none' }}
                      >
                        <span>Vị Trí Maps</span>
                        <ExternalLink size={12} />
                      </a>
                    </div>
                  )}

                  {/* Photos count */}
                  {npp.photos && npp.photos.length > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', color: 'var(--accent-emerald)', marginTop: '2px' }}>
                      <ImageIcon size={14} />
                      <span>{npp.photos.length} Ảnh Mặt Bằng/Lắp Máy</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem' }}>
                  <Cpu size={16} color="var(--accent-blue)" />
                  <span style={{ fontWeight: '700' }}>{systemSetsReady ? assignedSets.length : '—'}</span>
                  <span style={{ color: 'var(--text-muted)' }}>Bộ Máy Cấp Phát</span>
                </div>

                <button className="btn btn-secondary btn-sm" disabled={!systemSetsReady} onClick={() => handleOpenDetails(npp)}>
                  <Eye size={14} />
                  <span>Chi Tiết Máy & Ảnh</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <nav className="pagination-bar npp-pagination" aria-label="Phân trang nhà phân phối">
        <div className="pagination-info">
          <span>Hiển thị <strong>{filteredNpps.length ? nppPage.start + 1 : 0}–{nppPage.end}</strong> trong tổng số <strong>{filteredNpps.length}</strong> nhà phân phối</span>
          <select
            className="form-select"
            aria-label="Số nhà phân phối mỗi trang"
            value={pageSize}
            onChange={e => { setPageSize(Number(e.target.value)); setCurrentPage(1); }}
          >
            <option value={12}>12 NPP/trang</option>
            <option value={24}>24 NPP/trang</option>
            <option value={48}>48 NPP/trang</option>
          </select>
        </div>

        <div className="pagination-controls">
          <button type="button" className="pagination-btn" disabled={nppPage.page <= 1} onClick={() => setCurrentPage(nppPage.page - 1)}>
            ‹ Trang trước
          </button>
          <span className="npp-pagination-status" role="status">Trang {nppPage.page} / {nppPage.pages}</span>
          <button type="button" className="pagination-btn" disabled={nppPage.page >= nppPage.pages} onClick={() => setCurrentPage(nppPage.page + 1)}>
            Trang sau ›
          </button>
        </div>
      </nav>

      {/* ADD / EDIT NPP MODAL */}
      {(showAddModal || editingNpp) && (
        <SafePortal>
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '680px' }}>
              <div className="modal-header">
                <h3 style={{ fontWeight: '800' }}>
                  {editingNpp ? `Chỉnh sửa điểm [${editingNpp.code || editingNpp.id}]` : 'Thêm NPP hoặc C2'}
                </h3>
                <button className="btn btn-secondary btn-sm" onClick={() => { setShowAddModal(false); setEditingNpp(null); }}>✕</button>
              </div>
              <form onSubmit={editingNpp ? handleEditSubmit : handleAddSubmit}>
                {saveNotice && <p role="alert" className="resource-error">{saveNotice}</p>}
                <div className="modal-body">
                  
                  {/* PRIMARY EDIT FIELDS - TOP OF FORM */}
                  <div className="responsive-form-grid">
                    <label className="form-group">Loại điểm
                      <select className={`form-select point-type-select point-type-${(formData.pointType || 'NPP').toLowerCase()}`} value={formData.pointType || 'NPP'} onChange={e => setFormData({ ...formData, pointType: e.target.value, parentNppId: '' })}>
                        {Object.entries(POINT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {formData.pointType === 'C2' && <ParentNppField
                      catalog={pointCatalog}
                      excludedId={editingNpp?.id}
                      value={formData.parentNppId || ''}
                      onChange={id => setFormData(previous => ({ ...previous, parentNppId: id }))}
                    />}
                    <label className="form-group">
                      {formData.pointType === 'C2' ? 'Tên NPP (không bắt buộc)' : formData.pointType === 'DEALER' ? 'Tên đại lý *' : 'Tên NPP *'}
                      <input type="text" className="form-input" required={formData.pointType !== 'C2'}
                        placeholder={formData.pointType === 'DEALER' ? 'Nhập tên đại lý' : 'Nhập tên NPP'} value={formData.name}
                        onChange={event => setFormData(previous => ({ ...previous, name: event.target.value }))} />
                    </label>
                    <div className="form-group">
                      <label className="form-label">📞 Số Điện Thoại *</label>
                      <input type="text" className="form-input" required placeholder="09xx xxx xxx" aria-describedby="npp-phone-feedback" aria-invalid={!!formData.phone && !validatePhone(formData.phone).valid} value={formData.phone} onChange={e => setFormData({ ...formData, phone: e.target.value })} /><InputFeedback id="npp-phone-feedback" message={formData.phone ? validatePhone(formData.phone).error : null} />
                    </div>
                  </div>

                  <div className="responsive-form-grid">
                    <div className="form-group">
                      <label className="form-label">👤 Người liên hệ</label>
                      <input type="text" className="form-input" placeholder="Tên người đại diện..." value={formData.contactPerson} onChange={e => setFormData({ ...formData, contactPerson: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">💼 Nhân Viên Kinh Doanh Phụ Trách</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Tên nhân viên kinh doanh..."
                        value={formData.salesperson}
                        onChange={e => setFormData({ ...formData, salesperson: e.target.value })}
                      />
                    </div>
                  </div>

                  <div className="responsive-form-grid">
                    <div className="form-group"><label className="form-label">Mã NPP (có thể sửa)</label><input className="form-input" aria-label="Mã NPP" value={formData.code || ''} onChange={event => { setCustomCode(true); setFormData({ ...formData, code: event.target.value.toUpperCase() }); }} /><small>Tự đánh số theo miền; mã chính thức được xác nhận khi lưu.</small><InputFeedback id="npp-code-feedback" message={customCode && formData.code && !validateNppCode(formData.code, formData.region) ? "Mã phải đúng miền, ví dụ NPP-MB-060." : null} /></div>
                    <div className="form-group">
                      <label className="form-label">📍 Khu Vực</label>
                      <select 
                        className="form-select" 
                        value={formData.region} 
                        disabled={['manager', 'qc', 'technician'].includes(user?.role) && user?.managedRegion !== 'Toàn Quốc'}
                        onChange={e => { setCustomCode(false); setFormData({ ...formData, region: e.target.value, code: nextNppCode(e.target.value, codeCatalog || npps) }); }}
                      >
                        <option value="Miền Bắc">Miền Bắc</option>
                        <option value="Miền Trung">Miền Trung</option>
                        <option value="Miền Nam">Miền Nam</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">🏙️ Tỉnh / Thành Phố</label>
                      <input type="text" className="form-input" placeholder="Hà Nội, TP.HCM, Hải Phòng..." value={formData.province} onChange={e => setFormData({ ...formData, province: e.target.value })} />
                    </div>
                  </div>

                  <div className="responsive-form-grid">
                    <div className="form-group">
                      <label className="form-label">🎨 Hãng Phân Phối / Hãng Sơn *</label>
                      <select
                        className="form-select"
                        value={formData.brand || 'Nasun'}
                        onChange={e => setFormData({ ...formData, brand: e.target.value })}
                      >
                        <option value="Nasun">Nasun</option>
                        <option value="Natos">Natos</option>
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">⚡ Trạng Thái Hoạt Động</label>
                      <select className="form-select" value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value })}>
                        <option value="Đang hợp tác">Đang hợp tác</option>
                        <option value="Đã ngưng hợp tác">Đã ngưng hợp tác</option>
                      </select>
                    </div>
                  </div>

                  <div className="form-group">
                    <label className="form-label">🏠 Địa Chỉ Chi Tiết</label>
                    <input type="text" className="form-input" placeholder="Số nhà, đường, phường/xã..." value={formData.address} onChange={e => setFormData({ ...formData, address: e.target.value })} />
                  </div>

                  {/* GPS Location & Maps Coordinates */}
                  <div className="form-group">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <label className="form-label" style={{ marginBottom: 0 }}>
                        <span>📍 Vị Trí / Tọa Độ GPS (Cho Kỹ Thuật Viên)</span>
                      </label>
                      <button 
                        type="button" 
                        onClick={handleGetLocation} 
                        disabled={isGpsLoading}
                        style={{
                          padding: '4px 10px',
                          fontSize: '0.725rem',
                          fontWeight: '700',
                          color: 'var(--accent-cyan)',
                          border: '1px solid rgba(6, 182, 212, 0.3)',
                          background: 'rgba(6, 182, 212, 0.08)',
                          borderRadius: '6px',
                          cursor: isGpsLoading ? 'wait' : 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          transition: 'all 0.15s ease',
                          opacity: isGpsLoading ? 0.7 : 1
                        }}
                        onMouseOver={e => e.currentTarget.style.background = 'rgba(6, 182, 212, 0.15)'}
                        onMouseOut={e => e.currentTarget.style.background = 'rgba(6, 182, 212, 0.08)'}
                      >
                        <span>{isGpsLoading ? '⌛ Đang lấy vị trí...' : '📍 Lấy GPS Tự Động'}</span>
                      </button>
                    </div>
                    <input 
                      type="text" 
                      className="form-input" 
                      placeholder="Ví dụ: 21.0024, 105.8412 hoặc dán Link Google Maps..." 
                      value={formData.locationCoordinates} 
                      onChange={e => setFormData({ ...formData, locationCoordinates: e.target.value })} 
                    />
                    {gpsStatusMsg && (
                      <span style={{ display: 'block', fontSize: '0.75rem', color: '#10b981', marginTop: '4px' }}>
                        {gpsStatusMsg}
                      </span>
                    )}
                  </div>

                  {/* Photo Upload Section */}
                  <div style={{ marginTop: '16px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
                    <label className="form-label" style={{ marginBottom: '8px' }}>
                      <span>📸 Hình Ảnh Minh Họa / Ảnh Mặt Bằng Lắp Đặt Tại NPP</span>
                    </label>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
                      <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                        <Camera size={16} />
                        <span>Chụp / Tải Ảnh Lên</span>
                        <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={handlePhotoUpload} />
                      </label>
                    </div>

                    {formData.photos && formData.photos.length > 0 && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: '10px' }}>
                        {formData.photos.map((url, idx) => (
                          <div key={idx} style={{ position: 'relative', width: '100%', height: '80px', borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--border-color)' }}>
                            <img src={url} alt="NPP photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            <button
                              type="button"
                              onClick={() => handleRemovePhoto(idx)}
                              style={{ position: 'absolute', top: '4px', right: '4px', background: 'rgba(0,0,0,0.7)', color: '#fff', border: 'none', borderRadius: '50%', width: '20px', height: '20px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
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
                  <button type="button" className="btn btn-secondary" onClick={() => { setShowAddModal(false); setEditingNpp(null); }}>Hủy Bỏ</button>
                  <button type="submit" disabled={isSaving} className="btn btn-primary">{isSaving ? 'Đang lưu…' : editingNpp ? 'Cập Nhật NPP' : 'Lưu NPP Mới'}</button>
                </div>
              </form>
            </div>
          </div>
        </SafePortal>
      )}

      {/* NPP DETAIL & PHOTO GALLERY MODAL */}
      {selectedNpp && (
        <SafePortal>
          <div className="modal-overlay">
            <div className="modal-content" style={{ maxWidth: '800px' }}>
              <div className="modal-header">
                <div>
                  <span className={`point-type-badge point-type-${pointType(selectedNpp).toLowerCase()}`}>{POINT_TYPE_LABELS[pointType(selectedNpp)]}</span><span className="badge badge-info">{selectedNpp.code || selectedNpp.id}</span>
                  <h3 style={{ fontWeight: '800', marginTop: '4px' }}>{selectedNpp.name}</h3>
                </div>
                <button className="btn btn-secondary btn-sm" onClick={() => setSelectedNpp(null)}>✕</button>
              </div>
              <div className="modal-body">
                
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px', background: 'var(--bg-main)', padding: '16px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                  <div><strong>Hãng:</strong> <span className="badge badge-purple" style={{ fontSize: '0.8rem' }}>{selectedNpp.brand || 'Nasun'}</span></div>
                  <div><strong>Khu Vực:</strong> {selectedNpp.region} ({selectedNpp.province})</div>
                  {selectedNpp.pointType === 'C2'
                    ? <div><strong>NPP chủ quản</strong> · {(codeCatalog || npps).find(point => point.id === selectedNpp.parentNppId)?.name || 'Chưa tải hồ sơ'}</div>
                    : pointType(selectedNpp) === 'NPP' && <div><strong>C2 trực thuộc</strong> · {(codeCatalog || npps).filter(point => point.parentNppId === selectedNpp.id).map(point => `${point.code || point.id} · ${point.name}`).join(' / ') || 'Chưa có'}</div>}
                  <div style={{ gridColumn: 'span 2' }}><strong>SĐT Liên Hệ:</strong> <a href={`tel:${String(selectedNpp.phone || '').replace(/[^+\d]/g, '')}`}>{selectedNpp.phone}</a> ({selectedNpp.contactPerson || 'Đại diện'})</div>
                  {selectedNpp.salesperson && (
                    <div style={{ gridColumn: 'span 2' }}>
                      <strong>💼 Nhân Viên KD Phụ Trách:</strong> 
                      <span style={{ color: 'var(--accent-emerald)', fontWeight: '600' }}>{selectedNpp.salesperson}</span>
                    </div>
                  )}
                  <div style={{ gridColumn: 'span 2' }}><strong>Địa Chỉ:</strong> {selectedNpp.address} {selectedNpp.googleMapsUrl && <a href={selectedNpp.googleMapsUrl} target="_blank" rel="noreferrer">Chỉ đường</a>}</div>
                </div>

                {/* Display Associated Color Machine Sets */}
                <div style={{ marginBottom: '24px' }}>
                  <h4 style={{ fontSize: '1rem', fontWeight: '800', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Layers size={18} style={{ color: 'var(--accent-blue)' }} />
                    Bộ Máy Pha Màu Liên Kết / Lịch Sử ({selectedNppSets.filter(set => !isSoldMachine(set)).length} bộ)
                  </h4>
                  {!selectedNppSets.some(set => !isSoldMachine(set)) ? (
                    <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem' }}>Chưa có bộ máy pha màu nào được gán cho NPP này.</p>
                  ) : (
                    <div style={{ display: 'grid', gap: '10px' }}>
                      {selectedNppSets.filter(set => !isSoldMachine(set)).map(set => (
                        <div key={set.setCode || set.id} style={{ padding: '12px', background: 'var(--bg-main)', border: set.setCode === qrLookupTarget?.highlightedSetCode ? '2px solid var(--accent-cyan)' : '1px solid var(--border-color)', borderRadius: '8px', fontSize: '0.85rem' }}>
                          <div style={{ fontWeight: '700', color: 'var(--accent-cyan)' }}>Mã bộ: {displaySetCode(set)}</div>
                          <div>{[['Máy chiết', set.dispenserModel, set.dispenserSerial], ['Máy lắc', set.mixerModel, set.mixerSerial], ['Máy tính', set.computerType, set.computerSerial || set.pcSerial], ['Máy in', set.printerModel, set.printerSerial]].map(([label, model, serial]) => { const device = devicesBySerial.get(String(serial || '').toLocaleLowerCase('vi'))?.[0]; return <span key={label} style={{ display: 'block' }}>{label}: {model || '—'} · {serial || 'Chưa gán'} · {device?.status || 'Chưa có trạng thái thiết bị'}</span>; })}</div>
                          <div>Trạng thái: {set.status || '—'} · Ngày lắp: {set.installDate || '—'}</div>
                          <div>Kỹ thuật viên: {set.technician || 'Chưa phân công'}</div>
                          <div>Ghi chú: {set.notes || 'Không có'}</div>
                          {(replacementEvents || []).filter(event => event.setCode === set.setCode).length > 0 && <div><strong>Lịch sử thay thế:</strong> {(replacementEvents || []).filter(event => event.setCode === set.setCode).map(event => `${event.changedAt || '—'} ${event.action || ''}: ${event.oldDeviceId || '—'} → ${event.newDeviceId || '—'}`).join(' · ')}</div>}
                          {slotDispensers && <ColorantSlots machine={set} dispensers={slotDispensers} editable={can('asset:edit') && canEditRegion(user, selectedNpp.region)} onSave={onSaveSlots} />}
                          {set.setCode && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}><button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenMachineProfile?.(set)}>Mở hồ sơ bộ máy</button><button type="button" className="btn btn-primary btn-sm" onClick={() => onRequestWorkProgress?.(selectedNpp, set)}>Cập nhật tiến độ công việc</button></div>}
                        </div>
                      ))}
                    </div>
                  )}
                  {selectedNppSets.some(isSoldMachine) && <section style={{ marginTop: 16 }} aria-label="Máy đã mua">
                    <h4>Máy đã mua · Bảo dưỡng</h4>
                    {selectedNppSets.filter(isSoldMachine).map(set => (
                      <button key={set.setCode} type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenMachineProfile?.(set)}>
                        Bảo dưỡng · {displayEquipmentCode(set)}
                      </button>
                    ))}
                  </section>}
                </div>

                {/* Photo Gallery */}
                {selectedNpp.photos && selectedNpp.photos.length > 0 && (
                  <>
                    <h4 style={{ fontSize: '1rem', fontWeight: '800', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <Camera size={18} style={{ color: 'var(--accent-cyan)' }} />
                      Thư viện ảnh hiện trường ({selectedNpp.photos.length} ảnh)
                    </h4>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '12px' }}>
                      {selectedNpp.photos.map((url, idx) => (
                        <a key={idx} href={url} target="_blank" rel="noreferrer" style={{ borderRadius: '8px', overflow: 'hidden', height: '110px', display: 'block', border: '1px solid var(--border-color)' }}>
                          <img src={url} alt={`NPP Photo ${idx + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        </a>
                      ))}
                    </div>
                  </>
                )}

              </div>
              <div className="modal-footer">
                {can('qr:reissue') && <button type="button" className="btn btn-secondary" disabled={reissueBusy} onClick={async () => {
                  if (!await confirmAction(`Cấp lại mã QR cho ${selectedNpp.code || selectedNpp.id}? Mã cũ sẽ hết hiệu lực ngay.`, { title: 'Cấp lại mã QR', confirmLabel: 'Cấp lại mã' })) return;
                  setReissueBusy(true); setReissueMessage('');
                  try { const token = await onReissueQrToken?.(selectedNpp.id); setSelectedNpp(current => current ? { ...current, qrToken: token } : current); setReissueMessage('Đã cấp lại mã QR. Mã cũ không còn hiệu lực.'); }
                  catch { setReissueMessage('Chưa cấp lại được mã QR. Kiểm tra quyền và kết nối.'); }
                  finally { setReissueBusy(false); }
                }}>{reissueBusy ? 'Đang cấp lại…' : 'Cấp lại mã QR'}</button>}
                {reissueMessage && <span role="status">{reissueMessage}</span>}
                <button className="btn btn-secondary" onClick={() => setSelectedNpp(null)}>Đóng</button>
              </div>
            </div>
          </div>
        </SafePortal>
      )}

      {/* GPS Permission Guidance Modal */}
      <FloatingActionButton icon={UserPlus} label="Thêm nhà phân phối" onClick={handleOpenAdd} />

      <GpsPermissionModal 
        isOpen={showGpsPermissionModal}
        onClose={() => setShowGpsPermissionModal(false)}
        onRetryIpFallback={handleRetryIpFallback}
        isNonSecureContext={isNonSecureContext}
      />

    </div>
  );
}

function ParentNppField({ catalog, excludedId, value, onChange }) {
  const [search, setSearch] = useState('');
  const parents = catalog.filter(point => pointType(point) === 'NPP' && point.id !== excludedId);
  const matches = parents.filter(point => matchesSearch(search, [point.name, point.code, point.id]));
  const selected = parents.find(point => point.id === value);
  const options = selected && !matches.includes(selected) ? [selected, ...matches] : matches;
  return <div className="form-group">
    <label>Tìm NPP chủ quản theo tên
      <input className="form-input" type="search" value={search} placeholder="Nhập tên hoặc mã NPP" onChange={event => setSearch(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
    </label>
    <label>NPP chủ quản
      <select className="form-select" required value={value} onChange={event => onChange(event.target.value)}>
        <option value="">Chọn NPP chủ quản</option>
        {options.map(point => <option key={point.id} value={point.id}>{point.code || point.id} · {point.name}</option>)}
      </select>
    </label>
    {search.trim() && matches.length === 0 && <small role="status">Không tìm thấy NPP phù hợp.</small>}
  </div>;
}
