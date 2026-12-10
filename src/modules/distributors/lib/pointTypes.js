export const POINT_TYPE_LABELS = { NPP: 'NPP', C2: 'C2', DEALER: 'Đại lý' };

export function pointType(point) {
  return point?.pointType || 'NPP';
}

export function installationPointName(point) {
  const enteredName = point.name?.trim();
  if (enteredName || pointType(point) !== 'C2') return enteredName || '';
  return [point.contactPerson, point.address].map(value => value?.trim()).filter(Boolean).join(' · ') || 'Điểm C2';
}
