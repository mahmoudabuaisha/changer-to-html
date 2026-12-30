import type { DocumentModel } from './render/types.ts';

export interface Summary { id: number; title: string; analyzer: 'local' | 'claude'; status: 'queued' | 'working' | 'ready' | 'failed'; step: 'clean' | 'read' | 'build' | null; error: string | null; revision: number; cost_micro_usd: number; updated_at: string }
export class ApiError extends Error {}

/** The only module that talks to the server. Errors carry a machine code; the UI translates it. */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = decodeURIComponent(/(?:^|; )XSRF-TOKEN=([^;]+)/.exec(document.cookie)?.[1] ?? '');
  let res: Response;
  try {
    res = await fetch(`/api/documents${path}`, { ...init, headers: { Accept: 'application/json', 'X-XSRF-TOKEN': token, ...init.headers } });
  } catch { throw new ApiError('network'); }
  if (!res.ok) {
    if (res.status === 413) throw new ApiError('file_too_large');
    const body = (await res.json().catch(() => ({}))) as { message?: string; errors?: { file?: string[] } };
    throw new ApiError(body.errors?.file?.[0] ?? body.message ?? 'unexpected');
  }
  return (await res.json()) as T;
}

export const api = {
  list: () => call<{ analyzer: 'local' | 'claude'; documents: Summary[] }>(''),
  get: (id: number) => call<Summary & { model: DocumentModel | null }>(`/${id}`),
  upload(file: File) { const body = new FormData(); body.append('file', file); return call<Summary>('', { method: 'POST', body }); },
  save: (id: number, model: DocumentModel) => call<{ revision: number }>(`/${id}`, { method: 'PUT', body: JSON.stringify(model), headers: { 'Content-Type': 'application/json' } }),
  retry: (id: number) => call<Summary>(`/${id}/retry`, { method: 'POST' }),
  async pdf(id: number): Promise<Blob> {
    const res = await fetch(`/api/documents/${id}/pdf`).catch(() => { throw new ApiError('network'); });
    if (!res.ok) throw new ApiError('helper_failed');
    return res.blob();
  },
  image: (id: number) => `/api/documents/${id}/image`,
  asset: (id: number) => (hash: string) => `/api/documents/${id}/assets/${hash.replace('sha256:', '')}`,
};
