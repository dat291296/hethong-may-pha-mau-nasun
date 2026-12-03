const prefixes = { dispenser: 'DISP', mixer: 'MIXE', computer: 'COMP', printer: 'PRIN' };
const patterns = {
  dispenser: /^(?:DISP-)?0*([0-9]{1,3})$/i,
  mixer: /^(?:(?:MIXE|MIX)-)?0*([0-9]{1,3})$/i,
  computer: /^(?:(?:COMP|PC)-)?0*([0-9]{1,3})$/i,
  printer: /^(?:(?:PRIN|PRN)-)?0*([0-9]{1,3})$/i,
  set: /^(?:SET-(?:[0-9]{4}-)?)?0*([0-9]{1,3})$/i,
};

export const displayEquipmentCode = row => row?.managementCode || row?.management_code || row?.id || row?.setCode || row?.set_code || '';
export const displaySetCode = row => row?.managementCode || row?.management_code || row?.setCode || row?.set_code || row?.id || '';
export const hasEditableDeviceCode = category => ['dispenser', 'mixer', 'computer'].includes(category);

function sequence(category, code) {
  return Number(String(code || '').trim().match(patterns[category])?.[1]) || 0;
}

function setPrefix(code) {
  const year = String(code || '').trim().match(/^SET-([0-9]{4})-/i)?.[1];
  return `SET-${year || new Date().getFullYear()}`;
}

export function normalizeEquipmentCode(category, value, original) {
  const input = String(value ?? '').trim();
  if (input && input === original) return original;
  const number = sequence(category, input);
  if (!number) throw Object.assign(new Error('Mã phải có số thứ tự từ 001 đến 999.'), { code: 'PZ001' });
  const prefix = category === 'set' ? setPrefix(/^SET-[0-9]{4}-/i.test(input) ? input : original) : prefixes[category];
  return `${prefix}-${String(number).padStart(3, '0')}`;
}

export function requireAvailableEquipmentCode(category, code, rows, original) {
  const originalKey = category === 'set' ? original?.setCode : original?.id;
  const displayCode = category === 'set' ? displaySetCode : displayEquipmentCode;
  if (rows.some(row => (category === 'set' ? row.setCode : row.id) !== originalKey
    && sequence(category, displayCode(row)) === sequence(category, code))) {
    throw Object.assign(new Error('Số thứ tự đã được sử dụng.'), { code: 'PZ002' });
  }
}

export function nextEquipmentCode(category, rows = []) {
  if (!Object.hasOwn(patterns, category)) throw new Error('Unknown device category');
  const displayCode = category === 'set' ? displaySetCode : displayEquipmentCode;
  const used = new Set(rows.map(row => sequence(category, displayCode(row))));
  for (let number = 1; number <= 999; number += 1) {
    if (!used.has(number)) return normalizeEquipmentCode(category, number);
  }
  throw Object.assign(new Error('Device numbering limit reached'), { code: 'PZ003' });
}

export function findEquipmentForImport(rows, code, key) {
  const normalized = String(code || '').trim().toUpperCase();
  const displayCode = key === 'setCode' ? displaySetCode : displayEquipmentCode;
  const matches = rows.filter(row => displayCode(row).trim().toUpperCase() === normalized);
  const retiredKey = rows.some(row => row[key]?.trim().toUpperCase() === normalized
    && displayCode(row).trim().toUpperCase() !== normalized);
  if (matches.length > 1 || retiredKey) {
    throw new Error(`Mã ${code} trong tệp cần đối chiếu với hồ sơ hiện tại trước khi nhập.`);
  }
  return matches[0];
}
