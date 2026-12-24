import { useState } from 'react';
import { problemText, type Problem } from './api';
import { emptyData, readNumber, writeNumber, type Data, type Field } from './schema';

interface FieldsProps {
  fields: Field[];
  data: Data;
  /** The same data as text, with the calculated values. */
  results: Data;
  problems: Problem[];
  onChange: (data: Data) => void;
  /** Where these fields sit in the document's data, such as "items.0." */
  prefix?: string;
}

// Names from Word files can have spaces, which an id cannot.
export const inputId = (path: string) => `field-${path.replaceAll(' ', '-')}`;

interface InputProps {
  field: Field;
  value: unknown;
  onChange: (value: unknown) => void;
  attributes: { id: string; 'aria-label'?: string; 'aria-invalid'?: true; 'aria-describedby'?: string };
}

/** Shows "28.000.000" once the person has finished typing. */
function NumberInput({ value, onChange, attributes }: InputProps) {
  const [typing, setTyping] = useState<string>();
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      {...attributes}
      value={typing ?? writeNumber(value)}
      onFocus={() => setTyping(writeNumber(value))}
      onBlur={() => setTyping(undefined)}
      onChange={(event) => {
        setTyping(event.target.value);
        onChange(readNumber(event.target.value));
      }}
    />
  );
}

export function Input(props: InputProps) {
  const { field, value, onChange, attributes } = props;
  if (field.kind === 'number') return <NumberInput {...props} />;
  const common = {
    ...attributes,
    value: value === undefined || value === null ? '' : String(value),
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  if (field.kind === 'block') return <textarea rows={2} {...common} />;
  if (field.kind === 'date') return <input type="date" min="1900-01-01" max="2999-12-31" {...common} />;
  if (field.kind === 'choice') {
    return (
      <select {...common}>
        <option value="">Pilih…</option>
        {field.options.map((option) => <option key={option}>{option}</option>)}
      </select>
    );
  }
  return <input type="text" autoComplete="off" {...common} />;
}

function InputField({ field, path, value, problem, onChange }: {
  field: Field;
  path: string;
  value: unknown;
  problem?: Problem;
  onChange: (value: unknown) => void;
}) {
  const id = inputId(path);
  const describedBy = [problem && `${id}-problem`, field.hint && `${id}-hint`].filter(Boolean).join(' ');
  return (
    <div className={field.kind === 'block' ? 'field wide' : 'field'}>
      <label htmlFor={id}>
        {field.label}
        {!field.required && <span className="optional"> (opsional)</span>}
      </label>
      <Input
        field={field}
        value={value}
        onChange={onChange}
        attributes={{
          id,
          'aria-invalid': problem ? true : undefined,
          'aria-describedby': describedBy || undefined,
        }}
      />
      {field.hint && <p className="hint" id={`${id}-hint`}>{field.hint}</p>}
      {problem && <p className="problem" id={`${id}-problem`}>Kolom ini {problemText(problem)}.</p>}
    </div>
  );
}

function CheckField({ field, path, value, problem, onChange }: {
  field: Field;
  path: string;
  value: unknown;
  problem?: Problem;
  onChange: (value: boolean) => void;
}) {
  const id = inputId(path);
  return (
    <div className="field wide">
      <label className="check" htmlFor={id}>
        <input
          type="checkbox"
          id={id}
          checked={value === true}
          aria-describedby={field.hint && `${id}-hint`}
          onChange={(event) => onChange(event.target.checked)}
        />
        {field.label}
      </label>
      {field.hint && <p className="hint" id={`${id}-hint`}>{field.hint}</p>}
      {problem && <p className="problem">Kolom ini {problemText(problem)}.</p>}
    </div>
  );
}

function CalculatedField({ field, path, value }: { field: Field; path: string; value: unknown }) {
  const id = inputId(path);
  return (
    <div className="field">
      <label htmlFor={id}>{field.label}</label>
      <output id={id} aria-live="off">{value ? String(value) : '–'}</output>
    </div>
  );
}

function ListField({ field, value, results, problems, onChange }: {
  field: Field;
  value: unknown;
  results: unknown;
  problems: Problem[];
  onChange: (value: Data[]) => void;
}) {
  const entries = (Array.isArray(value) ? value : []) as Data[];
  const entryResults = (Array.isArray(results) ? results : []) as Data[];
  const problem = problems.find((p) => p.field === field.name);
  return (
    <fieldset className="list wide" id={inputId(field.name)} tabIndex={-1}>
      <legend>{field.label}</legend>
      {problem && <p className="problem">Daftar ini {problemText(problem)}.</p>}
      {entries.map((entry, index) => (
        // Entries have no identity of their own, and every input is controlled, so the index is safe.
        <div className="entry" key={index} role="group" aria-label={`${field.label} ${index + 1}`}>
          <div className="entry-head">
            <span>{index + 1}</span>
            <button
              type="button"
              className="plain"
              aria-label={`Hapus ${field.label.toLowerCase()} ${index + 1}`}
              disabled={entries.length === 1}
              onClick={() => onChange(entries.filter((_, i) => i !== index))}
            >
              Hapus
            </button>
          </div>
          <Fields
            fields={field.columns}
            data={entry ?? {}}
            results={entryResults[index] ?? {}}
            problems={problems}
            prefix={`${field.name}.${index}.`}
            onChange={(next) => onChange(entries.map((e, i) => (i === index ? next : e)))}
          />
        </div>
      ))}
      <button
        type="button"
        disabled={entries.length >= field.maxItems}
        onClick={() => onChange([...entries, emptyData(field.columns)])}
      >
        Tambah baris
      </button>
    </fieldset>
  );
}

export function Fields({ fields, data, results, problems, onChange, prefix = '' }: FieldsProps) {
  return (
    <div className="fields">
      {fields.map((field) => {
        const path = prefix + field.name;
        const set = (value: unknown) => onChange({ ...data, [field.name]: value });
        if (field.kind === 'calculated') {
          if (field.conditional && !results[field.name]) return null;
          return <CalculatedField key={path} field={field} path={path} value={results[field.name]} />;
        }
        if (field.kind === 'list') {
          return (
            <ListField
              key={path}
              field={field}
              value={data[field.name]}
              results={results[field.name]}
              problems={problems}
              onChange={set}
            />
          );
        }
        const SingleField = field.kind === 'check' ? CheckField : InputField;
        return (
          <SingleField
            key={path}
            field={field}
            path={path}
            value={data[field.name]}
            problem={problems.find((p) => p.field === path)}
            onChange={set}
          />
        );
      })}
    </div>
  );
}
