import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { SandboxedViewer } from '@exav/viewer/react/sandbox';
import '@exav/viewer/styles.css';
import { supabase } from '../../../shared/data-access/supabase.js';
import { DOCUMENT_BUCKET, DOCUMENT_MAX_BYTES, DOCUMENT_TYPES } from '../lib/technicalResources.js';
import { DOCUMENT_PREVIEW_DIRECTORY, DOCUMENT_PREVIEW_FORMATS } from '../lib/documentPreviewFormats.js';

const sandbox = {
  url: `/${DOCUMENT_PREVIEW_DIRECTORY}/index.html`,
  formats: DOCUMENT_PREVIEW_FORMATS,
  maxExtractedBytes: 100 * 1024 * 1024,
  maxMembers: 4000,
  maxCompressionRatio: 500,
  confirmLink: () => false,
};

export default function DocumentPreview({ document: entry, onClose }) {
  const dialog = useRef(null);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const { data, error: downloadError } = await supabase.storage.from(DOCUMENT_BUCKET)
          .download(entry.storage_path, {}, { signal: controller.signal, cache: 'no-store' });
        if (controller.signal.aborted) return;
        if (downloadError || !data?.size) throw new Error();
        if (data.size > DOCUMENT_MAX_BYTES) {
          setError('Tệp vượt quá giới hạn xem 20 MB.');
          return;
        }
        const extension = entry.storage_path.split('.').pop().toLowerCase();
        setFile({
          id: entry.id,
          name: entry.file_name || `tai-lieu.${extension}`,
          type: DOCUMENT_TYPES[extension] || data.type,
          source: { blob: data },
        });
      } catch {
        if (!controller.signal.aborted) setError('Chưa mở được tệp. Kiểm tra kết nối hoặc quyền truy cập rồi thử lại.');
      }
    }
    void load();
    return () => controller.abort();
  }, [entry, retry]);

  return <dialog ref={dialog} className="document-preview-dialog" aria-labelledby="document-preview-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}>
    <header>
      <h2 id="document-preview-title">{entry.title}</h2>
      <button type="button" className="btn btn-secondary btn-sm" aria-label="Đóng xem tài liệu" onClick={onClose}><X size={20} /></button>
    </header>
    {!file && !error && <p className="document-preview-message" role="status">Đang mở tài liệu…</p>}
    {error && <div className="document-preview-message" role="alert">
      <p>{error}</p>
      <button className="btn btn-secondary" onClick={() => { setError(''); setRetry(value => value + 1); }}>Thử lại</button>
    </div>}
    {file && <SandboxedViewer className="document-preview-content" file={file} sandbox={sandbox} locale="vi" />}
  </dialog>;
}
