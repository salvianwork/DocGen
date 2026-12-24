import { hiddenFields, prepare } from '../../shared/prepare.mjs';

/** For example: total, more, 5000000. The comparisons are in shared/prepare.mjs. */
export interface Rule {
  field: string;
  is: string;
  value?: unknown;
}

/** The part of JSON Schema that the form understands. The README lists what a template can use. */
export interface Schema {
  type?: string;
  title?: string;
  description?: string;
  $ref?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  calculated?: Record<string, { title?: string; hidden?: boolean; if?: string; unless?: string }>;
  items?: Schema;
  definitions?: Record<string, Schema>;
  /** Decides which parts of the document are printed. */
  conditions?: Record<string, Rule>;
  /** The parts of the document that a field belongs to, when it is not used anywhere else. */
  shownIn?: string[];
  requiredWhenShown?: boolean;
  enum?: string[];
  default?: unknown;
  format?: string;
  maxItems?: number;
  maxLength?: number;
}

export type FieldKind = 'line' | 'block' | 'number' | 'date' | 'choice' | 'check' | 'list' | 'calculated';

export interface Field {
  name: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  required: boolean;
  /** Calculated only in some cases, so it is shown only when there is a value. */
  conditional?: boolean;
  initial?: unknown;
  /** For a choice. */
  options: string[];
  /** For a list: the fields of each entry. */
  columns: Field[];
  maxItems: number;
}

export type Data = Record<string, unknown>;

/** How the website writes numbers, whatever the language of the document is. */
export const LOCALE = 'id-ID';

// A text that may be longer than this gets a larger box.
const LONG_TEXT = 200;

function labelFrom(name: string): string {
  const words = name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function resolve(schema: Schema, root: Schema): Schema {
  const name = schema.$ref?.replace('#/definitions/', '');
  return name ? { ...root.definitions?.[name], ...schema } : schema;
}

function kindOf(property: Schema): FieldKind {
  if (property.type === 'array') return 'list';
  if (property.type === 'number' || property.type === 'integer') return 'number';
  if (property.type === 'boolean') return 'check';
  if (property.enum) return 'choice';
  if (property.format === 'date') return 'date';
  return (property.maxLength ?? 0) > LONG_TEXT ? 'block' : 'line';
}

export function fieldsOf(schema: Schema, root: Schema = schema): Field[] {
  const inputs = Object.entries(schema.properties ?? {}).map(([name, raw]): Field => {
    const property = resolve(raw, root);
    return {
      name,
      label: property.title ?? labelFrom(name),
      kind: kindOf(property),
      hint: raw.description,
      required: schema.required?.includes(name) || property.requiredWhenShown === true,
      initial: property.default,
      options: property.enum ?? [],
      columns: property.items ? fieldsOf(resolve(property.items, root), root) : [],
      maxItems: property.maxItems ?? Infinity,
    };
  });
  const calculated = Object.entries(schema.calculated ?? {}).filter(([, rule]) => !rule.hidden).map(([name, rule]): Field => ({
    name,
    label: rule.title ?? labelFrom(name),
    kind: 'calculated',
    required: true,
    conditional: Boolean(rule.if || rule.unless),
    options: [],
    columns: [],
    maxItems: 0,
  }));
  return [...inputs, ...calculated];
}

/** Data for an empty form: the initial values, and one empty entry in each list. */
export function emptyData(fields: Field[]): Data {
  return Object.fromEntries(fields.flatMap((f) => {
    if (f.kind === 'list') return [[f.name, [emptyData(f.columns)]]];
    return f.initial === undefined ? [] : [[f.name, f.initial]];
  }));
}

/** Leaves out what was not filled in, so that the API reports it as missing. */
export function withoutBlanks(data: Data): Data {
  const clean = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return withoutBlanks(value as Data);
    return value;
  };
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => v !== '').map(([k, v]) => [k, clean(v)]),
  );
}

/** The names of the fields that this data has no use for. */
export function hiddenIn(data: Data, schema: Schema): Set<string> {
  try {
    return hiddenFields(withoutBlanks(data), schema);
  } catch {
    return new Set();
  }
}

/** The calculated values for the data so far, as text, and which conditional parts are printed. */
export function calculate(data: Data, schema: Schema): Data {
  try {
    return prepare(withoutBlanks(data), schema, { locale: LOCALE });
  } catch {
    // Pasted JSON can have any shape. The API explains what is wrong with it.
    return {};
  }
}

/**
 * Reads a number the way Indonesians write it: "28.000.000" and "2,5".
 * A single dot that does not separate thousands is a decimal point, as in "2.5".
 * Gives back the text itself when it is not a number.
 */
export function readNumber(text: string): number | string {
  const compact = text.trim().replace(/\s/g, '');
  let plain = compact;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(compact)) plain = compact.replaceAll('.', '').replace(',', '.');
  else if (/^\d+,\d+$/.test(compact)) plain = compact.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(plain) ? Number(plain) : text;
}

export function writeNumber(value: unknown): string {
  if (typeof value !== 'number') return value === undefined || value === null ? '' : String(value);
  return new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 10 }).format(value);
}

/** Turns "items.0.unit_price" into "Barang atau jasa 1, harga satuan". */
export function nameOf(path: string, fields: Field[]): string {
  const [first = '', index, column] = path.split('.');
  const field = fields.find((f) => f.name === first);
  const label = field?.label ?? first;
  if (index === undefined) return label;
  const entry = `${label} ${Number(index) + 1}`;
  if (!column) return entry;
  const columnLabel = field?.columns.find((c) => c.name === column)?.label ?? column;
  return `${entry}, ${columnLabel.toLowerCase()}`;
}
