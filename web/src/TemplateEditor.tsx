import { useEffect, useMemo, useRef, useState } from 'react';
import { packagedFonts } from '@docx-editor.dev/fonts';
import { id as indonesian } from '@docx-editor.dev/i18n';
import { DocxEditor, useFonts, type DocxEditorRef } from '@docx-editor.dev/react';
import '@docx-editor.dev/core/styles/editor.css';
import {
  ApiError, getTemplateFile, inspectTemplate, replaceTemplateFile,
  type FileProblem, type SuggestedField, type Template,
} from './api';
import { operandsOf } from './conditions';
import { fieldsOf, LOCALE } from './schema';
import { FieldChoices, FileProblems, MAX_BYTES, toBase64 } from './UploadTemplate';

// Only what works on a template. PDFs are made with data, on the main page.
const MENU = {
  reportIssue: false,
  children: (
    <DocxEditor.Menu.File preset={false}>
      <DocxEditor.Menu.Save />
      <DocxEditor.Menu.PageSetup />
    </DocxEditor.Menu.File>
  ),
};

interface Props {
  template: Template;
  onSaved: () => void;
  onCancel: () => void;
  onLoginNeeded: (message: string) => void;
}

/** Edits the Word file of a template in the browser. The file goes nowhere except to DocGen. */
export default function TemplateEditor({ template, onSaved, onCancel, onLoginNeeded }: Props) {
  const editor = useRef<DocxEditorRef>(null);
  // No googleFonts() here: the website does not contact other servers.
  const fonts = useFonts(packagedFonts());
  const [file, setFile] = useState<Uint8Array>();
  const [changed, setChanged] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<FileProblem[]>([]);
  /** Set while the person checks the fields, because the document has new ones. */
  const [review, setReview] = useState<{ docx: string; fields: SuggestedField[] }>();

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setProblems([]);
    try {
      await work();
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === 'login_needed') onLoginNeeded(problem.message);
      else {
        setError(problem instanceof ApiError ? problem.message : 'Terjadi kesalahan. Coba lagi.');
        setProblems(problem instanceof ApiError ? problem.fileProblems : []);
      }
    } finally {
      setBusy(false);
    }
  }

  const open = () => attempt(async () => setFile(await getTemplateFile(template.name)));
  useEffect(() => { void open(); }, []);

  useEffect(() => {
    if (!changed) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  async function send(docx: string, fields?: SuggestedField[]) {
    await replaceTemplateFile(template.name, docx, fields);
    onSaved();
  }

  function save() {
    if (busy) return;
    void attempt(async () => {
      const bytes = await editor.current?.save();
      if (!bytes) throw new ApiError('Dokumen belum siap. Tunggu sebentar, lalu coba lagi.');
      if (bytes.byteLength > MAX_BYTES) throw new ApiError('Dokumen terlalu besar. Batasnya 10 MB. Coba perkecil gambarnya.');
      const docx = await toBase64(new Blob([bytes]));
      const fields = await inspectTemplate(docx, template.name);
      const hasNew = fields.some((f) => f.isNew || f.columns?.some((c) => c.isNew));
      if (!hasNew) return send(docx, fields);
      setReview({ docx, fields });
    });
  }

  const alert = error && <FileProblems message={error} problems={problems} />;

  return (
    <main className="editor">
      {review && (
        <form
          noValidate
          aria-label="Cek kolom baru"
          onSubmit={(event) => { event.preventDefault(); if (!busy) void attempt(() => send(review.docx, review.fields)); }}
        >
          <h2>Cek kolom baru</h2>
          <p>Dokumen ini punya penanda baru. Cek jenis atau aturannya, lalu simpan. <a href="#panduan-kondisi">Lihat panduan</a></p>
          {alert}
          <FieldChoices
            fields={review.fields}
            operands={template.uploaded ? undefined : operandsOf(template.schema)}
            onChange={(fields) => setReview({ ...review, fields })}
          />
          <div className="row">
            <button type="submit" className="primary" aria-disabled={busy}>
              {busy ? 'Sedang disimpan…' : 'Simpan template'}
            </button>
            <button type="button" onClick={() => { setError(''); setReview(undefined); }}>Kembali ke dokumen</button>
          </div>
        </form>
      )}
      {/* Hidden, not removed, so that the changes and the undo history stay. */}
      <div className="editing" hidden={Boolean(review)}>
        <div className="editor-bar">
          <h2>Edit template</h2>
          <InsertField template={template} onInsert={(text) => {
            const result = editor.current?.exec({ type: 'insertText', text });
            setError(result?.ok ? '' : 'Klik dulu di dokumen, di tempat penanda akan disisipkan.');
            setProblems([]);
            editor.current?.focus();
          }} />
          <button type="button" className="primary" disabled={!file} aria-disabled={busy} onClick={save}>
            {busy && file ? 'Sedang diproses…' : 'Simpan'}
          </button>
          <button type="button" onClick={() => (changed ? setLeaving(true) : onCancel())}>Tutup</button>
        </div>
        {leaving && (
          <div className="alert" role="group" aria-label="Tutup editor">
            <p>Perubahan belum disimpan. Tutup saja?</p>
            <div className="row">
              <button type="button" className="primary" onClick={onCancel}>Ya, buang perubahan</button>
              <button type="button" onClick={() => setLeaving(false)}>Lanjut mengedit</button>
            </div>
          </div>
        )}
        {!review && alert}
        {error && !file && <button type="button" onClick={() => void open()}>Coba lagi</button>}
        <p className="hint">
          Teks dalam kurung kurawal, seperti <code>{'{nama}'}</code>, diganti dengan data saat PDF dibuat.
          {template.uploaded
            ? ' Tulis penanda baru untuk menambah kolom isian.'
            : ' Template bawaan hanya bisa memakai penanda yang ada di daftar “Sisipkan penanda”, dan bagian bersyarat.'}
        </p>
        <div className="word">
          {file && (
            <DocxEditor
              ref={editor}
              document={file}
              fonts={fonts}
              i18n={indonesian}
              locale={LOCALE}
              title={template.title}
              onSave={save}
              // Opening the file is a change with a source.
              onChange={(change) => { if (!change.source) setChanged(true); }}
              menu={MENU}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function InsertField({ template, onInsert }: { template: Template; onInsert: (text: string) => void }) {
  const fields = useMemo(() => fieldsOf(template.schema), [template]);
  const option = (name: string, label: string) => <option key={name} value={`{${name}}`}>{label}</option>;
  return (
    <select aria-label="Sisipkan penanda" value="" onChange={(event) => onInsert(event.target.value)}>
      <option value="" disabled>Sisipkan penanda…</option>
      <option value="{#nama_bagian}Isi bagian{/nama_bagian}">Bagian bersyarat</option>
      {/* A yes or no shows or hides a part, and prints nothing itself. */}
      {fields.filter((f) => f.kind !== 'list' && f.kind !== 'check').map((f) => option(f.name, f.label))}
      {fields.filter((f) => f.kind === 'list').map((list) => (
        <optgroup key={list.name} label={`Baris ${list.label.toLowerCase()}`}>
          {list.columns.map((c) => option(c.name, c.label))}
        </optgroup>
      ))}
    </select>
  );
}
