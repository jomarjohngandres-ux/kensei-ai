/** Semantic versioning helpers. Versions only move forward; no resets, no duplicates. */
export type Bump = "patch" | "minor" | "major";
export interface SemVer { major: number; minor: number; patch: number }

export function parse(v: string): SemVer | null {
  const m = String(v).trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null;
}
export const format = (v: SemVer) => `${v.major}.${v.minor}.${v.patch}`;
export function compare(a: SemVer, b: SemVer): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}
export function bump(v: SemVer, kind: Bump): SemVer {
  if (kind === "major") return { major: v.major + 1, minor: 0, patch: 0 };
  if (kind === "minor") return { major: v.major, minor: v.minor + 1, patch: 0 };
  return { major: v.major, minor: v.minor, patch: v.patch + 1 };
}
/** Current version = highest of package.json and all released v* tags. */
export function current(pkgVersion: string | undefined, tags: string[]): SemVer {
  const all = [pkgVersion ?? "", ...tags].map(parse).filter((x): x is SemVer => !!x);
  return all.sort(compare).pop() ?? { major: 0, minor: 0, patch: 0 };
}
/** Next version that is strictly greater than current and not already taken. */
export function next(cur: SemVer, kind: Bump, taken: string[]): SemVer {
  const used = new Set(taken.map(parse).filter(Boolean).map((v) => format(v!)));
  let n = bump(cur, kind);
  while (used.has(format(n))) n = bump(n, "patch");
  return n;
}
/** Infer bump size from change classification. */
export function classify(p: { breaking?: boolean; new_features?: string[] }): Bump {
  if (p.breaking) return "major";
  if ((p.new_features ?? []).length > 0) return "minor";
  return "patch";
}
