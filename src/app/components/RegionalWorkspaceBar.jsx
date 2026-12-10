import { defaultWorkspaceRegion, WORKSPACE_REGIONS } from '../../shared/workspace/regionalWorkspace.js';

export default function RegionalWorkspaceBar({ user, region, onChange, counts }) {
  const home = defaultWorkspaceRegion(user);
  if (user.role === 'technician') {
    return <section className="glass-panel regional-workspace" aria-label="Phạm vi miền">
      <p>{home === 'NO_REGION' ? 'Tài khoản chưa được phân miền. Liên hệ quản trị viên để được cấp miền phụ trách.' : `Miền phụ trách: ${home}`}</p>
    </section>;
  }
  const options = [
    ['ALL', 'Toàn quốc'],
    ...WORKSPACE_REGIONS.map(value => [value, value]),
    ['UNASSIGNED', 'Kho / chưa rõ miền'],
  ];
  return <section className="glass-panel regional-workspace" aria-label="Phạm vi miền">
    <div className="regional-primary">
      <label className="mobile-region-picker">Khu vực<select aria-label="Chọn miền hiển thị trên điện thoại" className="form-select" value={region} onChange={event => onChange(event.target.value)}>
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <div className="filter-quick regional-desktop-picker">
        {options.map(([value, label]) => <button type="button" key={value} aria-pressed={region === value} onClick={() => onChange(value)}>{label}{counts[value] != null && <span> · {counts[value]} NPP</span>}</button>)}
      </div>
    </div>
  </section>;
}
