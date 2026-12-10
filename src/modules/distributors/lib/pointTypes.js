export const POINT_TYPE_LABELS = { NPP: 'NPP', C2: 'C2', DEALER: 'Đại lý' };

export function pointType(point) {
  return point?.pointType || 'NPP';
}
