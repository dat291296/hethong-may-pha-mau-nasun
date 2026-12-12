import { useMemo, useState } from 'react';
import { CalendarClock, AlarmClock, ClipboardList, Wrench } from 'lucide-react';
import { maintenanceBuckets, missingOverviewFields, stockOverview, positionLabels } from '../lib/overview.js';
import { annualMaintenancePlan } from '../../maintenance/lib/annualMaintenance.js';
import { repairNeedsAction } from '../../fieldwork/lib/teamWorkspace.js';
import { isUnknownSerial } from '../../equipment/lib/deviceSerial.js';
import { displayEquipmentCode } from '../../equipment/lib/equipmentCodes.js';
import { colorantDevice, supportsColorantSlots, hasColorantLayout } from '../../equipment/lib/colorantSlots.js';
import { formatDateVN } from '../../../shared/utils/dateUtils.js';

const categories = { dispensers:'Máy chiết', mixers:'Máy lắc', computers:'Máy tính', printers:'Máy in' };

export function InventoryOverview({ data, navigate }) {
  const stock = useMemo(() => stockOverview(data), [data]);
  const unknown = stock.flatMap(row=>row.groups.UNKNOWN);
  const noSerial = stock.flatMap(row=>Object.values(row.groups).flat()).filter(item=>isUnknownSerial(item.serial));
  const [cell,setCell] = useState(null);
  const items = cell && stock.find(row => row.category === cell.category).groups[cell.key];
  return <>
    <p className="resource-muted">Thiết bị đang quản lý theo hãng và miền. Không gồm máy đã bán. Chọn số lượng để xem danh sách.</p>
    {(unknown.length>0 || noSerial.length>0) && <details className="stock-notice">
      <summary>{unknown.length} thiết bị chưa rõ vị trí · {noSerial.length} thiết bị thiếu seri</summary>
      <div className="overview-list">{stock.map(({category,groups})=>
        Object.entries(groups).map(([position,devices])=>devices.filter(item=>position==='UNKNOWN'||isUnknownSerial(item.serial)).map(item=>
          <div key={category+item.id}>{categories[category]} · {displayEquipmentCode(item)} · {positionLabels[position]} · {isUnknownSerial(item.serial)?'Thiếu seri':item.serial}</div>)))}</div>
    </details>}
    <div className="stock-scroll"><table className="stock-matrix">
      <thead><tr><th>Thiết bị</th>{Object.entries(positionLabels).map(([key,label]) => <th key={key}>{label}</th>)}</tr></thead>
      <tbody>{stock.map(({category,groups}) => <tr key={category}><th scope="row">{categories[category]}</th>
        {Object.entries(groups).map(([key,rows]) => <td key={key} data-label={positionLabels[key]}>
          <button disabled={!rows.length} aria-pressed={cell?.key===key && cell.category===category}
            aria-label={categories[category]+' · '+positionLabels[key]+' · '+rows.length}
            onClick={()=>setCell(cell?.key===key && cell.category===category ? null : {category,key})}>{rows.length}</button>
        </td>)}
      </tr>)}</tbody>
    </table></div>
    {items && <div className="overview-list"><strong>{categories[cell.category]} · {positionLabels[cell.key]} ({items.length})</strong>
      {items.map(item=><div key={item.id}>{displayEquipmentCode(item)} · {item.model || item.type} · {isUnknownSerial(item.serial)?'Chưa có seri':item.serial}</div>)}</div>}
    <button className="btn btn-secondary" onClick={()=>navigate('assets')}>Mở kho thiết bị</button>
  </>;
}

export function OverviewWork({ machines, tickets, health, today, onMachine, navigate, slots, loadSlots, loadError, region }) {
  const [selected,setSelected] = useState('');
  const [quality,setQuality] = useState(false);
  const year = Number(today.slice(0,4));
  const plan = useMemo(()=>annualMaintenancePlan(machines,year),[machines,year]);
  const {late,soon} = useMemo(()=>maintenanceBuckets(machines,today),[machines,today]);
  const pending = useMemo(()=>tickets.filter(repairNeedsAction),[tickets]);
  const missing = useMemo(()=>machines.flatMap(machine=>{
    const fields = missingOverviewFields(machine);
    return fields.length ? [{machine,fields}] : [];
  }),[machines]);
  const layout = useMemo(()=>quality && slots ? machines.filter(machine=>{
    const device = colorantDevice(machine,slots);
    return device && supportsColorantSlots(device.model) && !hasColorantLayout(device.colorantSlots);
  }) : [],[machines,quality,slots]);
  const groups = [
    ['late','Quá hạn bảo trì',late,AlarmClock],
    ['soon','Hạn trong 30 ngày',soon,CalendarClock],
    ['pending','Chờ xử lý / trả máy',pending,Wrench],
    ['missing','Thiếu thông tin',missing,ClipboardList],
  ];
  const current = groups.find(([key])=>key===selected);
  function machineRow(machine, note) {
    return <button key={machine.id || machine.setCode} onClick={()=>onMachine?.(machine)}>
      <strong>{displayEquipmentCode(machine)} · {machine.nppName}</strong><span>{note}</span>
    </button>;
  }
  function ticketRow(ticket) {
    return <button key={ticket.id || ticket.ticketCode} onClick={()=>navigate('repairs',ticket.ticketCode)}>
      <strong>{ticket.ticketCode} · {ticket.nppName}</strong><span>{ticket.productCategory} · {ticket.processingStatus==='Đã xử lý' && repairNeedsAction(ticket)?'Chờ trả máy':ticket.processingStatus}</span>
    </button>;
  }
  return <section className="work-overview">
    <h2>Việc cần xử lý</h2>
    <p className="resource-muted">Theo điểm lắp và miền hiện tại · Không giới hạn ngày lắp hoặc ngày nhận phiếu</p>
    <div className="work-tiles">{groups.map(([key,label,rows,Icon])=>
      <button key={key} aria-expanded={selected===key} onClick={()=>setSelected(selected===key?'':key)}>
        <Icon size={19} aria-hidden="true"/><strong>{rows.length}</strong><span>{label}</span>
      </button>)}</div>
    {current && <div className="overview-list" key={selected}>
      <strong>{current[1]} · {current[2].length}</strong>
      {!current[2].length && <p>Không có công việc trong nhóm này.</p>}
      {current[2].map(row=>selected==='pending'?ticketRow(row):selected==='missing'?machineRow(row.machine,row.fields.join(' · ')):machineRow(row,formatDateVN(row.nextMaintenanceDue)))}
      {['late','soon'].includes(selected) && <button onClick={()=>navigate('maintenance','',selected==='late'?'OVERDUE':'DUE_SOON')}>Mở lịch bảo trì →</button>}
    </div>}
    <details className="dashboard-chart-group" onToggle={e=>{
      setQuality(e.currentTarget.open);
      if(e.currentTarget.open && !slots) loadSlots?.();
    }}>
      <summary>Kiểm tra dữ liệu · {missing.length} bộ thiếu thông tin · {health.unlinked.length} phiếu cần đối chiếu trong kỳ</summary>
      <div className="overview-list">
        {missing.map(({machine,fields})=>machineRow(machine,fields.join(' · ')))}
        <strong>Sơ đồ ống màu · Máy có hỗ trợ và xác định được thiết bị</strong>
        {slots ? <p>{layout.length} bộ thiếu sơ đồ</p> : loadError ? <button onClick={()=>loadSlots?.()}>Không tải được sơ đồ · Thử lại</button> : <p role="status">Đang tải chi tiết…</p>}
        {layout.map(machine=>machineRow(machine,'Thiếu sơ đồ ống màu'))}
        <strong>Phiếu chưa khớp thiết bị trong kỳ ({health.unlinked.length})</strong>
        {health.unlinked.map(ticketRow)}
      </div>
    </details>
    <details className="dashboard-chart-group">
      <summary>Tiến độ bảo trì năm {year}</summary>
      <div className="overview-list">{plan.filter(g=>region==='ALL'||g.region===region).map(g=>
        <div key={g.region}><strong>{g.region}</strong> · {g.maintained.length}/{g.total} bộ {g.total ? ' · '+g.progress+'%' : ''}
          <progress max="100" value={g.progress} aria-label={g.region}/></div>)}
        {region==='UNASSIGNED' && <p>Chưa xác định miền để tính tiến độ.</p>}
      </div>
    </details>
  </section>;
}
