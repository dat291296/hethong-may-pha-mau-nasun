import { displayEquipmentCode } from '../../modules/equipment/lib/equipmentCodes.js';
import { searchText as normalize } from '../../shared/utils/searchText.js';
import {dataCompletenessAlerts} from '../../modules/equipment/lib/dataCompleteness.js';
import { completedSyncState } from '../../shared/sync/syncPresentation.js';
import { inManagedRegion, missingMachineFields, repairNeedsAction } from '../../modules/fieldwork/lib/teamWorkspace.js';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Bell, Search, PlusCircle, AlertTriangle, ShieldAlert, CheckCircle2, UserCheck, Wifi, WifiOff, RefreshCw, Menu, Database, MoreHorizontal } from 'lucide-react';
import RoleSelector from '../../shared/components/RoleSelector.jsx';
import { useAuth } from '../../shared/context/AuthContext.jsx';
import { ROLE_LABELS, ROLE_COLORS, hasPermission } from '../../shared/security/rbac.js';
import { getOfflineQueue, syncOfflineQueue } from '../../shared/sync/offlineSync.js';
import DataBackupSyncModal from '../../modules/fieldwork/components/DataBackupSyncModal.jsx';

export default function Header({ 
  activeTab, 
  globalSearch, 
  setGlobalSearch, 
  onNavigate,
  onOpenNewInstallation,
  onOpenQrScan,
  maintenanceAlerts: allMaintenanceAlerts = [],
  unstabilizedAlerts: allUnstabilizedAlerts = [],
  sidebarHidden, toggleSidebar,
  onOpenMobileSidebar,
  isMobileSidebarOpen = false,
  npps = [],
  dispensers = [],
  mixers = [],
  computers = [],
  printers = [],
  systemSets = [],
  repairTickets = [],
  auditLogs = [],
  tintingLogs = [],
  onImportData,
  onLoadBackupRepairs,
  assetDetailsReady = true,
  onEnsureAssetDetails
}) {
  const [showNotifications, setShowNotifications] = useState(false);
  const [showBackupSyncModal, setShowBackupSyncModal] = useState(false);
  const [preparingBackup, setPreparingBackup] = useState(false);
  const [backupLoadError, setBackupLoadError] = useState('');
  const openBackup = async () => {
    setPreparingBackup(true);
    setBackupLoadError('');
    try {
      if (onEnsureAssetDetails && !await onEnsureAssetDetails()) throw new Error('INCOMPLETE_ASSET_DETAILS');
      setShowBackupSyncModal(true);
    } catch {
      setBackupLoadError('Chưa tải đủ dữ liệu để sao lưu. Kiểm tra kết nối và thử lại.');
    } finally { setPreparingBackup(false); }
  };
  const [showSearchResults, setShowSearchResults] = useState(false);
  const utilityRef = useRef(null);
  const headerRef = useRef(null);
  useEffect(() => {
    const header = headerRef.current;
    const measure = () => header.style.setProperty('--mobile-popover-top', `${header.getBoundingClientRect().height + 8}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, []);
  const { role, user, isDevMode } = useAuth();
  
  // Connection and sync states
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [queueCount, setQueueCount] = useState(0);
  const [syncState, setSyncState] = useState('idle'); // idle | syncing | error
  const [syncErrorMessage, setSyncErrorMessage] = useState('');
  const syncingRef = useRef(false);

  // Update states on mount and set listeners
  useEffect(() => {
    const updateStatus = () => {
      setIsOnline(navigator.onLine);
      if (navigator.onLine) {
        // Auto trigger sync when back online
        handleSync();
      }
    };

    const updateQueueCount = async () => {
      try {
      const queue = await getOfflineQueue();
      setQueueCount(queue.length);
      if (navigator.onLine && queue.length > 0) handleSync();
      } catch {
        setSyncState('error');
        setSyncErrorMessage('Không đọc được dữ liệu chờ gửi. Dữ liệu vẫn được giữ trên thiết bị.');
      }
    };

    const syncWhenVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) handleSync();
    };

    window.addEventListener('online', updateStatus);
    window.addEventListener('offline', updateStatus);
    window.addEventListener('focus', syncWhenVisible);
    window.addEventListener('offline-queue-updated', updateQueueCount);
    document.addEventListener('visibilitychange', syncWhenVisible);
    const continuousSyncTimer = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === 'visible') updateQueueCount();
    }, 15000);
    
    // Initial fetch
    updateQueueCount();

    // Try auto-sync on mount if online
    if (navigator.onLine) {
      handleSync();
    }

    return () => {
      window.removeEventListener('online', updateStatus);
      window.removeEventListener('offline', updateStatus);
      window.removeEventListener('focus', syncWhenVisible);
      window.removeEventListener('offline-queue-updated', updateQueueCount);
      document.removeEventListener('visibilitychange', syncWhenVisible);
      window.clearInterval(continuousSyncTimer);
    };
  }, []);

  const handleSync = async () => {
    if (isDevMode) { setSyncState('idle'); setSyncErrorMessage(''); return; }
    if (syncingRef.current || !navigator.onLine) return;
    
    syncingRef.current = true;
    setSyncState('syncing');
    setSyncErrorMessage('');
    
    let reportedError = '';
    try {
      const success = await syncOfflineQueue((status, remaining, err) => {
        if (status === 'error') {
          reportedError = err || 'Đồng bộ chưa hoàn tất';
          setSyncState('error');
          setSyncErrorMessage(err || 'Đồng bộ thất bại');
        }
        setQueueCount(remaining || 0);
      });

      const queue = await getOfflineQueue();
      setQueueCount(queue.length);
      const settled = completedSyncState(success, queue.length, reportedError);
      setSyncState(settled.state);
      setSyncErrorMessage(settled.message);
    } catch {
      setSyncState('error');
      setSyncErrorMessage('Đồng bộ chưa hoàn tất. Dữ liệu chờ gửi vẫn được giữ nguyên.');
    } finally {
      syncingRef.current = false;
    }
  };

  const getTitle = () => {
    switch (activeTab) {
      case 'dashboard': return 'Dashboard Quản Trị Hệ Thống Máy Pha Màu';
      case 'appSettings': return 'Cài đặt app';
      case 'technicianWork': return 'Công việc hôm nay của kỹ thuật viên';
      case 'npp': return 'Danh Sách Quản Lý Nhà Phân Phối (NPP)';
      case 'assets': return 'Quản Lý Bộ Máy Pha Màu & Kho Thiết Bị Lẻ';
      case 'workflows': return 'Nghiệp Vụ Lắp Đặt, Thu Hồi & Điều Chuyển';
      case 'maintenance': return 'Lịch Bảo Trì Định Kỳ 1 Năm / Lần (Cảnh báo trước 1 tháng)';
      case 'auditLogs': return 'Nhật Ký Tác Nghiệp & Lịch Sử Giao Dịch';
      default: return 'Hệ Thống Quản Lý Máy Pha Màu';
    }
  };

  const maintenanceAlerts = allMaintenanceAlerts.filter(item => inManagedRegion(item, user, npps, systemSets));
  const unstabilizedAlerts = allUnstabilizedAlerts.filter(item => inManagedRegion(item, user, npps, systemSets));
  const pendingRegionalRepairs = repairTickets.filter(item => repairNeedsAction(item) && inManagedRegion(item, user, npps, systemSets));
  const missingDataAlerts=dataCompletenessAlerts({npps,systemSets,devices:assetDetailsReady?{dispenser:dispensers,mixer:mixers,computer:computers,printer:printers}:{},user});
  const totalAlertsCount = maintenanceAlerts.length + unstabilizedAlerts.length + pendingRegionalRepairs.length + missingDataAlerts.length;
  const compactTitle = {
    dashboard: 'Tổng quan', technicianWork: 'Việc hôm nay', npp: 'Nhà phân phối', assets: 'Bộ máy & kho thiết bị',
    workflows: 'Cấp phát / Thu hồi', repairs: 'Sửa chữa', maintenance: 'Bảo trì',
    techHandbook: 'Sổ tay kỹ thuật', routeMap: 'Tuyến công tác', auditLogs: 'Nhật ký', users: 'Quản lý người dùng',
  }[activeTab] || getTitle();
  const searchResults = useMemo(() => {
    const term = normalize(globalSearch.trim());
    if (!term) return [];
    return [
      ...npps.map(item => ({ id: item.id, tab: 'npp', label: `${item.name} · ${item.province || item.region || ''}`, kind: 'Nhà phân phối', query: item.name, fields: [item.id, item.name, item.phone, item.address, item.contactPerson, item.province, item.region] })),
      ...systemSets.map(item => ({ id: item.setCode, tab: 'assets', label: `${item.nppName || 'Trong kho'} → ${displayEquipmentCode(item)} · ${item.dispenserModel || ''}`, kind: 'Bộ máy', query: item.setCode, fields: [displayEquipmentCode(item), item.setCode, item.nppName, item.dispenserSerial, item.mixerSerial, item.computerSerial, item.pcSerial, item.printerSerial, item.province, item.region] })),
      ...repairTickets.map(item => ({ id: item.id, tab: 'repairs', label: `${item.ticketCode} · ${item.machineModel || ''}`, kind: 'Phiếu sửa chữa', query: item.ticketCode, fields: [item.ticketCode, item.nppName, item.serialNumber, item.errorDescription] })),
    ].filter(item => normalize(item.fields.join(' ')).includes(term)).slice(0, 8);
  }, [globalSearch, npps, systemSets, repairTickets]);
  useEffect(() => {
    const close = event => {
      if (event.key === 'Escape') {
        setShowSearchResults(false);
        setShowNotifications(false);
        utilityRef.current?.removeAttribute('open');
      }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);

  return (
    <header ref={headerRef} className="no-print main-header">
      {/* Title */}
      <div className="header-title-wrapper">
        <div className="header-title-inner">
          <button className="wide-menu-toggle" aria-controls="nasun-sidebar" aria-expanded={!sidebarHidden}
            aria-label={sidebarHidden?'Mở thanh bên':'Thu gọn thanh bên'} onClick={toggleSidebar}><Menu size={19}/></button>
          <button 
            onClick={onOpenMobileSidebar}
            className="header-menu-toggle-btn"
            title="Mở menu quản lý"
            aria-label="Mở menu quản lý"
            aria-expanded={isMobileSidebarOpen}
            aria-controls="nasun-sidebar"
          >
            <Menu size={20} />
          </button>
          <h1 className="header-title-text">
            {compactTitle}
          </h1>
          
          {/* Connection Status & Offline Sync UI */}
          {!isOnline ? (
            <div className="connection-status-badge offline">
              <WifiOff size={12} />
              <span>Ngoại Tuyến (Offline)</span>
            </div>
          ) : queueCount > 0 || syncState === 'error' ? (
            <button 
              onClick={handleSync}
              className="connection-status-badge sync-pending"
              title={syncErrorMessage ? `Lỗi: ${syncErrorMessage}. Click để thử lại.` : 'Click để đồng bộ ngay'}
              style={{
                animation: syncState === 'syncing' ? 'pulse 1.5s infinite' : 'none'
              }}
            >
              <RefreshCw size={12} className={syncState === 'syncing' ? 'spin' : ''} />
              <span>{syncState === 'syncing' ? `Đang gửi · ${queueCount}` : syncState === 'error' ? `Chưa đồng bộ · Thử lại (${queueCount})` : `Chờ gửi · ${queueCount}`}</span>
            </button>
          ) : (
            <div className="connection-status-badge online">
              <Wifi size={12} />
              <span>{isDevMode ? 'Dữ liệu mẫu' : 'Trực tuyến'}</span>
            </div>
          )}
        </div>
        <div className="header-subtitle-text">
          {isDevMode ? 'Bản local · Dữ liệu minh họa' : new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </div>
      </div>

      {/* Header Actions */}
      <div className="header-actions-wrapper">
        {/* Global Search Bar */}
        <div className="header-search-container" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setShowSearchResults(false); }}>
          <Search size={16} color="var(--text-muted)" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
          <input
            type="text"
            aria-label="Tìm kiếm chung"
            onFocus={() => setShowSearchResults(true)}
            placeholder="Tìm Seri máy, NPP, Mã bộ máy..."
            value={globalSearch}
            onChange={(e) => { setGlobalSearch(e.target.value); setShowSearchResults(true); }}
            className="form-input header-search-input"
          />
          {showSearchResults && globalSearch.trim() && <div className="header-search-results" aria-label="Kết quả tìm kiếm">
            {searchResults.map(item => <button key={`${item.tab}-${item.id}`} type="button" onClick={() => {
              setGlobalSearch(item.query);
              onNavigate?.(item.tab);
              setShowSearchResults(false);
            }}><small>{item.kind}</small><span>{item.label}</span></button>)}
            {!searchResults.length && <p>Không tìm thấy NPP, bộ máy hoặc phiếu phù hợp.</p>}
          </div>}
        </div>

        <details className="header-utilities" ref={utilityRef}>
          <summary aria-label="Tiện ích quản lý"><MoreHorizontal size={22}/></summary>
          <div className="header-utilities-menu">
        {/* Quick New Installation Button */}
        <button className="btn btn-primary btn-sm header-action-btn" onClick={onOpenNewInstallation}>
          <PlusCircle size={16} />
          <span>Lắp Đặt Cho NPP</span>
        </button>
        {hasPermission(role, 'qr:scan') && <button type="button" className="btn btn-secondary btn-sm header-action-btn" onClick={onOpenQrScan} style={{ minHeight: 44 }}><Search size={16}/><span>Quét QR</span></button>}

        {/* Data Backup & Sync Button */}
        <button 
          className="btn btn-secondary btn-sm header-action-btn" 
          onClick={openBackup}
          disabled={preparingBackup}
          title="Sao Lưu & Đồng Bộ Dữ Liệu Điện Thoại / Web Admin"
          style={{ gap: '6px' }}
        >
          <Database size={15} style={{ color: 'var(--accent-purple)' }} />
          <span>{preparingBackup ? 'Đang tải dữ liệu…' : 'Sao Lưu & Đồng Bộ'}</span>
          {queueCount > 0 && (
            <span className="badge badge-purple" style={{ padding: '1px 6px', fontSize: '0.675rem' }}>
              {queueCount}
            </span>
          )}
        </button>

        {backupLoadError && <span role="alert" style={{ color: 'var(--accent-amber)' }}>{backupLoadError}</span>}

        {/* Role Selector (dev mode only) */}
        <RoleSelector />
          </div>
        </details>

        {/* Current User Role Badge (production) */}
        {!isDevMode && role && (
          <div className="header-role-badge" style={{
            border: `1px solid ${ROLE_COLORS[role]}44`,
            background: `${ROLE_COLORS[role]}11`,
          }}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', color: ROLE_COLORS[role] }}>
              {ROLE_LABELS[role]}
            </span>
            {user?.name && (
              <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                {user.name.split(' ').slice(-1)[0]}
              </span>
            )}
          </div>
        )}

        {/* Notifications Dropdown */}
        <div className="header-notification-anchor" style={{ position: 'relative' }}>
          <button
            onClick={() => setShowNotifications(!showNotifications)}
            className="header-notify-btn"
            aria-label={`Thông báo (${totalAlertsCount})`}
            aria-expanded={showNotifications}
          >
            <Bell size={18} />
            {totalAlertsCount > 0 && (
              <span style={{
                position: 'absolute',
                top: '-4px',
                right: '-4px',
                background: '#be123c',
                color: '#fff',
                fontSize: '0.65rem',
                fontWeight: 'bold',
                width: '18px',
                height: '18px',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                {totalAlertsCount}
              </span>
            )}
          </button>

          {/* Notifications Popover */}
          {showNotifications && (
            <div className="header-notifications" style={{
              position: 'absolute',
              right: 0,
              top: '48px',
              width: '340px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              boxShadow: '0 12px 32px rgba(0,0,0,0.4)',
              zIndex: 1000,
              padding: '16px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
                <span style={{ fontWeight: '700', fontSize: '0.9rem' }}>Thông Báo Hệ Thống ({totalAlertsCount})</span>
                <button type="button" className="notification-close" style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', cursor: 'pointer', border: 0, background: 'none', padding: 0, fontFamily: 'inherit' }} onClick={() => setShowNotifications(false)}>Đóng</button>
              </div>

              {totalAlertsCount === 0 ? (
                <div style={{ padding: '20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                  <CheckCircle2 size={32} color="var(--accent-emerald)" style={{ margin: '0 auto 8px' }} />
                  Không có cảnh báo mới
                </div>
              ) : (
                <div style={{ maxHeight: '280px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {pendingRegionalRepairs.length > 0 && <button className="btn btn-secondary" onClick={() => { onNavigate('dashboard'); setShowNotifications(false); }}>Cần xử lý: {pendingRegionalRepairs.length} phiếu sửa chữa / gửi trả · Xem thứ tự công việc</button>}
                  {missingDataAlerts.map(item=><button key={item.id} className="btn btn-secondary missing-data-alert" onClick={()=>{setGlobalSearch(item.entityId);onNavigate(item.tab);setShowNotifications(false);}}><strong>{item.label}</strong><small>{item.region} · Cần bổ sung: {item.missing.join(', ')}</small></button>)}
                  {maintenanceAlerts.map(item => (
                    <div key={item.setCode} style={{ padding: '10px', background: 'rgba(245, 158, 11, 0.1)', borderLeft: '3px solid var(--accent-amber)', borderRadius: '4px', fontSize: '0.8rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700', color: 'var(--accent-amber)' }}>
                        <AlertTriangle size={14} />
                        <span>Sắp đến hạn bảo trì 1 năm!</span>
                      </div>
                      <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{item.nppName} ({displayEquipmentCode(item)})</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.725rem' }}>Hạn bảo trì: {item.nextMaintenanceDue}</div>
                    </div>
                  ))}

                  {unstabilizedAlerts.map(item => (
                    <div key={item.setCode} style={{ padding: '10px', background: 'rgba(244, 63, 94, 0.1)', borderLeft: '3px solid #f43f5e', borderRadius: '4px', fontSize: '0.8rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700', color: 'var(--accent-rose)' }}>
                        <ShieldAlert size={14} />
                        <span>Máy tính chưa trang bị Ổn áp</span>
                      </div>
                      <div style={{ color: 'var(--text-main)', marginTop: '2px' }}>{item.nppName} ({displayEquipmentCode(item)})</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.725rem' }}>Khuyến nghị NPP tự mua Ổn áp (Lioa/Standa)</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* User Profile */}
        <div className="header-profile-container">
          <div className="header-profile-avatar">
            <UserCheck size={20} />
          </div>
          <div className="header-profile-info">
            <div style={{ fontSize: '0.825rem', fontWeight: '700', lineHeight: 1.2 }}>{user?.name || user?.full_name || 'Tài khoản'}</div>
            <div style={{ fontSize: '0.7rem', color: 'var(--accent-emerald)' }}>{ROLE_LABELS[role] || 'Người dùng'}</div>
          </div>
        </div>

        {/* Data Backup & Sync Modal */}
        <DataBackupSyncModal
          isOpen={showBackupSyncModal}
          onClose={() => setShowBackupSyncModal(false)}
          npps={npps}
          dispensers={dispensers}
          mixers={mixers}
          computers={computers}
          printers={printers}
          systemSets={systemSets}
          repairTickets={repairTickets}
          auditLogs={auditLogs}
          tintingLogs={tintingLogs}
          onImportData={onImportData}
          onLoadBackupRepairs={onLoadBackupRepairs}
        />

      </div>
    </header>
  );
}
