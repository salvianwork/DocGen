/** The part of JSON Schema that the form understands: text fields, and lists of text fields. */
export interface Schema {
  type?: string;
  title?: string;
  description?: string;
  $ref?: string;
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  definitions?: Record<string, Schema>;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
}

export interface Field {
  name: string;
  label: string;
  hint?: string;
  required: boolean;
  /** Text that may be long or have line breaks gets a larger box. */
  multiline: boolean;
  /** Set for a list: the fields of each entry. */
  columns?: Field[];
  maxItems?: number;
}

export type Data = Record<string, unknown>;

const LONG_TEXT = 200;

function labelFrom(name: string): string {
  const words = name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function resolve(schema: Schema, root: Schema): Schema {
  const name = schema.$ref?.replace('#/definitions/', '');
  return name ? { ...root.definitions?.[name], ...schema } : schema;
}

export function fieldsOf(schema: Schema, root: Schema = schema): Field[] {
  return Object.entries(schema.properties ?? {}).map(([name, raw]) => {
    const property = resolve(raw, root);
    return {
      name,
      label: property.title ?? labelFrom(name),
      hint: raw.description,
      required: schema.required?.includes(name) ?? false,
      multiline: (property.maxLength ?? 0) > LONG_TEXT,
      columns: property.type === 'array' && property.items
        ? fieldsOf(resolve(property.items, root), root)
        : undefined,
      maxItems: property.maxItems,
    };
  });
}

/** Data for an empty form: one empty entry in each list. */
export function emptyData(fields: Field[]): Data {
  return Object.fromEntries(
    fields.filter((f) => f.columns).map((f) => [f.name, [{}]]),
  );
}

/** Leaves out text that was not filled in, so that the API reports it as missing. */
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

/** Turns "items.0.unit_price" into "Barang atau jasa 1, harga satuan". */
export function nameOf(path: string, fields: Field[]): string {
  const [first = '', index, column] = path.split('.');
  const field = fields.find((f) => f.name === first);
  const label = field?.label ?? first;
  if (index === undefined) return label;
  const entry = `${label} ${Number(index) + 1}`;
  if (!column) return entry;
  const columnLabel = field?.columns?.find((c) => c.name === column)?.label ?? column;
  return `${entry}, ${columnLabel.toLowerCase()}`;
}
