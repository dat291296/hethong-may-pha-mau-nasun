import { isSoldMachine } from '../modules/equipment/lib/assetOwnership.js';
import './workspaceDesign.css';
import { useVietnamDate } from '../shared/hooks/useVietnamDate.js';
import { calendarDaysUntil } from '../shared/utils/dateUtils.js';
import RepairWorkspaceBoundary from '../modules/repairs/components/RepairWorkspaceBoundary.jsx';
import ErrorBoundary from '../shared/components/ErrorBoundary.jsx';
import {useReplacementEvents} from '../modules/equipment/hooks/useReplacementEvents.js';
import { WorkspaceRegionContext } from '../shared/hooks/useWorkspaceState.js';
import RegionalWorkspaceBar from './components/RegionalWorkspaceBar.jsx';
import { selectedWorkspaceRegion, resolveWorkspaceRegion, scopeBrand, scopeWorkspace } from '../shared/workspace/regionalWorkspace.js';
import { INSTALLED_SET_STATUSES } from '../modules/equipment/lib/assemblyGuard.js';
import { canInstallFromWarehouse, hasInstalledPoint, warehouseLabel, withdrawalWarehouseOptions, WAREHOUSE_REGIONS } from '../modules/equipment/lib/machineLifecycle.js';
import { pointType } from '../modules/distributors/lib/pointTypes.js';
import { isStabilizerMissing, STABILIZER_NPP } from '../modules/equipment/lib/stabilizer.js';
import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import FieldSyncStatus from '../modules/fieldwork/components/FieldSyncStatus.jsx';
import WorkflowModal from '../modules/workflows/components/WorkflowModal';
import HandoverPrintModal from '../modules/workflows/components/HandoverPrintModal';
import MobileBottomNav from './components/MobileBottomNav';
import PwaInstallPrompt from '../shared/components/PwaInstallPrompt.jsx';
import NotificationPermissionPrompt from '../shared/components/NotificationPermissionPrompt.jsx';
import OfflinePage from '../shared/components/OfflinePage.jsx';
import LoginModal from '../shared/components/LoginModal';
import { useSensitiveActionGate } from '../shared/components/SensitiveActionGate.jsx';
import { useAuth } from '../shared/context/AuthContext';
import { requireRegionEdit } from '../shared/workspace/workspaceFilters.js';
import { supabase, isSupabaseConfigured } from '../shared/data-access/supabase';
import { cacheOfflineData, enqueueOfflineAction } from '../shared/sync/offlineSync.js';
import { executeWorkflowTransaction } from '../modules/workflows/lib/workflowTransactions.js';
import {submitFieldCommand} from '../modules/fieldwork/lib/fieldCommandClient.js';
import { acknowledgeChangeFeedCursor, retryChangeFeedCursor, startChangeFeed } from '../shared/sync/changeFeed.js';
import { refreshBeforeCheckpoint } from '../shared/sync/syncCheckpoint.js';
import { startPrivateRealtimeSync } from '../shared/sync/realtimeSync.js';
import { parseScannedPayload } from '../modules/distributors/lib/qrPayload.js';
import { resolveScannedCode } from '../modules/distributors/lib/resolveScannedCode.js';
import { hasPermission } from '../shared/security/rbac.js';

import { useNpps } from '../modules/distributors/hooks/useNpps.js';
import { useAssets } from '../modules/equipment/hooks/useAssets.js';
import { displayEquipmentCode, findEquipmentForImport } from '../modules/equipment/lib/equipmentCodes.js';
import { resolveSystemSetDistributorNames } from '../modules/equipment/lib/machineWorkspace.js';
import { useRepairs } from '../modules/repairs/hooks/useRepairs.js';
import { isRepairAwaitingProcessing } from '../modules/repairs/lib/repairClassification.js';
import AppSettings from '../shared/components/AppSettings.jsx';
import { useAuditLogs } from '../modules/audit/hooks/useAuditLogs.js';
import { useLockedMonths } from '../modules/users/hooks/useLockedMonths.js';
import { useTintingLogs } from '../modules/workflows/hooks/useTintingLogs.js';
import { useWithdrawalHistory } from '../modules/workflows/hooks/useWithdrawalHistory.js';

const Dashboard = lazy(() => import('../modules/dashboard/components/Dashboard'));
const WithdrawalHistory = lazy(() => import('../modules/workflows/components/WithdrawalHistory.jsx'));
const NppManagement = lazy(() => import('../modules/distributors/components/NppManagement'));
const AssetManagement = lazy(() => import('../modules/equipment/components/AssetManagement'));
const MachineLifecycleWorkspace = lazy(() => import('../modules/equipment/components/MachineLifecycleWorkspace'));
const MaintenanceSchedule = lazy(() => import('../modules/maintenance/components/MaintenanceSchedule'));
const AuditLogs = lazy(() => import('../modules/audit/components/AuditLogs'));
const AdminChangeHistory = lazy(() => import('../modules/audit/components/AdminChangeHistory.jsx'));
const DeviceRepairProcessing = lazy(() => import('../modules/repairs/components/DeviceRepairProcessing'));
const ExcelImportModal = lazy(() => import('../modules/imports/components/ExcelImportModal'));
const UserManagement = lazy(() => import('../modules/users/components/UserManagement'));
const TechHandbook = lazy(() => import('../modules/handbook/components/TechHandbook'));
const FieldRouteMap = lazy(() => import('../modules/fieldwork/components/FieldRouteMap'));
const TechnicianWorkQueue = lazy(() => import('../modules/fieldwork/components/TechnicianWorkQueue.jsx'));
const ProfileScreen = lazy(() => import('../modules/users/components/ProfileScreen.jsx'));
const SyncLogScreen = lazy(() => import('../modules/fieldwork/components/SyncLogScreen.jsx'));
const QrScannerModal = lazy(() => import('../shared/components/QrScannerModal.jsx'));

function AssetLoadingSkeleton() {
  return (
    <section role="status" aria-live="polite" aria-busy="true" aria-label="Đang tải dữ liệu máy" className="asset-loading-skeleton">
      <p>Đang tải dữ liệu máy…</p>
      <div className="asset-skeleton-cards" aria-hidden="true">
        {[0, 1, 2, 3].map(item => <div className="card asset-skeleton-block" key={item} />)}
      </div>
      <div className="card asset-skeleton-table" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(item => <div className="asset-skeleton-line" key={item} />)}
      </div>
    </section>
  );
}

function ModuleLoadingSkeleton({ type }) {
  if (type === 'assets') return <AssetLoadingSkeleton />;
  const labels = { dashboard: 'tổng quan', npp: 'nhà phân phối', repairs: 'phiếu sửa chữa', maintenance: 'lịch bảo trì' };
  const metricCount = type === 'dashboard' ? 4 : type === 'maintenance' ? 3 : 0;
  const rowCount = type === 'repairs' ? 3 : type === 'maintenance' ? 5 : type === 'npp' ? 4 : 0;
  return <section className={`module-loading-skeleton ${type}`} role="status" aria-live="polite" aria-busy="true" aria-label={`Đang tải ${labels[type] || 'dữ liệu'}`}>
    <div className="skeleton module-skeleton-heading" />
    {type === 'dashboard' && <div className="module-skeleton-metrics">{Array.from({ length: metricCount }, (_, index) => <div className="glass-panel module-skeleton-metric" key={index}><div className="skeleton" /><div className="skeleton" /></div>)}</div>}
    {type === 'npp' && <div className="module-skeleton-npp-grid">{Array.from({ length: rowCount }, (_, index) => <div className="glass-panel module-skeleton-npp" key={index}><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>)}</div>}
    {type === 'repairs' && <><div className="skeleton module-skeleton-filter" />{Array.from({ length: rowCount }, (_, index) => <div className="glass-panel module-skeleton-repair" key={index}><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>)}</>}
    {type === 'maintenance' && <><div className="module-skeleton-metrics">{Array.from({ length: metricCount }, (_, index) => <div className="glass-panel module-skeleton-metric" key={index}><div className="skeleton" /><div className="skeleton" /></div>)}</div><div className="glass-panel module-skeleton-table">{Array.from({ length: rowCount }, (_, index) => <div className="skeleton" key={index} />)}</div></>}
    {type === 'dashboard' && <div className="module-skeleton-charts"><div className="glass-panel module-skeleton-chart"><div className="skeleton" /></div><div className="glass-panel module-skeleton-chart"><div className="skeleton" /></div></div>}
  </section>;
}

function normalizeWarehouseRegion(region) {
  const value = String(region || '').toLowerCase();
  if (value.includes('bắc') || value === 'mb') return 'Miền Bắc';
  if (value.includes('trung') || value === 'mt') return 'Miền Trung';
  if (value.includes('nam') || value === 'mn') return 'Miền Nam';
  return null;
}

function persistWorkflowCache(key, data) {
  cacheOfflineData(key, data);
}

export default function App() {
  const { user, loading } = useAuth();
  if (loading && !user) return <main className="app-startup" role="status">Đang mở NASUN…</main>;
  return user ? <AppWorkspace key={user.id} /> : <LoginModal />;
}

function AppWorkspace() {
  const { user, isDevMode, can } = useAuth();
  const { requireAuthentication, dialog: authenticationDialog } = useSensitiveActionGate();
  const handleSensitiveSetDeletion = async setCode => {
    await requireAuthentication();
    return deleteSystemSet(setCode);
  };
  const [startupShortcut, setStartupShortcut] = useState(() => new URLSearchParams(window.location.search).get('shortcut') || '');
  const [activeTab, setActiveTab] = useState(() => {
    const shortcut = new URLSearchParams(window.location.search).get('shortcut');
    if (shortcut === 'scan') return 'assets';
    if (shortcut === 'repair') return 'repairs';
    if (shortcut === 'report') return 'dashboard';
    if (user?.role === 'technician') return 'technicianWork';
    try {
      const savedTab = window.localStorage.getItem('nasun_active_tab');
      if (savedTab === 'technicianWork') return user?.role === 'technician' ? 'technicianWork' : 'dashboard';
      return ['documents', 'support', 'account'].includes(savedTab)
        ? 'techHandbook'
        : savedTab || (user?.role === 'technician' ? 'technicianWork' : 'dashboard');
    } catch {
      return user?.role === 'technician' ? 'technicianWork' : 'dashboard';
    }
  });

  useEffect(() => {
    if (!startupShortcut) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('shortcut');
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  }, [startupShortcut]);
  const [globalSearch, setGlobalSearch] = useState('');
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [qrLookupTarget, setQrLookupTarget] = useState(null);
  const [qrScanError, setQrScanError] = useState('');
  const [qcUsers, setQcUsers] = useState([]);
  const [regionalSelection, setRegionalSelection] = useState(null);
  const [nppCoverageFilter, setNppCoverageFilter] = useState('ALL');
  const [nppPointTypeFilter, setNppPointTypeFilter] = useState('ALL');
  const regionalIdentity = `${user?.id}:${user?.role}:${user?.managedRegion}`;
  const [brand, setBrand] = useState('ALL');
  const workspaceRegion = selectedWorkspaceRegion(user, regionalSelection?.identity === regionalIdentity ? regionalSelection.region : undefined);
  const setWorkspaceRegion = region => setRegionalSelection({ identity: regionalIdentity, region: selectedWorkspaceRegion(user, region) });


  useEffect(() => {
    try {
      window.localStorage.setItem('nasun_active_tab', activeTab);
    } catch (err) {
      console.warn('[App] Failed to save active tab:', err);
    }
  }, [activeTab]);

  useEffect(() => {
    async function loadQcProfiles() {
      if (isSupabaseConfigured && supabase) {
        try {
          const { data, error } = await supabase
            .from('profiles')
            .select('id, full_name, role, managed_region')
            .eq('is_active', true)
            .in('role', ['technician', 'qc', 'manager', 'admin']);

          if (data && !error && data.length > 0) {
            const mapped = data.map(p => ({
              id: p.id,
              name: p.full_name || p.id,
              role: p.role,
              region: p.managed_region || 'Toàn Quốc'
            }));
            setQcUsers(mapped);
            return;
          }
        } catch (err) {
          console.warn('[App] Error loading QC profiles:', err);
        }
      }

      // Fallback
      const fallbackList = [];
      if (user && (user.name || user.full_name)) {
        fallbackList.push({
          id: user.id || 'current-user',
          name: user.name || user.full_name,
          role: user.role || 'qc',
          region: user.managedRegion || 'Toàn Quốc'
        });
      }
      fallbackList.push({
        id: 'qc-hung',
        name: 'Nguyễn Văn Hùng',
        role: 'qc',
        region: 'Miền Bắc'
      });
      setQcUsers(fallbackList);
    }
    loadQcProfiles();
  }, [user]);

  // Main State via Supabase hooks
  const { npps, addNpp, editNpp, deleteNpp, importNpps, fetchNppPhotos, reissueQrToken, hasSnapshot: nppsReady, loading: nppsLoading, error: nppsLoadError, pendingCount: pendingNppCount, refetch: refetchNpps } = useNpps();
  const {
    dispensers, setDispensers, mixers, setMixers, computers, printers, setPrinters, systemSets: storedSystemSets, setSystemSets,
    addStockDevice, editDevice, editDeviceDetails, saveColorantSlots, deleteDevice, deleteSystemSet, assembleSet, replaceEquipment, updateSystemSet, importDevices, importSystemSets, detailsReady: assetDetailsReady, summaryReady: assetSummaryReady, systemSetsReady, ensureDetails: ensureAssetDetails, loading: assetsLoading, loadError: assetsLoadError, refetch: refetchAssets
  } = useAssets();
  const systemSets = useMemo(() => resolveSystemSetDistributorNames(storedSystemSets, npps), [storedSystemSets, npps]);
  const replacementHistory=useReplacementEvents();
  const handleReplaceEquipment=async payload=>{
    if(!can('asset:edit'))throw Error('Bạn không có quyền thay thiết bị.');
    if(payload.p_action==='relink'&&user?.role!=='admin')throw Error('Chỉ quản trị viên được đối chiếu liên kết.');
    const result=await replaceEquipment(payload);
    if(result.event)replacementHistory.addLocalEvent(result.event);
    else await Promise.all([replacementHistory.refresh(),refetchAuditLogs()]);
    return result;
  };

  const { repairTickets, hasRepairSnapshot, fetchTicketDetails, fetchBackupTickets, addTicket, editTicket, deleteTicket, importTickets, loading: repairsLoading, loadError: repairsLoadError, refetch: refetchRepairs } = useRepairs({ enabled: ['dashboard', 'technicianWork', 'repairs'].includes(activeTab) });
  const { loading: auditHistoryLoading, loadError: auditHistoryError, auditLogs, setAuditLogs, addAuditLog, importAuditLogs, refetch: refetchAuditLogs } = useAuditLogs({ enabled: ['auditLogs', 'dashboard', 'workflows', 'npp', 'assets'].includes(activeTab) });
  const { lockedMonths, lockMonth, unlockMonth, isDateLocked, loading: lockLoading, error: lockError, refetch: refetchLockedMonths } = useLockedMonths();
  const { tintingLogs, importLogs, refetch: refetchTintingLogs } = useTintingLogs({ enabled: activeTab === 'workflows' });
  const withdrawalHistory = useWithdrawalHistory(user.id, ['dashboard', 'workflows'].includes(activeTab));

  const recordQrAudit = useCallback(async payload => {
    const type = payload.p_result === 'denied' ? 'TRA CỨU QR BỊ TỪ CHỐI' : 'TRA CỨU QR';
    const localLog = { id: `AUDIT-QR-${crypto.randomUUID()}`, type, timestamp: new Date().toISOString().replace('T', ' ').slice(0, 16), nppId: payload.p_npp_code || '—', nppName: '', severity: payload.p_result === 'denied' ? 'WARNING' : 'INFO', notes: `Loại mã: ${payload.p_code_kind}; kết quả: ${payload.p_result}` };
    const request = { ...payload, p_event_id: localLog.id };
    setAuditLogs(previous => {
      const next = [localLog, ...previous];
      void cacheOfflineData('audit_logs', next);
      return next;
    });
    if (!isSupabaseConfigured) return localLog;
    if (!navigator.onLine) {
      await enqueueOfflineAction('ADD_QR_AUDIT', request);
      return { ...localLog, queued: true };
    }
    const { error } = await supabase.rpc('record_qr_audit', request);
    if (error) {
      await enqueueOfflineAction('ADD_QR_AUDIT', request);
      console.warn('[QR] Audit event queued for retry.', error.code || error.message);
      return { ...localLog, queued: true };
    }
    return localLog;
  }, [setAuditLogs]);

  const handleQrLookup = useCallback(async rawValue => {
    if (!hasPermission(user?.role, 'qr:scan')) { setQrScanError('Tài khoản không có quyền tra cứu QR.'); return false; }
    if (!npps.length || !systemSetsReady || !assetDetailsReady) { setQrScanError('Dữ liệu đang đồng bộ. Chờ hoàn tất rồi quét lại.'); return false; }
    let parsed;
    try { parsed = parseScannedPayload(rawValue); }
    catch (error) { setQrScanError(error.message); void recordQrAudit({ p_action: 'scan', p_code_kind: 'device', p_result: 'not_found' }); return false; }
    const devices = [...dispensers, ...mixers, ...computers, ...printers].map(item => ({ ...item, serial: item.serial || item.serialNumber, setCode: item.setCode }));
    const result = resolveScannedCode(parsed, { npps, systemSets, devices });
    const allowedRegion = user?.role === 'admin' || (['manager', 'technician'].includes(user?.role) && user?.managedRegion === result.npp?.region);
    if (result.npp && !allowedRegion) {
      setQrScanError('Bạn không có quyền truy cập NPP ngoài khu vực được phân công.');
      void recordQrAudit({ p_action: 'scan', p_npp_code: result.npp.code || result.npp.id, p_code_kind: result.type || parsed.kind, p_result: 'denied' });
      return false;
    }
    if (!result.npp) {
      setQrScanError(result.error || 'Không tìm thấy NPP trong dữ liệu đã đồng bộ.');
      void recordQrAudit({ p_action: 'scan', p_code_kind: result.type || parsed.kind, p_result: 'not_found' });
      return false;
    }
    setQrScanError('');
    setShowQrScanner(false);
    if (brand !== 'ALL') setBrand(['Nasun', 'Natos'].find(name => name.toLowerCase() === (result.npp.brand || 'Nasun').toLowerCase()) || 'ALL');
    setQrLookupTarget({ scanId: crypto.randomUUID(), nppId: result.npp.id, highlightedSetCode: result.highlightedSetCode });
    setActiveTab('npp');
    void recordQrAudit({ p_action: 'scan', p_npp_code: result.npp.code || result.npp.id, p_code_kind: result.type || parsed.kind, p_result: 'found' });
    return true;
  }, [brand, user?.role, user?.managedRegion, npps, systemSets, systemSetsReady, assetDetailsReady, dispensers, mixers, computers, printers, recordQrAudit]);

  const routeQrToken = /^\/n\/([0-9A-HJKMNP-TV-Z]{10})\/?$/.exec(window.location.pathname)?.[1] || '';
  useEffect(() => {
    if (!user?.id || !routeQrToken) return;
    if (!hasPermission(user.role, 'qr:scan')) {
      setQrScanError('Tài khoản không có quyền xem thông tin qua mã QR.');
      window.history.replaceState({}, document.title, '/');
      return;
    }
    if (!npps.length || !systemSetsReady) return;
    if (!assetDetailsReady) { void ensureAssetDetails(); return; }
    void handleQrLookup(window.location.origin + window.location.pathname).then(success => { if (success) window.history.replaceState({}, document.title, '/'); });
  }, [user?.id, user?.role, routeQrToken, assetDetailsReady, npps.length, systemSetsReady, ensureAssetDetails, handleQrLookup]);

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return undefined;
    return startChangeFeed();
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !isSupabaseConfigured) return undefined;
    return startPrivateRealtimeSync({
      id: user.id,
      role: user.role,
      managedRegion: user.managedRegion,
    });
  }, [user?.id, user?.role, user?.managedRegion]);

  useEffect(() => {
    const handleCloudChanges = async (event) => {
      const detail = event.detail || {};
      const changedTables = new Set((detail.events || []).map(item => item.table_name));
      const refreshTasks = [];
      if (changedTables.has('distributors')) refreshTasks.push(refetchNpps());
      if (['system_sets', 'dispensers', 'mixers', 'computers', 'printers'].some(table => changedTables.has(table))) {
        refreshTasks.push(refetchAssets(['system_sets', 'dispensers', 'mixers', 'computers', 'printers'].filter(table => changedTables.has(table))));
      }
      if (changedTables.has('repair_tickets')) refreshTasks.push(refetchRepairs());
      if (changedTables.has('audit_logs')) refreshTasks.push(refetchAuditLogs());
      if (changedTables.has('tinting_logs')) refreshTasks.push(refetchTintingLogs());
      if (changedTables.has('locked_months')) refreshTasks.push(refetchLockedMonths());
      try {
        const committed = await refreshBeforeCheckpoint(refreshTasks, () => acknowledgeChangeFeedCursor(detail.nextCursor, detail.hasMore, detail.checkpoint));
        if (!committed) retryChangeFeedCursor(detail.nextCursor, detail.checkpoint);
      } catch { retryChangeFeedCursor(detail.nextCursor, detail.checkpoint); }
    };
    window.addEventListener('nasun-cloud-changes', handleCloudChanges);
    return () => window.removeEventListener('nasun-cloud-changes', handleCloudChanges);
  }, [refetchNpps, refetchAssets, refetchRepairs, refetchAuditLogs, refetchTintingLogs, refetchLockedMonths]);

  const lastFocusRefreshRef = React.useRef(new Map());
  useEffect(() => {
    let refreshTimer = null;
    const refreshActiveData = () => {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        const now = Date.now();
        const last = lastFocusRefreshRef.current.get(activeTab) || 0;
        if (now - last < 30_000) return;
        lastFocusRefreshRef.current.set(activeTab, now);
        const tasks = [];
        if (activeTab === 'dashboard' && !assetSummaryReady) {
          tasks.push(refetchNpps(), refetchAssets());
        } else if (['dashboard', 'npp', 'technicianWork'].includes(activeTab)) {
          tasks.push(refetchNpps(), refetchAssets(['system_sets']));
        } else if (['assets', 'maintenance', 'workflows'].includes(activeTab)) {
          tasks.push(refetchAssets());
        }
        if (['dashboard', 'technicianWork', 'repairs'].includes(activeTab)) tasks.push(refetchRepairs());
        if (activeTab === 'auditLogs') tasks.push(refetchAuditLogs());
        if (activeTab === 'workflows') tasks.push(refetchTintingLogs());
        if (activeTab === 'users') tasks.push(refetchLockedMonths());
        Promise.allSettled(tasks);
      }, 200);
    };
    window.addEventListener('focus', refreshActiveData);
    window.addEventListener('online', refreshActiveData);
    window.addEventListener('nasun-sync-completed', refreshActiveData);
    document.addEventListener('visibilitychange', refreshActiveData);
    return () => {
      window.clearTimeout(refreshTimer);
      window.removeEventListener('focus', refreshActiveData);
      window.removeEventListener('online', refreshActiveData);
      window.removeEventListener('nasun-sync-completed', refreshActiveData);
      document.removeEventListener('visibilitychange', refreshActiveData);
    };
  }, [activeTab, assetSummaryReady, refetchNpps, refetchAssets, refetchRepairs, refetchAuditLogs, refetchTintingLogs, refetchLockedMonths]);

  // Excel Import Modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [importModalType, setImportModalType] = useState('npp');

  const openImportModal = (type) => {
    setImportModalType(type);
    setShowImportModal(true);
  };

  // Workflow Modal state
  const [workflowMode, setWorkflowMode] = useState(null); // 'INSTALL' | 'WITHDRAW' | 'TRANSFER' | null
  useEffect(() => {
    if (user && (['assets', 'npp'].includes(activeTab) || workflowMode || showImportModal)) void ensureAssetDetails();
  }, [user, activeTab, workflowMode, showImportModal, ensureAssetDetails]);
  const [workflowResult, setWorkflowResult] = useState(null);
  const [printProtocolData, setPrintProtocolData] = useState(null);

  // Tech Handbook -> Repair Ticket Prefill State
  const [prefilledRepairData, setPrefilledRepairData] = useState(null);
  const [workspaceFilter, setWorkspaceFilter] = useState('ALL');
  const [machineProfileReturn, setMachineProfileReturn] = useState(null);
  const navigateMain = tab => { setWorkspaceFilter('ALL'); setGlobalSearch(''); setActiveTab(tab); };
  const navigateWorkspace = (tab, query = '', filter = 'ALL') => { setGlobalSearch(query); setWorkspaceFilter(filter); setActiveTab(tab); };
  const rememberMachineProfile = (machine,tab='equipment') => setMachineProfileReturn({ machine: { id: machine.id, setCode: machine.setCode, tab }, search: globalSearch, filter: workspaceFilter });
  const openMachineWorkspace = (machine, tab = 'equipment') => {
    if (isSoldMachine(machine)) setMachineProfileReturn(null);
    else rememberMachineProfile(machine, tab);
    navigateWorkspace('assets', machine.setCode);
  };
  const returnToMachineProfile = () => { if (machineProfileReturn) navigateWorkspace('assets', machineProfileReturn.search, machineProfileReturn.filter); };
  const requestMachineRepair = (machine,tab) => { rememberMachineProfile(machine,tab); setPrefilledRepairData({ assetCode:machine.dispenserId||'', nppId: machine.nppId, nppName: machine.nppName, machineModel: machine.dispenserModel, serialNumber: machine.dispenserSerial, productCategory: 'Máy chiết' }); navigateWorkspace('repairs'); };

  const handleSelectErrorForRepair = (errorObj) => {
    let cat = errorObj.category;
    if (cat === 'Phần mềm') cat = 'Case';
    else if (cat === 'Máy tính') cat = 'Case';
    else if (cat === 'Máy in') cat = 'QL700';

    setPrefilledRepairData({
      productCategory: cat,
      machineModel: errorObj.machineModel,
      errorCategory: errorObj.category === 'Phần mềm' ? 'Lỗi phần mềm' : 'Lỗi phần cứng',
      errorDescription: `[${errorObj.code}] ${errorObj.title}\n- Dấu hiệu: ${Array.isArray(errorObj.symptoms) ? errorObj.symptoms.join('; ') : errorObj.symptoms}\n- Nguyên nhân: ${errorObj.rootCause}`
    });
    setActiveTab('repairs');
  };

  // Calculate alerts
  const today = useVietnamDate();
  const maintenanceAlerts = systemSets.filter(s => {
    if (!s.nextMaintenanceDue || s.status !== 'DA_LAP_DAT') return false;
    const diffDays = calendarDaysUntil(s.nextMaintenanceDue, today);
    return diffDays !== null && diffDays <= 30; // Due within 1 month (30 days rule)
  });

  const unstabilizedAlerts = systemSets.filter(s => {
    return s.status === 'DA_LAP_DAT' && isStabilizerMissing(s.stabilizer);
  });



  // Helper for Dev/Mock mode local sync of device status
  const updateLocalDeviceStatus = (cat, serial, newStatus) => {
    if (cat === 'Máy chiết') {
      setDispensers(prev => prev.map(d => d.serial === serial ? { ...d, status: newStatus } : d));
    } else if (cat === 'Máy lắc') {
      setMixers(prev => prev.map(m => m.serial === serial ? { ...m, status: newStatus } : m));
    } else if (cat === 'Máy in') {
      setPrinters(prev => prev.map(p => p.serial === serial ? { ...p, status: newStatus } : p));
    }
  };

  // Repair Tickets Handlers
  const handleAddTicket = async (newTicket) => {
    try {
      requireRegionEdit(user, npps.find(item => item.id === newTicket.nppId)?.region);
      const added = await addTicket(newTicket);

      // Local status sync for offline mock dev mode
      if (isDevMode) {
        const newStatus = added.processingStatus === 'Đã xử lý' ? 'Đang chạy tốt' : 'Cần bảo trì';
        updateLocalDeviceStatus(added.productCategory, added.serialNumber, newStatus);
      }

      if(!isSupabaseConfigured)await addAuditLog({
        type: 'TẠO PHIẾU SỬA CHỮA',
        setCode: added.serialNumber,
        nppId: added.nppId,
        nppName: added.nppName,
        serialList: `${added.productCategory}: ${added.machineModel} (${added.serialNumber})`,
        technician: added.technician,
        reason: `Tạo phiếu xử lý máy [${added.ticketCode}]`,
        notes: added.errorDescription
      }).catch(err => console.error('[Repair] Audit failed after confirmed save', err.code || err.name));
      return added;
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const handleEditTicket = async (updatedTicket) => {
    try {
      const source = repairTickets.find(item => item.id === updatedTicket.id);
      requireRegionEdit(user, npps.find(item => item.id === source?.nppId)?.region);
      requireRegionEdit(user, npps.find(item => item.id === updatedTicket.nppId)?.region);
      const saved = await editTicket(updatedTicket.id, updatedTicket);

      // Local status sync for offline mock dev mode
      if (isDevMode) {
        const newStatus = updatedTicket.processingStatus === 'Đã xử lý' ? 'Đang chạy tốt' : 'Cần bảo trì';
        updateLocalDeviceStatus(updatedTicket.productCategory, updatedTicket.serialNumber, newStatus);
      }
      return saved;
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const handleDeleteTicket = async (ticketId) => {
    if (!can('repair:delete')) throw new Error('Bạn không có quyền xóa phiếu.');
    return deleteTicket(ticketId);
  };

  // NPP CRUD Handlers
  const handleAddNpp = async (newNpp) => {
    if (!can('npp:create')) throw new Error('Bạn không có quyền thêm nhà phân phối.');
    requireRegionEdit(user, newNpp.region);
    if (newNpp.pointType === 'C2' && !npps.some(point => point.id === newNpp.parentNppId && pointType(point) === 'NPP')) {
      throw new Error('C2 phải thuộc một NPP chủ quản.');
    }
    return addNpp(newNpp);
  };

  const handleEditNpp = async (updatedNpp) => {
    try {
      const previousNpp = npps.find(npp => npp.id === updatedNpp.id);
      if (!can('npp:edit')) throw new Error('Bạn không có quyền sửa nhà phân phối.');
      requireRegionEdit(user, previousNpp?.region);
      requireRegionEdit(user, updatedNpp.region);
      if (updatedNpp.pointType === 'C2' && !npps.some(point => point.id === updatedNpp.parentNppId && point.id !== updatedNpp.id && pointType(point) === 'NPP')) {
        throw new Error('C2 phải thuộc một NPP chủ quản.');
      }
      if (updatedNpp.pointType !== 'NPP' && npps.some(point => point.parentNppId === updatedNpp.id)) {
        throw new Error('Điểm này còn C2 trực thuộc. Đổi NPP chủ quản của các C2 trước.');
      }
      if (updatedNpp.pointType === 'DEALER' && systemSets.some(set => set.nppId === updatedNpp.id && hasInstalledPoint(set))) {
        throw new Error('Đại lý bán lẻ chưa được gắn bộ máy. Chuyển hoặc thu hồi bộ hiện tại trước khi đổi loại điểm.');
      }
      const persistence = await editNpp(updatedNpp.id, updatedNpp);
      if (!persistence?.queued) {
        if (isDevMode) setSystemSets(previous => previous.map(machine => machine.nppId === updatedNpp.id ? { ...machine, region: updatedNpp.region, province: updatedNpp.province } : machine));
        else await refetchAssets();
      }

      return persistence;
    } catch (err) {
      console.error(err);
      alert('Lỗi sửa NPP: ' + err.message);
      throw err;
    }
  };

  const handleDeleteNpp = async (nppId) => {
    const hasAssignedSets = systemSets.some(s => s.nppId === nppId && hasInstalledPoint(s));
    if (npps.some(point => point.parentNppId === nppId)) throw new Error('NPP còn C2 trực thuộc. Cập nhật NPP chủ quản của các C2 trước.');
    if (hasAssignedSets) {
      alert('Không thể xóa NPP này vì vẫn còn bộ máy đang lắp đặt. Vui lòng thu hồi bộ máy trước!');
      return;
    }
    try {
      return await deleteNpp(nppId);
    } catch (err) {
      console.error(err);
      alert('Lỗi xóa NPP: ' + err.message);
      throw err;
    }
  };

  // Device CRUD Handlers
  const handleEditDevice = async (category, updatedData) => {
    try {
      const pluralCat = category === 'computer' ? 'computers' : category === 'dispenser' ? 'dispensers' : category === 'mixer' ? 'mixers' : 'printers';
      const deviceList = category === 'dispenser' ? dispensers : category === 'mixer' ? mixers : category === 'computer' ? computers : printers;
      const sourceId = updatedData.sourceId || updatedData.id;
      const { sourceId: _ignoredSourceId, expectedRevision, ...deviceUpdates } = updatedData;
      const oldDevice = deviceList.find(d => d.id === sourceId);
      if (!can('asset:edit')) throw new Error('Bạn không có quyền sửa thiết bị.');
      if (updatedData.warehouseRegion && user?.role !== 'admin') throw new Error('Chỉ quản trị viên được đổi kho thiết bị rời.');
      if (user?.role === 'technician') {
        requireRegionEdit(user, systemSets.find(item => item.setCode === oldDevice?.setCode)?.region);
        if (updatedData.setCode) requireRegionEdit(user, systemSets.find(item => item.setCode === updatedData.setCode)?.region);
      }

      if (!oldDevice) throw new Error('Thiết bị không còn tồn tại. Vui lòng tải lại dữ liệu.');
      await editDeviceDetails(pluralCat, sourceId, { ...deviceUpdates, id: sourceId }, expectedRevision);
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const handleDeleteDevice = async (category, deviceId, setCode) => {
    try {
      const pluralCat = category === 'computer' ? 'computers' : category === 'dispenser' ? 'dispensers' : category === 'mixer' ? 'mixers' : 'printers';
      await deleteDevice(pluralCat, deviceId);

      const targetSetCode = setCode || systemSets.find(s => s.dispenserId === deviceId || s.mixerId === deviceId || s.computerId === deviceId || s.printerId === deviceId)?.setCode;
      if (targetSetCode) {
        const targetSet = systemSets.find(s => s.setCode === targetSetCode);
        if (targetSet) {
          const updates = {};
          if (category === 'dispenser' && targetSet.dispenserId === deviceId) {
            updates.dispenserId = null; updates.dispenserSerial = null; updates.dispenserModel = null;
          } else if (category === 'mixer' && targetSet.mixerId === deviceId) {
            updates.mixerId = null; updates.mixerSerial = null; updates.mixerModel = null;
          } else if (category === 'computer' && targetSet.computerId === deviceId) {
            updates.computerId = null; updates.computerType = null;
          } else if (category === 'printer' && targetSet.printerId === deviceId) {
            updates.printerId = null; updates.printerSerial = null;
          }
          if (Object.keys(updates).length > 0) {
            await updateSystemSet(targetSetCode, updates);
          }
        }
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi xóa thiết bị: ' + err.message);
    }
  };

  const handleAddStockDevice = async (category, newDeviceData) => {
    if (user?.role === 'technician') throw new Error('Thiết bị kho chưa gán khu vực cần quản trị viên hoặc quản lý thêm.');
    return addStockDevice(category, newDeviceData);
  };

  const matchSpreadsheetDevice = (item, devices) => {
    const existing = findEquipmentForImport(devices, item.id, 'id');
    return existing ? { ...item, id: existing.id, managementCode: existing.managementCode, isAssigned: existing.isAssigned, setCode: existing.setCode } : item;
  };

  const handleAssembleSet = async (newCombo) => {
    if (npps.some(point => point.id === newCombo.nppId && pointType(point) === 'DEALER')) throw new Error('Đại lý bán lẻ chưa được gắn bộ máy.');
    if (!newCombo.nppId && !WAREHOUSE_REGIONS.includes(newCombo.region)) throw new Error('Chọn kho miền để lưu bộ máy chưa lắp.');
    if (user?.role === 'technician') requireRegionEdit(user, newCombo.region);
    const disp = dispensers.find(d => d.id === newCombo.dispenserId);
    const mix = mixers.find(m => m.id === newCombo.mixerId);
    const pc = computers.find(c => c.id === newCombo.computerId);
    const prn = printers.find(p => p.id === newCombo.printerId);

    const setCode = `SET-ID-${newCombo.operationId}`;

    const newSetObj = {
      set_code: setCode,
      operationId:newCombo.operationId,
      npp_id: newCombo.nppId || null,
      npp_name: newCombo.nppId ? newCombo.nppName : warehouseLabel(newCombo.region),
      region: newCombo.region,
      province: newCombo.province || '',
      dispenser_id: disp?.id || null,
      dispenser_serial: disp?.serial || '',
      dispenser_model: disp?.model || 'N/A',
      mixer_id: mix?.id || null,
      mixer_serial: mix?.serial || '',
      mixer_model: mix?.model || 'N/A',
      computer_id: pc?.id || null,
      computer_type: pc?.type || 'N/A',
      printer_id: prn?.id || null,
      printer_serial: prn?.serial || '',
      printer_model: prn?.model || 'QL700',
      stabilizer: newCombo.stabilizer || STABILIZER_NPP,
      status: newCombo.status || (newCombo.nppId ? 'DA_LAP_DAT' : 'TRONG_KHO'),
      install_date: newCombo.nppId ? (newCombo.installDate || new Date().toLocaleDateString('en-CA')) : null,
      last_maintenance_date: null,
      next_maintenance_due: null,
      technician: newCombo.technician || 'Quản lý Kho',
      salesperson: newCombo.salesperson || '',
      notes: newCombo.notes || '',
      tinting_software: 'ColorExpert 3',
      software_version: 'Standard Stock',
      installation_photos: newCombo.installationPhotos || newCombo.installation_photos || []
    };

    try {
      const result = await assembleSet(newSetObj);
      if (!isSupabaseConfigured && disp) await editDevice('dispensers', disp.id, { is_assigned: true, set_code: setCode });
      if (!isSupabaseConfigured && mix) await editDevice('mixers', mix.id, { is_assigned: true, set_code: setCode });
      if (!isSupabaseConfigured && pc) await editDevice('computers', pc.id, { is_assigned: true, set_code: setCode });
      if (!isSupabaseConfigured && prn) await editDevice('printers', prn.id, { is_assigned: true, set_code: setCode });
      return result;
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const handleInstallSubmit = async (data) => {
    const source = systemSets.find(set => set.setCode === data.setCode);
    if (!canInstallFromWarehouse(source)) throw new Error('Bộ máy chưa đủ điều kiện lắp đặt.');
    const targetNpp = npps.find(n => n.id === data.nppId);
    if (pointType(targetNpp) === 'DEALER') throw new Error('Đại lý bán lẻ chưa được gắn bộ máy.');
    const workflowData = {
      ...data,
      nppName: targetNpp?.name || 'NPP',
      region: targetNpp?.region || 'Việt Nam',
      province: targetNpp?.province || '',
      photos: data.installationPhotos || []
    };

    try {
      const transaction = await executeWorkflowTransaction('INSTALL', workflowData);
      {
        if (transaction.demo) {
          setSystemSets(prev => {
            const updated = prev.map(set => (set.setCode || set.set_code) === data.setCode ? {
              ...set, nppId: data.nppId, npp_id: data.nppId,
              nppName: workflowData.nppName, npp_name: workflowData.nppName,
              region: workflowData.region, province: workflowData.province,
              status: 'DA_LAP_DAT', installDate: data.installedDate,
              lastMaintenanceDate: set.withdrawnAt ? set.lastMaintenanceDate : data.installedDate,
              nextMaintenanceDue: set.withdrawnAt ? set.nextMaintenanceDue : data.nextMaintenanceDue,
              operatingState: 'RUNNING', warehouseState: null,
            } : set);
            persistWorkflowCache('system_sets', updated);
            return updated;
          });
          await addAuditLog({ type: 'LẮP ĐẶT MỚI', setCode: data.setCode, nppId: data.nppId, nppName: workflowData.nppName, technician: data.technician });
        } else {
          await Promise.allSettled([refetchAssets(), refetchNpps(), refetchAuditLogs()]);
        }
        setWorkflowResult({ mode: 'INSTALL', setCode: data.setCode, destinationNpp: workflowData.nppName, queued: Boolean(transaction.queued) });
        return;
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi lắp đặt máy: ' + err.message);
      throw err;
    }
  };

  const handleWithdrawSubmit = async (data) => {
    if (!data.technicianId) throw Object.assign(new Error('WITHDRAW_TECHNICIAN_REQUIRED'), { code: 'NWT01' });
    const targetSet = systemSets.find(s => s.setCode === data.setCode);
    const remoteWithdrawal = user?.role === 'technician' && !targetSet;
    if ((!targetSet && !remoteWithdrawal) || (targetSet && (!hasInstalledPoint(targetSet)
      || isSoldMachine(targetSet) || (targetSet.ownership == null && !data.confirmedCompanyOwnership)))) {
      throw new Error('Chọn bộ máy đang lắp và xác nhận máy thuộc công ty để thu hồi.');
    }
    const { sourceRegion: selectedRegion, ...withdrawalData } = data;
    const sourceRegion = normalizeWarehouseRegion(targetSet?.region || selectedRegion);
    const warehouseRegion = data.warehouseRegion;
    if (user?.role !== 'technician') requireRegionEdit(user, sourceRegion);
    if (!sourceRegion || !withdrawalWarehouseOptions(user, sourceRegion).includes(warehouseRegion)) {
      throw new Error('Chọn kho miền nhận bộ máy trong phạm vi được phép.');
    }
    const warehouseName = warehouseLabel(warehouseRegion);

    try {
      const workflowData = {
        ...withdrawalData,
        technicianId: data.technicianId,
        warehouseRegion,
        isDistributorClosure: false,
        photos: data.photos || [],
        notes: `${warehouseName} · ${data.deviceCondition} | ${data.notes || ''}`
      };
      const transaction = await executeWorkflowTransaction('WITHDRAW', workflowData);
      {
        if (transaction.demo) {
          setSystemSets(prev => {
            const updated = prev.map(set => {
              const sameSet = (set.setCode || set.set_code) === data.setCode;
              return sameSet ? {
                ...set, nppId: null, npp_id: null, nppName: warehouseName, npp_name: warehouseName,
                region: warehouseRegion, ownership: 'COMPANY', status: 'TRONG_KHO', warehouseState: 'WAITING_RECEIPT',
                withdrawnPointId: workflowData.sourceNppId, withdrawnAt: new Date().toISOString(),
                operatingState: null, stoppedAt: null, restoredAt: null, serviceAppointmentAt: null, serviceTechnician: null
              } : set;
            });
            persistWorkflowCache('system_sets', updated);
            return updated;
          });
          await addAuditLog({ type: 'THU HỒI', setCode: data.setCode, nppId: workflowData.sourceNppId, nppName: workflowData.sourceNppName, technician: data.technician, reason: data.reason, notes: workflowData.notes });
        } else {
          // The receipt already confirms the withdrawal. Refresh the lists without holding the form open.
          void Promise.all([refetchAssets(), refetchNpps(), refetchAuditLogs()])
            .catch(() => console.warn('[Withdrawal] Background refresh failed'));
          withdrawalHistory.refresh();
        }
        setWorkflowResult({ mode: 'WITHDRAW', setCode: data.setCode, sourceNpp: workflowData.sourceNppName || targetSet?.nppName || 'NPP', destinationNpp: `${warehouseName} · Chờ bảo dưỡng`, queued: Boolean(transaction.queued) });
        return;
      }
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const handleTransferSubmit = async (data) => {
    const targetNpp = npps.find(n => n.id === data.newNppId);
    if (pointType(targetNpp) === 'DEALER') throw new Error('Đại lý bán lẻ chưa được gắn bộ máy.');
    const targetSet = systemSets.find(s => s.setCode === data.setCode);

    try {
      const workflowData = {
        ...data,
        nppId: data.newNppId,
        nppName: targetNpp?.name || 'NPP Mới',
        region: targetNpp?.region || targetSet?.region || '',
        province: targetNpp?.province || '',
        sourceNppName: targetSet?.nppName || '',
        photos: data.photos || []
      };
      const transaction = await executeWorkflowTransaction('TRANSFER', workflowData);
      {
        if (transaction.demo) {
          setSystemSets(prev => {
            const updated = prev.map(set => (set.setCode || set.set_code) === data.setCode ? {
              ...set, nppId: data.newNppId, npp_id: data.newNppId,
              nppName: workflowData.nppName, npp_name: workflowData.nppName,
              region: workflowData.region, province: workflowData.province, status: 'DA_LAP_DAT'
            } : set);
            persistWorkflowCache('system_sets', updated);
            return updated;
          });
        } else {
          await Promise.allSettled([refetchAssets(), refetchNpps(), refetchAuditLogs()]);
        }
        setWorkflowResult({ mode: 'TRANSFER', setCode: data.setCode, sourceNpp: workflowData.sourceNppName || targetSet?.nppName || 'NPP nguồn', destinationNpp: workflowData.nppName, queued: Boolean(transaction.queued) });
        return;
      }
    } catch (err) {
      console.error(err);
      alert('Lỗi điều chuyển máy: ' + err.message);
      throw err;
    }
  };

  const handleUpdateRegionalSet = async (setCode, updates) => {
    if (!can('asset:edit')) throw new Error('Bạn không có quyền sửa bộ máy.');
    const source = systemSets.find(item => item.setCode === setCode);
    if (!source) throw new Error('Không tìm thấy bộ máy.');
    if (updates.status === 'DA_BAN' && updates.ownership === 'CUSTOMER') {
      const buyer = npps.find(point => point.id === updates.nppId);
      if (!buyer || !['NPP', 'C2'].includes(pointType(buyer)) || buyer.status !== 'Đang hợp tác') {
        throw new Error('Chọn NPP hoặc C2 đang hợp tác làm bên mua.');
      }
      requireRegionEdit(user, source.region);
      requireRegionEdit(user, buyer.region);
      return updateSystemSet(setCode, {
        expectedRevision: updates.expectedRevision, requireOnline: true,
        status: 'DA_BAN', ownership: 'CUSTOMER', nppId: buyer.id, nppName: buyer.name,
        region: buyer.region, province: buyer.province || '', warehouseState: null,
      });
    }
    const nppId = 'nppId' in updates ? updates.nppId : 'npp_id' in updates ? updates.npp_id : source.nppId;
    const occupiesPoint = INSTALLED_SET_STATUSES.includes(updates.status ?? source.status);
    if (hasInstalledPoint(source) && (!occupiesPoint || nppId !== source.nppId)) {
      throw new Error('Dùng chức năng Thu hồi hoặc Điều chuyển để đổi điểm lắp.');
    }
    if (!hasInstalledPoint(source) && occupiesPoint && nppId) {
      throw new Error('Dùng chức năng Lắp đặt để cấp bộ máy vào điểm.');
    }
    if (user?.role === 'technician') {
      requireRegionEdit(user, source.region);
      requireRegionEdit(user, updates.region ?? source.region);
      if (nppId) requireRegionEdit(user, npps.find(item => item.id === nppId)?.region);
    }
    return updateSystemSet(setCode, updates);
  };

  const canEditLifecycle = set => {
    if (!can('asset:edit')) return false;
    try { requireRegionEdit(user, set.region); return true; } catch { return false; }
  };

  const handleLifecycleUpdate = async (set, updates) => {
    if (!canEditLifecycle(set)) throw new Error('Bạn không có quyền cập nhật bộ máy ở miền này.');
    if (!navigator.onLine) throw Object.assign(new Error('ONLINE_CONFIRMATION_REQUIRED'), { code: 'ONLINE_CONFIRMATION_REQUIRED' });
    if (updates.warehouseState === 'READY' && ['dispenserId', 'mixerId', 'computerId', 'printerId'].some(key => !set[key])) {
      throw new Error('Bộ máy chưa đủ thiết bị đã liên kết. Kiểm tra hồ sơ thiết bị trước khi xác nhận đạt.');
    }
    const result = await handleUpdateRegionalSet(set.setCode, { ...updates, expectedRevision: set.updatedAt, requireOnline: true });
    if (result?.queued) throw new Error('Cập nhật đang chờ đồng bộ. Kiểm tra trạng thái trước khi thực hiện bước tiếp theo.');
    if (isDevMode) await addAuditLog({ type: 'VẬN HÀNH BỘ MÁY', setCode: set.setCode, nppId: set.nppId || set.withdrawnPointId,
      nppName: set.nppName, technician: user?.name, notes: updates.lifecycleNote || '' });
  };

  const handleCompleteMaintenance = async (maintData) => {
    if (!can('asset:edit')) throw new Error('Bạn không có quyền ghi nhận bảo trì.');
    const targetSet = systemSets.find(s => s.setCode === maintData.setCode);
    if (!targetSet) throw new Error('Không tìm thấy bộ máy.');
    requireRegionEdit(user, targetSet.region);
    if (isSupabaseConfigured) {
      const {operationId,expectedRevision,...payload}=maintData;
      const result=await submitFieldCommand({kind:'MAINTENANCE',entityId:maintData.setCode,expected:expectedRevision,payload,operationId});
      if(!result.queued)await Promise.all([refetchAssets(['system_sets']), refetchAuditLogs()]);
      return result;
    }
    try {
      await updateSystemSet(maintData.setCode, {
        last_maintenance_date: maintData.lastMaintenanceDate,
        next_maintenance_due: maintData.hasIssues ? targetSet.nextMaintenanceDue : maintData.nextMaintenanceDue,
        status: targetSet.status === 'DA_BAN' ? 'DA_BAN' : maintData.hasIssues ? 'BAO_THUONG_BAO_TRI' : targetSet.status === 'BAO_THUONG_BAO_TRI' ? 'DA_LAP_DAT' : targetSet.status,
        ...(maintData.photos?.length ? { installationPhotos: [...(targetSet?.installationPhotos || []), ...maintData.photos] } : {})
      });

      await addAuditLog({
        type: 'BẢO TRÌ / SỬA CHỮA',
        setCode: maintData.setCode,
        nppId: targetSet?.nppId,
        nppName: targetSet?.nppName,
        serialList: `Bảo trì bộ máy ${maintData.setCode}`,
        technician: user?.name || user?.full_name || 'Kỹ thuật viên bảo trì',
        reason: 'Bảo trì định kỳ 1 năm / lần',
        notes: maintData.notes || 'Đã vệ sinh ống chiết và kiểm tra máy lắc.'
      });
    } catch (err) {
      console.error(err);
      throw err;
    }
  };

  const [sidebarHidden,setSidebarHidden] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousOverscrollBehavior = document.body.style.overscrollBehavior;
    const mobile = matchMedia('(max-width: 768px), (orientation: landscape) and (max-height: 600px) and (max-width: 1024px)');
    const update = () => {
      document.body.style.overflow = isMobileSidebarOpen && mobile.matches ? 'hidden' : previousOverflow;
      document.body.style.overscrollBehavior = isMobileSidebarOpen && mobile.matches ? 'none' : previousOverscrollBehavior;
    };
    update();
    mobile.addEventListener('change', update);
    return () => {
      mobile.removeEventListener('change', update);
      document.body.style.overflow = previousOverflow;
      document.body.style.overscrollBehavior = previousOverscrollBehavior;
    };
  }, [isMobileSidebarOpen]);

  const handleImportData = async (importedPackage) => {
    if (!importedPackage) return;
    if (importedPackage.npps && Array.isArray(importedPackage.npps)) {
      await importNpps(importedPackage.npps);
    }
    if (importedPackage.dispensers && Array.isArray(importedPackage.dispensers)) {
      await importDevices('dispensers', importedPackage.dispensers);
    }
    if (importedPackage.mixers && Array.isArray(importedPackage.mixers)) {
      await importDevices('mixers', importedPackage.mixers);
    }
    if (importedPackage.computers && Array.isArray(importedPackage.computers)) {
      await importDevices('computers', importedPackage.computers);
    }
    if (importedPackage.printers && Array.isArray(importedPackage.printers)) {
      await importDevices('printers', importedPackage.printers);
    }
    if (importedPackage.systemSets && Array.isArray(importedPackage.systemSets)) {
      await importSystemSets(importedPackage.systemSets);
    }
    if (importedPackage.repairTickets && Array.isArray(importedPackage.repairTickets)) {
      await importTickets(importedPackage.repairTickets);
    }
    if (importedPackage.tintingLogs && Array.isArray(importedPackage.tintingLogs)) {
      await importLogs(importedPackage.tintingLogs);
    }
    if (importedPackage.auditLogs && Array.isArray(importedPackage.auditLogs)) {
      await importAuditLogs(importedPackage.auditLogs);
    }
  };

  const brandData = useMemo(() => scopeBrand({
    npps, systemSets, dispensers, mixers, computers, printers, repairTickets, auditLogs, tintingLogs,
    replacementEvents: replacementHistory.events,
  }, brand), [npps, systemSets, dispensers, mixers, computers, printers, repairTickets, auditLogs, tintingLogs, replacementHistory.events, brand]);
  const regionalData = useMemo(() => scopeWorkspace(brandData, workspaceRegion), [brandData, workspaceRegion]);
  const visibleMachines = new Set(regionalData.systemSets);
  const scopedMaintenanceAlerts = maintenanceAlerts.filter(item => visibleMachines.has(item));
  const scopedUnstabilizedAlerts = unstabilizedAlerts.filter(item => visibleMachines.has(item));
  const scopedPendingRepairCount = regionalData.repairTickets.filter(isRepairAwaitingProcessing).length;
  const regionCounts = nppsReady ? Object.fromEntries(['Miền Bắc', 'Miền Trung', 'Miền Nam', 'UNASSIGNED'].map(region => [region, brandData.npps.filter(item => resolveWorkspaceRegion(item) === region).length])) : {};
  if (nppsReady) regionCounts.ALL = brandData.npps.length;
  const machinesReady = nppsReady && systemSetsReady;
  const repairsReady = nppsReady && hasRepairSnapshot;
  const workDataReady = machinesReady && repairsReady;
  const dashboardDataReady = workDataReady && assetSummaryReady;
  const startupIncomplete = activeTab === 'dashboard' ? !dashboardDataReady : activeTab === 'technicianWork' && !workDataReady;
  const startupUnavailable = !navigator.onLine || (!machinesReady && (nppsLoadError || assetsLoadError)) ||
    (!repairsReady && (nppsLoadError || repairsLoadError)) || (activeTab === 'dashboard' && !assetSummaryReady && assetsLoadError);
  const refreshStartup = () => Promise.allSettled([
    refetchNpps(),
    refetchAssets(activeTab === 'dashboard' && !assetSummaryReady ? undefined : ['system_sets']),
    refetchRepairs(),
  ]);

  if (!user) {
    return <LoginModal />;
  }

  return (
    <>
    {authenticationDialog}
    <div className="nasun-app-shell" data-collapsed={sidebarHidden} style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg-main)' }}>

      {/* Sidebar Navigation for Desktop & Mobile sliding drawer */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={navigateMain}
        maintenanceCount={scopedMaintenanceAlerts.length}
        pendingRepairCount={scopedPendingRepairCount}
        isOpen={isMobileSidebarOpen}
        onClose={() => setIsMobileSidebarOpen(false)}
      />

      {/* Sidebar Backdrop Overlay on Mobile */}
      {isMobileSidebarOpen && (
        <div
          className="sidebar-backdrop mobile-only"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}

      {/* Main Container */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>

        {/* Top Header */}
        <Header
          activeTab={activeTab}
          assetDetailsReady={assetDetailsReady}
          onEnsureAssetDetails={ensureAssetDetails}
          onLoadBackupRepairs={async () => {
            const rows = await fetchBackupTickets();
            const data = scopeBrand({ npps, systemSets, dispensers, mixers, computers, printers, repairTickets: rows }, brand);
            return scopeWorkspace(data, workspaceRegion).repairTickets;
          }}
          onNavigate={setActiveTab}
          globalSearch={globalSearch}
          setGlobalSearch={setGlobalSearch}
          onOpenNewInstallation={() => setWorkflowMode('INSTALL')}
          onOpenQrScan={() => { setQrScanError(''); setShowQrScanner(true); }}
          maintenanceAlerts={scopedMaintenanceAlerts}
          unstabilizedAlerts={scopedUnstabilizedAlerts}
          sidebarHidden={sidebarHidden} toggleSidebar={()=>setSidebarHidden(!sidebarHidden)}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          isMobileSidebarOpen={isMobileSidebarOpen}
          npps={regionalData.npps}
          dispensers={regionalData.dispensers}
          mixers={regionalData.mixers}
          computers={regionalData.computers}
          printers={regionalData.printers}
          systemSets={regionalData.systemSets}
          repairTickets={regionalData.repairTickets}
          auditLogs={regionalData.auditLogs}
          tintingLogs={regionalData.tintingLogs}
          onImportData={handleImportData}
        />

        {/* Dynamic View Content */}
        <FieldSyncStatus dataLoading={assetsLoading || nppsLoading || repairsLoading} dataError={[assetsLoadError, nppsLoadError, repairsLoadError].filter(Boolean).join(' ')} onOpenOfflinePage={() => setActiveTab('offline')} />
        {qrScanError && !showQrScanner && <div className="alert alert-warning" role="alert" style={{ margin: '12px 28px 0' }}><span>{qrScanError}</span><button type="button" className="btn btn-secondary btn-sm" onClick={() => setQrScanError('')}>Đóng</button></div>}
        {(nppsLoadError || assetsLoadError) && <div className="alert alert-warning" role="alert" style={{ margin: '12px 28px 0' }}>
          <div>{[nppsLoadError, assetsLoadError].filter(Boolean).join(' ')}</div>
          <button type="button" className="btn btn-secondary btn-sm" disabled={nppsLoading || assetsLoading} onClick={() => Promise.allSettled([refetchNpps(), refetchAssets()])}>Tải lại dữ liệu NPP và bộ máy</button>
        </div>}
        <main key={activeTab} className="page-transition nasun-workspace" data-page={activeTab} style={{ flex: 1, padding: '28px', overflowY: 'auto' }}>
          {['dashboard', 'technicianWork', 'assets', 'workflows'].includes(activeTab) && <div className="brand-switch" role="group" aria-label="Hãng đang xem">
            {['ALL', 'Nasun', 'Natos'].map(value => <button type="button" key={value} aria-pressed={brand === value} onClick={() => {
              if (brand === value) return;
              setBrand(value);
              setGlobalSearch('');
              setMachineProfileReturn(null);
              setPrefilledRepairData(null);
              setQrLookupTarget(null);
              setWorkflowResult(null);
              setWorkspaceFilter('ALL');
            }}>{value === 'ALL' ? 'Tất cả hãng' : value.toUpperCase()}</button>)}
          </div>}
          {!['dashboard', 'npp', 'users', 'adminChanges', 'techHandbook', 'profile', 'syncLog', 'offline', 'appSettings', 'assets'].includes(activeTab) && <RegionalWorkspaceBar user={user} region={workspaceRegion} onChange={setWorkspaceRegion} counts={regionCounts} />}
          {startupIncomplete && <aside className="startup-data-status">
            <span role="status">{startupUnavailable ? 'Một số phần chưa có dữ liệu trên thiết bị.' : 'Đang tải các phần dữ liệu còn lại…'}</span>
            {startupUnavailable && navigator.onLine && <button type="button" className="btn btn-secondary btn-sm" disabled={nppsLoading || assetsLoading || repairsLoading} onClick={refreshStartup}>Thử tải lại</button>}
          </aside>}
          <WorkspaceRegionContext.Provider value={workspaceRegion}><ErrorBoundary key={`${regionalIdentity}:${activeTab === 'assets' ? '' : workspaceRegion}:${brand}:${activeTab}`} fallback={({ reset }) => <section role="alert" className="glass-panel" style={{ margin: '28px auto', maxWidth: 720, padding: 24 }}><h2>Không tải được màn hình này</h2><p>Phần dữ liệu đã lưu trên thiết bị vẫn được giữ nguyên. Thử tải lại module hoặc chuyển sang màn hình khác.</p><button type="button" className="btn btn-primary" onClick={reset}>Thử lại</button></section>}><Suspense key={`${regionalIdentity}:${activeTab === 'assets' ? '' : workspaceRegion}`} fallback={<ModuleLoadingSkeleton type={activeTab} />}>
          {machineProfileReturn && ['repairs', 'maintenance'].includes(activeTab) && (
            <div className="glass-panel" style={{ padding: 12, marginBottom: 16 }}>
              <button className="btn btn-secondary" onClick={() => navigateWorkspace('assets', machineProfileReturn.search, machineProfileReturn.filter)}>← Quay lại hồ sơ máy {machineProfileReturn.machine.setCode}</button>
            </div>
          )}

          {activeTab === 'technicianWork' && (
            <TechnicianWorkQueue
              repairTickets={repairsReady ? regionalData.repairTickets : undefined}
              systemSets={machinesReady ? regionalData.systemSets : undefined}
              machinesReady={machinesReady}
              dataReady={workDataReady}
              pointsReady={nppsReady}
              attentionSets={scopedUnstabilizedAlerts}
              onOpenMachineProfile={machine => openMachineWorkspace(machine)}
              npps={regionalData.npps}
              teamUsers={qcUsers}
              onNavigate={navigateWorkspace}
              onOpenQrScan={() => { setQrScanError(''); setShowQrScanner(true); }}
              onOpenRouteMap={() => setActiveTab('routeMap')}
              onRefresh={refreshStartup}
            />
          )}

          {activeTab === 'dashboard' && (
            <Dashboard
              onRegionChange={user.role === 'technician' ? undefined : setWorkspaceRegion}
              onOpenMachineProfile={machine => openMachineWorkspace(machine, 'lifecycle')}
              nppsReady={nppsReady}
              machinesReady={machinesReady}
              inventoryReady={assetSummaryReady}
              slotsReady={assetDetailsReady} loadSlots={ensureAssetDetails} loadError={assetsLoadError}
              repairsReady={repairsReady}
              fetchTicketDetails={fetchTicketDetails}
              brand={brand}
              withdrawalHistory={withdrawalHistory}
              replacementEvents={brandData.replacementEvents}
              replacementHistoryError={replacementHistory.error}
              systemSets={regionalData.systemSets}
              npps={regionalData.npps}
              pointCatalog={user.role === 'technician' ? regionalData.npps : npps}
              dispensers={regionalData.dispensers}
              mixers={regionalData.mixers}
              computers={regionalData.computers}
              printers={regionalData.printers}
              repairTickets={regionalData.repairTickets}
              setActiveTab={navigateMain}
              onNavigateWorkspace={navigateWorkspace}
              onOpenNewInstallation={() => setWorkflowMode('INSTALL')}
            />
          )}

          {activeTab === 'npp' && (
            <NppManagement
              slotDispensers={assetDetailsReady ? regionalData.dispensers : null}
              onSaveSlots={saveColorantSlots}
              workspaceBrand={brand}
              workspaceRegion={workspaceRegion}
              onBrandChange={setBrand}
              onRegionChange={user.role === 'technician' ? undefined : setWorkspaceRegion}
              codeCatalog={user.role === 'technician' ? regionalData.npps : npps}
              loading={nppsLoading}
              loadError={nppsLoadError}
              pendingCount={pendingNppCount}
              onReload={refetchNpps}
              coverageFilter={nppCoverageFilter}
              onCoverageFilterChange={setNppCoverageFilter}
              pointTypeFilter={nppPointTypeFilter}
              onPointTypeFilterChange={setNppPointTypeFilter}
              auditLogs={regionalData.auditLogs}
              globalSearch={globalSearch}
              npps={regionalData.npps}
              systemSets={regionalData.systemSets}
              devices={[...regionalData.dispensers, ...regionalData.mixers, ...regionalData.computers, ...regionalData.printers]}
              systemSetsReady={systemSetsReady}
              networkPoints={user.role === 'technician' ? regionalData.npps : brandData.npps}
              networkSets={user.role === 'technician' ? regionalData.systemSets : brandData.systemSets}
              onAddNpp={handleAddNpp}
              onEditNpp={handleEditNpp}
              onDeleteNpp={handleDeleteNpp}
              onLoadNppPhotos={fetchNppPhotos}
              onOpenImportModal={() => openImportModal('npp')}
              onOpenQrScan={() => { setQrScanError(''); setShowQrScanner(true); }}
              onReissueQrToken={reissueQrToken}
              replacementEvents={brandData.replacementEvents}
              onOpenMachineProfile={machine => openMachineWorkspace(machine)}
              onRequestWorkProgress={(npp, machine) => {
                const device = machine?.dispenserSerial || machine?.mixerSerial || machine?.computerSerial || machine?.pcSerial || machine?.printerSerial || '';
                const existingTicket = repairTickets.find(ticket => String(ticket.nppId) === String(npp.id) && (ticket.serialNumber === device || ticket.assetCode === machine?.dispenserId));
                if (existingTicket) {
                  setPrefilledRepairData(null);
                  setGlobalSearch(existingTicket.ticketCode || existingTicket.id);
                  setActiveTab('repairs');
                  return;
                }
                setPrefilledRepairData({ nppId: npp.id, nppName: npp.name, assetCode: machine?.dispenserId || '', machineModel: machine?.dispenserModel || machine?.mixerModel || machine?.computerType || '', serialNumber: device, productCategory: device === machine?.dispenserSerial ? 'Máy chiết' : device === machine?.mixerSerial ? 'Máy lắc' : device === machine?.printerSerial ? 'Máy in' : 'Máy tính' });
                setGlobalSearch(machine?.setCode || '');
                setActiveTab('repairs');
              }}
              qrLookupTarget={qrLookupTarget}
            />
          )}

          {activeTab === 'assets' && (!assetDetailsReady ? <ModuleLoadingSkeleton type="assets" /> : (
            <AssetManagement
              workspaceRegion={workspaceRegion}
              onWorkspaceRegionChange={setWorkspaceRegion}
              regionCatalog={brandData}
              onCompleteMaintenance={handleCompleteMaintenance}
              auditHistoryLoading={auditHistoryLoading}
              auditHistoryError={auditHistoryError}
              onSaveSlots={saveColorantSlots}
              catalog={user.role === 'technician' ? regionalData : { systemSets, npps, dispensers, mixers, computers, printers }}
              globalSearch={globalSearch}
              initialFilter={workspaceFilter}
              repairTickets={regionalData.repairTickets}
              auditLogs={regionalData.auditLogs}
              onRequestRepair={requestMachineRepair}
              initialProfile={machineProfileReturn?.machine}
              onProfileRestored={() => setMachineProfileReturn(null)}
              systemSets={regionalData.systemSets}
              npps={regionalData.npps}
              dispensers={regionalData.dispensers}
              mixers={regionalData.mixers}
              computers={regionalData.computers}
              printers={regionalData.printers}
              onAssembleSet={handleAssembleSet}
              onAddStockDevice={handleAddStockDevice}
              onReplaceEquipment={handleReplaceEquipment}
              onReload={refetchAssets}
              replacementEvents={brandData.replacementEvents}
              replacementHistoryError={replacementHistory.error}
              onEditDevice={handleEditDevice}
              onDeleteDevice={handleDeleteDevice}
              onOpenImportModal={openImportModal}
              onEditSet={handleUpdateRegionalSet}
              onDeleteSet={handleSensitiveSetDeletion}
              openScannerOnMount={startupShortcut === 'scan'}
              onScannerOpened={() => setStartupShortcut('')}
            />
          ))}

          {activeTab === 'profile' && <ProfileScreen onOpenSyncLog={() => setActiveTab('syncLog')} onOpenNotificationSettings={() => { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); }} />}
          {activeTab === 'appSettings' && <AppSettings key={user?.id} />}
          {activeTab === 'syncLog' && <SyncLogScreen onBack={() => setActiveTab('profile')} />}
          {activeTab === 'offline' && <OfflinePage systemSets={regionalData.systemSets} repairTickets={regionalData.repairTickets} npps={regionalData.npps} onNavigate={setActiveTab} />}

          {activeTab === 'repairs' && (!machinesReady ? <ModuleLoadingSkeleton type="repairs" /> : (
            <RepairWorkspaceBoundary><DeviceRepairProcessing
              loading={repairsLoading}
              loadError={repairsLoadError}
              onReload={refetchRepairs}
              ticketCatalog={repairTickets}
              onLoadTicket={fetchTicketDetails}
              globalSearch={globalSearch}
              initialFilter={workspaceFilter}
              repairTickets={regionalData.repairTickets}
              npps={regionalData.npps}
              systemSets={regionalData.systemSets}
              qcUsers={qcUsers}
              onAddTicket={handleAddTicket}
              onEditTicket={handleEditTicket}
              onDeleteTicket={handleDeleteTicket}
              prefilledTicket={prefilledRepairData}
              onReturnToProfile={machineProfileReturn ? returnToMachineProfile : undefined}
              onClearPrefill={() => setPrefilledRepairData(null)}
              onOpenImportModal={() => openImportModal('repair')}
              isDateLocked={isDateLocked}
            /></RepairWorkspaceBoundary>
          ))}

          {activeTab === 'techHandbook' && (
            <TechHandbook
              globalSearch={globalSearch}
              onSelectErrorForRepair={handleSelectErrorForRepair}
            />
          )}


          {activeTab === 'routeMap' && (
            <FieldRouteMap
              npps={regionalData.npps}
              systemSets={regionalData.systemSets}
              repairTickets={regionalData.repairTickets}
              onAddAuditLog={addAuditLog}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}

          {activeTab === 'workflows' && (
            <div className="workspace-screen workflow-screen" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div className="glass-panel" style={{ padding: '24px' }}>
                <h2 style={{ fontSize: '1.2rem', fontWeight: '800', marginBottom: '8px' }}>
                  Trung Tâm Nghiệp Vụ Cấp Phát, Thu Hồi & Điều Chuyển Thiết Bị
                </h2>
                <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '20px' }}>
                  Quản lý lắp đặt, thu hồi và điều chuyển bộ máy theo điểm.
                </p>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                  <button className="btn btn-primary" style={{ padding: '20px', flexDirection: 'column', gap: '8px', fontSize: '1rem' }} onClick={() => setWorkflowMode('INSTALL')}>
                    <span style={{ fontSize: '1.5rem' }}>📦</span>
                    <span>1. Cấp Phát / Lắp Đặt Mới</span>
                  </button>

                  <button className="btn btn-danger" style={{ padding: '20px', flexDirection: 'column', gap: '8px', fontSize: '1rem' }} onClick={() => setWorkflowMode('WITHDRAW')}>
                    <span style={{ fontSize: '1.5rem' }}>🔴</span>
                    <span>2. Thu Hồi Bộ Máy Từ NPP</span>
                  </button>

                  <button className="btn btn-secondary" style={{ padding: '20px', flexDirection: 'column', gap: '8px', fontSize: '1rem' }} onClick={() => setWorkflowMode('TRANSFER')}>
                    <span style={{ fontSize: '1.5rem' }}>🔄</span>
                    <span>3. Điều Chuyển Trực Tiếp NPP A ➔ B</span>
                  </button>
                </div>
              </div>

              {workflowResult && (
                <div className="glass-panel" style={{ padding: '18px 20px', borderColor: 'rgba(16, 185, 129, 0.4)' }}>
                  <div style={{ color: 'var(--accent-emerald)', fontWeight: 800, marginBottom: '6px' }}>
                    ✓ {workflowResult.mode === 'INSTALL' ? 'Đã cấp phát' : workflowResult.mode === 'WITHDRAW' ? (workflowResult.queued ? 'Đang chờ xác nhận thu hồi' : 'Đã thu hồi') : 'Đã điều chuyển'} bộ máy {workflowResult.setCode}
                  </div>
                  <div style={{ color: 'var(--text-main)', fontSize: '0.9rem' }}>
                    {workflowResult.mode === 'INSTALL' && <>Nhà phân phối nhận: <strong>{workflowResult.destinationNpp}</strong></>}
                    {workflowResult.mode === 'WITHDRAW' && <>Thu hồi từ <strong>{workflowResult.sourceNpp}</strong> về <strong>{workflowResult.destinationNpp}</strong></>}
                    {workflowResult.mode === 'TRANSFER' && <>Từ <strong>{workflowResult.sourceNpp}</strong> sang <strong>{workflowResult.destinationNpp}</strong></>}
                  </div>
                  {workflowResult.queued && (
                    <div style={{ color: 'var(--accent-amber)', fontSize: '0.78rem', marginTop: '6px' }}>
                      Đang chờ đồng bộ lên Cloud khi kết nối ổn định.
                    </div>
                  )}
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: '8px' }}>
                    Chi tiết tác vụ đã được lưu tại mục Nhật Ký Tác Nghiệp.
                  </div>
                </div>
              )}
              <WithdrawalHistory history={withdrawalHistory} brand={brand} region={workspaceRegion} />
              <MachineLifecycleWorkspace sets={regionalData.systemSets.filter(set => !isSoldMachine(set))} warehouseSets={brandData.systemSets.filter(set => !isSoldMachine(set))} points={npps} auditLogs={regionalData.auditLogs}
                onSave={handleLifecycleUpdate} canEdit={canEditLifecycle} demo={isDevMode}
                loading={!machinesReady} error={assetsLoadError} />
            </div>
          )}

          {activeTab === 'maintenance' && (!machinesReady ? <ModuleLoadingSkeleton type="maintenance" /> : (
            <MaintenanceSchedule
              loading={assetsLoading}
              globalSearch={globalSearch}
              initialFilter={workspaceFilter}
              systemSets={regionalData.systemSets}
              onCompleteMaintenance={handleCompleteMaintenance}
              onReturnToProfile={machineProfileReturn ? returnToMachineProfile : undefined}
              onUpdateSystemSet={handleUpdateRegionalSet}
              onDeleteSystemSet={handleSensitiveSetDeletion}
            />
          ))}

          {activeTab === 'auditLogs' && (
            <AuditLogs
              globalSearch={globalSearch}
              auditLogs={regionalData.auditLogs}
            />
          )}

          {activeTab === 'adminChanges' && <AdminChangeHistory />}

          {activeTab === 'users' && (
            <UserManagement
              lockedMonths={lockedMonths}
              lockMonth={lockMonth}
              unlockMonth={unlockMonth}
              lockLoading={lockLoading}
              lockError={lockError}
            />
          )}

          </Suspense></ErrorBoundary></WorkspaceRegionContext.Provider>

        </main>
      </div>

      {/* Mobile Bottom Navigation Bar for Mobile Phones */}
      <MobileBottomNav
        activeTab={activeTab}
        setActiveTab={navigateMain}
        maintenanceCount={scopedMaintenanceAlerts.length}
        pendingRepairCount={scopedPendingRepairCount}
        onOpenQrScan={() => { setQrScanError(''); setShowQrScanner(true); }}
        onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
        isMobileSidebarOpen={isMobileSidebarOpen}
      />
      <PwaInstallPrompt />
      <NotificationPermissionPrompt />
      {showQrScanner && hasPermission(user?.role, 'qr:scan') && <Suspense fallback={<div role="status" className="modal-overlay"><div className="modal-content">Đang mở trình quét…</div></div>}><QrScannerModal title="Quét QR tra cứu NPP / bộ máy" errorMessage={qrScanError} onScanSuccess={handleQrLookup} onClose={() => setShowQrScanner(false)} /></Suspense>}

      {/* Workflow Execution Modal */}
      {workflowMode && (!assetDetailsReady ? <div className="modal-overlay"><div className="modal-content"><AssetLoadingSkeleton /><p role="alert">{assetsLoadError}</p><button className="btn btn-secondary" onClick={() => setWorkflowMode(null)}>Đóng</button><button className="btn btn-primary" disabled={assetsLoading} onClick={() => void ensureAssetDetails()}>Tải lại</button></div></div> : (
        <WorkflowModal
          mode={workflowMode}
          brand={brand}
          systemSets={brand === 'ALL' ? systemSets : [...brandData.systemSets, ...systemSets.filter(machine => !machine.nppId)]}
          npps={brandData.npps}
          onClose={() => setWorkflowMode(null)}
          onSubmitInstall={handleInstallSubmit}
          onSubmitWithdraw={handleWithdrawSubmit}
          onSubmitTransfer={handleTransferSubmit}
          onPrintProtocol={(pData) => setPrintProtocolData(pData)}
          isDateLocked={isDateLocked}
        />
      ))}

      {/* Handover Printable Protocol Modal */}
      {printProtocolData && (
        <HandoverPrintModal
          protocolData={printProtocolData}
          onClose={() => setPrintProtocolData(null)}
        />
      )}

      {/* Excel Import Modal */}
      {showImportModal && (!assetDetailsReady ? <div className="modal-overlay"><div className="modal-content"><AssetLoadingSkeleton /><p role="alert">{assetsLoadError}</p><button className="btn btn-secondary" onClick={() => setShowImportModal(false)}>Đóng</button><button className="btn btn-primary" disabled={assetsLoading} onClick={() => void ensureAssetDetails()}>Tải lại</button></div></div> : (
        <Suspense fallback={<AssetLoadingSkeleton />}>
        <ExcelImportModal
          importType={importModalType}
          existingNpps={npps}
          existingDispensers={dispensers}
          existingMixers={mixers}
          existingComputers={computers}
          existingPrinters={printers}
          onImportNpps={async (newItems) => {
            const result = await importNpps(newItems);
            await addAuditLog({
              type: 'IMPORT EXCEL – NPP',
              setCode: '—',
              nppId: '—',
              nppName: `Đã import ${newItems.length} NPP từ Excel`,
              serialList: newItems.map(n => n.name).join(', '),
              technician: 'Hệ thống – Import Excel',
              reason: 'Nhập hàng loạt từ file Excel',
              notes: `Tổng ${newItems.length} NPP mới được thêm vào danh sách`
            });
            return result;
          }}
          onImportDispensers={async (newItems) => {
            const result = await importDevices('dispenser', newItems.map(item => matchSpreadsheetDevice(item, dispensers)));
            await addAuditLog({
              type: 'IMPORT EXCEL – MÁY CHIẾT',
              setCode: '—', nppId: '—',
              nppName: `Đã import ${newItems.length} Máy Chiết từ Excel`,
              serialList: newItems.map(d => d.serial).join(', '),
              technician: 'Hệ thống – Import Excel',
              reason: 'Nhập hàng loạt từ file Excel',
              notes: `Tổng ${newItems.length} Máy Chiết mới vào kho`
            });
            return result;
          }}
          onImportMixers={async (newItems) => {
            const result = await importDevices('mixer', newItems.map(item => matchSpreadsheetDevice(item, mixers)));
            await addAuditLog({
              type: 'IMPORT EXCEL – MÁY LẮC',
              setCode: '—', nppId: '—',
              nppName: `Đã import ${newItems.length} Máy Lắc từ Excel`,
              serialList: newItems.map(m => m.serial).join(', '),
              technician: 'Hệ thống – Import Excel',
              reason: 'Nhập hàng loạt từ file Excel',
              notes: `Tổng ${newItems.length} Máy Lắc mới vào kho`
            });
            return result;
          }}
          onImportComputers={async (newItems) => {
            const result = await importDevices('computer', newItems.map(item => matchSpreadsheetDevice(item, computers)));
            await addAuditLog({
              type: 'IMPORT EXCEL – MÁY TÍNH',
              setCode: '—', nppId: '—',
              nppName: `Đã import ${newItems.length} Máy Tính từ Excel`,
              serialList: newItems.map(c => c.serial).join(', '),
              technician: 'Hệ thống – Import Excel',
              reason: 'Nhập hàng loạt từ file Excel',
              notes: `Tổng ${newItems.length} Máy Tính mới vào kho`
            });
            return result;
          }}
          onImportPrinters={async (newItems) => {
            const result = await importDevices('printer', newItems);
            await addAuditLog({
              type: 'IMPORT EXCEL – MÁY IN',
              setCode: '—', nppId: '—',
              nppName: `Đã import ${newItems.length} Máy In từ Excel`,
              serialList: newItems.map(p => p.serial).join(', '),
              technician: 'Hệ thống – Import Excel',
              reason: 'Nhập hàng loạt từ file Excel',
              notes: `Tổng ${newItems.length} Máy In QL700 mới vào kho`
            });
            return result;
          }}
          onImportRepairs={async (newItems) => {
            const normalizedItems = newItems.map((item) => {
              const previousTicket = repairTickets.find(entry => entry.ticketCode?.trim().toLowerCase() === item.ticketCode?.trim().toLowerCase());
              const npp = npps.find(entry => entry.name?.trim().toLowerCase() === item.nppName?.trim().toLowerCase());
              return { ...item, id: previousTicket?.id || item.id, nppId: npp?.id || previousTicket?.nppId || '' };
            });
            const result = await importTickets(normalizedItems);
            await addAuditLog({ type: 'IMPORT EXCEL – SỬA CHỮA', setCode: '—', nppId: '—', nppName: `Đã import ${normalizedItems.length} phiếu sửa chữa`, serialList: normalizedItems.map(item => item.ticketCode).join(', '), technician: 'Hệ thống – Import Excel', reason: 'Nhập phiếu sửa chữa từ Excel', notes: 'Dữ liệu được gộp theo mã phiếu, không xóa dữ liệu đang có' });
            return result;
          }}
          onImportSystemSets={async (newItems) => {
            const normalizedItems = newItems.map((item) => {
              const existing = findEquipmentForImport(systemSets, item.setCode, 'setCode');
              const npp = npps.find(entry => entry.name?.trim().toLowerCase() === item.nppName?.trim().toLowerCase());
              const dispenser = dispensers.find(entry => entry.serial?.trim().toLowerCase() === item.dispenserSerial?.trim().toLowerCase());
              const mixer = mixers.find(entry => entry.serial?.trim().toLowerCase() === item.mixerSerial?.trim().toLowerCase());
              const printer = printers.find(entry => entry.serial?.trim().toLowerCase() === item.printerSerial?.trim().toLowerCase());
              return {
                ...item,
                setCode: existing?.setCode || item.setCode,
                managementCode: existing?.managementCode,
                nppId: npp?.id || null,
                dispenserId: dispenser?.id || null,
                mixerId: mixer?.id || null,
                printerId: printer?.id || null
              };
            });
            const result = await importSystemSets(normalizedItems);
            await addAuditLog({ type: 'IMPORT EXCEL – BỘ MÁY', setCode: '—', nppId: '—', nppName: `Đã import ${normalizedItems.length} bộ máy`, serialList: newItems.map(displayEquipmentCode).join(', '), technician: 'Hệ thống – Import Excel', reason: 'Nhập bộ máy từ Excel', notes: 'Dữ liệu được gộp theo mã bộ máy, không xóa dữ liệu đang có' });
            return result;
          }}
          onClose={() => setShowImportModal(false)}
        />
        </Suspense>
      ))}

    </div>
    </>
  );
}
