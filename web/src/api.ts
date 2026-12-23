import type { Data, Schema } from './schema';

export interface Template {
  name: string;
  title: string;
  schema: Schema;
  sample: Data;
}

export interface Problem {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(message: string, readonly problems: Problem[] = []) {
    super(message);
  }
}

const UNREACHABLE = 'DocGen could not be reached. Check your connection and try again.';

async function request(url: string, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(UNREACHABLE);
  }
  if (response.ok) return response;
  // A proxy in front of the API can answer with something other than JSON.
  const body = await response.json().catch(() => null) as
    { error?: { message?: string; fields?: Problem[] } } | null;
  throw new ApiError(body?.error?.message ?? UNREACHABLE, body?.error?.fields);
}

export async function getTemplates(): Promise<Template[]> {
  const body = await (await request('/v1/templates')).json() as { templates: Template[] };
  return body.templates;
}

export async function createPdf(template: string, data: Data, signal: AbortSignal): Promise<Blob> {
  const response = await request('/v1/documents', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ template, data }),
    signal,
  });
  return response.blob();
}
