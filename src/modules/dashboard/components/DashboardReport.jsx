import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { dashboardRecordDate, filterDashboardRecords } from '../lib/dashboardSummary.js';
import { summarizeInstalledFleet } from '../../equipment/lib/machineLifecycle.js';
import { countIncidentsByEquipment, displayRate, buildSystemHealth } from '../lib/systemHealth.js';
import './dashboardReport.css';
import { repairStringList } from '../../repairs/lib/repairList.js';
import { useState } from 'react';
import { exportExcel } from '../../../shared/utils/excelExport.js';
import { downloadReportPdf } from '../../../shared/utils/reportPdf.js';

const columns = [
  { key: 'ticketCode', label: 'Mã phiếu' },
  { key: 'date', label: 'Ngày tiếp nhận' },
  { key: 'nppName', label: 'Nhà phân phối' },
  { key: 'productCategory', label: 'Thiết bị' },
  { key: 'machineModel', label: 'Model' },
  { key: 'actionDirection', label: 'Xử lý' },
  { key: 'replacementCondition', label: 'Mới / cũ' },
];

export default function DashboardReport({ machines, npps, devices, events, fetchTicketDetails, tickets, region, today, brand = 'ALL', filterPoints, initialPeriod, onClose }) {
  const [from, setFrom] = useState(initialPeriod?.start || today.slice(0, 8) + '01');
  const [to, setTo] = useState(initialPeriod?.end || today);
  const [excelBusy, setExcelBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(['tickets', 'fleet', 'activity', 'equipment', 'regions', 'models', 'health']);
  const [pdfBusy, setPdfBusy] = useState(false);
  const brandKey = String(brand).toUpperCase();
  const brandName = brandKey === 'ALL' ? 'NASUN & NATOS' : brandKey;
  const logos = (brandKey === 'ALL' ? ['NASUN', 'NATOS'] : [brandKey]).map(name => ({
    name, src: name === 'NATOS' ? '/report/natos.webp' : '/report/nasun.png',
  }));
  const valid = Boolean(dashboardRecordDate(from) && dashboardRecordDate(to) && from <= to);
  const period = { active: true, valid, start: from, end: to };
  const scopedFleet = summarizeInstalledFleet(machines, npps);
  const pointIds = new Set(npps.map(point => point.id));
  const rows = filterDashboardRecords(filterPoints ? tickets.filter(ticket => pointIds.has(ticket.nppId)) : tickets, ['date'], period)
    .map(ticket => ({ ...ticket, date: dashboardRecordDate(ticket.date) }));
  const fleet = summarizeInstalledFleet(filterDashboardRecords(scopedFleet.installed,
    ['installDate', 'installedDate', 'install_date', 'installed_date'], period), npps);
  const maintenance = filterDashboardRecords(scopedFleet.installed, ['nextMaintenanceDue'], period);
  const counts = new Map();
  for (const row of rows) {
    const label = row.actionDirection === 'Xuất đổi'
      ? 'Đổi · ' + (row.replacementCondition || 'Chưa rõ')
      : row.actionDirection || 'Sửa chữa';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const activity = [...counts].map(([label, count]) => ({ label, count }));
  const equipment = countIncidentsByEquipment(rows);
  const formatDate = date => date ? date.split('-').reverse().join('/') : '—';
  const scope = !region || region === 'ALL' ? 'Toàn quốc' : region === 'UNASSIGNED' ? 'Chưa xác định miền' : region;

  async function saveExcel() {
    setExcelBusy(true);
    setError('');
    try {
      await exportExcel(rows, columns, brandName + '_' + from + '_' + to, 'Phiếu trong kỳ');
    } catch {
      setError('Không xuất được Excel. Hãy thử lại.');
    } finally {
      setExcelBusy(false);
    }
  }

  const metrics = [
    ['tickets', 'Phiếu trong kỳ', rows.length],
    ['fleet', 'Bộ đang lắp có ngày lắp trong kỳ', fleet.installed.length],
  ];
  const health = valid && selected.includes('health')
    ? buildSystemHealth({ machines: scopedFleet.installed, npps, devices, events, tickets: rows, from, to })
    : null;
  const distributorNames = new Map(npps.map(npp => [npp.id, npp.name]));
  const installed = fleet.installed;
  const allocations = installed.map(machine => [displayEquipmentCode(machine),
    distributorNames.get(machine.nppId) || machine.nppName || machine.nppId,
    machine.dispenserModel || '—', formatDate(dashboardRecordDate(machine.installDate || machine.installedDate || machine.install_date || machine.installed_date)), machine.region || '—']);
  const repairs = rows.map(ticket => [ticket.ticketCode || '—', formatDate(String(ticket.date).slice(0, 10)),
    ticket.nppName || '—', ticket.productCategory || '—', ticket.actionDirection || 'Sửa chữa',
    ticket.processingStatus || '—']);
  const tables = [
    ['allocated', 'Bộ đang lắp theo ngày lắp trong kỳ', ['Mã bộ', 'Điểm lắp', 'Model máy chiết', 'Ngày lắp', 'Khu vực'], allocations],
    ['repairs', 'Theo dõi xử lý sửa chữa', ['Mã phiếu', 'Ngày nhận', 'Nhà phân phối', 'Thiết bị', 'Xử lý', 'Trạng thái'], repairs],
    ['maintenance', 'Lịch bảo trì đến hạn trong kỳ', ['Mã bộ', 'Điểm lắp', 'Ngày đến hạn', 'Khu vực'],
      maintenance.map(machine => [displayEquipmentCode(machine), distributorNames.get(machine.nppId) || machine.nppName || '—',
        formatDate(dashboardRecordDate(machine.nextMaintenanceDue)), machine.region || '—'])],
  ];
  const groups = [
    ['Tổng quan', [...metrics, ['regions', 'Bộ máy theo khu vực'], ['models', 'Model máy chiết']]],
    ['Sức khỏe máy pha màu', [['health', 'Tỷ lệ hỏng hóc theo loại thiết bị']]],
    ['Bộ máy và bảo trì', [tables[0], tables[2]]],
    ['Theo dõi sửa chữa', [['activity', 'Xử lý trong kỳ'], ['equipment', 'Số sự cố theo loại thiết bị'], tables[1], ['photos', 'Ảnh từ phiếu trong kỳ']]],
  ];
  const charts = [
    ['activity', 'Xử lý trong kỳ', activity],
    ['equipment', 'Số sự cố theo loại thiết bị', equipment],
    ['regions', 'Bộ lắp trong kỳ theo khu vực', fleet.regionalCounts.map(row => ({ label: row.name, count: row.count }))],
    ['models', 'Model máy chiết lắp trong kỳ', fleet.modelChartData.map(row => ({ label: row.name, count: row.value }))],
  ];
  async function savePdf() {
    setPdfBusy(true);
    setError('');
    try {
      const photos = [];
      if (selected.includes('photos')) {
        for (const row of rows) {
          const detail = await fetchTicketDetails(row.id);
          for (const src of repairStringList(detail?.photos)) {
            photos.push({ src, label: [row.ticketCode, row.nppName].filter(Boolean).join(' · ') });
          }
        }
      }
      await downloadReportPdf(
        'Báo cáo ' + brandName + ' ' + from + ' đến ' + to,
        [brandName, scope, 'Ngày xuất ' + formatDate(today)],
        [['Phạm vi số liệu', 'Phiếu theo ngày tiếp nhận, bộ đang lắp theo ngày lắp, bảo trì theo ngày đến hạn. Tỷ lệ lỗi đối chiếu với thiết bị hiện có.']],
        charts.filter(([id]) => selected.includes(id)).map(([, label, data]) => [label, data]),
        { paperSize: 'A4', brandName, logos, health, period: formatDate(from) + ' – ' + formatDate(to),
          metrics: metrics.filter(([id]) => selected.includes(id)).map(([, label, count]) => [label, count]),
          photos: selected.includes('photos') ? photos : null,
          tables: [
            ...tables.filter(([id]) => selected.includes(id)).map(([, label, headers, data]) => [label, headers, data]),
          ] }
      );
    } catch {
      setError('Không tạo được PDF. Hãy thử lại; nếu có chọn ảnh, kiểm tra kết nối hoặc bỏ chọn ảnh.');
    } finally {
      setPdfBusy(false);
    }
  }

  return <section className="glass-panel system-health-panel dashboard-report" aria-label="Báo cáo Dashboard">
    <header className="report-heading"><div><span className="report-eyebrow">{brandName} / VẬN HÀNH KỸ THUẬT</span><h2>Báo cáo hệ thống máy pha màu</h2>
    <p>{scope} · Theo ngày tiếp nhận phiếu</p></div><span className="report-paper-badge">PDF · A4</span></header>
    <div className="health-filters report-filters">
      <label>Từ ngày<input className="form-input" type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
      <label>Đến ngày<input className="form-input" type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
      <div className="report-brand"><span>Hãng đang xem</span><strong>{brandName}</strong></div>
    </div>
    <p className="report-help">Chọn nội dung cần xuất. Bộ máy lọc theo ngày lắp, phiếu theo ngày tiếp nhận và lịch bảo trì theo ngày đến hạn.</p>
    {!valid && <p role="alert">Chọn khoảng ngày hợp lệ.</p>}
    <div className="report-options">
      {groups.map(([title, options]) => (
        <fieldset key={title} disabled={pdfBusy}>
          <legend>{title}</legend>
          {options.map(([id, label]) => (
            <label key={id}>
              <input type="checkbox" checked={selected.includes(id)} onChange={event => {
                const checked = event.target.checked;
                setSelected(previous => checked ? [...previous, id] : previous.filter(item => item !== id));
              }} /> {label}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
    {valid && <details className="report-preview" open>
      <summary>Xem trước nội dung A4</summary>
      <div className="report-preview-cover"><div className="report-preview-logos">{logos.map(logo => <img key={logo.name} src={logo.src} alt={logo.name} />)}</div>
        <strong>Báo cáo hệ thống máy pha màu</strong><span>{formatDate(from)} – {formatDate(to)} · {scope}</span>
      </div>
      <div className="report-metrics">{metrics.filter(([id]) => selected.includes(id)).map(([id, label, count]) => <div key={id} className="report-metric"><span>{label}</span><strong>{Number(count).toLocaleString('vi-VN')}</strong></div>)}</div>
      {charts.filter(([id]) => selected.includes(id)).map(([id, label, data]) => <section key={id} className="report-chart">
        <h3>{label}</h3>
        {data.length ? data.map(row => <div key={row.label} className="report-chart-row"><span>{row.label}</span><strong>{row.count}</strong>
          <meter aria-label={row.label} min={0} max={Math.max(1, ...data.map(item => item.count))} value={row.count} />
        </div>) : <p>Không có dữ liệu.</p>}
      </section>)}
      {health && <section className="report-chart"><h3>Tỷ lệ hỏng hóc theo loại thiết bị</h3><p>{health.faultyTotal}/{health.operatingTotal} thiết bị có lỗi trong kỳ</p>{health.operatingStats.map(row => <div key={row.id} className="report-chart-row"><span>{row.name} · {row.faulty}/{row.operating}</span><strong>{displayRate(row.rate,health,row.id) == null ? 'Chưa đủ dữ liệu' : row.rate.toFixed(1) + '%'}</strong><meter aria-label={'Tỷ lệ lỗi ' + row.name} min={0} max={100} value={displayRate(row.rate,health,row.id) ?? 0} /></div>)}<p className="report-help">Mẫu số là thiết bị trong các bộ đã lắp đủ điều kiện liên kết. Mỗi thiết bị có phiếu trong kỳ được tính một lần.</p></section>}
      {tables.filter(([id]) => selected.includes(id)).map(([id, label, headers, data]) => (
        <details key={id} className="report-table">
          <summary>{label} · {data.length}</summary>
          <div><table><thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead>
            <tbody>{data.slice(0, 10).map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column}>{value}</td>)}</tr>)}</tbody>
          </table></div>
          {data.length > 10 && <p>Xem trước 10 dòng. PDF xuất toàn bộ.</p>}
        </details>
      ))}
      {selected.includes('photos') && <p>Ảnh đính kèm sẽ được lấy từ chi tiết phiếu khi xuất PDF.</p>}
    </details>}
    <div className="workspace-actions">
      <button className="btn btn-primary" disabled={!valid || !selected.length || pdfBusy} onClick={savePdf}>{pdfBusy ? 'Đang tạo PDF…' : 'Tải PDF A4'}</button>
      <button className="btn btn-secondary" disabled={!valid || excelBusy} onClick={saveExcel}>{excelBusy ? 'Đang xuất…' : 'Tải Excel'}</button>
      <button className="btn btn-secondary" type="button" onClick={onClose}>Đóng</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
}
