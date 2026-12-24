import { useEffect, useState } from 'react';
import {
  ApiError, getTemplateFile, inspectTemplate, replaceTemplateFile, type FileProblem, type SuggestedField, type Template,
} from './api';
import { operandsOf } from './conditions';
import { FieldChoices, FileProblems, toBase64 } from './UploadTemplate';

interface Props {
  template: Template;
  onSaved: () => void;
  onCancel: () => void;
  onLoginNeeded: (message: string) => void;
}

/** Changes the kinds and the rules of a template, and leaves its Word file as it is. */
export function TemplateRules({ template, onSaved, onCancel, onLoginNeeded }: Props) {
  const [docx, setDocx] = useState('');
  const [fields, setFields] = useState<SuggestedField[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<FileProblem[]>([]);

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

  const open = () => attempt(async () => {
    const file = await toBase64(new Blob([await getTemplateFile(template.name) as BlobPart]));
    setFields(await inspectTemplate(file, template.name));
    setDocx(file);
  });
  useEffect(() => { void open(); }, []);

  const save = () => attempt(async () => {
    await replaceTemplateFile(template.name, docx, fields);
    onSaved();
  });

  return (
    <main className="editor">
      <form
        noValidate
        aria-label="Kolom dan aturan"
        onSubmit={(event) => { event.preventDefault(); if (!busy && fields?.length) void save(); }}
      >
        <h2>{template.uploaded ? 'Kolom dan aturan' : 'Aturan tampil'}</h2>
        {error && <FileProblems message={error} problems={problems} />}
        {!fields && (error
          ? <div><button type="button" onClick={() => void open()}>Coba lagi</button></div>
          : <p>Memuat template…</p>)}
        {fields && fields.length === 0 && (
          <p>
            Template ini belum punya bagian bersyarat. Buka <strong>Edit template</strong>, lalu tulis misalnya{' '}
            <code>{'{#meterai}Tempel meterai di sini{/meterai}'}</code>. <a href="#panduan-kondisi">Lihat panduan</a>
          </p>
        )}
        {fields && fields.length > 0 && (
          <>
            <p>
              Atur {template.uploaded ? 'jenis setiap kolom dan ' : ''}kapan setiap bagian bersyarat tampil di PDF.{' '}
              <a href="#panduan-kondisi">Lihat panduan</a>
            </p>
            <FieldChoices
              fields={fields}
              operands={template.uploaded ? undefined : operandsOf(template.schema)}
              onChange={setFields}
            />
          </>
        )}
        <div className="row">
          <button type="submit" className="primary" disabled={!fields?.length} aria-disabled={busy}>
            {busy && fields ? 'Sedang disimpan…' : 'Simpan aturan'}
          </button>
          <button type="button" onClick={onCancel}>Batal</button>
        </div>
      </form>
    </main>
  );
}
