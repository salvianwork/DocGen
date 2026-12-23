import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, createPdf, getTemplates, type Problem, type Template } from './api';
import { Fields, inputId } from './DataForm';
import { emptyData, fieldsOf, nameOf, withoutBlanks, type Data } from './schema';

type Mode = 'form' | 'json';

const errorText = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again.';

function parseData(text: string): Data {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new ApiError(`This is not valid JSON. ${(error as Error).message}`);
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('The JSON must be an object, such as {"invoice_number": "INV-0001"}.');
  }
  return value as Data;
}

export function App() {
  const [templates, setTemplates] = useState<Template[]>();
  const [loadError, setLoadError] = useState('');

  const load = () => {
    setLoadError('');
    getTemplates().then(setTemplates, (error: unknown) => setLoadError(errorText(error)));
  };
  useEffect(load, []);

  return (
    <>
      <header><h1>DocGen</h1><p>Fill in the data, get a PDF.</p></header>
      {templates?.length ? <Workspace templates={templates} /> : (
        <main className="message">
          {loadError ? (
            <div role="alert"><p>{loadError}</p><button type="button" onClick={load}>Try again</button></div>
          ) : <p>{templates ? 'There are no templates yet.' : 'Loading templates…'}</p>}
        </main>
      )}
    </>
  );
}

function Workspace({ templates }: { templates: Template[] }) {
  const [name, setName] = useState(templates[0]!.name);
  const template = templates.find((t) => t.name === name)!;
  const fields = useMemo(() => fieldsOf(template.schema), [template]);

  const [mode, setMode] = useState<Mode>('form');
  const [data, setData] = useState<Data>(() => emptyData(fields));
  const [json, setJson] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [problems, setProblems] = useState<Problem[]>([]);
  const [pdf, setPdf] = useState<{ url: string; fileName: string }>();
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
      setPdf({ url: URL.createObjectURL(blob), fileName: `${template.name}.pdf` });
      setOutdated(false);
      // On a narrow screen the preview is below the form, out of sight.
      if (window.matchMedia('(max-width: 900px)').matches) previewRef.current?.scrollIntoView();
    } catch (problem) {
      if (controller.signal.aborted) return;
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
        aria-label="Document data"
        onSubmit={(event) => { event.preventDefault(); if (!busy) void generate(); }}
      >
        <div className="toolbar">
          <div className="field">
            <label htmlFor="template">Document</label>
            <select id="template" value={name} onChange={(event) => changeTemplate(event.target.value)}>
              {templates.map((t) => <option key={t.name} value={t.name}>{t.title}</option>)}
            </select>
          </div>
          <div className="modes" role="group" aria-label="How to enter the data">
            <button type="button" aria-pressed={mode === 'form'} onClick={() => changeMode('form')}>Form</button>
            <button type="button" aria-pressed={mode === 'json'} onClick={() => changeMode('json')}>JSON</button>
          </div>
        </div>
        <div className="quick">
          <button type="button" className="plain" onClick={() => { clearErrors(); show(template.sample); }}>
            Fill with sample data
          </button>
          <button type="button" className="plain" onClick={() => { clearErrors(); show(emptyData(fields)); }}>
            Clear all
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
                    ) : <strong>{nameOf(p.field, fields)}</strong>} {p.message}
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
            problems={problems}
            onChange={(next) => { setData(next); setOutdated(true); }}
          />
        ) : (
          <div className="field">
            <label htmlFor="json">Data as JSON</label>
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
            {busy ? 'Making the PDF…' : 'Make the PDF'}
          </button>
        </div>
      </form>

      <section className="preview" aria-label="Preview" ref={previewRef}>
        {pdf ? (
          <>
            <div className="actions">
              <p role="status">{outdated ? 'The data has changed. Make the PDF again to update it.' : 'Your PDF is ready.'}</p>
              <a className="button" href={pdf.url} target="_blank" rel="noreferrer">Open</a>
              <a className="button primary" href={pdf.url} download={pdf.fileName}>Download</a>
            </div>
            <iframe title="PDF preview" src={`${pdf.url}#navpanes=0&view=FitH`} />
          </>
        ) : (
          <div className="empty">
            <div className="sheet" aria-hidden="true"><i /><i /><i /><i /><i /></div>
            <p>Your PDF will show here.</p>
            <p className="hint">DocGen does not keep it, so download it before you leave.</p>
          </div>
        )}
      </section>
    </main>
  );
}
