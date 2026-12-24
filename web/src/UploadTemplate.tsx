import { useId, useRef, useState, type DragEvent } from 'react';
import {
  ApiError, fileProblemText, inspectTemplate, saveTemplate, templateFileUrl,
  type FileProblem, type SuggestedField,
} from './api';
import { operandsIn, RuleEditor, type Operand } from './conditions';

const KINDS = [
  ['line', 'Teks singkat'],
  ['block', 'Teks panjang'],
  ['date', 'Tanggal'],
  ['number', 'Angka'],
  ['choice', 'Pilihan'],
] as const;

export const MAX_BYTES = 10 * 1024 * 1024;

export function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new ApiError('File tidak bisa dibaca. Coba pilih lagi.'));
    reader.readAsDataURL(file);
  });
}

interface Props {
  onSaved: (name: string) => void;
  onCancel: () => void;
  onLoginNeeded: (message: string) => void;
}

export function UploadTemplate({ onSaved, onCancel, onLoginNeeded }: Props) {
  const [file, setFile] = useState<{ name: string; docx: string }>();
  const [title, setTitle] = useState('');
  const [fields, setFields] = useState<SuggestedField[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<FileProblem[]>([]);
  // Only the newest choice counts when someone picks a second file quickly.
  const latest = useRef(0);

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setProblems([]);
    try {
      await work();
    } catch (problem) {
      if (problem instanceof ApiError && problem.code === 'login_needed') onLoginNeeded(problem.message);
      else if (problem instanceof ApiError) {
        setError(problem.message);
        setProblems(problem.fileProblems);
      } else setError('Terjadi kesalahan. Coba lagi.');
    } finally {
      setBusy(false);
    }
  }

  function choose(chosen: File | undefined) {
    if (!chosen) return;
    const turn = ++latest.current;
    setFile(undefined);
    setFields([]);
    void attempt(async () => {
      if (!/\.docx$/i.test(chosen.name)) {
        throw new ApiError('Pilih file Word berakhiran .docx. Untuk file .doc, simpan dulu sebagai .docx di Word.');
      }
      if (chosen.size > MAX_BYTES) throw new ApiError('File terlalu besar. Batasnya 10 MB.');
      const docx = await toBase64(chosen);
      const found = await inspectTemplate(docx);
      if (turn !== latest.current) return;
      setFile({ name: chosen.name, docx });
      setFields(found);
      setTitle((current) => current || chosen.name.replace(/\.docx$/i, '').replaceAll('_', ' '));
    });
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  }

  function save() {
    void attempt(async () => {
      if (!title.trim()) throw new ApiError('Isi dulu nama template.');
      onSaved(await saveTemplate(title, file!.docx, fields));
    });
  }

  return (
    <main className="upload">
      <form
        noValidate
        aria-label="Upload template"
        onSubmit={(event) => { event.preventDefault(); if (!busy && file) save(); }}
      >
        <h2>Upload template</h2>
        <label
          className={dragging ? 'drop dragging' : 'drop'}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
        >
          <input
            type="file"
            accept=".docx"
            onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ''; }}
          />
          <strong>{file ? file.name : 'Pilih file Word (.docx)'}</strong>
          <span>{file ? 'Klik untuk mengganti file' : 'atau tarik file ke sini'}</span>
        </label>

        {error && <FileProblems message={error} problems={problems} />}

        {file && (
          <>
            <div className="field">
              <label htmlFor="template-title">Nama template</label>
              <input id="template-title" type="text" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <h3>Kolom yang ditemukan</h3>
              <p className="hint">Cek jenis setiap kolom. Tanggal akan memakai kalender, dan angka diberi titik pemisah. <a href="#panduan-kolom">Lihat panduan</a></p>
              <FieldChoices fields={fields} onChange={setFields} />
            </div>
          </>
        )}

        <div className="row">
          <button type="submit" className="primary" disabled={!file} aria-disabled={busy}>
            {busy ? 'Sedang diproses…' : 'Simpan template'}
          </button>
          <button type="button" onClick={onCancel}>Batal</button>
        </div>
      </form>

      <aside aria-label="Cara membuat template">
        <h3>Cara membuat template</h3>
        <p>Di Word, tulis penanda dalam kurung kurawal di bagian yang isinya berubah. Format teksnya ikut terbawa ke PDF.</p>
        <dl>
          <dt><code>{'{nama_pelanggan}'}</code></dt>
          <dd>Menjadi satu kolom isian. Pakai huruf, angka, spasi, atau garis bawah.</dd>
          <dt><code>{'{#barang}{nama}'}</code> … <code>{'{harga}{/barang}'}</code></dt>
          <dd>Baris tabel yang bisa ditambah. Tulis pembuka di sel pertama dan penutup di sel terakhir pada baris yang sama.</dd>
          <dt><code>{'{#catatan}Catatan: {catatan}{/catatan}'}</code></dt>
          <dd>Bagian opsional. Tidak muncul di PDF kalau catatan kosong.</dd>
          <dt><code>{'{#lunas}LUNAS{/lunas}{^lunas}BELUM LUNAS{/lunas}'}</code></dt>
          <dd>Bagian bersyarat. Setelah upload, pilih aturannya, misalnya status sama dengan Lunas. <a href="#panduan-kondisi">Lihat panduan</a></dd>
        </dl>
        <p><a href={templateFileUrl('invoice')}>Unduh contoh: template invoice</a></p>
      </aside>
    </main>
  );
}

export function FileProblems({ message, problems }: { message: string; problems: FileProblem[] }) {
  return (
    <div className="alert" role="alert">
      <p>{message}</p>
      {problems.length > 0 && (
        <ul>
          {problems.map((p, index) => (
            <li key={index}>{p.text && <><code>{p.text}</code>: </>}{fileProblemText(p)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Turns a list into a part with a condition. Its columns become fields of their own. */
function listToPart(fields: SuggestedField[], list: SuggestedField): SuggestedField[] {
  const known = new Set(fields.map((f) => f.name));
  return fields.flatMap((f): SuggestedField[] => {
    if (f === list) {
      const added = list.columns!.filter((c) => !known.has(c.name)).map((c) => ({ ...c, shownIn: [list.name] }));
      return [{ name: f.name, label: f.label, isNew: f.isNew, part: true, canBeList: true }, ...added];
    }
    const isShared = f.shownIn && list.columns!.some((c) => c.name === f.name);
    return [isShared ? { ...f, shownIn: [...f.shownIn!, list.name] } : f];
  });
}

function partToList(fields: SuggestedField[], part: SuggestedField): SuggestedField[] {
  const columns = fields.filter((f) => f.shownIn?.includes(part.name)).map(({ shownIn, ...column }) => column);
  return fields.flatMap((f): SuggestedField[] => {
    if (f === part) return [{ name: f.name, label: f.label, isNew: f.isNew, required: true, columns }];
    if (!f.shownIn?.includes(part.name)) return [f];
    const shownIn = f.shownIn.filter((name) => name !== part.name);
    return shownIn.length ? [{ ...f, shownIn }] : [];
  });
}

function PartOf({ field, fields }: { field: SuggestedField; fields: SuggestedField[] }) {
  if (!field.shownIn) return null;
  const names = field.shownIn.map((part) => {
    const label = fields.find((f) => f.name === part.replace('^', ''))?.label ?? part;
    return part.startsWith('^') ? `${label} tidak tampil` : `${label} tampil`;
  });
  return <p className="hint">Muncul di form hanya kalau {names.join(' atau ')}.</p>;
}

function SectionKind({ field, onChange }: { field: SuggestedField; onChange: () => void }) {
  return (
    <select aria-label={`Jenis bagian ${field.label}`} value={field.part ? 'part' : 'list'} onChange={onChange}>
      <option value="list">Daftar yang barisnya bisa ditambah</option>
      <option value="part">Bagian bersyarat</option>
    </select>
  );
}

/** One option on each line. Keeps the text as typed, so that spaces and new lines can be entered. */
function Options({ id, field, onChange }: { id: string; field: SuggestedField; onChange: (options: string[]) => void }) {
  const [text, setText] = useState((field.options ?? []).join('\n'));
  return (
    <div className="options">
      <label htmlFor={id}>Pilihan untuk {field.label.toLowerCase()}</label>
      <textarea
        id={id}
        rows={3}
        placeholder={'Lunas\nBelum lunas'}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          onChange([...new Set(event.target.value.split('\n').map((line) => line.trim()).filter(Boolean))]);
        }}
      />
      <p className="hint">Satu pilihan di setiap baris.</p>
    </div>
  );
}

export function FieldChoices({ fields, onChange, operands = operandsIn(fields), inList = false }: {
  fields: SuggestedField[];
  onChange: (fields: SuggestedField[]) => void;
  /** What the rules can look at. Without it, that is the fields themselves. */
  operands?: Operand[];
  inList?: boolean;
}) {
  const formId = useId();
  const update = (index: number, change: Partial<SuggestedField>) =>
    onChange(fields.map((f, i) => (i === index ? { ...f, ...change } : f)));
  return (
    <ul className="choices">
      {fields.map((field, index) => {
        const id = `${formId}-${index}`;
        if (field.part) {
          return (
            <li key={field.name}>
              <strong>{field.label}</strong> {field.isNew && <NewTag />}
              {field.canBeList
                ? <SectionKind field={field} onChange={() => onChange(partToList(fields, field))} />
                : <span className="hint">bagian bersyarat</span>}
              <RuleEditor
                id={id}
                label={field.label}
                rule={field.rule}
                operands={operands.filter((o) => !fields.some((f) => f.part && f.name === o.name))}
                onChange={(rule) => update(index, { rule })}
              />
            </li>
          );
        }
        if (field.columns) {
          return (
            <li key={field.name}>
              <strong>{field.label}</strong> {field.isNew && <NewTag />}
              <SectionKind field={field} onChange={() => onChange(listToPart(fields, field))} />
              <FieldChoices inList fields={field.columns} onChange={(columns) => update(index, { columns })} />
            </li>
          );
        }
        return (
          <li key={field.name} className="choice">
            <label htmlFor={id}>{field.label} {field.isNew && <NewTag />}</label>
            <select id={id} value={field.kind} onChange={(e) => update(index, { kind: e.target.value })}>
              {KINDS.map(([kind, name]) => <option key={kind} value={kind}>{name}</option>)}
            </select>
            <label className="check">
              <input
                type="checkbox"
                aria-label={`${field.label} wajib diisi`}
                checked={field.required}
                onChange={(e) => update(index, { required: e.target.checked })}
              />
              Wajib
            </label>
            {field.kind === 'choice' && (
              <Options id={`${id}-options`} field={field} onChange={(options) => update(index, { options })} />
            )}
            {!inList && <PartOf field={field} fields={fields} />}
          </li>
        );
      })}
    </ul>
  );
}

const NewTag = () => <span className="new">Baru </span>;
