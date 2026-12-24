// Used by the API and by the website, so that both always show the same numbers.
//
// Money is calculated with whole numbers (BigInt) and never with floating point.
// A decimal is { units, scale }: 12.50 is { units: 1250n, scale: 2 }.

const MAX_DECIMALS = 4;

// The standard lists two decimals for these currencies, but nobody writes them.
const DECIMALS = { IDR: 0 };

function currencyDecimals(currency) {
  try {
    return DECIMALS[currency] ?? new Intl.NumberFormat('en', { style: 'currency', currency })
      .resolvedOptions().maximumFractionDigits;
  } catch {
    return 2;
  }
}

function toDecimal(value) {
  const match = typeof value === 'number' ? /^(\d+)(?:\.(\d+))?$/.exec(String(value)) : null;
  if (!match) return undefined;
  const [, whole, fraction = ''] = match;
  return { units: BigInt(whole + fraction), scale: fraction.length };
}

/** Rounds halves up, which is what people expect on an invoice. */
function round({ units, scale }, decimals) {
  if (scale <= decimals) return { units: units * 10n ** BigInt(decimals - scale), scale: decimals };
  const divisor = 10n ** BigInt(scale - decimals);
  return { units: (units + divisor / 2n) / divisor, scale: decimals };
}

const multiply = (a, b) => ({ units: a.units * b.units, scale: a.scale + b.scale });
const add = (a, b) => {
  const scale = Math.max(a.scale, b.scale);
  return { units: round(a, scale).units + round(b, scale).units, scale };
};
const ZERO = { units: 0n, scale: 0 };

function toText({ units, scale }) {
  const digits = String(units).padStart(scale + 1, '0');
  return scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits;
}

export function resolve(schema, root) {
  const name = schema.$ref?.replace('#/definitions/', '');
  return name ? { ...root.definitions[name], ...schema } : schema;
}

/** What a condition can check, for each kind of field. */
export const COMPARISONS = {
  number: ['more', 'atLeast', 'less', 'atMost', 'equal', 'notEqual', 'filled', 'empty'],
  date: ['more', 'atLeast', 'less', 'atMost', 'equal', 'notEqual', 'filled', 'empty'],
  choice: ['equal', 'notEqual', 'filled', 'empty'],
  text: ['equal', 'notEqual', 'filled', 'empty'],
  check: ['filled', 'empty'],
};

const plainText = (value) => String(value ?? '').trim().toLowerCase();

/** Below, at or above 0, like a sort function. Gives undefined when there is nothing to compare. */
function compare(value, decimal, expected) {
  if (typeof expected === 'number') {
    const limit = toDecimal(expected);
    if (!decimal || !limit) return undefined;
    const scale = Math.max(decimal.scale, limit.scale);
    const difference = round(decimal, scale).units - round(limit, scale).units;
    return difference === 0n ? 0 : difference < 0n ? -1 : 1;
  }
  const [a, b] = [plainText(value), plainText(expected)];
  if (!a) return undefined;
  // Dates are written as 2027-01-31, so their text sorts the same way.
  return a === b ? 0 : a < b ? -1 : 1;
}

/** Whether a rule holds. An empty field only passes "empty" and "notEqual". */
function holds({ is, value: expected }, value, decimal) {
  const filled = Boolean(decimal) || value === true || (typeof value === 'string' && value.trim() !== '');
  if (is === 'filled') return filled;
  if (is === 'empty') return !filled;
  const order = compare(value, decimal, expected);
  if (is === 'notEqual') return order !== 0;
  if (order === undefined) return false;
  switch (is) {
    case 'equal': return order === 0;
    case 'more': return order > 0;
    case 'atLeast': return order >= 0;
    case 'less': return order < 0;
    case 'atMost': return order <= 0;
    default: throw new Error(`Unknown comparison: ${is}`);
  }
}

const OPERATIONS = {
  multiply: ([a, b], values) => values[a] && values[b] && multiply(values[a], values[b]),
  // Only the first value has to be there. Without the others, nothing is added or taken off.
  add: ([first, ...others], values) => values[first]
    && others.reduce((total, name) => add(total, values[name] ?? ZERO), values[first]),
  // Gives nothing when more is taken off than there is.
  subtract: ([first, ...others], values) => {
    if (!values[first]) return undefined;
    const off = others.reduce((total, name) => add(total, values[name] ?? ZERO), ZERO);
    const left = add(values[first], { ...off, units: -off.units });
    return left.units < 0n ? undefined : left;
  },
  // A missing rate means that nothing is charged.
  percentOf: ([rate, base], values) => values[base]
    && multiply(multiply(values[rate] ?? ZERO, values[base]), { units: 1n, scale: 2 }),
  // The part of an amount that is tax, when the amount already includes it.
  includedPercent: ([rate, total], values) => {
    if (!values[total]) return undefined;
    const { units, scale } = values[rate] ?? ZERO;
    const divisor = 100n * 10n ** BigInt(scale) + units;
    // Enough decimals for the rounding that follows.
    const extra = 6;
    return {
      units: (values[total].units * units * 10n ** BigInt(extra)) / divisor,
      scale: values[total].scale + extra,
    };
  },
  sum: (path, values) => {
    const [list, column] = path.split('.');
    const amounts = (values[list] ?? []).map((entry) => entry[column]).filter(Boolean);
    return amounts.length ? amounts.reduce(add) : undefined;
  },
};

/** The number that a "calculated" rule gives, or undefined while something is missing. */
function apply(rule, values) {
  const operation = Object.keys(OPERATIONS).find((name) => name in rule);
  if (!operation) throw new Error(`Unknown calculation: ${JSON.stringify(rule)}`);
  return OPERATIONS[operation](rule[operation], values);
}

/**
 * Adds the calculated values and turns every value into the text to print.
 * Also takes data that is not complete yet, and leaves out what it cannot calculate.
 */
export function prepare(data, schema, { locale = schema.locale ?? 'en-GB' } = {}) {
  const moneyDecimals = currencyDecimals(data.currency ?? schema.currency);
  const number = (decimal, minimumFractionDigits = 0) => new Intl.NumberFormat(locale, {
    minimumFractionDigits,
    maximumFractionDigits: Math.max(minimumFractionDigits, MAX_DECIMALS),
  }).format(toText(decimal));

  function text(value, property) {
    // Decides whether a {#name} part is shown.
    if (typeof value === 'boolean') return value;
    const decimal = toDecimal(value);
    if (decimal) return number(decimal, property.money ? moneyDecimals : 0);
    if (property.format === 'date' && isDate(value)) {
      return new Intl.DateTimeFormat(locale, {
        day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
      }).format(new Date(value));
    }
    return typeof value === 'string' ? value : '';
  }

  function walk(object, objectSchema) {
    const printed = {};
    const values = {};
    for (const [name, raw] of Object.entries(objectSchema.properties)) {
      const value = object?.[name];
      if (value === undefined) continue;
      const property = resolve(raw, schema);
      if (Array.isArray(value)) {
        const entries = value.map((entry) => walk(entry, resolve(property.items, schema)));
        printed[name] = entries.map((entry) => entry.printed);
        values[name] = entries.map((entry) => entry.values);
      } else {
        printed[name] = value === 0 && property.hideZero ? '' : text(value, property);
        values[name] = toDecimal(value);
      }
    }
    for (const [name, rule] of Object.entries(objectSchema.calculated ?? {})) {
      if ((rule.if && object?.[rule.if] !== true) || (rule.unless && object?.[rule.unless] === true)) continue;
      const result = apply(rule, values);
      if (!result) continue;
      values[name] = round(result, moneyDecimals);
      printed[name] = values[name].units === 0n && rule.hideZero ? '' : number(values[name], moneyDecimals);
    }
    return { printed, values };
  }

  const { printed, values } = walk(data, schema);
  // Each condition decides whether its {#name} or {^name} part is printed.
  for (const [name, rule] of Object.entries(schema.conditions ?? {})) {
    printed[name] = holds(rule, data[rule.field], values[rule.field]);
  }
  return printed;
}

/**
 * The fields that are only used in parts of the document that this data leaves out.
 * `shownIn` lists those parts: "paid" for {#paid}, and "^paid" for {^paid}.
 */
export function hiddenFields(data, schema) {
  const dependent = Object.entries(schema.properties).filter(([, property]) => property.shownIn);
  if (!dependent.length) return new Set();
  const printed = prepare(data, schema);
  const isPrinted = (part) => (part.startsWith('^') ? !printed[part.slice(1)] : Boolean(printed[part]));
  return new Set(dependent.filter(([, { shownIn }]) => !shownIn.some(isPrinted)).map(([name]) => name));
}

/** Whether the text is a real date, written as 2027-01-31. */
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export function hasAtMostDecimals(value, decimals) {
  const decimal = toDecimal(value);
  return Boolean(decimal) && decimal.scale <= decimals;
}
