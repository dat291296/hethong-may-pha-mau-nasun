export const SERVICE_CHECKLIST = [['inspection', 'Kiểm tra tổng thể'], ['functionalTest', 'Chạy thử chức năng']];
export const FAILURE_COMPONENTS = ['Main', 'SSD', 'HDD', 'RAM', 'CPU', 'Nguồn', 'Màn hình', 'Cao su', 'Motor', 'Dây curoa', 'Vòng bi', 'Bơm', 'Van', 'Cảm biến', 'Cảm biến giấy', 'Pannel', 'Laser nhiệt', 'Bo điều khiển', 'Đầu in', 'Cáp / dây điện', 'Phần mềm', 'Khác', 'Chưa xác định'];

const processingTones = new Map([
  ['Chưa xử lý', 'warning'],
  ['Đang xử lý', 'info'],
  ['Đã xử lý', 'success'],
]);

export function repairProcessingBadge(ticket) {
  const label = ticket.processingStatus || 'Chưa xử lý';
  return { label, tone: processingTones.get(label) || 'neutral' };
}

export function isRepairAwaitingProcessing(ticket) {
  return ticket.processingStatus !== 'Đã xử lý';
}

export function failureComponents(ticket) {
  return [...new Set(String(ticket.errorCategory || '').split(';').map(value => value.trim()).filter(Boolean))];
}
export function summarizeFailureComponents(tickets) {
  const groups = new Map();
  for (const ticket of tickets) {
    for (const component of failureComponents(ticket)) {
      const category = ticket.productCategory || 'Chưa rõ thiết bị';
      const key = `${category}:${component}`;
      const row = groups.get(key) || { key, category, component, count: 0 };
      row.count++;
      groups.set(key, row);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key, 'vi'));
}
export function requiresRepairReturn(ticket) {
  if (ticket.actionDirection === 'Xuất đổi') return true;
  if (typeof ticket.serviceChecklist?.returnRequired === 'boolean') return ticket.serviceChecklist.returnRequired;
  return ticket.customerReturnStatus === 'Đã gửi trả' || !ticket.actionDirection;
}
export function isRepairAwaitingReturn(ticket) {
  return requiresRepairReturn(ticket) && ticket.customerReturnStatus !== 'Đã gửi trả';
}
export const REPAIR_AWAITING_RETURN_LABEL = 'NPP chưa gửi trả';

export function repairQueueCounts(tickets) {
  const counts = { total: tickets.length, pending: 0, awaitingReturn: 0, exchanges: 0 };
  for (const ticket of tickets) {
    if (isRepairAwaitingProcessing(ticket)) counts.pending++;
    if (isRepairAwaitingReturn(ticket)) counts.awaitingReturn++;
    if (ticket.actionDirection === 'Xuất đổi') counts.exchanges++;
  }
  return counts;
}

export function repairReturnLabel(ticket) {
  return requiresRepairReturn(ticket) ? (ticket.customerReturnStatus === 'Đã gửi trả' ? 'Đã gửi trả' : REPAIR_AWAITING_RETURN_LABEL) : 'Không cần gửi trả';
}
