import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError, createPdf, getSession, getTemplates, logOut, problemText,
  type Problem, type Session, type Template,
} from './api';
import { Fields, inputId } from './DataForm';
import { Login } from './Login';
import { PdfPreview } from './PdfPreview';
import { calculate, emptyData, fieldsOf, nameOf, withoutBlanks, type Data } from './schema';

type Mode = 'form' | 'json';

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Terjadi kesalahan. Coba lagi.';

function parseData(text: string): Data {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ApiError(`JSON ini tidak valid. ${(error as Error).message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('JSON harus berupa objek, misalnya {"invoice_number": "INV-0001"}.');
  }
  return value as Data;
}

export function App() {
  const [templates, setTemplates] = useState<Template[]>();
  const [session, setSession] = useState<Session>();
  const [notice, setNotice] = useState('');
  const [loadError, setLoadError] = useState('');

  async function load() {
    setLoadError('');
    try {
      const current = await getSession();
      if (current.loggedIn) setTemplates(await getTemplates());
      setSession(current);
    } catch (error) {
      setLoadError(errorText(error));
    }
  }
  useEffect(() => { void load(); }, []);

  async function leave() {
    try {
      await logOut();
    } catch (error) {
      setLoadError(errorText(error));
      return;
    }
    // Reloading also removes the data and the PDF from this tab.
    window.location.reload();
  }

  const loggedOut = session?.loggedIn === false;
  return (
    <>
      <header>
        <h1>DocGen</h1>
        <p>Isi data, dapatkan PDF.</p>
        {session?.loginRequired && !loggedOut && (
          <button type="button" className="plain" onClick={() => void leave()}>Keluar</button>
        )}
      </header>
      {loadError && (
        <div className="message" role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={() => void load()}>Coba lagi</button>
        </div>
      )}
      {loggedOut && !loadError && <Login notice={notice} onDone={() => void load()} />}
      {/* Hidden, not removed, while logging in again, so that the data stays. */}
      {templates?.length ? (
        <div hidden={loggedOut}>
          <Workspace
            templates={templates}
            onLoginNeeded={(message) => {
              setNotice(message);
              setSession({ loginRequired: true, loggedIn: false });
            }}
          />
        </div>
      ) : !loadError && !loggedOut && (
        <main className="message"><p>{templates ? 'Belum ada template.' : 'Memuat template…'}</p></main>
      )}
    </>
  );
}

function Workspace({ templates, onLoginNeeded }: {
  templates: Template[];
  onLoginNeeded: (message: string) => void;
}) {
  const [name, setName] = useState(templates[0]!.name);
  const template = templates.find((t) => t.name === name)!;
  const fields = useMemo(() => fieldsOf(template.schema), [template]);

  const [mode, setMode] = useState<Mode>('form');
  const [data, setData] = useState<Data>(() => emptyData(fields));
  const results = useMemo(() => calculate(data, template.schema), [data, template]);
  const [json, setJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<Problem[]>([]);
  const [pdf, setPdf] = useState<{ blob: Blob; url: string; fileName: string }>();
  const [outdated, setOutdated] = useState(false);

  const alertRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const running = useRef<AbortController>(null);

  // The PDF exists only in this tab. Release it when it is replaced or the page closes.
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);
  useEffect(() => () => running.current?.abort(), []);
  useEffect(() => { if (error) alertRef.current?.focus(); }, [error, problems]);

  const clearErrors = () => { setError(''); setProblems([]); };
  const show = (next: Data) => {
    setData(next);
    setJson(JSON.stringify(withoutBlanks(next), null, 2));
    setOutdated(true);
  };

  function changeTemplate(next: string) {
    running.current?.abort();
    setName(next);
    setPdf(undefined);
    clearErrors();
    show(emptyData(fieldsOf(templates.find((t) => t.name === next)!.schema)));
  }

  function changeMode(next: Mode) {
    if (next === mode) return;
    if (next === 'form') {
      try {
        setData({ ...emptyData(fields), ...parseData(json) });
      } catch (problem) {
        setProblems([]);
        setError(errorText(problem));
        return;
      }
    } else {
      setJson(JSON.stringify(withoutBlanks(data), null, 2));
    }
    clearErrors();
    setMode(next);
  }

  async function generate() {
    const controller = new AbortController();
    running.current = controller;
    clearErrors();
    setBusy(true);
    try {
      const input = mode === 'json' ? parseData(json) : withoutBlanks(data);
      const blob = await createPdf(template.name, input, controller.signal);
      if (controller.signal.aborted) return;
      setPdf({ blob, url: URL.createObjectURL(blob), fileName: `${template.name}.pdf` });
      setOutdated(false);
      // On a narrow screen the preview is below the form, out of sight.
      if (window.matchMedia('(max-width: 900px)').matches) previewRef.current?.scrollIntoView();
    } catch (problem) {
      if (controller.signal.aborted) return;
      if (problem instanceof ApiError && problem.code === 'login_needed') {
        onLoginNeeded(problem.message);
        return;
      }
      setProblems(problem instanceof ApiError ? problem.problems : []);
      setError(errorText(problem));
    } finally {
      if (running.current === controller) setBusy(false);
    }
  }

  return (
    <main className="workspace">
      <form
        noValidate
        aria-label="Data dokumen"
        onSubmit={(event) => { event.preventDefault(); if (!busy) void generate(); }}
      >
        <div className="toolbar">
          <div className="field">
            <label htmlFor="template">Dokumen</label>
            <select id="template" value={name} onChange={(event) => changeTemplate(event.target.value)}>
              {templates.map((t) => <option key={t.name} value={t.name}>{t.title}</option>)}
            </select>
          </div>
          <div className="modes" role="group" aria-label="Cara mengisi data">
            <button type="button" aria-pressed={mode === 'form'} onClick={() => changeMode('form')}>Form</button>
            <button type="button" aria-pressed={mode === 'json'} onClick={() => changeMode('json')}>JSON</button>
          </div>
        </div>
        <div className="quick">
          <button type="button" className="plain" onClick={() => { clearErrors(); show(template.sample); }}>
            Isi dengan data contoh
          </button>
          <button type="button" className="plain" onClick={() => { clearErrors(); show(emptyData(fields)); }}>
            Kosongkan
          </button>
        </div>

        {error && (
          <div className="alert" role="alert" tabIndex={-1} ref={alertRef}>
            <p>{error}</p>
            {problems.length > 0 && (
              <ul>
                {problems.map((p) => (
                  <li key={p.field + p.message}>
                    {mode === 'form' && document.getElementById(inputId(p.field)) ? (
                      <button type="button" className="plain" onClick={() => document.getElementById(inputId(p.field))?.focus()}>
                        {nameOf(p.field, fields)}
                      </button>
                    ) : <strong>{nameOf(p.field, fields)}</strong>} {problemText(p)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {mode === 'form' ? (
          <Fields
            fields={fields}
            data={data}
            results={results}
            problems={problems}
            onChange={(next) => { setData(next); setOutdated(true); }}
          />
        ) : (
          <div className="field">
            <label htmlFor="json">Data dalam JSON</label>
            <textarea
              id="json"
              className="code"
              rows={24}
              spellCheck={false}
              value={json}
              onChange={(event) => { setJson(event.target.value); setOutdated(true); }}
            />
          </div>
        )}

        <div className="submit">
          <button type="submit" className="primary" aria-disabled={busy}>
            {busy ? 'Sedang membuat PDF…' : 'Buat PDF'}
          </button>
        </div>
      </form>

      <section className="preview" aria-label="Pratinjau" ref={previewRef}>
        {pdf ? (
          <>
            <div className="actions">
              <p role="status">{outdated ? 'Data sudah berubah. Buat PDF lagi untuk memperbaruinya.' : 'PDF Anda sudah siap.'}</p>
              <a className="button" href={pdf.url} target="_blank" rel="noreferrer">Buka</a>
              <a className="button primary" href={pdf.url} download={pdf.fileName}>Unduh</a>
            </div>
            <PdfPreview key={pdf.url} file={pdf.blob} />
          </>
        ) : (
          <div className="empty">
            <div className="sheet" aria-hidden="true"><i /><i /><i /><i /><i /></div>
            <p>PDF Anda akan tampil di sini.</p>
            <p className="hint">DocGen tidak menyimpannya, jadi unduh dulu sebelum menutup halaman.</p>
          </div>
        )}
      </section>
    </main>
  );
}
