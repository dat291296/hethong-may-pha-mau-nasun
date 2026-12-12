export default function CountBars({ rows, onPick }) {
  const max = Math.max(1, ...rows.map(row => row.count));
  return <ul className="count-bars">{rows.map(row => <li key={row.id || row.name}>
    {onPick && row.count ? <button type="button" onClick={() => onPick(row)}>{row.name}</button> : <span>{row.name}</span>}
    <strong>{row.count}</strong>
    <div className="fleet-track" aria-hidden="true"><i style={{width: row.count / max * 100 + '%', background: row.color}} /></div>
  </li>)}</ul>;
}
