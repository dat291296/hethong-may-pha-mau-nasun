import { OverviewWork, InventoryOverview } from './OverviewWork.jsx';
import { installationDate } from '../lib/overview.js';
import { buildSystemHealth } from '../lib/systemHealth.js';
import DashboardReliabilityCharts from './DashboardReliabilityCharts.jsx';
import DashboardOperationsCharts from './DashboardOperationsCharts.jsx';
import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { useAppSettings } from '../../../shared/components/AppSettings.jsx';
import { DataLoadingState } from '../../../shared/components/DataState.jsx';
import { getTicketsForSetOrNpp, getNppTicketStats } from '../lib/repairDashboard.js';
import { requiresRepairReturn, repairReturnLabel } from '../../repairs/lib/repairClassification.js';
import { useVietnamDate } from '../../../shared/hooks/useVietnamDate.js';
import {matchesSearch} from '../../../shared/workspace/workspaceFilters.js';
import { WorkspaceRegionContext } from '../../../shared/hooks/useWorkspaceState.js';
import { warehouseLabel, WAREHOUSE_REGIONS, WAREHOUSE_LABELS, summarizeInstalledFleet } from '../../equipment/lib/machineLifecycle.js';
import { dashboardPeriod, dashboardRecordDate, filterDashboardRecords, devicesForDashboardPeriod } from '../lib/dashboardSummary.js';
import { findAssignedDevice } from '../../equipment/lib/deviceEdit.js';
import React, { useState, useMemo, useContext, useEffect, lazy, Suspense } from 'react';
import { 
  HeartPulse,
  CheckCircle2, 
  ArrowUpRight, 
  RefreshCw, 
  Flame,
  Monitor,
  Printer,
  HardDrive,
  Wrench,
  Search,
  X,
  Clock,
  FileText,
  Filter,
  RotateCcw,
  Sparkles
} from 'lucide-react';
import SafePortal from '../../../shared/components/SafePortal.jsx';
import WithdrawalHistory from '../../workflows/components/WithdrawalHistory.jsx';
import './dashboard.css';

const DashboardCharts = lazy(() => import('./DashboardCharts.jsx'));
const DashboardReport = lazy(() => import('./DashboardReport.jsx'));
const SystemHealthPanel = lazy(() => import('./SystemHealthPanel.jsx'));

export default function Dashboard({
  nppsReady = true,
  machinesReady = true,
  inventoryReady = true,
  slotsReady, loadSlots, loadError,
  repairsReady = true,
  fetchTicketDetails,
  replacementEvents=[],replacementHistoryError='',
  systemSets: allSystemSets = [],
  npps: allNpps = [],
  pointCatalog = allNpps,
  dispensers: allDispensers = [],
  mixers: allMixers = [],
  computers: allComputers = [],
  printers: allPrinters = [],
  repairTickets: allRepairTickets = [],
  setActiveTab,
  onNavigateWorkspace,
  onOpenMachineProfile,
  onOpenNewInstallation,
  onRegionChange,
  brand, withdrawalHistory
}) {
  const appSettings = useAppSettings();
  const today = useVietnamDate();
  const [timeFilter, setTimeFilter] = useState(() => ({ mode: 'ALL', DAY: today, MONTH: today.slice(0, 7), YEAR: today.slice(0, 4) }));
  const [ticketDates, setTicketDates] = useState({from:'', to:''});
  const {from, to} = ticketDates;
  const validDates = !(from && to && from > to);
  const [filtersOpen,setFiltersOpen] = useState(false);
  const period = useMemo(() => dashboardPeriod(timeFilter.mode, timeFilter[timeFilter.mode]), [timeFilter]);
  const fleetTotalsReady = machinesReady && nppsReady;
  const workReady = machinesReady && repairsReady;
  const detailsReady = workReady && inventoryReady;
  const [pointTypeFilter, setPointTypeFilter] = useState('');
  const [pointSearch, setPointSearch] = useState('');
  const catalogById = useMemo(() => new Map(pointCatalog.map(point => [point.id, point])), [pointCatalog]);
  const matchingPoints = useMemo(() => allNpps.filter(point => {
    const type = point.pointType || 'NPP';
    return (!pointTypeFilter || type === pointTypeFilter)
      && matchesSearch(pointSearch, [point.name, point.id, point.code, type, catalogById.get(point.parentNppId)?.name]);
  }), [allNpps, pointTypeFilter, pointSearch, catalogById]);
  const fleet = useMemo(() => summarizeInstalledFleet(
    filterDashboardRecords(allSystemSets, ['installDate', 'installedDate', 'install_date', 'installed_date'], period),
    matchingPoints,
  ), [allSystemSets, matchingPoints, period]);
  const filterPoints = Boolean(pointTypeFilter || pointSearch.trim());
  const scopedFleet = useMemo(() => summarizeInstalledFleet(allSystemSets, matchingPoints), [allSystemSets, matchingPoints]);
  const devicesForHealth = useMemo(() => ({
    computer: allComputers, dispenser: allDispensers, mixer: allMixers, printer: allPrinters,
  }), [allComputers, allDispensers, allMixers, allPrinters]);
  const systemSets = fleet.installed;
  const scopedTickets = useMemo(() => {
    const ids = new Set(matchingPoints.map(point => point.id));
    return allRepairTickets.filter(ticket => !filterPoints || ids.has(ticket.nppId)).map(ticket => ({
      ...ticket, date: dashboardRecordDate(ticket.date || ticket.createdAt || ticket.created_at) || '',
    }));
  }, [allRepairTickets, filterPoints, matchingPoints]);
  const health = useMemo(() => buildSystemHealth({
    machines: scopedFleet.installed, devices: devicesForHealth, tickets: scopedTickets,
    events: replacementEvents, npps: matchingPoints, from, to, includeStable: false,
  }), [scopedFleet, devicesForHealth, scopedTickets, replacementEvents, matchingPoints, from, to]);
  const repairTickets = from || to ? health.tickets : scopedTickets;
  const inventory = useMemo(() => ({
    systemSets:allSystemSets, npps:allNpps, computers:allComputers, dispensers:allDispensers, mixers:allMixers, printers:allPrinters,
  }), [allSystemSets,allNpps,allComputers,allDispensers,allMixers,allPrinters]);
  const npps = useMemo(() => {
    if (!period.active) return allNpps;
    const ids = new Set(systemSets.map(set => set.nppId));
    return allNpps.filter(npp => ids.has(npp.id));
  }, [allNpps, systemSets, period.active]);
  const computers = useMemo(() => period.active ? devicesForDashboardPeriod(allComputers, systemSets, 'computer') : allComputers, [allComputers, systemSets, period.active]);
  const undatedSets = scopedFleet.installed.filter(machine => !installationDate(machine)).length;
  // Region data for chart
  const workspaceRegion = useContext(WorkspaceRegionContext);
  const regionalCounts = fleet.regionalCounts.filter(item => workspaceRegion === 'ALL' || item.name === workspaceRegion);
  const regionChartData = regionalCounts;
  const modelChartData = fleet.modelChartData;

  // Pagination for main allocation table
  const [requestedDashboardPage, setDashboardPage] = useState(1);
  const [dashboardPageSize, setDashboardPageSize] = useState(10);

  // Modal state for NPP repair detail
  const [selectedNppHistory, setSelectedNppHistory] = useState(null);

  // Dedicated repair table filter states
  const [repairSearchTerm, setRepairSearchTerm] = useState('');
  const [repairCategoryFilter, setRepairCategoryFilter] = useState('ALL');
  const [repairActionFilter, setRepairActionFilter] = useState('ALL');
  const [requestedRepairPage, setRepairPage] = useState(1);
  const [repairPageSize, setRepairPageSize] = useState(10);
  const [reportOpened, setReportOpened] = useState(false);
  const [allocatedOpen, setAllocatedOpen] = useState(false);
  const [repairHistoryOpen, setRepairHistoryOpen] = useState(false);
  useEffect(() => { setDashboardPage(1); setRepairPage(1); setSelectedNppHistory(null); }, [period,from,to,pointSearch,pointTypeFilter]);


  // Sắp xếp bộ máy mới lắp đặt gần nhất lên đầu
  const [allocatedSearch,setAllocatedSearch]=useState('');
  const showTotals = fleetTotalsReady && period.valid;
  useEffect(()=>setDashboardPage(1),[allocatedSearch, pointTypeFilter, pointSearch]);
  const pointsById = catalogById;
  const nppNames = useMemo(() => new Map(npps.map(npp => [npp.id, npp.name])), [npps]);
  const sortedSystemSets = useMemo(() => {
    if (!allocatedOpen) return [];
    return [...systemSets].sort((a, b) => {
      const dateA = a.installDate || a.installedDate || a.installed_date || a.createdAt || a.created_at || '';
      const dateB = b.installDate || b.installedDate || b.installed_date || b.createdAt || b.created_at || '';
      if (dateA && dateB) {
        const comp = dateB.localeCompare(dateA);
        if (comp !== 0) return comp;
      }
      return String(b.setCode || b.id || '').localeCompare(String(a.setCode || a.id || ''), undefined, { numeric: true, sensitivity: 'base' });
    });
  }, [systemSets, allocatedOpen]);
  const sortedAllocatedSets = useMemo(() => sortedSystemSets.filter(machine => matchesSearch(allocatedSearch, [machine.nppName, machine.nppId, displayEquipmentCode(machine), machine.setCode, nppNames.get(machine.nppId)])), [sortedSystemSets, nppNames, allocatedSearch]);

  const totalAllocatedPages = Math.ceil(sortedAllocatedSets.length / dashboardPageSize) || 1;
  const dashboardPage = Math.min(requestedDashboardPage, totalAllocatedPages);
  const paginatedAllocatedSets = useMemo(() => sortedAllocatedSets
    .slice((dashboardPage - 1) * dashboardPageSize, dashboardPage * dashboardPageSize)
    .map(set => {
      const nppTickets = getTicketsForSetOrNpp(repairTickets, set);
      return { set, pcObj: findAssignedDevice('computer', computers, set), nppTickets, nppStats: getNppTicketStats(nppTickets) };
    }), [sortedAllocatedSets, dashboardPage, dashboardPageSize, repairTickets, computers]);

  // Filtered repair tickets for dedicated table
  const filteredRepairTickets = useMemo(() => {
    if (!repairHistoryOpen) return [];
    return repairTickets.filter(t => {
      // Text search
      const q = repairSearchTerm.toLowerCase();
      const matchSearch = !repairSearchTerm || 
        (t.ticketCode && t.ticketCode.toLowerCase().includes(q)) ||
        (t.nppName && t.nppName.toLowerCase().includes(q)) ||
        (t.nppId && t.nppId.toLowerCase().includes(q)) ||
        (t.productCategory && t.productCategory.toLowerCase().includes(q)) ||
        (t.machineModel && t.machineModel.toLowerCase().includes(q)) ||
        (t.serialNumber && t.serialNumber.toLowerCase().includes(q)) ||
        (t.errorCategory && t.errorCategory.toLowerCase().includes(q)) ||
        (t.errorDescription && t.errorDescription.toLowerCase().includes(q)) ||
        (t.notes && t.notes.toLowerCase().includes(q)) ||
        (t.technician && t.technician.toLowerCase().includes(q));

      // Category filter
      let matchCat = true;
      if (repairCategoryFilter !== 'ALL') {
        if (repairCategoryFilter === 'Máy tính') {
          matchCat = ['Case', 'AIO', 'Máy tính', 'Màn hình'].includes(t.productCategory);
        } else if (repairCategoryFilter === 'Máy in') {
          matchCat = ['Máy in', 'QL700'].includes(t.productCategory);
        } else {
          matchCat = t.productCategory === repairCategoryFilter;
        }
      }

      // Action filter
      let matchAction = true;
      if (repairActionFilter === 'NEW') {
        matchAction = t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Mới';
      } else if (repairActionFilter === 'OLD') {
        matchAction = t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Cũ';
      } else if (repairActionFilter === 'REPAIR') {
        matchAction = t.actionDirection === 'Sửa chữa';
      }

      return matchSearch && matchCat && matchAction;
    }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [repairHistoryOpen, repairTickets, repairSearchTerm, repairCategoryFilter, repairActionFilter]);

  const totalRepairPages = Math.ceil(filteredRepairTickets.length / repairPageSize) || 1;
  const repairPage = Math.min(requestedRepairPage, totalRepairPages);
  const paginatedRepairTickets = filteredRepairTickets.slice(
    (repairPage - 1) * repairPageSize,
    repairPage * repairPageSize
  );

  const [healthOpen,setHealthOpen]=useState(false);
  const openDetails = id => {
    const details = document.getElementById(id);
    if (!details) return;
    details.open = true;
    details.querySelector('summary')?.focus({ preventScroll: true });
    details.scrollIntoView({ block: 'start' });
  };
  return (
    <div className="workspace-screen dashboard-screen">
      <header className="dashboard-design-heading">
        <div>
          <h1>Vận hành bộ máy</h1>
          {showTotals && !systemSets.length && <p role="status">Không có bộ máy phù hợp với bộ lọc.</p>}
        </div>
        <button type="button" className="btn btn-secondary" disabled={!detailsReady} onClick={() => openDetails('dashboard-health')}><HeartPulse size={18} aria-hidden="true" /> Sức khỏe<span className="health-button-extra"> bộ máy</span></button>
      </header>
      <button className="btn btn-secondary overview-filter-toggle" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
        <Filter size={16}/> Bộ lọc · {workspaceRegion==='ALL'?'Cả 3 miền':workspaceRegion} {pointTypeFilter} {(period.active||from||to||pointSearch)?'· Đang lọc':''}
      </button>
      <section data-expanded={filtersOpen} className="dashboard-design-filters" aria-label="Lọc tổng quan">
        <label>Ngày lắp đặt<select className="form-select" value={timeFilter.mode} onChange={event => setTimeFilter(previous => ({...previous, mode:event.target.value}))}><option value="ALL">Tất cả thời gian</option><option value="DAY">Theo ngày</option><option value="MONTH">Theo tháng</option><option value="YEAR">Theo năm</option></select></label>
        {timeFilter.mode !== 'ALL' && <label>{timeFilter.mode === 'YEAR' ? 'Năm' : timeFilter.mode === 'MONTH' ? 'Tháng' : 'Ngày'}<input className="form-input" aria-invalid={!period.valid} type={timeFilter.mode === 'YEAR' ? 'number' : timeFilter.mode === 'MONTH' ? 'month' : 'date'} value={timeFilter[timeFilter.mode]} onChange={event=>setTimeFilter(previous=>({...previous,[previous.mode]:event.target.value}))}/></label>}
        <label>Miền<select className="form-select" value={workspaceRegion} disabled={!onRegionChange} onChange={event=>onRegionChange?.(event.target.value)}><option value="ALL">Cả 3 miền</option>{WAREHOUSE_REGIONS.map(region=><option key={region}>{region}</option>)}<option value="UNASSIGNED">Chưa xác định miền</option></select></label>
        <label>Loại điểm<select className="form-select" value={pointTypeFilter} onChange={event=>setPointTypeFilter(event.target.value)}><option value="">NPP & C2</option><option value="NPP">NPP</option><option value="C2">C2</option></select></label>
        <label>Tìm điểm lắp<input type="search" className="form-input" placeholder="Tên hoặc mã" value={pointSearch} onChange={event => setPointSearch(event.target.value)} /></label>
        <label>Phiếu sửa từ ngày<input type="date" className="form-input" value={from} onChange={e=>setTicketDates({...ticketDates,from:e.target.value})}/></label>
        <label>Đến ngày<input type="date" className="form-input" value={to} onChange={e=>setTicketDates({...ticketDates,to:e.target.value})}/></label>
        {(from||to||pointSearch||pointTypeFilter||period.active) && <button className="btn btn-secondary" onClick={()=>{
          setTicketDates({from:'',to:''});setTimeFilter({...timeFilter,mode:'ALL'});setPointSearch('');setPointTypeFilter('');
        }}>Xóa lọc ngày và điểm</button>}
      </section>
      {!validDates && <p role="alert">Ngày bắt đầu kỳ phiếu phải trước hoặc bằng ngày kết thúc.</p>}
      {!period.valid && <p role="alert">Chọn thời gian hợp lệ để xem số liệu.</p>}
      {period.active && undatedSets > 0 && <p className="resource-muted">{undatedSets} bộ chưa có ngày lắp, không được tính trong kỳ đã chọn.</p>}
      <section className="installed-summary" aria-labelledby="installed-title" aria-busy={!fleetTotalsReady}>
        <div className="installed-total">
          <h2 id="installed-title">Tổng số bộ máy đã lắp</h2>
          <strong>{showTotals ? systemSets.length : '—'} <small>bộ</small></strong>
        </div>
        <dl>
          {['NPP', 'C2'].map(type => <div key={type}>
            <dt>Lắp tại {type}</dt>
            <dd>{showTotals ? fleet.installedByType[type] : '—'} <small>bộ</small></dd>
          </div>)}
        </dl>
        <button type="button" className="btn btn-primary" disabled={!detailsReady || !showTotals}
          aria-controls={detailsReady ? 'dashboard-allocated' : undefined}
          onClick={() => {
            setAllocatedSearch('');
            setDashboardPage(1);
            setAllocatedOpen(true);
            openDetails('dashboard-allocated');
          }}>
          Xem danh sách đã lắp <ArrowUpRight size={16} aria-hidden="true" />
        </button>
      </section>
      {appSettings.showOperations && detailsReady && nppsReady && validDates &&
        <OverviewWork machines={scopedFleet.installed} tickets={scopedTickets} health={health} today={today}
          onMachine={onOpenMachineProfile} navigate={onNavigateWorkspace} region={workspaceRegion}
          slots={slotsReady ? allDispensers : null} loadSlots={loadSlots} loadError={loadError} />}
      {appSettings.showCharts && fleetTotalsReady && period.valid && <details open id="dashboard-charts" className="dashboard-primary-charts" aria-labelledby="dashboard-chart-heading">
      <summary id="dashboard-chart-heading">Phân bố bộ máy</summary>
      {brand==='ALL' && <div className="brand-split">{['Nasun','Natos'].map(name=><span key={name}>{name.toUpperCase()} · <strong>{systemSets.filter(machine=>(catalogById.get(machine.nppId)?.brand || 'Nasun').trim().toLowerCase()===name.toLowerCase()).length} bộ</strong></span>)}</div>}
      <Suspense fallback={<DataLoadingState label="Đang tải biểu đồ…" />}>
        <DashboardCharts onRegionChange={onRegionChange} regionChartData={regionChartData} modelChartData={modelChartData} />
      </Suspense>
      </details>}
      {appSettings.showCharts && validDates && <details className="dashboard-chart-group" open><summary>Phiếu sửa chữa và bảo trì</summary>
      <DashboardOperationsCharts
        machines={scopedFleet.installed} tickets={repairTickets} machinesReady={fleetTotalsReady} repairsReady={repairsReady}
        today={today} onOpenRepairs={() => openDetails('repair-tracking-section')}
        onOpenMaintenance={() => onNavigateWorkspace?.('maintenance')}
      />
      <DashboardReliabilityCharts health={health} tickets={health.tickets}
        incidentsReady={repairsReady && (!filterPoints || nppsReady)} ratesReady={detailsReady && nppsReady}
        onOpenRepairs={() => openDetails('repair-tracking-section')}
        onOpenHealth={() => openDetails('dashboard-health')} /></details>}
      {detailsReady && <details id="dashboard-health" className="dashboard-chart-group health-chart-group" onToggle={event=>setHealthOpen(event.currentTarget.open)}>
        <summary>Sức khỏe bộ máy · Xu hướng 12 tháng, tái lỗi và Top 5</summary>
        {healthOpen && <Suspense fallback={<DataLoadingState label="Đang tải sức khỏe hệ thống…" />}><SystemHealthPanel machines={scopedFleet.installed} devices={devicesForHealth} tickets={scopedTickets} events={replacementEvents} npps={matchingPoints} today={today} ticketDates={ticketDates} setTicketDates={setTicketDates} historyError={replacementHistoryError} onNavigate={onNavigateWorkspace} /></Suspense>}
      </details>}
      {detailsReady && <details id="dashboard-allocated" open={allocatedOpen} className="dashboard-chart-group" onToggle={event => setAllocatedOpen(event.currentTarget.open)}>
        <summary>Bộ máy cấp phát · {systemSets.length} bộ</summary>
        {allocatedOpen && <div className="dashboard-table-content">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h3 style={{ flexWrap: 'wrap', fontSize: '1.05rem', fontWeight: '800', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span>Danh sách đã lắp</span><input className="form-input" aria-label="Tìm NPP trong bộ máy cấp phát" placeholder="Tìm tên NPP, mã NPP hoặc mã bộ máy..." value={allocatedSearch} onChange={event=>setAllocatedSearch(event.target.value)} style={{maxWidth:340}}/>
              <span className="badge badge-info" style={{ fontSize: '0.75rem' }}>Tổng {sortedAllocatedSets.length} bộ</span>
            </h3>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              Tự động liên kết lịch sử sửa chữa, thay linh kiện & số lần đổi trả máy (Máy chiết, Máy lắc, Máy tính, Máy in)
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('repairs')}>
              <Wrench size={14} /> Xử Lý Sửa Chữa
            </button>
            <button className="btn btn-primary btn-sm" onClick={onOpenNewInstallation}>
              + Cấp Phát Lắp Đặt Mới
            </button>
          </div>
        </div>

        {/* Desktop View Table */}
        <div className="desktop-only data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã Bộ Máy</th>
                <th>Tên Nhà Phân Phối</th>
                <th>Khu Vực</th>
                <th>Máy Chiết</th>
                <th>Máy Lắc</th>
                <th>Máy Tính & Cấu Hình</th>
                <th>Máy In</th>
                <th style={{ minWidth: '220px' }}>Lịch Sử Sửa Chữa & Đổi Trả</th>
                <th>Trạng Thái</th>
              </tr>
            </thead>
            <tbody>
              {paginatedAllocatedSets.map(({ set, pcObj, nppTickets, nppStats }) => {
                const pcSpecs = pcObj?.specs || set.pcSpecs || 'Chưa có cấu hình';
                const pcType = set.pcType || pcObj?.type || 'Chưa có thông tin';
                const pcOs = set.pcOs || pcObj?.os || 'Chưa có thông tin';

                const hasPcExchangeTicket = nppStats.computerTickets.some(t => t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Mới');
                const hasPcExchangeOldTicket = nppStats.computerTickets.some(t => t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Cũ');

                const isPcReplaced = hasPcExchangeTicket ||
                                     pcObj?.status === 'Đã đổi trả máy mới' || 
                                     pcObj?.status === 'Đổi trả mới' || 
                                     set.computerStatus === 'Đã đổi trả máy mới' || 
                                     set.pcStatus === 'Đã đổi trả máy mới' || 
                                     set.isPcReplaced;
                const isPcReplacedOld = hasPcExchangeOldTicket ||
                                        pcObj?.status === 'Đổi trả máy cũ' || 
                                        pcObj?.status === 'Đã đổi trả máy cũ' || 
                                        set.computerStatus === 'Đổi trả máy cũ' || 
                                        set.computerStatus === 'Đã đổi trả máy cũ' ||
                                        set.pcStatus === 'Đổi trả máy cũ' || 
                                        set.pcStatus === 'Đã đổi trả máy cũ';
                const isPcNew = pcObj?.status === 'Mới 100%' || set.computerStatus === 'Mới 100%';

                return (
                  <tr key={set.id || set.setCode}>
                    <td><button className="btn btn-secondary btn-sm" onClick={() => onOpenMachineProfile?.(set)}>{displayEquipmentCode(set)} · Hồ sơ ↗</button></td>
                    <td style={{ fontWeight: '600' }}><DashboardPoint set={set} pointsById={pointsById} /></td>
                    <td>{set.region}</td>
                    <td>
                      <div style={{ fontSize: '0.85rem', fontWeight: '600' }}>{set.dispenserModel}</div>
                      <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{set.dispenserSerial}</div>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.85rem' }}>{set.mixerModel}</div>
                      <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{set.mixerSerial}</div>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.85rem', fontWeight: '700' }}>{pcType} ({pcOs})</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', fontWeight: '600', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <HardDrive size={13} />
                        <span>{pcSpecs}</span>
                      </div>
                      {isPcReplaced && (
                        <span 
                          className="badge badge-warning" 
                          style={{ 
                            fontSize: '0.68rem', 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            gap: '4px', 
                            marginTop: '4px',
                            fontWeight: '700'
                          }}
                          title="Máy tính đã được đổi trả máy mới cho NPP"
                        >
                          🔄 Đã đổi trả máy mới
                        </span>
                      )}
                      {isPcReplacedOld && (
                        <span 
                          className="badge badge-purple" 
                          style={{ 
                            fontSize: '0.68rem', 
                            display: 'inline-flex', 
                            alignItems: 'center', 
                            gap: '4px', 
                            marginTop: '4px',
                            background: 'rgba(168,85,247,0.18)',
                            color: 'var(--accent-purple)',
                            border: '1px solid rgba(168,85,247,0.4)',
                            fontWeight: '700'
                          }}
                          title="Máy tính đổi trả máy cũ"
                        >
                          🔁 Đổi trả máy cũ
                        </span>
                      )}
                      {!isPcReplaced && !isPcReplacedOld && isPcNew && (
                        <span 
                          className="badge badge-success" 
                          style={{ fontSize: '0.68rem', display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '4px' }}
                        >
                          ✨ Máy mới 100%
                        </span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: '0.85rem' }}>{set.printerModel}</div>
                      <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{set.printerSerial}</div>
                    </td>

                    {/* Repair & Exchange History Summary Column */}
                    <td>
                      {nppTickets.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                          {/* Top Badges */}
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {nppStats.totalExchanges > 0 && (
                              <span 
                                className="badge badge-warning" 
                                style={{ fontSize: '0.7rem', padding: '2px 6px', fontWeight: '700' }}
                                title={`Đổi trả: ${nppStats.exchangeNew} lần máy mới, ${nppStats.exchangeOld} lần máy cũ`}
                              >
                                🔄 {nppStats.totalExchanges} lần đổi ({nppStats.exchangeNew} mới, {nppStats.exchangeOld} cũ)
                              </span>
                            )}
                            {nppStats.repairs > 0 && (
                              <span 
                                className="badge badge-info" 
                                style={{ fontSize: '0.7rem', padding: '2px 6px', fontWeight: '700' }}
                              >
                                🛠️ {nppStats.repairs} lần sửa/linh kiện
                              </span>
                            )}
                          </div>

                          {/* Quick summary per equipment */}
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            {nppStats.dispenserTickets.length > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ color: 'var(--accent-purple)', fontWeight: '600' }}>• Chiết:</span>
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '160px' }}>
                                  {nppStats.dispenserTickets[0].errorCategory || nppStats.dispenserTickets[0].notes || 'Bảo dưỡng'}
                                </span>
                              </div>
                            )}
                            {nppStats.mixerTickets.length > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ color: 'var(--accent-blue)', fontWeight: '600' }}>• Lắc:</span>
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '160px' }}>
                                  {nppStats.mixerTickets[0].actionDirection === 'Xuất đổi' ? `Đổi ${nppStats.mixerTickets[0].replacementCondition || ''}` : nppStats.mixerTickets[0].errorCategory}
                                </span>
                              </div>
                            )}
                            {nppStats.computerTickets.length > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ color: 'var(--accent-cyan)', fontWeight: '600' }}>• Máy tính:</span>
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '160px' }}>
                                  {nppStats.computerTickets[0].actionDirection === 'Xuất đổi' ? `Đổi ${nppStats.computerTickets[0].replacementCondition === 'Mới' ? 'máy mới' : 'máy cũ'}` : nppStats.computerTickets[0].errorCategory}
                                </span>
                              </div>
                            )}
                            {nppStats.printerTickets.length > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ color: 'var(--text-main)', fontWeight: '600' }}>• Máy in:</span>
                                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '160px' }}>
                                  {nppStats.printerTickets[0].errorCategory || 'Thay đầu in/cáp'}
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Detail Button */}
                          <button 
                            className="btn btn-secondary btn-xs" 
                            style={{ alignSelf: 'flex-start', fontSize: '0.7rem', padding: '2px 8px', marginTop: '2px' }}
                            onClick={() => setSelectedNppHistory({ ...set, tickets: nppTickets, stats: nppStats })}
                          >
                            <FileText size={12} /> Xem chi tiết ({nppTickets.length} lần)
                          </button>
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-emerald)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <CheckCircle2 size={13} /> Hoạt động ổn định (0 sự cố)
                        </div>
                      )}
                    </td>

                    <td>
                      {set.status === 'DA_LAP_DAT' && <span className="badge badge-success">🟢 Đã Lắp Đặt</span>}
                      {set.status === 'TRONG_KHO' && <span className="badge badge-info">🔵 Trong Kho</span>}
                      {set.status === 'DA_THU_HOI' && <span className="badge badge-danger">🔴 Đã Thu Hồi</span>}
                      {set.status === 'BAO_THUONG_BAO_TRI' && <span className="badge badge-warning">🟡 Đang Bảo Trì</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile View Cards */}
        <div className="mobile-only mobile-card-list">
          {paginatedAllocatedSets.map(({ set, pcObj, nppTickets, nppStats }) => {
            const pcSpecs = pcObj?.specs || set.pcSpecs || 'Chưa có cấu hình';
            const pcType = set.pcType || pcObj?.type || 'Chưa có thông tin';
            const pcOs = set.pcOs || pcObj?.os || 'Chưa có thông tin';

            const hasPcExchangeTicket = nppStats.computerTickets.some(t => t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Mới');
            const hasPcExchangeOldTicket = nppStats.computerTickets.some(t => t.actionDirection === 'Xuất đổi' && t.replacementCondition === 'Cũ');

            const isPcReplaced = hasPcExchangeTicket ||
                                 pcObj?.status === 'Đã đổi trả máy mới' || 
                                 pcObj?.status === 'Đổi trả mới' || 
                                 set.computerStatus === 'Đã đổi trả máy mới' || 
                                 set.pcStatus === 'Đã đổi trả máy mới' || 
                                 set.isPcReplaced;
            const isPcReplacedOld = hasPcExchangeOldTicket ||
                                    pcObj?.status === 'Đổi trả máy cũ' || 
                                    pcObj?.status === 'Đã đổi trả máy cũ' || 
                                    set.computerStatus === 'Đổi trả máy cũ' || 
                                    set.computerStatus === 'Đã đổi trả máy cũ' ||
                                    set.pcStatus === 'Đổi trả máy cũ' || 
                                    set.pcStatus === 'Đã đổi trả máy cũ';

            return (
              <div className="mobile-card" key={set.id || set.setCode}>
                <div className="mobile-card-header">
                  <div>
                    <button className="btn btn-secondary btn-sm" onClick={() => onOpenMachineProfile?.(set)}>{displayEquipmentCode(set)} · Hồ sơ ↗</button>
                    <div className="mobile-card-subtitle"><DashboardPoint set={set} pointsById={pointsById} /> ({set.region})</div>
                  </div>
                  <div>
                    {set.status === 'DA_LAP_DAT' && <span className="badge badge-success">🟢 Đã Lắp</span>}
                    {set.status === 'TRONG_KHO' && <span className="badge badge-info">🔵 Kho</span>}
                    {set.status === 'DA_THU_HOI' && <span className="badge badge-danger">🔴 Thu Hồi</span>}
                    {set.status === 'BAO_THUONG_BAO_TRI' && <span className="badge badge-warning">🟡 Bảo Trì</span>}
                  </div>
                </div>
                <div className="mobile-card-body">
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Máy Chiết:</span>
                    <span className="mobile-card-value">{set.dispenserModel} ({set.dispenserSerial})</span>
                  </div>
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Máy Lắc:</span>
                    <span className="mobile-card-value">{set.mixerModel} ({set.mixerSerial})</span>
                  </div>
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Máy Tính:</span>
                    <span className="mobile-card-value">
                      <div>{pcType} ({pcOs})</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--accent-cyan)', fontWeight: '600' }}>💻 {pcSpecs}</div>
                      {isPcReplaced && (
                        <span className="badge badge-warning" style={{ fontSize: '0.65rem', display: 'inline-block', marginTop: '2px', fontWeight: '700' }}>
                          🔄 Đã đổi trả máy mới
                        </span>
                      )}
                      {isPcReplacedOld && (
                        <span className="badge badge-purple" style={{ fontSize: '0.65rem', display: 'inline-block', marginTop: '2px', fontWeight: '700' }}>
                          🔁 Đổi trả máy cũ
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Máy In:</span>
                    <span className="mobile-card-value">{set.printerModel} ({set.printerSerial})</span>
                  </div>

                  {/* Mobile Repair & Exchange Summary */}
                  <div className="mobile-card-row" style={{ alignItems: 'flex-start', paddingTop: '6px', borderTop: '1px dashed var(--border-color)' }}>
                    <span className="mobile-card-label">Sửa & Đổi trả:</span>
                    <span className="mobile-card-value">
                      {nppTickets.length > 0 ? (
                        <div>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '4px' }}>
                            {nppStats.totalExchanges > 0 && (
                              <span className="badge badge-warning" style={{ fontSize: '0.65rem' }}>
                                🔄 {nppStats.totalExchanges} lần đổi
                              </span>
                            )}
                            {nppStats.repairs > 0 && (
                              <span className="badge badge-info" style={{ fontSize: '0.65rem' }}>
                                🛠️ {nppStats.repairs} lần sửa
                              </span>
                            )}
                          </div>
                          <button 
                            className="btn btn-secondary btn-xs" 
                            style={{ fontSize: '0.7rem', padding: '2px 6px' }}
                            onClick={() => setSelectedNppHistory({ ...set, tickets: nppTickets, stats: nppStats })}
                          >
                            Xem {nppTickets.length} sự cố
                          </button>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--accent-emerald)', fontSize: '0.75rem' }}>✓ Ổn định</span>
                      )}
                    </span>
                  </div>

                </div>
              </div>
            );
          })}
        </div>

        {/* Pagination Bar for Main Table */}
        <div className="pagination-bar" style={{ marginTop: '16px' }}>
          <div className="pagination-info">
            Hiển thị <strong>{sortedAllocatedSets.length === 0 ? 0 : (dashboardPage - 1) * dashboardPageSize + 1}–{Math.min(dashboardPage * dashboardPageSize, sortedAllocatedSets.length)}</strong> trong tổng số <strong>{sortedAllocatedSets.length}</strong> bộ máy
            <select 
              className="form-select" 
              value={dashboardPageSize} 
              onChange={e => { setDashboardPageSize(Number(e.target.value)); setDashboardPage(1); }}
              style={{ marginLeft: '12px', padding: '2px 8px', fontSize: '0.8rem', width: 'auto', display: 'inline-block' }}
            >
              <option value={10}>10 bộ/trang</option>
              <option value={20}>20 bộ/trang</option>
              <option value={50}>50 bộ/trang</option>
            </select>
          </div>

          <div className="pagination-controls">
            <button 
              className="pagination-btn" 
              disabled={dashboardPage <= 1}
              onClick={() => setDashboardPage(Math.max(dashboardPage - 1, 1))}
            >
              ‹ Trang Trước
            </button>

            <span style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--accent-cyan)', padding: '0 8px' }}>
              Trang {dashboardPage} / {totalAllocatedPages}
            </span>

            <button 
              className="pagination-btn" 
              disabled={dashboardPage >= totalAllocatedPages}
              onClick={() => setDashboardPage(Math.min(dashboardPage + 1, totalAllocatedPages))}
            >
              Trang Sau ›
            </button>
          </div>
        </div>

      </div>}
      </details>}

      {machinesReady && <details className="dashboard-chart-group dashboard-warehouse"><summary>Tồn kho thiết bị và bộ đã thu hồi</summary>
        <p className="resource-muted">Bộ chưa lắp và đã thu hồi được theo dõi riêng, theo miền đang quản lý. Không tính vào bộ đang hoạt động.</p>
        {inventoryReady && nppsReady && <InventoryOverview data={inventory} navigate={onNavigateWorkspace}/>}
        <div className="dashboard-warehouse-grid">{[...WAREHOUSE_REGIONS, ''].map(region => {
          const rows = allSystemSets.filter(set => {
            if (!['TRONG_KHO', 'DA_THU_HOI'].includes(set.status)) return false;
            const warehouseRegion = set.status === 'DA_THU_HOI' && !set.warehouseState ? '' : set.region;
            return region ? warehouseRegion === region : !WAREHOUSE_REGIONS.includes(warehouseRegion);
          });
          if (!rows.length && (!region || (workspaceRegion !== 'ALL' && workspaceRegion !== region))) return null;
          return <details key={region || 'unknown'}><summary>{warehouseLabel(region)} · {rows.length} bộ</summary>
            {rows.length ? <ul>{rows.map(set => <li key={set.setCode || set.id}><button className="btn btn-secondary" onClick={() => onOpenMachineProfile?.(set)}>{displayEquipmentCode(set)} · Mở hồ sơ</button><span>{WAREHOUSE_LABELS[set.warehouseState] || 'Chưa xác nhận tình trạng kho'}</span></li>)}</ul> : <p>Chưa có bộ máy.</p>}
          </details>;
        })}</div>
      </details>}

      {repairsReady && validDates && <details id="repair-tracking-section" className="dashboard-chart-group" onToggle={event => setRepairHistoryOpen(event.currentTarget.open)}>
        <summary>Lịch sử sửa chữa và đổi trả · {repairTickets.length} phiếu</summary>
        {repairHistoryOpen && <div className="dashboard-table-content">

        {/* Header of Section */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ padding: '8px', borderRadius: '8px', background: 'rgba(56, 189, 248, 0.15)', color: 'var(--accent-blue)' }}>
                <Wrench size={22} />
              </div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--text-main)', margin: 0 }}>
                Theo Dõi Xử Lý Sửa Chữa, Thay Linh Kiện & Đổi Trả Thiết Bị
              </h3>
            </div>
            <p style={{ fontSize: '0.825rem', color: 'var(--text-muted)', marginTop: '4px' }}>
              Dữ liệu chi tiết từng nhà phân phối: sửa thiết bị gì, thay linh kiện nào, đổi trả máy mới hay cũ và tổng số lần đổi trả để dễ quản lý.
            </p>
          </div>

          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="badge badge-info" style={{ padding: '6px 12px', fontSize: '0.8rem' }}>
              Tổng {filteredRepairTickets.length} phiếu xử lý
            </span>
            <button className="btn btn-secondary btn-sm" onClick={() => setActiveTab('repairs')}>
              Mở Tab Xử Lý Sửa Chữa <ArrowUpRight size={14} />
            </button>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div style={{ 
          display: 'flex', 
          gap: '12px', 
          marginBottom: '20px', 
          flexWrap: 'wrap', 
          background: 'var(--bg-tertiary)',
          padding: '14px', 
          borderRadius: '10px',
          border: '1px solid var(--border-color)'
        }}>
          {/* Search Box */}
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
            <input 
              type="text"
              className="form-control"
              placeholder="Tìm theo NPP, linh kiện, model, mã phiếu..."
              value={repairSearchTerm}
              onChange={e => { setRepairSearchTerm(e.target.value); setRepairPage(1); }}
              style={{ paddingLeft: '36px', fontSize: '0.85rem' }}
            />
          </div>

          {/* Category Filter */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Filter size={14} color="var(--text-muted)" />
            <select 
              className="form-select"
              value={repairCategoryFilter}
              onChange={e => { setRepairCategoryFilter(e.target.value); setRepairPage(1); }}
              style={{ fontSize: '0.85rem', width: 'auto' }}
            >
              <option value="ALL">Tất Cả Thiết Bị</option>
              <option value="Máy chiết">Máy chiết</option>
              <option value="Máy lắc">Máy lắc</option>
              <option value="Máy tính">Máy tính (Case & AIO)</option>
              <option value="Máy in">Máy in (QL700)</option>
            </select>
          </div>

          {/* Action Filter (New / Old exchange / Repair) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <select 
              className="form-select"
              value={repairActionFilter}
              onChange={e => { setRepairActionFilter(e.target.value); setRepairPage(1); }}
              style={{ fontSize: '0.85rem', width: 'auto' }}
            >
              <option value="ALL">Tất Cả Hình Thức</option>
              <option value="NEW">✨ Xuất đổi máy mới 100%</option>
              <option value="OLD">🔁 Xuất đổi máy cũ</option>
              <option value="REPAIR">🛠️ Sửa chữa & Thay linh kiện</option>
            </select>
          </div>

          {(repairSearchTerm || repairCategoryFilter !== 'ALL' || repairActionFilter !== 'ALL') && (
            <button 
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setRepairSearchTerm('');
                setRepairCategoryFilter('ALL');
                setRepairActionFilter('ALL');
                setRepairPage(1);
              }}
              style={{ fontSize: '0.8rem' }}
            >
              <RotateCcw size={13} /> Xóa Lọc
            </button>
          )}
        </div>

        {/* Repair Table */}
        <div className="desktop-only data-table-container">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã Phiếu & Ngày</th>
                <th>Nhà Phân Phối</th>
                <th>Thiết Bị & Model</th>
                <th style={{ minWidth: '240px' }}>Hiện Tượng Lỗi & Linh Kiện Thay Thế</th>
                <th>Hình Thức Xử Lý</th>
                <th>Lịch Sử Đổi Trả NPP</th>
                <th>KTV Phụ Trách</th>
                <th>Trạng Thái</th>
              </tr>
            </thead>
            <tbody>
              {paginatedRepairTickets.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                    Không tìm thấy phiếu xử lý thiết bị nào phù hợp với bộ lọc.
                  </td>
                </tr>
              ) : (
                paginatedRepairTickets.map(ticket => {
                  // Find all tickets of this NPP to compute total exchange count
                  const allNppTickets = repairTickets.filter(t => 
                    (t.nppId && ticket.nppId && t.nppId === ticket.nppId) ||
                    (t.nppName && ticket.nppName && t.nppName.trim().toLowerCase() === ticket.nppName.trim().toLowerCase())
                  );
                  const nppStats = getNppTicketStats(allNppTickets);

                  const isNewExchange = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Mới';
                  const isOldExchange = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Cũ';
                  const isRepair = ticket.actionDirection === 'Sửa chữa';

                  return (
                    <tr key={ticket.id || ticket.ticketCode}>
                      <td>
                        <div style={{ fontWeight: '700', color: 'var(--accent-cyan)', fontSize: '0.85rem' }}>{ticket.ticketCode}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                          <Clock size={11} /> {ticket.date}
                        </div>
                      </td>

                      <td>
                        <div style={{ fontWeight: '700', color: 'var(--text-main)' }}>{ticket.nppName}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Mã NPP: {ticket.nppId || 'N/A'}</div>
                      </td>

                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: '700' }}>
                          {['Case', 'AIO', 'Máy tính', 'Màn hình'].includes(ticket.productCategory) && <Monitor size={15} color="var(--accent-cyan)" />}
                          {ticket.productCategory === 'Máy chiết' && <Flame size={15} color="var(--accent-purple)" />}
                          {ticket.productCategory === 'Máy lắc' && <RefreshCw size={15} color="var(--accent-blue)" />}
                          {['Máy in', 'QL700'].includes(ticket.productCategory) && <Printer size={15} color="var(--accent-emerald)" />}
                          <span>{ticket.productCategory}</span>
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                          Model: <strong>{ticket.machineModel || 'N/A'}</strong>
                        </div>
                        <div style={{ fontSize: '0.725rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)' }}>
                          S/N: {ticket.serialNumber || '—'}
                        </div>
                      </td>

                      <td>
                        <div style={{ fontSize: '0.85rem', color: 'var(--text-main)', marginBottom: '4px' }}>
                          {ticket.errorDescription}
                        </div>
                        {ticket.errorCategory && (
                          <span 
                            className="badge badge-neutral" 
                            style={{ 
                              fontSize: '0.7rem', 
                              background: 'rgba(255,255,255,0.08)',
                              border: '1px solid rgba(255,255,255,0.15)',
                              color: 'var(--accent-cyan)',
                              display: 'inline-block',
                              marginBottom: '4px'
                            }}
                          >
                            🛠️ {ticket.errorCategory}
                          </span>
                        )}
                        {ticket.notes && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--accent-amber)', fontStyle: 'italic', marginTop: '2px' }}>
                            📝 Thay/Xử lý: {ticket.notes}
                          </div>
                        )}
                      </td>

                      <td>
                        {isNewExchange && (
                          <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: '700' }}>
                            <Sparkles size={12} /> Đổi Máy Mới 100%
                          </span>
                        )}
                        {isOldExchange && (
                          <span 
                            className="badge badge-purple" 
                            style={{ 
                              display: 'inline-flex', 
                              alignItems: 'center', 
                              gap: '4px', 
                              fontWeight: '700',
                              background: 'rgba(168,85,247,0.18)',
                              color: 'var(--accent-purple)',
                              border: '1px solid rgba(168,85,247,0.4)'
                            }}
                          >
                            🔁 Đổi Máy Cũ Chuẩn
                          </span>
                        )}
                        {isRepair && (
                          <span className="badge badge-info" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: '700' }}>
                            <Wrench size={12} /> Sửa & Thay Linh Kiện
                          </span>
                        )}
                        {!isNewExchange && !isOldExchange && !isRepair && (
                          <span className="badge badge-neutral">{ticket.actionDirection || 'Đang xử lý'}</span>
                        )}
                      </td>

                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{ fontWeight: '700', color: 'var(--accent-cyan)', fontSize: '0.8rem' }}>
                            Tổng: {nppStats.totalExchanges} lần đổi máy
                          </span>
                          <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                            • {nppStats.exchangeNew} lần máy mới
                          </div>
                          <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                            • {nppStats.exchangeOld} lần máy cũ
                          </div>
                          <div style={{ fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                            • {nppStats.repairs} lần sửa linh kiện
                          </div>
                        </div>
                      </td>

                      <td>
                        <div style={{ fontSize: '0.825rem', fontWeight: '600' }}>{ticket.technician || 'KTV Nasun'}</div>
                      </td>

                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {ticket.processingStatus === 'Đã xử lý' ? (
                            <span className="badge badge-success" style={{ fontSize: '0.7rem' }}>✓ Đã xử lý</span>
                          ) : (
                            <span className="badge badge-warning" style={{ fontSize: '0.7rem' }}>⏳ Chưa xử lý</span>
                          )}
                          {!requiresRepairReturn(ticket) ? <span className="badge badge-neutral">Không cần gửi trả</span> : ticket.customerReturnStatus === 'Đã gửi trả' ? (
                            <span className="badge badge-info" style={{ fontSize: '0.68rem' }}>📦 Đã gửi trả NPP</span>
                          ) : (
                            <span className="badge badge-neutral" style={{ fontSize: '0.68rem' }}>Chưa gửi trả</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile View for Repair Table */}
        <div className="mobile-only mobile-card-list">
          {paginatedRepairTickets.map(ticket => {
            const isNewExchange = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Mới';
            const isOldExchange = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Cũ';
            const isRepair = ticket.actionDirection === 'Sửa chữa';

            return (
              <div className="mobile-card" key={ticket.id || ticket.ticketCode}>
                <div className="mobile-card-header">
                  <div>
                    <span className="mobile-card-title" style={{ color: 'var(--accent-cyan)' }}>{ticket.ticketCode}</span>
                    <div className="mobile-card-subtitle">{ticket.nppName} ({ticket.date})</div>
                  </div>
                  <div>
                    {isNewExchange && <span className="badge badge-success" style={{ fontSize: '0.65rem' }}>✨ Đổi mới</span>}
                    {isOldExchange && <span className="badge badge-purple" style={{ fontSize: '0.65rem' }}>🔁 Đổi cũ</span>}
                    {isRepair && <span className="badge badge-info" style={{ fontSize: '0.65rem' }}>🛠️ Sửa chữa</span>}
                  </div>
                </div>
                <div className="mobile-card-body">
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Thiết Bị:</span>
                    <span className="mobile-card-value font-mono">{ticket.productCategory} ({ticket.machineModel || 'N/A'})</span>
                  </div>
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">Hiện Tượng:</span>
                    <span className="mobile-card-value">{ticket.errorDescription}</span>
                  </div>
                  {ticket.notes && (
                    <div className="mobile-card-row">
                      <span className="mobile-card-label">Linh kiện thay:</span>
                      <span className="mobile-card-value" style={{ color: 'var(--accent-amber)' }}>{ticket.notes}</span>
                    </div>
                  )}
                  <div className="mobile-card-row">
                    <span className="mobile-card-label">KTV:</span>
                    <span className="mobile-card-value">{ticket.technician} • {ticket.processingStatus}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Pagination Bar for Repair Table */}
        <div className="pagination-bar" style={{ marginTop: '16px' }}>
          <div className="pagination-info">
            Hiển thị <strong>{filteredRepairTickets.length === 0 ? 0 : (repairPage - 1) * repairPageSize + 1}–{Math.min(repairPage * repairPageSize, filteredRepairTickets.length)}</strong> trong <strong>{filteredRepairTickets.length}</strong> phiếu
            <select 
              className="form-select" 
              value={repairPageSize} 
              onChange={e => { setRepairPageSize(Number(e.target.value)); setRepairPage(1); }}
              style={{ marginLeft: '12px', padding: '2px 8px', fontSize: '0.8rem', width: 'auto', display: 'inline-block' }}
            >
              <option value={10}>10 phiếu/trang</option>
              <option value={20}>20 phiếu/trang</option>
              <option value={50}>50 phiếu/trang</option>
            </select>
          </div>

          <div className="pagination-controls">
            <button 
              className="pagination-btn" 
              disabled={repairPage <= 1}
              onClick={() => setRepairPage(Math.max(repairPage - 1, 1))}
            >
              ‹ Trước
            </button>

            <span style={{ fontSize: '0.8rem', fontWeight: '700', color: 'var(--accent-cyan)', padding: '0 8px' }}>
              Trang {repairPage} / {totalRepairPages}
            </span>

            <button 
              className="pagination-btn" 
              disabled={repairPage >= totalRepairPages}
              onClick={() => setRepairPage(Math.min(repairPage + 1, totalRepairPages))}
            >
              Sau ›
            </button>
          </div>
        </div>

      </div>}
      </details>}

      <WithdrawalHistory history={withdrawalHistory} brand={brand} region={workspaceRegion} period={period} initiallyOpen={false} />

      {/* DETAIL MODAL: NPP REPAIR & REPLACEMENT HISTORY */}
      {appSettings.showReport && validDates && <details id="dashboard-report" className="dashboard-chart-group" onToggle={event => {
        if (event.currentTarget.open) setReportOpened(true);
      }}>
        <summary><FileText size={18} aria-hidden="true" /> Xuất báo cáo A4</summary>
        {!detailsReady && <DataLoadingState label="Đang tải dữ liệu báo cáo…" />}
        {detailsReady && reportOpened && <Suspense fallback={<DataLoadingState label="Đang tải báo cáo…" />}>
          <DashboardReport key={from+to} brand={brand}
            machines={scopedFleet.installed} npps={matchingPoints} filterPoints={filterPoints}
            devices={{ computer: allComputers, dispenser: allDispensers, mixer: allMixers, printer: allPrinters }}
            events={replacementEvents} fetchTicketDetails={fetchTicketDetails} tickets={allRepairTickets}
            region={workspaceRegion} today={today} initialPeriod={from && to && validDates ? {start:from,end:to} : null}
            onClose={event => {
              const report = event.currentTarget.closest('details.dashboard-chart-group');
              report.open = false;
              report.querySelector('summary')?.focus();
            }} />
        </Suspense>}
      </details>}
      {selectedNppHistory && (
        <SafePortal>
          <div className="modal-overlay" onClick={() => setSelectedNppHistory(null)}>
            <div 
              className="modal-content" 
              style={{ maxWidth: '850px', width: '95%', maxHeight: '90vh', overflowY: 'auto' }}
              onClick={e => e.stopPropagation()}
            >
              {/* Modal Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingBottom: '16px', borderBottom: '1px solid var(--border-color)' }}>
                <div>
                  <h3 style={{ fontSize: '1.25rem', fontWeight: '800', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Wrench size={20} color="var(--accent-cyan)" />
                    <span>Lịch Sử Sửa Chữa & Đổi Trả Thiết Bị</span>
                  </h3>
                  <div style={{ fontSize: '0.85rem', color: 'var(--accent-cyan)', fontWeight: '600', marginTop: '2px' }}>
                    {selectedNppHistory.nppName || 'Chưa ghi nhận điểm lắp'} • Bộ máy: {displayEquipmentCode(selectedNppHistory)} ({selectedNppHistory.region})
                  </div>
                </div>
                <button 
                  className="btn btn-secondary btn-sm" 
                  onClick={() => setSelectedNppHistory(null)}
                  style={{ padding: '6px' }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Summary Metrics */}
              <div style={{ 
                display: 'grid', 
                gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', 
                gap: '12px', 
                margin: '20px 0',
                padding: '16px',
                background: 'var(--bg-tertiary)',
                borderRadius: '12px',
                border: '1px solid var(--border-color)'
              }}>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Tổng Lượt Can Thiệp</div>
                  <div style={{ fontSize: '1.5rem', fontWeight: '800', color: 'var(--text-main)' }}>
                    {selectedNppHistory.stats?.total || 0} <span style={{ fontSize: '0.8rem', fontWeight: 'normal' }}>lần</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-amber)' }}>Đổi Máy Mới 100%</div>
                  <div style={{ fontSize: '1.5rem', fontWeight: '800', color: 'var(--accent-amber)' }}>
                    {selectedNppHistory.stats?.exchangeNew || 0} <span style={{ fontSize: '0.8rem', fontWeight: 'normal' }}>máy</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-purple)' }}>Đổi Máy Cũ</div>
                  <div style={{ fontSize: '1.5rem', fontWeight: '800', color: 'var(--accent-purple)' }}>
                    {selectedNppHistory.stats?.exchangeOld || 0} <span style={{ fontSize: '0.8rem', fontWeight: 'normal' }}>máy</span>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '0.75rem', color: 'var(--accent-blue)' }}>Sửa & Thay Linh Kiện</div>
                  <div style={{ fontSize: '1.5rem', fontWeight: '800', color: 'var(--accent-blue)' }}>
                    {selectedNppHistory.stats?.repairs || 0} <span style={{ fontSize: '0.8rem', fontWeight: 'normal' }}>lượt</span>
                  </div>
                </div>
              </div>

              {/* Ticket Timeline List */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <h4 style={{ fontSize: '0.95rem', fontWeight: '700', color: 'var(--text-main)' }}>
                  Chi Tiết Từng Lần Xử Lý (Thứ tự mới nhất đến cũ nhất):
                </h4>

                {(!selectedNppHistory.tickets || selectedNppHistory.tickets.length === 0) ? (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>
                    Nhà phân phối này chưa có sự cố sửa chữa hay đổi trả thiết bị nào.
                  </div>
                ) : (
                  selectedNppHistory.tickets.map((ticket, idx) => {
                    const isNew = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Mới';
                    const isOld = ticket.actionDirection === 'Xuất đổi' && ticket.replacementCondition === 'Cũ';

                    return (
                      <div 
                        key={ticket.id || idx}
                        style={{
                          padding: '16px',
                          background: 'rgba(255,255,255,0.03)',
                          border: '1px solid var(--border-color)',
                          borderRadius: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontWeight: '800', color: 'var(--accent-cyan)' }}>{ticket.ticketCode}</span>
                            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Ngày: {ticket.date}</span>
                          </div>
                          <div>
                            {isNew && <span className="badge badge-success">✨ Xuất Đổi Máy Mới 100%</span>}
                            {isOld && <span className="badge badge-purple">🔁 Xuất Đổi Máy Cũ</span>}
                            {!isNew && !isOld && <span className="badge badge-info">🛠️ Sửa Chữa & Thay Linh Kiện</span>}
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '0.85rem' }}>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>Thiết Bị: </span>
                            <strong>{ticket.productCategory}</strong> - {ticket.machineModel} ({ticket.serialNumber || '—'})
                          </div>
                          <div>
                            <span style={{ color: 'var(--text-muted)' }}>KTV Thực Hiện: </span>
                            <strong>{ticket.technician}</strong>
                          </div>
                        </div>

                        <div style={{ fontSize: '0.85rem', marginTop: '4px' }}>
                          <span style={{ color: 'var(--text-muted)' }}>Hiện tượng lỗi: </span>
                          <span>{ticket.errorDescription}</span>
                        </div>

                        {ticket.errorCategory && (
                          <div style={{ fontSize: '0.8rem', color: 'var(--accent-cyan)' }}>
                            🏷️ Nhóm lỗi: <strong>{ticket.errorCategory}</strong>
                          </div>
                        )}

                        {ticket.notes && (
                          <div style={{ 
                            padding: '8px 12px', 
                            background: 'rgba(245, 158, 11, 0.08)', 
                            borderLeft: '3px solid var(--accent-amber)', 
                            borderRadius: '4px',
                            fontSize: '0.825rem',
                            color: 'var(--text-main)'
                          }}>
                            <strong>Linh kiện thay thế / Nội dung xử lý:</strong> {ticket.notes}
                          </div>
                        )}

                        <div style={{ display: 'flex', gap: '8px', fontSize: '0.75rem', marginTop: '4px' }}>
                          <span className="badge badge-neutral">Trạng thái: {ticket.processingStatus}</span>
                          <span className="badge badge-neutral">Bàn giao: {repairReturnLabel(ticket)}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Modal Footer */}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--border-color)' }}>
                <button className="btn btn-secondary" onClick={() => setSelectedNppHistory(null)}>
                  Đóng
                </button>
              </div>

            </div>
          </div>
        </SafePortal>
      )}

    </div>
  );
}


function DashboardPoint({ set, pointsById }) {
 const point = pointsById.get(set.nppId);
 const parent = point?.parentNppId ? pointsById.get(point.parentNppId) : null;
 return <span className="dashboard-point"><span><span className={`badge ${point?.pointType === 'C2' ? 'badge-info' : 'badge-neutral'}`}>{point?.pointType || 'NPP'}</span> {point?.name || set.nppName || 'Chưa ghi nhận điểm lắp'}</span>{point?.pointType === 'C2' && <small>Thuộc {parent?.name || 'NPP chủ quản chưa xác nhận'}</small>}</span>;
}
