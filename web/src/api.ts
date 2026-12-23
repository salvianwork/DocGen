import type { Data, Schema } from './schema';

export interface Template {
  name: string;
  title: string;
  schema: Schema;
  sample: Data;
}

export interface Problem {
  field: string;
  code: string;
  message: string;
}

export interface Session {
  loginRequired: boolean;
  loggedIn: boolean;
}

/** An error whose message can be shown to the person using the website. */
export class ApiError extends Error {
  constructor(message: string, readonly code = '', readonly problems: Problem[] = []) {
    super(message);
  }
}

// The API answers in English. The website goes by the codes and has its own wording.
const ERRORS: Record<string, string> = {
  invalid_data: 'Ada data yang perlu diperbaiki.',
  busy: 'Terlalu banyak dokumen sedang dibuat. Coba lagi sebentar lagi.',
  generation_failed: 'Dokumen tidak bisa dibuat. Coba lagi.',
  bad_request: 'Data tidak bisa dibaca atau terlalu besar.',
  unknown_template: 'Template ini tidak ditemukan. Muat ulang halaman.',
  login_needed: 'Silakan masuk lagi. Data yang sudah Anda isi masih ada.',
  wrong_password: 'Password salah.',
  too_many_attempts: 'Terlalu banyak password salah. Tunggu satu menit, lalu coba lagi.',
};
const UNREACHABLE = 'DocGen tidak bisa dihubungi. Pastikan server menyala, lalu coba lagi.';

const PROBLEMS: Record<string, string> = {
  required: 'wajib diisi',
  empty: 'tidak boleh kosong',
  unknown: 'tidak dikenal',
  unprintable: 'berisi karakter yang tidak bisa dicetak',
  type: 'jenis datanya salah. Jumlah dan harga harus berupa angka, dan yang lain berupa teks',
  date: 'harus berupa tanggal yang benar',
  enum: 'harus salah satu dari pilihan yang ada',
  minimum: 'terlalu kecil',
  exclusiveMinimum: 'harus lebih dari 0',
  maximum: 'terlalu besar',
  maxDecimals: 'terlalu banyak angka di belakang koma',
  maxLength: 'terlalu panjang',
  minItems: 'terlalu sedikit isinya',
  maxItems: 'terlalu banyak isinya',
};

export const problemText = (problem: Problem) => PROBLEMS[problem.code] ?? 'perlu diperbaiki';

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
    { error?: { code?: string; fields?: Problem[] } } | null;
  const code = body?.error?.code ?? '';
  throw new ApiError(ERRORS[code] ?? UNREACHABLE, code, body?.error?.fields);
}

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export const getSession = async () => await (await request('/v1/session')).json() as Session;
export const logIn = (password: string) => request('/v1/session', postJson({ password }));
export const logOut = () => request('/v1/session', { method: 'DELETE' });

export async function getTemplates(): Promise<Template[]> {
  const body = await (await request('/v1/templates')).json() as { templates: Template[] };
  return body.templates;
}

export async function createPdf(template: string, data: Data, signal: AbortSignal): Promise<Blob> {
  const response = await request('/v1/documents', { ...postJson({ template, data }), signal });
  return response.blob();
}
