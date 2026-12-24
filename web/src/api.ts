import type { Data, Rule, Schema } from './schema';

export interface Template {
  name: string;
  title: string;
  /** Uploaded here, so it can be deleted here. */
  uploaded: boolean;
  /** A built-in template whose Word file was edited here, so the original can come back. */
  edited: boolean;
  schema: Schema;
  sample: Data;
}

export interface Problem {
  field: string;
  code: string;
  message: string;
}

/** Something in a Word file that keeps it from being a template. */
export interface FileProblem {
  code: string;
  text: string;
}

/** A field found in a Word file. A list has columns and no kind. A part only has a rule. */
export interface SuggestedField {
  name: string;
  label: string;
  required?: boolean;
  kind?: string;
  /** For a choice. */
  options?: string[];
  /** Something that is printed only when its rule holds, or its checkbox is ticked. */
  part?: boolean;
  /** Could also be a list, because it has fields in it. */
  canBeList?: boolean;
  rule?: Rule;
  /** The parts it belongs to, when it is not used anywhere else. "^paid" is the part for "not paid". */
  shownIn?: string[];
  /** Not in the saved template yet. */
  isNew?: boolean;
  columns?: SuggestedField[];
}

export interface Session {
  loginRequired: boolean;
  loggedIn: boolean;
}

/** An error whose message can be shown to the person using the website. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code = '',
    readonly problems: Problem[] = [],
    readonly fileProblems: FileProblem[] = [],
  ) {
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
  invalid_template: 'File Word ini belum bisa dipakai sebagai template.',
  title_taken: 'Nama ini sudah dipakai template lain. Ganti namanya, atau hapus dulu template yang lama.',
  built_in: 'Template bawaan DocGen tidak bisa dihapus.',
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
  tooMuch: 'lebih besar dari yang bisa dipotong',
  maxDecimals: 'terlalu banyak angka di belakang koma',
  maxLength: 'terlalu panjang',
  minItems: 'terlalu sedikit isinya',
  maxItems: 'terlalu banyak isinya',
};

const FILE_PROBLEMS: Record<string, string> = {
  not_word: 'Ini bukan file Word .docx yang utuh.',
  too_large: 'Isi file terlalu besar.',
  macros: 'File berisi makro. Simpan ulang sebagai .docx biasa.',
  no_fields: 'Belum ada penanda di dokumen. Tulis misalnya {nama} di bagian yang isinya berubah.',
  bad_name: 'nama penanda hanya boleh berisi huruf, angka, spasi, dan garis bawah, dan diawali huruf.',
  unsupported: 'jenis penanda ini tidak didukung.',
  nested: 'daftar atau bagian bersyarat tidak bisa ditulis di dalam daftar atau bagian lain.',
  empty_part: 'daftar ini tidak punya kolom sendiri, karena semua penandanya juga dipakai di luar daftar.',
  bad_rule: 'aturan bagian ini belum lengkap, atau tidak cocok dengan kolom yang dipilih.',
  no_options: 'isi dulu pilihannya, satu di setiap baris.',
  unknown_field: 'penanda ini tidak ada di form template bawaan, atau ditulis di luar daftarnya.',
  mixed: 'nama ini dipakai untuk dua hal yang berbeda. Beri nama lain untuk salah satunya.',
  not_convertible: 'File tidak bisa diubah menjadi PDF. Coba simpan ulang di Word.',
  unclosed_tag: 'kurung penutup } belum ada.',
  unopened_tag: 'kurung pembuka { belum ada.',
  duplicate_open_tag: 'kurung pembuka { tertulis dua kali.',
  duplicate_close_tag: 'kurung penutup } tertulis dua kali.',
  unclosed_loop: 'penanda penutup belum ada, misalnya {/nama}.',
  unopened_loop: 'penanda pembuka belum ada, misalnya {#nama}.',
  closing_tag_does_not_match_opening_tag: 'penanda pembuka dan penutup berbeda namanya.',
};

export const fileProblemText = (problem: FileProblem) =>
  FILE_PROBLEMS[problem.code] ?? 'penanda di bagian ini tidak bisa dibaca.';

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
    { error?: { code?: string; fields?: Problem[]; problems?: FileProblem[] } } | null;
  const code = body?.error?.code ?? '';
  throw new ApiError(ERRORS[code] ?? UNREACHABLE, code, body?.error?.fields, body?.error?.problems);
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

export const templateFileUrl = (name: string) => `/v1/templates/${encodeURIComponent(name)}/docx`;

export async function getTemplateFile(name: string): Promise<Uint8Array> {
  return new Uint8Array(await (await request(templateFileUrl(name))).arrayBuffer());
}

/** With the name of a template, the fields keep the choices that were saved for it. */
export async function inspectTemplate(docx: string, template?: string): Promise<SuggestedField[]> {
  const response = await request('/v1/templates/inspect', postJson({ docx, template }));
  return (await response.json() as { fields: SuggestedField[] }).fields;
}

const choices = (list: SuggestedField[]): unknown[] => list.map(({ name, kind, required, options, part, rule, columns }) => (part
  ? { name, part, rule }
  : { name, kind, required, options: kind === 'choice' ? options : undefined, columns: columns && choices(columns) }));

/** Returns the name of the new template. */
export async function saveTemplate(title: string, docx: string, fields: SuggestedField[]): Promise<string> {
  const response = await request('/v1/templates', postJson({ title, docx, fields: choices(fields) }));
  return (await response.json() as { name: string }).name;
}

export const replaceTemplateFile = (name: string, docx: string, fields?: SuggestedField[]) =>
  request(templateFileUrl(name), { ...postJson({ docx, fields: fields && choices(fields) }), method: 'PUT' });

/** Goes back to the Word file that a built-in template came with. */
export const restoreTemplateFile = (name: string) => request(templateFileUrl(name), { method: 'DELETE' });

export const deleteTemplate = (name: string) =>
  request(`/v1/templates/${encodeURIComponent(name)}`, { method: 'DELETE' });

export async function createPdf(template: string, data: Data, signal: AbortSignal): Promise<Blob> {
  const response = await request('/v1/documents', { ...postJson({ template, data }), signal });
  return response.blob();
}
