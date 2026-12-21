// Memories handler namespace: read-only access to `bd memories --json` (GH #83).
//
// Lists the workspace's persistent memories — the `kv.memory.*` entries that
// `bd prime` injects into agent sessions at startup. Read-only in this step;
// keyword filtering runs in the client over the returned list so no search
// query ever enters bd's argv.

import { type BdOptions, listMemories as bdListMemories } from "../lib/bd"
import { readMetadataMode } from "../lib/dolt-metadata"
import type { MemoryEntry } from "../lib/types"

type Success<T> = { success: true; data: T }
type Failure = { success: false; error: string }

function extractError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// A server-mode workspace runs read-only bd calls in parallel; embedded mode keeps the db lock.
async function readOptions(dbPath: string | undefined): Promise<BdOptions> {
  const options: BdOptions = dbPath ? { db: dbPath } : {}
  if (dbPath && (await readMetadataMode(dbPath)) === "server") options.parallel = true
  return options
}

export async function listMemories(dbPath?: string): Promise<Success<MemoryEntry[]> | Failure> {
  try {
    const data = await bdListMemories(await readOptions(dbPath))
    return { success: true, data }
  } catch (error: unknown) {
    return { success: false, error: extractError(error) }
  }
}
