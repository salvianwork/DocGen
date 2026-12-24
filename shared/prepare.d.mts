export function prepare(data: object, schema: object, options?: { locale?: string }): Record<string, unknown>;
export function isDate(value: unknown): boolean;
export function hasAtMostDecimals(value: unknown, decimals: number): boolean;
export function hiddenFields(data: object, schema: object): Set<string>;
export function resolve<T extends object>(schema: T, root: T): T;
export const COMPARISONS: Record<'number' | 'date' | 'choice' | 'text' | 'check', string[]>;
