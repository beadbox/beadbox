import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { rpc } from "@/lib/rpc"
import type { DoltMode } from "@/lib/types"

function unwrap<T>(result: { success: true; data: T } | { success: false; error: string }): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}

export const memoriesKey = (dbPath: string | undefined) => ["memories", dbPath] as const

// Embedded-mode writes (`bd remember` / `bd forget`) change the Dolt manifest
// and already raise our change subscription event, so embedded workspaces do
// not poll here. Server-mode polling watches issue/wisp tables, not the
// `config` table where `kv.memory.*` entries live, so server-mode workspaces
// run a modest visible-only refetch while the Memories tab is open.
export const MEMORIES_REFETCH_INTERVAL_MS = 5_000
let memoriesRefetchIntervalMs = MEMORIES_REFETCH_INTERVAL_MS

/** Test-only: shrink the visible-tab refetch interval so unit tests run quickly. */
export function _setMemoriesRefetchIntervalForTests(ms: number): void {
  memoriesRefetchIntervalMs = ms
}

/** Test-only: restore the default visible-tab refetch interval. */
export function _resetMemoriesRefetchIntervalForTests(): void {
  memoriesRefetchIntervalMs = MEMORIES_REFETCH_INTERVAL_MS
}

/**
 * Persistent memories for the active workspace (`bd memories --json`), keyed
 * by `dbPath` so workspace switches never share cached entries.
 */
export function useMemories(dbPath: string | undefined, mode?: DoltMode) {
  const poll = mode === "server"
  const query = useQuery({
    queryKey: [...memoriesKey(dbPath), "list"],
    queryFn: async () => unwrap(await rpc.memories.listMemories(dbPath)),
    enabled: Boolean(dbPath),
    refetchInterval: poll ? memoriesRefetchIntervalMs : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: poll ? "always" : false,
  })
  return { query, memories: query.data ?? [] }
}

/** Refetch the active workspace's memories list. */
export function useRefreshMemories(dbPath: string | undefined): () => Promise<void> {
  const queryClient = useQueryClient()
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: memoriesKey(dbPath) }),
    [queryClient, dbPath],
  )
}
