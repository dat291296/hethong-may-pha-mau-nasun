import { ChevronRight } from 'lucide-react';

const colors = ['#0071e3', '#32baa2', '#8963df', '#ff9f0a', '#ef5570', '#54b5ee'];

export default function DashboardCharts({ regionChartData, modelChartData, onRegionChange }) {
  const total = modelChartData.reduce((sum, row) => sum + row.value, 0);
  const percent = value => total ? value / total * 100 : 0;
  let start = 0;
  const stops = modelChartData.map(({ value }, index) => {
    const end = start + percent(value);
    const stop = `${colors[index % colors.length]} ${start}% ${end}%`;
    start = end;
    return stop;
  });
  const regions = [...regionChartData];
  const unassigned = total - regions.reduce((sum, row) => sum + row.count, 0);
  if (unassigned > 0) regions.push({ name: 'Chưa xác định miền', count: unassigned });

  return <div className="dashboard-chart-grid">
    <article className="glass-panel">
      <h3>Theo miền</h3>
      <div className="fleet-regions">
        {regions.map(({ name, count }) => {
          const interactive = onRegionChange && regionChartData.length > 1 && name !== 'Chưa xác định miền';
          const Row = interactive ? 'button' : 'div';
          return <Row key={name} className="fleet-region"
            {...(interactive ? { type: 'button', onClick: () => onRegionChange(name), 'aria-label': `Lọc ${name}, ${count} bộ máy` } : {})}>
            <span>{name}</span><strong>{count} bộ</strong>
            {interactive && <ChevronRight size={16} aria-hidden="true" />}
            <span className="fleet-track" aria-hidden="true"><i style={{ width: percent(count) + '%' }} /></span>
          </Row>;
        })}
        {!regions.length && <p className="resource-muted">Chưa có bộ máy phù hợp.</p>}
      </div>
    </article>
    <article className="glass-panel">
      <h3>Theo hệ máy chiết</h3>
      <div className="dashboard-model-layout">
        <div className="dashboard-model-donut" style={{ background: total ? `conic-gradient(${stops.join(',')})` : 'var(--border-color)' }}>
          <div><strong>{total}</strong><span>bộ máy</span></div>
        </div>
        <ul className="dashboard-model-legend">
          {modelChartData.map(({ name, value }, index) => <li key={name}>
            <span><i style={{ background: colors[index % colors.length] }} />{name}</span>
            <strong>{value} bộ</strong><span>{Math.round(percent(value))}%</span>
          </li>)}
        </ul>
      </div>
      {!total && <p className="resource-muted">Chưa có bộ máy phù hợp.</p>}
    </article>
  </div>;
}
