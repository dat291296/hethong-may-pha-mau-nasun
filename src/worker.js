import { frameHeaders } from '@exav/viewer/frame';
import { DOCUMENT_PREVIEW_DIRECTORY } from './modules/handbook/lib/documentPreviewFormats.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isDocumentViewer = url.pathname.startsWith(`/${DOCUMENT_PREVIEW_DIRECTORY}/`)
      && ['GET', 'HEAD'].includes(request.method);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin && !(isDocumentViewer && origin === 'null')) {
      return new Response('Origin not allowed', { status: 403, headers: {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff',
      } });
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        'Vary': 'Origin', 'Access-Control-Allow-Origin': url.origin,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Max-Age': '600',
      } });
    }
    const response = await env.ASSETS.fetch(request);
    const pathname = url.pathname;
    if (isDocumentViewer) {
      if (/text\/html/i.test(response.headers.get('content-type') || '')
        && pathname !== `/${DOCUMENT_PREVIEW_DIRECTORY}/index.html`) {
        return new Response('Asset not found', { status: 404 });
      }
      const headers = new Headers(response.headers);
      headers.delete('X-Frame-Options');
      for (const [name, value] of Object.entries(frameHeaders("'self'", url.origin))) headers.set(name, value);
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }
    if (pathname.startsWith('/n/')) {
      const protectedHeaders = new Headers(response.headers);
      protectedHeaders.set('Cache-Control', 'no-store');
      protectedHeaders.set('X-Robots-Tag', 'noindex, nofollow');
      protectedHeaders.set('Referrer-Policy', 'no-referrer');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: protectedHeaders });
    }
    if (pathname.startsWith('/assets/') && /text\/html/i.test(response.headers.get('content-type') || '')) {
      return new Response('Asset not found', { status: 404, headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      } });
    }
    return response;
  },
};
