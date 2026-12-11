const labels = {
  new: { key: 'new', label: 'Mới' },
  used: { key: 'used', label: 'Cũ' },
  unknown: { key: 'unknown', label: 'Chưa rõ' },
};

export function stockDeviceCondition(status) {
  switch (String(status ?? '').trim()) {
    case 'Mới 100%':
    case 'Đã đổi trả máy mới':
      return labels.new;
    case 'Đã qua sử dụng':
    case 'Đổi trả máy cũ':
    case 'Đã đổi trả máy cũ':
      return labels.used;
    default:
      return labels.unknown;
  }
}
