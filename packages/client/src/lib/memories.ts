export interface WorkspaceMemory {
  key: string
  value: string
}

/**
 * Filter memories by keyword, matching `bd memories <search>`:
 * case-insensitive substring match against either `key` or `value`
 * (supports Latin, CJK, and mixed-language queries).
 */
export function filterMemories<T extends WorkspaceMemory>(
  memories: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...memories]
  return memories.filter(
    (entry) =>
      entry.key.toLowerCase().includes(needle) || entry.value.toLowerCase().includes(needle),
  )
}
