/** Small building blocks for checking data from other browsers, which must be treated as hostile. */
export type Check<T> = (value: unknown) => value is T;
type Checked<C> = C extends Check<infer T> ? T : never;

export const number: Check<number> = (value): value is number => Number.isFinite(value);

export const integer: Check<number> = (value): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

export const boolean: Check<boolean> = (value): value is boolean => typeof value === "boolean";

/** Text of at least `min` and at most `max` characters. */
export const string =
  (max: number, min = 0): Check<string> =>
  (value): value is string =>
    typeof value === "string" && value.length >= min && value.length <= max;

export const literal =
  <const T extends string | number | null>(...allowed: T[]): Check<T> =>
  (value): value is T =>
    allowed.includes(value as T);

export const array =
  <T>(item: Check<T>, max: number): Check<T[]> =>
  (value): value is T[] =>
    Array.isArray(value) && value.length <= max && value.every(item);

export const optional =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value): value is T | undefined =>
    value === undefined || check(value);

export const either =
  <C extends Check<any>[]>(...checks: C): Check<Checked<C[number]>> =>
  (value): value is Checked<C[number]> =>
    checks.some((check) => check(value));

/** An object with these fields. Others are allowed but not visible in the type. */
export const object =
  <S extends Record<string, Check<any>>>(shape: S): Check<{ [K in keyof S]: Checked<S[K]> }> =>
  (value): value is { [K in keyof S]: Checked<S[K]> } =>
    typeof value === "object" &&
    value !== null &&
    Object.entries(shape).every(([key, check]) => check((value as Record<string, unknown>)[key]));

/** Parses JSON and checks it. Returns null if either fails. */
export function parseJson<T>(text: unknown, check: Check<T>, maxLength = 64 * 1024): T | null {
  if (typeof text !== "string" || text.length > maxLength) {
    return null;
  }
  try {
    const value: unknown = JSON.parse(text);
    return check(value) ? value : null;
  } catch {
    return null;
  }
}
