/** Case-insensitive Windows PATH helpers (PATH entries may end in backslashes). */
const normalize = (s: string) => s.trim().replace(/[\\/]+$/, '').toLowerCase();

export function hasPathEntry(value: string | undefined, entry: string): boolean {
  const target = normalize(entry);
  return !!target && (value ?? '').split(';').some((part) => normalize(part) === target);
}

export function appendPathEntry(value: string | undefined, entry: string): string {
  const current = value ?? '';
  if (hasPathEntry(current, entry)) return current;
  return current ? `${current.replace(/;+$/, '')};${entry}` : entry;
}
