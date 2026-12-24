import { COMPARISONS } from '../../shared/prepare.mjs';
import type { SuggestedField } from './api';
import { Input } from './DataForm';
import { fieldsOf, writeNumber, type Field, type FieldKind, type Rule, type Schema } from './schema';

/** A field that a rule can look at. */
export type Operand = Pick<Field, 'name' | 'label' | 'kind' | 'options' | 'required'>;

type Comparable = keyof typeof COMPARISONS;

const comparableKind = (kind: FieldKind): Comparable => {
  if (kind === 'number' || kind === 'calculated') return 'number';
  if (kind === 'date' || kind === 'choice' || kind === 'check') return kind;
  return 'text';
};

const WORDS: Record<string, string> = {
  more: 'lebih dari',
  atLeast: 'minimal',
  less: 'kurang dari',
  atMost: 'maksimal',
  equal: 'sama dengan',
  notEqual: 'tidak sama dengan',
  filled: 'diisi',
  empty: 'kosong',
};
const DATE_WORDS: Record<string, string> = { more: 'setelah', atLeast: 'mulai', less: 'sebelum', atMost: 'sampai' };
const CHECK_WORDS: Record<string, string> = { filled: 'dicentang', empty: 'tidak dicentang' };

const wordsFor = (kind: Comparable, is: string) =>
  (kind === 'date' && DATE_WORDS[is]) || (kind === 'check' && CHECK_WORDS[is]) || WORDS[is] || is;

const needsValue = (is: string) => is !== 'filled' && is !== 'empty';

/** For a new Word file, the fields come from the choices on the page. */
export const operandsIn = (fields: SuggestedField[]): Operand[] => fields
  .filter((f) => !f.columns && !f.part && !f.shownIn)
  .map((f) => ({
    name: f.name, label: f.label, kind: f.kind as FieldKind, options: f.options ?? [], required: f.required ?? false,
  }));

/** For a built-in template, they come from its form. That includes the calculated ones. */
export const operandsOf = (schema: Schema): Operand[] =>
  fieldsOf(schema).filter((f) => f.kind !== 'list' && !schema.properties?.[f.name]?.shownIn);

/** "Total lebih dari 5.000.000" */
export function ruleText(rule: Rule, operands: Operand[]): string {
  const operand = operands.find((o) => o.name === rule.field);
  const kind = comparableKind(operand?.kind ?? 'line');
  const words = `${operand?.label ?? rule.field} ${wordsFor(kind, rule.is)}`;
  if (!needsValue(rule.is)) return words;
  if (kind === 'date') {
    const date = new Date(`${String(rule.value)}T00:00:00Z`);
    return `${words} ${new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeZone: 'UTC' }).format(date)}`;
  }
  return `${words} ${kind === 'number' ? writeNumber(rule.value) : `“${String(rule.value)}”`}`;
}

/** The menus that decide when a part of the document is printed. */
export function RuleEditor({ id, label, rule, operands, onChange }: {
  id: string;
  label: string;
  rule?: Rule;
  operands: Operand[];
  onChange: (rule: Rule | undefined) => void;
}) {
  const operand = operands.find((o) => o.name === rule?.field);
  const kind = operand && comparableKind(operand.kind);
  // A field that is always filled in has no use for "filled" and "empty".
  const comparisons = kind ? COMPARISONS[kind].filter((is) => needsValue(is) || is === rule?.is
    || kind === 'check' || (!operand.required && operand.kind !== 'calculated')) : [];

  function chooseField(name: string) {
    const next = operands.find((o) => o.name === name);
    if (!next) return onChange(undefined);
    const nextKind = comparableKind(next.kind);
    const first = { number: 'more', date: 'more', choice: 'equal', text: 'equal', check: 'filled' }[nextKind];
    onChange({ field: name, is: first });
  }

  return (
    <div className="rule" role="group" aria-label={`Aturan untuk ${label}`}>
      <label htmlFor={`${id}-field`}>Tampil jika</label>
      <select id={`${id}-field`} value={rule?.field ?? ''} onChange={(event) => chooseField(event.target.value)}>
        <option value="">dicentang di form</option>
        {rule && !operand && <option value={rule.field}>{rule.field} (tidak bisa dipakai)</option>}
        {operands.map((o) => <option key={o.name} value={o.name}>{o.label}</option>)}
      </select>
      {rule && operand && kind && (
        <select
          aria-label="Perbandingan"
          value={comparisons.includes(rule.is) ? rule.is : ''}
          onChange={(event) => {
            const is = event.target.value;
            onChange({ field: rule.field, is, ...(needsValue(is) && { value: rule.value }) });
          }}
        >
          {!comparisons.includes(rule.is) && <option value="">Pilih…</option>}
          {comparisons.map((is) => <option key={is} value={is}>{wordsFor(kind, is)}</option>)}
        </select>
      )}
      {rule && operand && kind && needsValue(rule.is) && (
        <Input
          key={kind}
          field={{ ...operand, kind: kind === 'text' ? 'line' : kind, columns: [], maxItems: 0 }}
          value={rule.value}
          onChange={(value) => onChange({ ...rule, value })}
          attributes={{ id: `${id}-value`, 'aria-label': 'Nilai' }}
        />
      )}
    </div>
  );
}

/** Says which parts will be in the PDF, and why. */
export function PartsInPdf({ schema, results }: { schema: Schema; results: Record<string, unknown> }) {
  const conditions = Object.entries(schema.conditions ?? {});
  if (!conditions.length) return null;
  const operands = operandsOf(schema);
  return (
    <section className="parts" aria-label="Bagian bersyarat">
      <h3>Bagian bersyarat</h3>
      <ul>
        {conditions.map(([name, rule]) => (
          <li key={name}>
            <strong>{name.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())}: {results[name] ? 'tampil' : 'tidak tampil'}</strong>
            <span className="hint">Tampil jika {ruleText(rule, operands)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
