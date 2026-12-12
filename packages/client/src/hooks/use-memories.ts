import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { rpc } from "@/lib/rpc"

function unwrap<T>(result: { success: true; data: T } | { success: false; error: string }): T {
  if (!result.success) throw new Error(result.error)
  return result.data
}

export const memoriesKey = (dbPath: string | undefined) => ["memories", dbPath] as const

/**
 * Persistent memories for the active workspace (`bd memories --json`), keyed
 * by `dbPath` so workspace switches never share cached entries.
 */
export function useMemories(dbPath: string | undefined) {
  const query = useQuery({
    queryKey: [...memoriesKey(dbPath), "list"],
    queryFn: async () => unwrap(await rpc.memories.listMemories(dbPath)),
    enabled: Boolean(dbPath),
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
