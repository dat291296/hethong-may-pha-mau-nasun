import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LabelList } from 'recharts';
const COLORS = ['#38bdf8', '#06b6d4', '#10b981', '#f59e0b', '#a855f7'];
export default function DashboardCharts({ regionChartData, modelChartData }) {
 const total=modelChartData.reduce((sum,row)=>sum+row.value,0);
 let start=0;
 const stops=modelChartData.map((row,index)=>{const end=start+(total?row.value/total*100:0);const stop=`${COLORS[index%COLORS.length]} ${start}% ${end}%`;start=end;return stop;});
 return <div className="dashboard-chart-grid">
  <article className="glass-panel"><h3>Phân bố bộ máy pha màu theo khu vực</h3><div className="dashboard-region-plot"><ResponsiveContainer width="100%" height="100%"><BarChart data={regionChartData} margin={{top:16,left:-20,right:6,bottom:0}}><CartesianGrid vertical={false} stroke="var(--border-color)"/><XAxis dataKey="name" stroke="var(--text-muted)" tickLine={false} fontSize={11}/><YAxis stroke="var(--text-muted)" tickLine={false} fontSize={11} allowDecimals={false}/><Tooltip contentStyle={{background:'var(--bg-card)',border:'1px solid var(--border-color)',borderRadius:8}} cursor={{fill:'var(--bg-tertiary)'}}/><Bar name="Bộ máy" dataKey="count" maxBarSize={65} radius={[5,5,0,0]}>{regionChartData.map((row,index)=><Cell key={row.name} fill={COLORS[index%COLORS.length]}/>)}<LabelList dataKey="count" position="insideTop" fill="#071526" fontSize={12}/></Bar></BarChart></ResponsiveContainer></div></article>
  <article className="glass-panel"><h3>Tỷ lệ các hệ máy chiết</h3><div className="dashboard-model-layout"><div className="dashboard-model-donut" aria-label={`${total} bộ máy`} style={{background:total?`conic-gradient(${stops.join(',')})`:'var(--border-color)'}}><div><strong>{total}</strong><span>bộ</span></div></div><ul className="dashboard-model-legend">{modelChartData.map((row,index)=><li key={row.name}><span><i style={{background:COLORS[index%COLORS.length]}}/>{row.name}</span><strong>{total?Math.round(row.value/total*100):0}%</strong></li>)}</ul></div>{!total&&<p className="resource-muted">Chưa có bộ máy phù hợp.</p>}</article>
 </div>;
}
