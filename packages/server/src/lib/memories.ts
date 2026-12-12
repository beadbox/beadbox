import type { MemoryEntry } from "./types"

/**
 * Normalize `bd memories --json` output into sorted `{ key, value }` entries.
 *
 * Across supported bd versions (>= 1.1.0):
 * - bd 1.1–1.2 prints a flat `Record<string, string>` (`{}` when empty).
 * - bd 1.3+ stamps `"schema_version": 1` (a number) onto top-level map JSON
 *   (`{"schema_version": 1}` when empty).
 * - `parseBdJson` coerces a top-level `null` to `[]`.
 *
 * Only string values are persistent memories; keys are sorted in code-point
 * order (`<` / `>`) to match Go's `sort.Strings` in `bd memories`.
 */
export function parseMemoriesOutput(raw: unknown): MemoryEntry[] {
  if (Array.isArray(raw)) {
    if (raw.length === 0) return []
    throw new Error("bd memories returned an unexpected JSON array")
  }
  if (raw === null || typeof raw !== "object") {
    throw new Error("bd memories returned an unexpected JSON shape")
  }

  const entries: MemoryEntry[] = []
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "schema_version" && typeof value === "number") continue
    if (typeof value === "string") {
      entries.push({ key, value })
    }
  }

  entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return entries
}
