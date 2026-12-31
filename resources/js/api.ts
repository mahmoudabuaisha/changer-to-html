import type { Operation } from './logic/operations.ts';
import type { Template, TemplateField } from './logic/template.ts';
import type { DocumentModel, LanguageNote, Page, Point } from './render/types.ts';

export interface Summary { id: number; title: string; analyzer: 'local' | 'claude' | 'template'; from_template: boolean; status: 'queued' | 'working' | 'ready' | 'failed'; step: 'opening' | 'clean' | 'find' | 'read' | 'build' | 'check' | 'verify' | null; page: number; page_count: number; error: string | null; revision: number; cost_micro_usd: number; updated_at: string }
export interface Version { id: number; revision: number; reason: 'converted' | 'auto' | 'manual' | 'restore' | 'corners' | 'mode' | 'reconvert'; created_at: string }
export interface TemplateSummary { id: number; title: string; next_number: string | null; updated_at: string }
export type RemoteOperation = Exclude<Operation, { op: 'currency' }> | { op: 'currency'; to: string };
export type ExportFormat = 'pdf' | 'png' | 'jpg' | 'html';
export interface Settings { analyzer: 'local' | 'claude'; has_key: boolean; model: string; input_price: number; output_price: number; cost_micro_usd: number; documents: number; folder: string }
export class ApiError extends Error {}

/** The only module that talks to the server. Errors carry a machine code; the UI translates it. */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = decodeURIComponent(/(?:^|; )XSRF-TOKEN=([^;]+)/.exec(document.cookie)?.[1] ?? '');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { ...init, headers: { Accept: 'application/json', 'X-XSRF-TOKEN': token, ...init.headers } });
  } catch { throw new ApiError('network'); }
  if (!res.ok) {
    if (res.status === 413) throw new ApiError('file_too_large');
    const body = (await res.json().catch(() => ({}))) as { message?: string; errors?: Record<string, string[]> };
    throw new ApiError(body.errors?.file?.[0] ?? (body.errors?.corners ? 'bad_corners' : undefined) ?? body.message ?? 'unexpected');
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

async function file(path: string): Promise<Blob> {
  const res = await fetch(`/api${path}`, { headers: { Accept: 'application/json' } }).catch(() => { throw new ApiError('network'); });
  if (!res.ok) throw new ApiError('helper_failed');
  return res.blob();
}

const json = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export const api = {
  list: () => call<{ analyzer: 'local' | 'claude'; documents: Summary[] }>('/documents'),
  get: (id: number) => call<Summary & { model: DocumentModel | null }>(`/documents/${id}`),
  status: (id: number) => call<Summary>(`/documents/${id}/status`),
  upload(file: File) { const body = new FormData(); body.append('file', file); return call<Summary>('/documents', { method: 'POST', body }); },
  save: (id: number, model: DocumentModel) => call<{ revision: number }>(`/documents/${id}`, { method: 'PUT', body: JSON.stringify(model), headers: { 'Content-Type': 'application/json' } }),
  proofread: (id: number) => call<{ notes: LanguageNote[]; cost_micro_usd: number }>(`/documents/${id}/proofread`, { method: 'POST' }),
  retry: (id: number) => call<Summary>(`/documents/${id}/retry`, { method: 'POST' }),
  settings: () => call<Settings>('/settings'),
  exported: (id: number, format: ExportFormat, dpi?: number, page?: number) => file(`/documents/${id}/export?format=${format}${dpi ? `&dpi=${dpi}` : ''}${page ? `&page=${page}` : ''}`),
  changeSummary: (id: number, locale: 'ar' | 'en') => file(`/documents/${id}/changes?locale=${locale}`),
  corners: (id: number, page: number, corners: Point[], revision: number) => call<Summary>(`/documents/${id}/pages/${page}/corners`, { method: 'POST', body: JSON.stringify({ corners, revision }), headers: { 'Content-Type': 'application/json' } }),
  mode: (id: number, page: number, mode: Page['renderMode'], revision: number) => call<Summary>(`/documents/${id}/pages/${page}/mode`, json({ mode, revision })),
  addPicture(id: number, page: number, file: File) { const body = new FormData(); body.append('file', file); return call<{ asset: string; width: number; height: number }>(`/documents/${id}/pages/${page}/pictures`, { method: 'POST', body }); },
  image: (id: number, page: number, view: 'raw' | 'clean', version = '') => `/api/documents/${id}/pages/${page}/${view}${version && `?v=${version.slice(-12)}`}`,
  asset: (id: number) => (hash: string) => `/api/documents/${id}/assets/${hash.replace('sha256:', '')}`,
  command: (id: number, text: string, today: string, revision: number) => call<{ status: 'operations' | 'question' | 'impossible'; message: string; operations: RemoteOperation[] }>(`/documents/${id}/command`, json({ text, today, revision })),
  reconvert: (id: number, revision: number) => call<Summary>(`/documents/${id}/reconvert`, json({ revision })),
  versions: (id: number) => call<Version[]>(`/documents/${id}/versions`),
  keepVersion: (id: number) => call<Version[]>(`/documents/${id}/versions`, { method: 'POST' }),
  version: (id: number, version: number) => call<DocumentModel>(`/documents/${id}/versions/${version}`),
  restore: (id: number, version: number, revision: number) => call<{ revision: number }>(`/documents/${id}/versions/${version}/restore`, json({ revision })),
  templates: () => call<TemplateSummary[]>('/templates'),
  async template(id: number): Promise<Template> {
    const { next_number, ...rest } = await call<Omit<Template, 'nextNumber'> & { next_number: string | null }>(`/templates/${id}`);
    return { ...rest, fields: rest.fields.map((f) => ({ ...f, value: f.value ?? '' })), nextNumber: next_number };
  },
  saveTemplate: (body: { title: string; document_id: number; model: DocumentModel; items: string | null; next_number: string | null; fields: TemplateField[] }) => call<{ id: number }>('/templates', json(body)),
  deleteTemplate: (id: number) => call<void>(`/templates/${id}`, { method: 'DELETE' }),
  fillTemplate: (id: number, body: { title: string; number: string | null; model: DocumentModel }) => call<{ id: number }>(`/templates/${id}/documents`, json(body)),
  templateAsset: (id: number) => (hash: string) => `/api/templates/${id}/assets/${hash.replace('sha256:', '')}`,
};
