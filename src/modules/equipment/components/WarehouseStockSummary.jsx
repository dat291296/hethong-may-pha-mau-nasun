import { ChevronDown, Cpu, Flame, Layers, Monitor, Package, Printer } from 'lucide-react';
import { normalizeRegion } from '../../../shared/workspace/regions.js';
import { displayEquipmentCode } from '../lib/equipmentCodes.js';
import { WAREHOUSE_REGIONS, warehouseLabel } from '../lib/machineLifecycle.js';
import { stockDeviceCondition } from '../lib/stockDeviceCondition.js';
import { isUnknownSerial } from '../lib/deviceSerial.js';
import './warehouseStockSummary.css';

const categories = [
  { key: 'dispensers', title: 'Máy chiết', unit: 'máy', Icon: Flame, color: 'var(--accent-rose)', model: item => item.model || 'Khác' },
  { key: 'mixers', title: 'Máy lắc', unit: 'máy', Icon: Cpu, color: 'var(--accent-blue)', model: item => item.model || item.type || 'Khác' },
  { key: 'computers', title: 'Máy tính', unit: 'bộ', Icon: Monitor, color: 'var(--accent-purple)', model: item => item.type || (item.os?.includes('Windows') ? 'Case/AIO' : 'Máy tính') },
  { key: 'printers', title: 'Máy in', unit: 'máy', Icon: Printer, color: 'var(--accent-emerald)', model: item => item.model || 'QL700' },
  { key: 'comboSets', title: 'Bộ máy', unit: 'bộ máy', Icon: Layers, color: 'var(--accent-amber)' },
];

const setSlots = [
  ['dispensers', 'dispenserId', 'Máy chiết'],
  ['mixers', 'mixerId', 'Máy lắc'],
  ['computers', 'computerId', 'Máy tính'],
  ['printers', 'printerId', 'Máy in'],
];

function ConditionBadge({ status }) {
  const { key, label } = stockDeviceCondition(status);
  return <span className={`warehouse-condition warehouse-condition-${key}`}>{label}</span>;
}

function StockCode({ code, isComputer, value }) {
  return <span className="warehouse-stock-identity">
    <strong>{code}</strong>
    <span>{isComputer ? value || 'Chưa rõ loại máy' : isUnknownSerial(value) ? 'Chưa có seri' : `Seri: ${value}`}</span>
  </span>;
}

function SetContents({ item, deviceIndex }) {
  return <div className="warehouse-stock-set">
    <div className="warehouse-stock-region">
      <strong>{displayEquipmentCode(item)}</strong>
      {(item.withdrawnAt || item.warehouseState) && (
        <span className={item.warehouseState === 'WAITING_RECEIPT' ? 'badge badge-warning' : 'badge badge-info'}>
          {item.warehouseState === 'WAITING_RECEIPT' ? 'Chờ nhận' : 'Thu hồi'}
        </span>
      )}
    </div>
    <ul className="warehouse-stock-set-parts">
      {setSlots.map(([table, slot, label]) => {
        const id = item[slot];
        const device = deviceIndex[table]?.get(id);
        const isComputer = table === 'computers';
        const serialField = slot.replace(/Id$/, 'Serial');
        const detail = isComputer ? device ? device.type : item.computerType
          : device ? device.serial : item[serialField];
        return <li key={slot}>
          <span>{label}</span>
          <StockCode code={device ? displayEquipmentCode(device) : id || 'Chưa liên kết'} isComputer={isComputer} value={detail} />
          {table !== 'computers' && id && <ConditionBadge status={device?.status} />}
        </li>;
      })}
    </ul>
  </div>;
}

function WarehouseCard({ category, items, deviceIndex, region: selectedRegion, active, onSelect }) {
  const { title, unit, Icon, color, model } = category;
  const isSet = category.key === 'comboSets';
  const showCondition = !isSet && category.key !== 'computers';
  const pending = isSet ? items.filter(item => item.warehouseState === 'WAITING_RECEIPT').length : 0;
  const byRegion = new Map([...WAREHOUSE_REGIONS, ''].map(region => [region, []]));
  const byModel = new Map();
  for (const item of items) {
    byRegion.get(normalizeRegion(item.region)).push(item);
    if (model) {
      const label = model(item);
      byModel.set(label, (byModel.get(label) || 0) + 1);
    }
  }
  const regions = [...byRegion].filter(([region, rows]) => {
    if (selectedRegion !== 'ALL') return region === normalizeRegion(selectedRegion);
    return region || rows.length > 0;
  });

  return <article className="warehouse-stock-card" style={{ '--warehouse-accent': color }}>
    <button type="button" className="warehouse-stock-card-title" aria-pressed={active} onClick={onSelect}>
      <span><Icon size={15} aria-hidden="true" /> {title}</span>
      <strong className="warehouse-stock-total" aria-label={`${items.length - pending} ${unit}`}>{items.length - pending}</strong>
    </button>
    {pending > 0 && <span className="badge badge-warning">{pending} chờ nhận</span>}
    <ul className="warehouse-stock-region-counts" aria-label={`Số lượng theo kho · ${title}`}>
      {regions.map(([region, rows]) => {
        const label = region ? region.replace('Miền ', '') : 'Chưa rõ';
        const count = rows.filter(item => !isSet || item.warehouseState !== 'WAITING_RECEIPT').length;
        return <li key={region}>{label} <strong>{count}</strong></li>;
      })}
    </ul>
    {items.length > 0 && <details className="warehouse-stock-details">
      <summary aria-label={`Chi tiết ${title.toLocaleLowerCase('vi')} trong kho`}>Chi tiết <ChevronDown size={14} aria-hidden="true" /></summary>
      {byModel.size > 0 && <dl className="warehouse-stock-models">
        {[...byModel].map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}
      </dl>}
      <ul className="warehouse-stock-regions">
      {regions.filter(([, rows]) => rows.length > 0).map(([region, rows]) => (
        <li key={region}>
          <div className="warehouse-stock-region"><strong>{warehouseLabel(region)}</strong></div>
          {isSet ? rows.map(item => <SetContents key={item.setCode} item={item} deviceIndex={deviceIndex} />)
            : rows.length > 0 && <div className="warehouse-stock-codes" tabIndex={rows.length > 8 ? 0 : undefined} aria-label={rows.length > 8 ? `Mã thiết bị · ${warehouseLabel(region)}` : undefined}>
            {rows.map(item => <span className="warehouse-stock-code" key={item.id}>
              <StockCode code={displayEquipmentCode(item)} isComputer={category.key === 'computers'}
                value={category.key === 'computers' ? item.type : item.serial} />
              {showCondition && <ConditionBadge status={item.status} />}
            </span>)}
          </div>}
        </li>
      ))}
      </ul>
    </details>}
  </article>;
}

export default function WarehouseStockSummary({ inventory, devices, region = 'ALL', activeCategory, onSelectCategory }) {
  const looseCount = Object.values(inventory.stock).reduce((total, items) => total + items.length, 0);
  const receivedSets = inventory.stockSets.filter(item => item.warehouseState !== 'WAITING_RECEIPT').length;
  const deviceIndex = Object.fromEntries(setSlots.map(([table]) => [
    table, new Map((devices[table] || []).map(item => [item.id, item])),
  ]));
  return <section className="glass-panel warehouse-stock-summary" aria-labelledby="warehouse-stock-heading">
    <header className="warehouse-stock-header">
      <h3 id="warehouse-stock-heading"><Package size={20} aria-hidden="true" /> Tồn kho thiết bị</h3>
      <span className="badge badge-info">{receivedSets} bộ trong kho · {looseCount} thiết bị rời</span>
    </header>
    <div className="warehouse-stock-grid">
      {categories.map(category => <WarehouseCard
        key={category.key}
        category={category}
        deviceIndex={deviceIndex}
        region={region}
        items={category.key === 'comboSets' ? inventory.stockSets : inventory.stock[category.key]}
        active={activeCategory === category.key}
        onSelect={() => onSelectCategory(category.key)}
      />)}
    </div>
  </section>;
}
