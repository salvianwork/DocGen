import { COMPARISONS, hasAtMostDecimals, isDate, resolve } from '../shared/prepare.mjs';
import { TemplateFileError } from './inspect.mjs';

const MAX_NUMBER = 1e15;
const DAY = 24 * 60 * 60 * 1000;

const valueIn = (object, name) => (Object.hasOwn(object ?? {}, name) ? object[name] : undefined);

/** What a rule can use, or undefined. Lists, hidden totals and fields that a rule can hide are left out. */
function operand(schema, name) {
  const calculated = valueIn(schema.calculated, name);
  if (calculated) return calculated.hidden ? undefined : { kind: 'number' };
  const raw = valueIn(schema.properties, name);
  if (!raw || raw.shownIn) return undefined;
  const property = resolve(raw, schema);
  if (property.type === 'array') return undefined;
  if (property.type === 'number') return { kind: 'number' };
  if (property.type === 'boolean') return { kind: 'check' };
  if (property.enum) return { kind: 'choice', options: property.enum };
  return { kind: property.format === 'date' ? 'date' : 'text' };
}

function isRight(rule, schema) {
  const found = operand(schema, rule.field);
  if (!found || !COMPARISONS[found.kind].includes(rule.is)) return false;
  const { value } = rule;
  if (rule.is === 'filled' || rule.is === 'empty') return value === undefined;
  if (found.kind === 'number') return hasAtMostDecimals(value, 4) && value <= MAX_NUMBER;
  if (found.kind === 'date') return isDate(value);
  if (found.kind === 'choice') return found.options.includes(value);
  return typeof value === 'string' && value.trim() !== '' && value.length <= 200;
}

/**
 * The schema with the parts of the document that have a condition. A part without a rule
 * becomes a checkbox in the form.
 */
export function withParts(schema, parts) {
  const conditions = {};
  const wrong = [];
  for (const { name, rule } of parts.filter((part) => part.rule)) {
    if (isRight(rule, schema)) conditions[name] = rule;
    else wrong.push({ code: 'bad_rule', text: name });
  }
  if (wrong.length) throw new TemplateFileError(wrong);
  return Object.keys(conditions).length ? { ...schema, conditions } : schema;
}

function passing({ is, value }) {
  if (is === 'equal' || is === 'atLeast' || is === 'atMost') return value;
  if (typeof value === 'number') {
    if (is === 'more') return Math.min(value + 1, MAX_NUMBER);
    if (is === 'less') return 0;
  } else if (is === 'more' || is === 'less') {
    return new Date(Date.parse(value) + (is === 'more' ? DAY : -DAY)).toISOString().slice(0, 10);
  }
  return undefined;
}

/** Changes the sample data so that the parts with a condition are printed, where that is possible. */
export function showParts(sample, schema) {
  const changed = {};
  for (const rule of Object.values(schema.conditions ?? {})) {
    const value = passing(rule);
    if (value !== undefined && !(rule.field in changed) && rule.field in schema.properties) changed[rule.field] = value;
  }
  return { ...sample, ...changed };
}
