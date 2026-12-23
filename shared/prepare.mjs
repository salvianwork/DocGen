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

function resolve(schema, root) {
  const name = schema.$ref?.replace('#/definitions/', '');
  return name ? { ...root.definitions[name], ...schema } : schema;
}

const OPERATIONS = {
  multiply: ([a, b], values) => values[a] && values[b] && multiply(values[a], values[b]),
  add: (names, values) => names.every((n) => values[n])
    ? names.map((n) => values[n]).reduce(add)
    : undefined,
  // A missing rate means that nothing is charged.
  percentOf: ([rate, base], values) => values[base]
    && multiply(multiply(values[rate] ?? ZERO, values[base]), { units: 1n, scale: 2 }),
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
  const moneyDecimals = currencyDecimals(data.currency);
  const number = (decimal, minimumFractionDigits = 0) => new Intl.NumberFormat(locale, {
    minimumFractionDigits,
    maximumFractionDigits: Math.max(minimumFractionDigits, MAX_DECIMALS),
  }).format(toText(decimal));

  function text(value, property) {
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
        // An optional number of 0, such as a tax rate, counts as not filled in.
        printed[name] = value === 0 && !objectSchema.required?.includes(name) ? '' : text(value, property);
        values[name] = toDecimal(value);
      }
    }
    for (const [name, rule] of Object.entries(objectSchema.calculated ?? {})) {
      const result = apply(rule, values);
      if (!result) continue;
      values[name] = round(result, moneyDecimals);
      printed[name] = number(values[name], moneyDecimals);
    }
    return { printed, values };
  }

  return walk(data, schema).printed;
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
