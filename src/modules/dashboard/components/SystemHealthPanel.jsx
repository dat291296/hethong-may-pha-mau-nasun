import React,{useMemo,useState} from 'react';
import CountBars from '../../../shared/components/CountBars.jsx';
import {monthlyTrend} from '../lib/overview.js';
import {buildSystemHealth,displayRate,repairCategory} from '../lib/systemHealth.js';
import SafePortal from '../../../shared/components/SafePortal.jsx';
import {useModalScrollLock} from '../../../shared/hooks/useModalScrollLock.js';
import './stableDevices.css';
import './systemHealthPanel.css';
function Chart({rows,title,onPick,stacked=true,limit=8}){
 return <article className="health-chart"><h4>{title}</h4>{rows.length?<><CountBars rows={rows.slice(0,limit).map(row => ({...row,count:row.total}))} onPick={stacked ? onPick : undefined} />{stacked&&<details><summary>Xem phiếu</summary><div className="health-chart-links">{rows.slice(0,limit).map(row=><button className="btn btn-secondary btn-sm" key={row.id} onClick={()=>onPick(row)}>{row.name} ({row.total})</button>)}</div></details>}</>:<p className="resource-muted">Chưa có phiếu phù hợp trong kỳ.</p>}</article>;
}
const stateColors = ['#6ee7b7', '#fcd34d', '#67e8f9', '#c4b5fd'];
function StateChart({ rows }) {
 const total = rows.reduce((sum, row) => sum + row.total, 0);
 let start = 0;
 const stops = rows.map((row, index) => {
  const end = start + (total ? row.total / total * 100 : 0);
  const stop = `${stateColors[index % stateColors.length]} ${start}% ${end}%`;
  start = end;
  return stop;
 });
 return <article className="health-chart"><h4>Tình trạng bộ máy hiện tại</h4><p className="resource-muted">Theo hồ sơ hiện tại · Không đổi theo kỳ phiếu</p>
  <div className="health-state-layout"><div className="health-state-donut" aria-hidden="true" style={{ background: total ? `conic-gradient(${stops.join(',')})` : 'var(--border-color)' }}><div><strong>{total}</strong><span>bộ máy</span></div></div>
   <ul className="health-state-legend" aria-label={`Tổng ${total} bộ máy`}>{rows.map((row,index)=><li key={row.name}><span><i style={{background:stateColors[index % stateColors.length]}}/>{row.name}</span><strong>{row.total}</strong></li>)}</ul>
  </div>
 </article>;
}
function RankingChart({ title, rows, onPick }) {
 const peak = Math.max(1,...rows.map(row=>row.total));
 return <article className="health-chart"><h4>{title}</h4><p className="resource-muted">Bấm để xem các phiếu liên quan</p><div className="health-ranking">{rows.length ? rows.slice(0,8).map(row=><button type="button" key={row.id} onClick={()=>onPick(row)}><span>{row.name}</span><strong>{row.total} phiếu</strong><span className="health-bar-track" aria-hidden="true"><i style={{width:`${row.repairs/peak*100}%`}}/><i className="exchange" style={{width:`${row.exchanges/peak*100}%`}}/></span></button>):<p className="resource-muted">Chưa có phiếu phù hợp trong kỳ.</p>}</div></article>;
}
const percentage=value=>value==null?'Chưa đủ dữ liệu':value.toLocaleString('vi-VN',{maximumFractionDigits:1})+'%';
export default function SystemHealthPanel({machines,devices,tickets,events,npps,historyError,onNavigate,today,ticketDates,setTicketDates}){
 const {from,to}=ticketDates;
 const setFrom=value=>setTicketDates(prev=>({...prev,from:value}));
 const setTo=value=>setTicketDates(prev=>({...prev,to:value}));
 const [category,setCategory]=useState('ALL');const [nppId,setNppId]=useState('ALL');const [selection,setSelection]=useState(null);const [page,setPage]=useState(1);
 useModalScrollLock(Boolean(selection));
 const invalid=Boolean(from&&to&&from>to);
 const health=useMemo(()=>buildSystemHealth({machines,devices,tickets,events,npps,from,to,category,nppId}),[machines,devices,tickets,events,npps,from,to,category,nppId]);
 const pick=row=>{const record=row?.payload||row;if(record?.tickets){setPage(1);setSelection(record);}};
 const selectionPages=Math.max(1,Math.ceil((selection?.tickets.length||0)/25));
 return <section className="glass-panel system-health-panel" aria-label="Sức khỏe hệ thống máy pha màu">
  <div className="health-heading"><h3>Sức khỏe bộ máy pha màu</h3><p className="resource-muted">Tình trạng hiện tại, tỷ lệ lỗi và xu hướng sửa chữa.</p></div>
  <div className="health-design-filters"><label>Kỳ thống kê<select className="form-select" value={from && from.slice(5)==='01-01' && to===from.slice(0,4)+'-12-31' ? from.slice(0,4) : from||to ? 'CUSTOM' : ''} onChange={event=>{const year=event.target.value;setFrom(year?year+'-01-01':'');setTo(year?year+'-12-31':'');}}><option value="">Tất cả các năm</option>{[...new Set(tickets.map(ticket=>String(ticket.date||'').slice(0,4)).filter(year=>/^\d{4}$/.test(year)))].sort().reverse().map(year=><option key={year}>{year}</option>)}<option value="CUSTOM" disabled>Khoảng ngày tùy chọn</option></select></label><label>Loại thiết bị<select className="form-select" value={category} onChange={event=>setCategory(event.target.value)}><option value="ALL">Tất cả loại thiết bị</option>{[['computer','Máy tính'],['dispenser','Máy chiết'],['mixer','Máy lắc'],['printer','Máy in']].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label></div>
  <details className="health-filter-more"><summary>Lọc ngày và điểm lắp</summary>  <div className="health-filters"><label>Từ ngày<input type="date" className="form-input" value={from} onChange={event=>setFrom(event.target.value)}/></label><label>Đến ngày<input type="date" className="form-input" value={to} onChange={event=>setTo(event.target.value)}/></label><label>Loại thiết bị<select className="form-select" value={category} onChange={event=>setCategory(event.target.value)}><option value="ALL">Tất cả</option>{[['computer','Máy tính'],['dispenser','Máy chiết'],['mixer','Máy lắc'],['printer','Máy in']].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label>Điểm lắp NPP / C2<select className="form-select" value={nppId} onChange={event=>setNppId(event.target.value)}><option value="ALL">Tất cả điểm lắp</option>{npps.map(npp=><option value={npp.id} key={npp.id}>{npp.name}</option>)}</select></label></div></details>
  {invalid?<p className="resource-error" role="alert">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</p>:<>
   {historyError&&<p className="resource-error" role="alert">{historyError}</p>}
   {(health.unlinked.length>0 || health.unknownDates>0) && <p className="missing-data-notice">Chưa đủ dữ liệu để kết luận tỷ lệ lỗi khi còn phiếu thiếu ngày hoặc chưa đối chiếu được thiết bị.</p>}
   <div className="health-metrics"><article><span>Phiếu trong kỳ</span><strong>{health.total}</strong><small>Sửa chữa và đổi trả</small></article><article><span>Tỷ lệ thiết bị có lỗi</span><strong>{percentage(displayRate(health.currentFailureRate,health))}</strong><small>{health.faultyTotal} / {health.operatingTotal} thiết bị đủ liên kết</small></article><article><span>Tái lỗi · 30 / 90 ngày</span><strong>{health.repeat30} / {health.repeat90}</strong><small>Phiếu lặp lại sau xử lý</small></article><article><span>Phiếu cần đối chiếu</span><strong>{health.unlinked.length}</strong><button className="btn btn-secondary btn-sm" onClick={()=>pick({name:'Phiếu cần đối chiếu thiết bị',tickets:health.unlinked})}>Xem phiếu</button></article></div>
   <div className="health-chart-grid"><StateChart rows={health.states}/>
   <section className="health-chart" aria-label="Tỷ lệ lỗi thiết bị đã lắp đủ liên kết"><h4>Tỷ lệ lỗi theo thiết bị</h4><p className="resource-muted">Thiết bị có phiếu trong kỳ / thiết bị đã lắp đủ liên kết</p><div className="health-rate-grid">{health.operatingStats.map(row=><button className="health-rate-card" key={row.id} onClick={()=>pick(row)}><span>{row.name}</span><strong>{percentage(displayRate(row.rate,health,row.id))}</strong><span className="health-bar-track" aria-hidden="true"><i style={{width:`${displayRate(row.rate,health,row.id) ?? 0}%`}}/></span></button>)}</div></section>
   <Chart title="Xu hướng 12 tháng đến cuối kỳ · Không giới hạn ngày bắt đầu" rows={monthlyTrend(tickets.filter(ticket=>(nppId==='ALL'||ticket.nppId===nppId)&&(category==='ALL'||repairCategory(ticket.productCategory)===category)),to||today)} onPick={pick} limit={12}/>
   <Chart title="Xu hướng phiếu theo năm" rows={health.trend.slice(-10)} onPick={pick} limit={10}/>
   <RankingChart title="Top 5 model theo số phiếu" rows={health.models.filter(row=>!row.name.endsWith('Chưa rõ model')).slice(0,5)} onPick={pick}/>
   <RankingChart title="Top 5 NPP theo số phiếu" rows={health.distributors.filter(row=>npps.some(point=>point.id===row.id && (point.pointType||'NPP')==='NPP')).slice(0,5)} onPick={pick}/></div>
   {health.unknownDates>0&&<p className="resource-muted">Có {health.unknownDates} phiếu thiếu hoặc sai ngày, chưa đưa vào biểu đồ thời gian.</p>}
   <details className="health-secondary"><summary>Cách tính và liên kết cần đối chiếu</summary><details className="health-method"><summary>Cách tính</summary><p className="resource-muted">Số liệu theo hồ sơ. Tỷ lệ chỉ gồm phiếu đã định danh thiết bị. Mỗi thiết bị có lỗi trong kỳ chỉ tính một lần trong tỷ lệ %. Số phiếu thể hiện số lần xử lý, có thể nhiều lần trên cùng máy. Chỉ tính thiết bị có liên kết đúng, thuộc bộ máy Đã lắp đặt tại NPP; loại kho, thu hồi và bộ máy bảo trì khỏi mẫu số. Đây là đối chiếu với đội máy hiện tại, không phải tỷ lệ vận hành lịch sử.</p><p className="resource-muted">Tỷ trọng phiếu tính trên tổng số phiếu trong kỳ.</p></details><div className="health-rate-details">{health.operatingStats.map(row=><p key={row.id}>{row.name}: {row.faulty} / {row.operating} thiết bị có lỗi · {row.incidents} phiếu · {row.excluded} liên kết cần kiểm tra</p>)}</div>{health.operatingStats.filter(row => row.excluded > 0).map(row => (
     <details className="health-method" key={row.id}>
       <summary>{row.name} · {row.excluded} bộ chưa được tính</summary>
       <ul>{row.excludedSets.map(item => <li key={item.setCode}>
         {item.setCode}{item.deviceId && ' · ' + item.deviceId} — {item.reason}
       </li>)}</ul>
     </details>
   ))}</details>
   <details className="health-secondary"><summary>Phân tích theo điểm lắp và thiết bị</summary><div className="health-chart-grid"><RankingChart title="Điểm lắp có nhiều phiếu" rows={health.distributors} onPick={pick}/><RankingChart title="Thiết bị có nhiều phiếu" rows={health.equipment} onPick={pick}/><article className="health-chart"><h4>Tỷ trọng phiếu</h4>{health.categories.map(row=><button className="health-category-row" key={row.id} onClick={()=>pick(row)}><span>{row.name}</span><strong>{row.total} phiếu · {row.share.toFixed(1)}%</strong></button>)}</article></div></details>
   <details className="health-secondary"><summary>Thiết bị hoạt động ổn định</summary><StableDevices rows={health.stableDevices} nppId={nppId} /></details>

  </>}
  {selection&&<SafePortal><div className="modal-overlay"><div className="modal-content" role="dialog" aria-modal="true" aria-label={selection.name}><div className="modal-header"><h3>{selection.name}</h3><button className="btn btn-secondary" onClick={()=>setSelection(null)}>Đóng</button></div><div className="modal-body">{selection.tickets.length?selection.tickets.slice((page-1)*25,page*25).map(ticket=><article className="health-ticket" key={ticket.id}><strong>{ticket.ticketCode} · {ticket.nppName||'Chưa rõ NPP'}</strong><p>{ticket.date} · {ticket.machineModel} · {ticket.serialNumber||'Chưa có seri'}</p><p>{ticket.errorDescription}</p><div className="repair-inline-photos">{(Array.isArray(ticket.photos)?ticket.photos:[]).slice(0,3).map((url,index)=><img loading="lazy" src={url} alt={`Ảnh lỗi ${index+1}`} key={index}/>)}</div><button className="btn btn-secondary" onClick={()=>onNavigate?.('repairs',ticket.ticketCode)}>Mở phiếu và ảnh lỗi</button></article>):<p>Không có phiếu.</p>}</div>{selectionPages>1&&<div className="modal-footer"><button className="btn btn-secondary" disabled={page<=1} onClick={()=>setPage(page-1)}>Trước</button><span>Trang {page}/{selectionPages} · {selection.tickets.length} phiếu</span><button className="btn btn-secondary" disabled={page>=selectionPages} onClick={()=>setPage(page+1)}>Sau</button></div>}</div></div></SafePortal>}
 </section>;
}

const stableGroups = [
  ['computer', 'Máy tính'],
  ['dispenser', 'Máy chiết'],
  ['mixer', 'Máy lắc'],
  ['printer', 'Máy in'],
];

function StableDevices({ rows, nppId }) {
  const [kind, setKind] = useState('ALL');
  const [limit, setLimit] = useState(12);
  const filteredRows = useMemo(() => nppId === 'ALL' ? rows : rows.filter(row => row.nppId === nppId), [rows, nppId]);
  const groups = useMemo(() => stableGroups.map(([id, label]) => ({
    id, label, devices: filteredRows.filter(row => row.kind === id),
  })), [filteredRows]);
  const visible = kind === 'ALL' ? filteredRows : groups.find(group => group.id === kind)?.devices ?? [];
  const labels = Object.fromEntries(stableGroups);
  return (
    <section className="stable-devices" aria-label="Thiết bị hoạt động ổn định theo NPP">
      <h4>Thiết bị NPP đang hoạt động ổn định</h4>
      <p className="resource-muted">Số năm trọn vẹn gần nhất không ghi nhận phiếu sự cố. Thiết bị chưa có lịch sử phiếu chỉ được tính từ năm hiện tại.</p>
      <div className="stable-devices-filters" role="group" aria-label="Lọc theo loại thiết bị">
        {[{ id: 'ALL', label: 'Tất cả', devices: rows }, ...groups].map(group => (
          <button key={group.id} type="button" aria-pressed={kind === group.id}
            onClick={() => { setKind(group.id); setLimit(12); }}>
            <span>{group.label}</span><strong>{group.devices.length}</strong>
          </button>
        ))}
      </div>
      {visible.length ? (
        <ul className="stable-devices-grid">
          {visible.slice(0, limit).map(row => (
            <li key={row.id}>
              <div className="stable-device-meta"><span>{labels[row.kind]}</span><strong>{row.years} năm</strong></div>
              <strong>{row.name}</strong>
              <div className="stable-device-npp"><span>NPP</span><strong>{row.nppName}</strong>{row.nppId&&<small>Mã: {row.nppId}</small>}</div>
            </li>
          ))}
        </ul>
      ) : <p className="resource-muted">Không có thiết bị phù hợp trong nhóm này.</p>}
      {visible.length > limit && (
        <button type="button" className="btn btn-secondary" onClick={() => setLimit(value => value + 12)}>
          Xem thêm · {visible.length - limit} thiết bị
        </button>
      )}
    </section>
  );
}
