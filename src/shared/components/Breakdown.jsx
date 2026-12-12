export default function Breakdown({ rows }) {
  const total = rows.reduce((sum,row)=>sum+row.value,0);
  if (!total) return <p className="resource-muted">Chưa có dữ liệu.</p>;
  let offset = 0;
  const stops = rows.map(row=>{
    const start = offset;
    offset += row.value / total * 100;
    return row.color+' '+start+'% '+offset+'%';
  });
  return <div className="breakdown">
    <div aria-hidden="true" style={{ background:'conic-gradient('+stops.join(',')+')' }}><strong>{total}</strong></div>
    <ul>{rows.map(row=><li key={row.name}><i style={{background:row.color}}/>{row.name}
      <strong>{row.value} · {Math.round(row.value/total*100)}%</strong></li>)}</ul>
  </div>;
}
