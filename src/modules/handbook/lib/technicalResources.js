export function validateDocumentUrl(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { throw new Error('Đường dẫn tài liệu không hợp lệ.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) {
    throw new Error('Chỉ chấp nhận đường dẫn HTTPS công khai, không chứa thông tin đăng nhập.');
  }
  if (url.href.length > 2048) throw new Error('Đường dẫn quá dài.');
  return url.href;
}

export function validateContactPhone(value) {
  const phone = String(value || '').trim();
  if (phone && !/^\+?[0-9 ()-]{7,25}$/.test(phone)) throw new Error('Số điện thoại không hợp lệ.');
  return phone;
}

export function contactLinks(contact) {
  const email = String(contact.email || '');
  const phone = String(contact.phone || '').replace(/[ ()-]/g, '');
  return {
    email: /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(email) ? `mailto:${encodeURIComponent(email)}` : null,
    phone: /^\+?\d{7,15}$/.test(phone) ? `tel:${phone}` : null,
  };
}

export function resourceError(error) {
  console.error('[TechnicalResources]', error?.code || 'REQUEST_FAILED');
  if (['42P01', '42703', 'PGRST202', 'PGRST205'].includes(error?.code)) return 'Admin cần chạy technical_resources_migration.sql và technical_document_uploads_migration.sql trong Supabase để bật tải file.';
  if (error?.code === '42501') return 'Không có quyền thực hiện. Cần tài khoản admin hoặc kỹ thuật viên đang hoạt động và chính sách thư viện phù hợp.';
  return error?.message || 'Không thể kết nối. Vui lòng thử lại.';
}

export const DOCUMENT_BUCKET = 'technical-documents';
export const DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const DOCUMENT_TYPES = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation', rtf: 'application/rtf',
  dwg: 'image/vnd.dwg', dxf: 'image/vnd.dxf', txt: 'text/plain', csv: 'text/csv', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff' };
export async function validateDocumentFile(file) {
  const extension = /[.]([a-z0-9]+)$/i.exec(file?.name || '')?.[1].toLowerCase();
  const mime = Object.hasOwn(DOCUMENT_TYPES, extension) ? DOCUMENT_TYPES[extension] : null;
  if (!mime) throw new Error('Định dạng tệp này chưa được hỗ trợ.');
  if (!file.size || file.size > DOCUMENT_MAX_BYTES) throw new Error('Dung lượng file phải từ 1 byte đến 20 MB.');
  const bytes = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  const matches = (...values) => values.every((value, index) => bytes[index] === value);
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  const officePart = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml' }[extension];
  const isOpenDocument = ['odt', 'ods', 'odp'].includes(extension);
  if (officePart || isOpenDocument) {
    if (!matches(80, 75, 3, 4)) throw new Error('Tệp Office không đúng định dạng.');
    const { default: JSZip } = await import('jszip');
    const archive = await JSZip.loadAsync(await file.arrayBuffer());
    if (isOpenDocument) {
      if (!archive.file('content.xml') || !archive.file('mimetype') || !ascii(0, bytes.length).includes(mime)) {
        throw new Error('Tệp OpenDocument không đúng định dạng.');
      }
      return { extension, mime };
    }
    if (!archive.file(officePart) || !archive.file('[Content_Types].xml')) throw new Error('Nội dung tệp Office không khớp phần mở rộng.');
    return { extension, mime };
  }
  if (['doc', 'xls', 'ppt', 'rtf', 'dwg', 'dxf'].includes(extension)) {
    const header = ascii(0, bytes.length);
    const compoundOffice = matches(208, 207, 17, 224, 161, 177, 26, 225);
    const rtf = /^\{\\rtf[0-9]/.test(header);
    const validDrawing = extension === 'dwg' ? /^AC10\d{2}/.test(header)
      : header.startsWith('AutoCAD Binary DXF\r\n\x1a\x00') || /(?:^|[\r\n])\s*0[ \t]*\r?\n[ \t]*SECTION[ \t]*\r?\n/i.test(header);
    if (!(extension === 'dwg' || extension === 'dxf' ? validDrawing
      : extension === 'rtf' ? rtf : compoundOffice || (extension === 'doc' && rtf))) {
      throw new Error('Nội dung tệp không khớp định dạng.');
    }
    return { extension, mime };
  }
  if (extension === 'txt' || extension === 'csv') {
    const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (content.includes(String.fromCharCode(0))) throw new Error('Tệp văn bản không hợp lệ.');
    return { extension, mime };
  }
  const valid = mime === 'application/pdf' ? ascii(0,5) === '%PDF-'
    : mime === 'image/png' ? matches(137,80,78,71,13,10,26,10)
    : mime === 'image/jpeg' ? matches(255,216,255)
    : mime === 'image/webp' ? ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP'
    : mime === 'image/gif' ? ['GIF87a','GIF89a'].includes(ascii(0,6))
    : mime === 'image/bmp' ? ascii(0,2) === 'BM'
    : matches(73,73,42,0) || matches(77,77,0,42);
  if (!valid) throw new Error('Nội dung file không khớp định dạng PDF/ảnh.');
  return { extension, mime };
}
