import { problemText, type Problem } from './api';
import type { Data, Field } from './schema';

interface FieldsProps {
  fields: Field[];
  data: Data;
  problems: Problem[];
  onChange: (data: Data) => void;
  /** Where these fields sit in the document's data, such as "items.0." */
  prefix?: string;
}

export const inputId = (path: string) => `field-${path}`;

function TextField({ field, path, value, problem, onChange }: {
  field: Field;
  path: string;
  value: unknown;
  problem?: Problem;
  onChange: (value: string) => void;
}) {
  const id = inputId(path);
  const describedBy = [problem && `${id}-problem`, field.hint && `${id}-hint`].filter(Boolean).join(' ');
  const props = {
    id,
    value: value === undefined || value === null ? '' : String(value),
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': describedBy || undefined,
    onChange: (event: { target: { value: string } }) => onChange(event.target.value),
  };
  return (
    <div className={field.multiline ? 'field wide' : 'field'}>
      <label htmlFor={id}>
        {field.label}
        {!field.required && <span className="optional"> (opsional)</span>}
      </label>
      {field.multiline ? <textarea rows={2} {...props} /> : <input type="text" autoComplete="off" {...props} />}
      {field.hint && <p className="hint" id={`${id}-hint`}>{field.hint}</p>}
      {problem && <p className="problem" id={`${id}-problem`}>Kolom ini {problemText(problem)}.</p>}
    </div>
  );
}

function ListField({ field, value, problems, onChange }: {
  field: Field;
  value: unknown;
  problems: Problem[];
  onChange: (value: Data[]) => void;
}) {
  const entries = (Array.isArray(value) ? value : []) as Data[];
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
            fields={field.columns ?? []}
            data={entry ?? {}}
            problems={problems}
            prefix={`${field.name}.${index}.`}
            onChange={(next) => onChange(entries.map((e, i) => (i === index ? next : e)))}
          />
        </div>
      ))}
      <button
        type="button"
        disabled={entries.length >= (field.maxItems ?? Infinity)}
        onClick={() => onChange([...entries, {}])}
      >
        Tambah baris
      </button>
    </fieldset>
  );
}

export function Fields({ fields, data, problems, onChange, prefix = '' }: FieldsProps) {
  return (
    <div className="fields">
      {fields.map((field) => {
        const path = prefix + field.name;
        const set = (value: unknown) => onChange({ ...data, [field.name]: value });
        return field.columns ? (
          <ListField key={path} field={field} value={data[field.name]} problems={problems} onChange={set} />
        ) : (
          <TextField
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
