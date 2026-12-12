// Typed kkrpc client wrapper.
//
// Two runtime modes:
//   1) Tauri shell — spawn the compiled Bun sidecar via tauri-plugin-js,
//      then createChannel<{}, HandlerRegistry> for typed dispatch over
//      stdio. The sidecar's stdout is the kkrpc wire; its stderr carries
//      the structured [SUBSCRIPTION:<id>] event stream consumed by
//      ./subscribe.ts via onStderr.
//   2) Browser-only (vite dev with no Tauri shell) — every namespace
//      method throws a sentinel `RpcUnavailableError`. Callers wrap in
//      TanStack Query so the error surface is uniform; routes can
//      detect this via `isTauriRuntime()` and short-circuit when needed.
//
// Pattern lifted from TB0.4 (commit 0af0aca / d1cb02a) — proven dual-
// channel reference. The lazy singleton means we spawn the sidecar at
// most once per browser session; concurrent first-callers share the
// same in-flight promise.

import type { handlers as serverHandlers } from "@beadbox/server/handlers"
import type { BdCommandEvent } from "./console-types"
import { hasSidecarTransport, runtime } from "./sidecar-transport"
import { hydrateSavedPasswords } from "./tauri-credentials"

export { isTauriRuntime } from "./tauri-runtime"

/**
 * Type of the remote API exposed by the sidecar's kkrpc handler registry.
 * The `typeof handlers` is the source of truth — if a handler signature
 * drifts in packages/server, this client's typecheck fails.
 */
export type RemoteApi = typeof serverHandlers

/**
 * What the manager did about a missed deadline (beadbox-hia):
 * - `restarting`: nothing answered, so the sidecar is being restarted (x3y);
 * - `alive`: the sidecar answered other calls meanwhile, so only this call fails;
 * - `budget`: too many deadline restarts recently, so it is not restarted again;
 * - `counted`: below maxConsecutiveMisses, or the sidecar was already replaced.
 */
export type RpcDeadlineOutcome = "restarting" | "alive" | "budget" | "counted"

/**
 * The sidecar did not answer within the client deadline. The process may be
 * alive but not reading its stdin, so the manager may restart it (beadbox-x3y).
 */
export class RpcDeadlineError extends Error {
  readonly method: string
  readonly outcome: RpcDeadlineOutcome
  constructor(deadlineMs: number, method = "call", outcome: RpcDeadlineOutcome = "counted") {
    const within = `rpc.${method}: the Beadbox sidecar did not respond within ${Math.round(deadlineMs / 1000)}s`
    const why = {
      restarting: " and is being restarted",
      alive: "; it is answering other calls, so it is not being restarted",
      budget: "; it has been restarted too often recently, so it is not being restarted again",
      counted: "",
    }[outcome]
    super(within + why)
    this.name = "RpcDeadlineError"
    this.method = method
    this.outcome = outcome
  }
}

export class RpcUnavailableError extends Error {
  constructor(method: string) {
    super(`rpc.${method} is not available outside the Tauri shell`)
    this.name = "RpcUnavailableError"
  }
}

// bb-ck7j: dev-console rpc tap. Set by home-page/activity-page when the
// dev console mounts; called from the Proxy on every rpc.* invocation so
// the Commands tab populates as the app fires bd commands. Null when no
// dev console is mounted (production users without the panel open) — the
// emit becomes a no-op.
let _rpcTap: ((evt: BdCommandEvent) => void) | null = null

export function setRpcTap(cb: ((evt: BdCommandEvent) => void) | null): void {
  _rpcTap = cb
}

// bb-jjdw: test-only seam — read the current rpc tap so unit tests can
// verify a hook's wiring without mock.module (which replaces the module
// wholesale and corrupts every other consumer's import).
export function _getRpcTap(): ((evt: BdCommandEvent) => void) | null {
  return _rpcTap
}

/**
 * Methods whose arguments carry a credential (beadbox-hqtp). Their Commands-tab
 * row shows one "<redacted>" placeholder in place of every argument, not just
 * the password: its position differs per method and moves when a signature
 * changes. rpc-redaction-census.test.ts fails if a server handler takes a
 * password-like parameter and is not listed here.
 */
export const REDACTED_ARG_METHODS: ReadonlySet<string> = new Set([
  "workspaces.discoverServerDatabases",
  "workspaces.addServerWorkspace",
  "workspaces.setServerPassword",
  "workspaces.replaceLocalWithServer",
  "workspaces.updateServerConnection",
])

function tapArgs(ns: string, prop: string, args: unknown[]): string[] {
  if (REDACTED_ARG_METHODS.has(`${ns}.${prop}`)) return [prop, "<redacted>"]
  return [prop, ...args.map(summarizeArg)]
}

function summarizeArg(arg: unknown): string {
  if (arg === null) return "null"
  if (arg === undefined) return "undefined"
  if (typeof arg === "string") return arg.length > 40 ? `${arg.slice(0, 37)}...` : arg
  if (typeof arg === "number" || typeof arg === "boolean") return String(arg)
  try {
    const json = JSON.stringify(arg)
    return json.length > 60 ? `${json.slice(0, 57)}...` : json
  } catch {
    return "[unserializable]"
  }
}

function summarizeResult(result: unknown): string | null {
  if (result === undefined || result === null) return null
  if (Array.isArray(result)) return `array(${result.length})`
  if (typeof result === "object") {
    const keys = Object.keys(result as object)
    return `object(${keys.length}k)`
  }
  if (typeof result === "string") return result.length > 60 ? `${result.slice(0, 57)}...` : result
  return String(result)
}

export interface SidecarSession {
  api: RemoteApi
  destroy: () => void
}

export interface SidecarRuntime {
  onExit: (callback: (code: number | null) => void) => Promise<unknown>
  spawn: () => Promise<unknown>
  kill: () => Promise<unknown>
  connect: () => Promise<SidecarSession>
  /**
   * Whether a sidecar is already running for this app instance. Asked once
   * per page lifetime, before the first spawn: after the host reloads a page
   * WebKit killed (beadbox-z04), the sidecar the previous page spawned is
   * still running, and the new page attaches to it instead of spawning.
   */
  isRunning?: () => Promise<boolean>
}

interface SidecarManagerOptions {
  /** Unexpected exits allowed inside `windowMs` before auto-reconnect stops. */
  maxAutoReconnects?: number
  windowMs?: number
  now?: () => number
  /**
   * Runs on every new sidecar session, before the API is handed to callers
   * (beadbox-ct1: restore saved server passwords, which a fresh sidecar
   * process does not have). Bounded by onConnectTimeoutMs; a failure or a
   * timeout is logged and the session is used anyway.
   */
  onConnect?: (api: RemoteApi) => Promise<void>
  /**
   * Runs once, before onConnect, when this page attached to a sidecar that
   * was already running (beadbox-z04): the previous page's subscriptions are
   * still registered there and must go before this page subscribes. Bounded
   * like onConnect.
   */
  onAttach?: (api: RemoteApi) => Promise<void>
  onConnectTimeoutMs?: number
  /**
   * How long `call` waits for a reply. Must exceed the sidecar's own 30s
   * handler race, so a slow bd call is reported by the sidecar instead of
   * getting a healthy process restarted.
   */
  callDeadlineMs?: number
  /** A deadline timer firing this much later than its time means the page was frozen. */
  frozenSlackMs?: number
  /** Consecutive deadline misses that trigger a restart. */
  maxConsecutiveMisses?: number
  /**
   * Deadline restarts allowed inside `restartWindowMs`; past that, a miss
   * fails its call without killing anything (beadbox-hia). The window must be
   * much longer than the deadline, or misses spaced one deadline apart never
   * fill it.
   */
  maxDeadlineRestarts?: number
  restartWindowMs?: number
}

// Keep the exit listener alive across reconnects. Destroying kkrpc rejects
// pending requests, so a sidecar crash cannot leave the loading spinner
// waiting forever for a reply that will never arrive.
//
// `onExitUnexpected` tells subscribers to re-attach (it respawns the sidecar
// via their next call). A sidecar that dies at boot would turn that into an
// endless respawn loop, so past the budget an exit still tears the session
// down but does not ask anyone to reconnect; the next explicit call (Retry,
// a user action) respawns. The budget is a sliding window of exit times and
// is deliberately NOT reset by a successful connect: connecting does not
// prove the process survives boot.
//
// When a session connects after a suppressed exit, subscribers are still
// holding the dead sidecar's subscription id, and the new sidecar's events
// would be filtered out as foreign. Notify them on that connect so they
// re-subscribe; otherwise live updates stay silently dead after recovery.
export function createSidecarManager(
  runtime: SidecarRuntime,
  onExitUnexpected?: () => void,
  options: SidecarManagerOptions = {},
) {
  const {
    maxAutoReconnects = 3,
    windowMs = 60_000,
    now = Date.now,
    onConnect,
    onAttach,
    onConnectTimeoutMs = 5_000,
    callDeadlineMs = 45_000,
    frozenSlackMs = 5_000,
    maxConsecutiveMisses = 1,
    maxDeadlineRestarts = 3,
    restartWindowMs = 10 * 60_000,
  } = options
  let channelPromise: Promise<RemoteApi> | null = null
  let session: SidecarSession | null = null
  let listenerPromise: Promise<unknown> | null = null
  let generation = 0
  let recentExits: number[] = []
  let resubscribeOnConnect = false
  let consecutiveMisses = 0
  let deadlineRestarts: number[] = []
  // Replies received on the current generation: a call that misses its
  // deadline while this moved was not stuck behind a wedged process.
  let replies = 0
  // A restart's kill must finish before the next spawn: the plugin refuses a
  // second process under a name that is still registered.
  let pendingKill: Promise<unknown> | null = null
  // Only the first start of a page lifetime may attach; every later start
  // follows a loss this page saw, so it spawns (beadbox-z04).
  let attachChecked = false

  // Counts an exit or a restart against the respawn budget and says whether
  // subscribers may be told to re-attach right away.
  function recordLoss(): boolean {
    const at = now()
    recentExits = recentExits.filter((t) => at - t < windowMs)
    recentExits.push(at)
    const withinBudget = recentExits.length <= maxAutoReconnects
    if (!withinBudget) resubscribeOnConnect = true
    return withinBudget
  }

  function ensureExitListener(): Promise<unknown> {
    listenerPromise ??= runtime
      .onExit(() => {
        generation++
        consecutiveMisses = 0
        replies = 0
        const oldSession = session
        session = null
        channelPromise = null
        const withinBudget = recordLoss()
        try {
          oldSession?.destroy()
        } finally {
          if (withinBudget) onExitUnexpected?.()
        }
      })
      .catch((error: unknown) => {
        listenerPromise = null
        throw error
      })
    return listenerPromise
  }

  function getRemoteApi(): Promise<RemoteApi> {
    if (channelPromise) return channelPromise
    const expectedGeneration = generation
    let initializing: Promise<RemoteApi>
    initializing = (async () => {
      await ensureExitListener()
      if (pendingKill) await pendingKill
      if (generation !== expectedGeneration) throw new Error("Sidecar exited during startup")
      let attached = false
      if (!attachChecked) {
        attachChecked = true
        attached = (await runtime.isRunning?.().catch(() => false)) ?? false
      }
      if (!attached) await runtime.spawn()
      if (generation !== expectedGeneration) throw new Error("Sidecar exited during startup")
      let nextSession: SidecarSession
      try {
        nextSession = await runtime.connect()
      } catch (error) {
        // A failed channel handshake can leave a live process registered by
        // tauri-plugin-js; remove it so the next attempt may spawn again.
        if (generation === expectedGeneration) await runtime.kill().catch(() => {})
        throw error
      }
      if (generation !== expectedGeneration) {
        nextSession.destroy()
        throw new Error("Sidecar exited during startup")
      }
      session = nextSession
      if (attached && onAttach)
        await runOnConnect(onAttach, nextSession.api, onConnectTimeoutMs, "onAttach")
      if (onConnect) await runOnConnect(onConnect, nextSession.api, onConnectTimeoutMs)
      if (resubscribeOnConnect) {
        resubscribeOnConnect = false
        onExitUnexpected?.()
      }
      return nextSession.api
    })().catch((error: unknown) => {
      if (channelPromise === initializing) channelPromise = null
      throw error
    })
    channelPromise = initializing
    return initializing
  }

  // A sidecar that is alive but not reading stdin never exits, so the exit
  // listener above never fires, and killing it through the plugin emits no
  // exit event either (kill removes the process entry first). A restart
  // therefore does the exit listener's whole job itself: new generation, the
  // old session destroyed so its pending calls reject, the loss counted
  // against the budget, and subscribers told to re-attach. Without that last
  // step the subscription keeps the dead sidecar's id and live updates stop
  // silently (beadbox-x3y).
  function restart(expectedGeneration: number = generation): void {
    if (generation !== expectedGeneration) return // already restarted or exited
    generation++
    consecutiveMisses = 0
    replies = 0
    const oldSession = session
    session = null
    channelPromise = null
    const withinBudget = recordLoss()
    const killing = runtime
      .kill()
      .catch(() => {}) // the process may already be gone
      .finally(() => {
        if (pendingKill === killing) pendingKill = null
      })
    pendingKill = killing
    try {
      oldSession?.destroy()
    } finally {
      if (withinBudget) onExitUnexpected?.()
    }
  }

  // Decide what a missed deadline does. A miss counts only against the
  // sidecar the call was sent to; a late miss from before a restart must not
  // restart the new one. One slow RPC on a sidecar that answered other calls
  // meanwhile is not a wedge, and past the budget a restart only feeds the
  // loop it is meant to break (beadbox-hia).
  function onDeadlineMiss(callGeneration: number, repliesAtStart: number): RpcDeadlineOutcome {
    if (generation !== callGeneration) return "counted"
    if (replies > repliesAtStart) return "alive"
    consecutiveMisses++
    if (consecutiveMisses < maxConsecutiveMisses) return "counted"
    const at = now()
    deadlineRestarts = deadlineRestarts.filter((t) => at - t < restartWindowMs)
    if (deadlineRestarts.length >= maxDeadlineRestarts) return "budget"
    deadlineRestarts.push(at)
    restart(callGeneration)
    return "restarting"
  }

  // Run one call against the sidecar with a deadline covering the connect as
  // well, since a wedged process can also hang the channel handshake.
  async function call<T>(invoke: (api: RemoteApi) => Promise<T>, method = "call"): Promise<T> {
    const callGeneration = generation
    const repliesAtStart = replies
    const startedAt = Date.now()
    // Any settled reply, error replies included, proves the sidecar reads
    // its stdin. A destroyed session bumps the generation first, so its
    // rejections are not counted.
    const heard = () => {
      if (generation === callGeneration) replies++
    }
    const missed = Symbol("deadline")
    let timer: ReturnType<typeof setTimeout> | undefined
    // A timer firing well after its time means this page was frozen (WebKit
    // suspends an inactive page; a Mac can sleep), not that the sidecar stayed
    // silent: its reply may be queued right behind this timer. Counting that as
    // a miss can restart a sidecar that is answering, and spends the restart
    // budget (beadbox-0b6). So a late fire starts a fresh deadline, and only one
    // that fires on time counts.
    const deadline = new Promise<typeof missed>((resolve) => {
      const arm = () => {
        const armedAt = now()
        timer = setTimeout(() => {
          const frozenMs = now() - armedAt - callDeadlineMs
          if (frozenMs <= frozenSlackMs) {
            resolve(missed)
            return
          }
          console.warn(`[rpc] ${method}: page was frozen for about ${frozenMs}ms; the deadline starts again`)
          arm()
        }, callDeadlineMs)
      }
      arm()
    })
    try {
      const answer = getRemoteApi().then((api) =>
        invoke(api).then(
          (result) => {
            heard()
            return result
          },
          (error: unknown) => {
            heard()
            throw error
          },
        ),
      )
      const result = await Promise.race([answer, deadline])
      if (result === missed) {
        answer.catch(() => {}) // settles later or with the destroyed session
        const outcome = onDeadlineMiss(callGeneration, repliesAtStart)
        const error = new RpcDeadlineError(callDeadlineMs, method, outcome)
        console.warn(
          `[rpc] deadline: ${method} after ${Date.now() - startedAt}ms (${outcome}): ${error.message}`,
        )
        throw error
      }
      if (generation === callGeneration) consecutiveMisses = 0
      return result
    } finally {
      clearTimeout(timer)
    }
  }

  return { getRemoteApi, call, restart }
}

// A keychain read can raise an OS prompt that nobody answers, so the hook is
// raced against a timeout. On timeout or failure the session is still used:
// the startup health check then reports access_denied and the re-auth prompt
// appears, which is exactly what happened before the hook existed.
async function runOnConnect(
  onConnect: (api: RemoteApi) => Promise<void>,
  api: RemoteApi,
  timeoutMs: number,
  label = "onConnect",
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs)
  })
  try {
    const outcome = await Promise.race([onConnect(api).then(() => "done" as const), timeout])
    if (outcome === "timeout") console.warn(`[rpc] sidecar ${label} timed out after ${timeoutMs}ms`)
  } catch (err) {
    console.warn(`[rpc] sidecar ${label} failed:`, err)
  } finally {
    clearTimeout(timer)
  }
}

// Restore saved server passwords on every new sidecar (beadbox-ct1). On
// attaching to a running sidecar after a reload, first drop the previous
// page's subscriptions (beadbox-z04).
export const SIDECAR_MANAGER_OPTIONS: SidecarManagerOptions = {
  onConnect: hydrateSavedPasswords,
  onAttach: async (api) => {
    await api.session.attached()
  },
}

const sidecarManager = createSidecarManager(
  runtime,
  // Also fired when a session connects after a suppressed exit: either way it
  // means "the sidecar you subscribed to is gone; subscribe again".
  () => window.dispatchEvent(new Event("beadbox:sidecar-exit")),
  SIDECAR_MANAGER_OPTIONS,
)

/**
 * Build a Proxy that routes `rpc.<namespace>.<method>(...args)` to the
 * lazy-resolved kkrpc remote API. The Proxy is what gives us namespace.method
 * access without listing every handler statically — adding a new handler
 * server-side appears here automatically (typecheck included).
 */
function buildTauriRpc(manager: Pick<SidecarManager, "call"> = sidecarManager): RemoteApi {
  const namespaceProxy = (ns: string): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          return async (...args: unknown[]): Promise<unknown> => {
            const startMs = Date.now()
            try {
              const result = await manager.call((api) => {
                const namespace = (
                  api as unknown as Record<
                    string,
                    Record<string, (...a: unknown[]) => Promise<unknown>>
                  >
                )[ns]
                if (!namespace) throw new RpcUnavailableError(`${ns} (unknown namespace)`)
                const fn = namespace[prop]
                if (typeof fn !== "function") throw new RpcUnavailableError(`${ns}.${prop}`)
                return fn(...args)
              }, `${ns}.${prop}`)
              // bb-ck7j: emit Commands-tab entry with source="app". Skip the
              // "console" namespace — handleExecuteCommand emits richer
              // entries (with stdout + source="console") for typed commands.
              if (_rpcTap && ns !== "console") {
                _rpcTap({
                  type: "bd_command",
                  id: crypto.randomUUID(),
                  timestamp: Date.now(),
                  command: ns,
                  args: tapArgs(ns, prop, args),
                  dbPath: null,
                  durationMs: Date.now() - startMs,
                  exitCode: 0,
                  resultSummary: summarizeResult(result),
                  stderr: null,
                  stdout: null,
                  source: "app",
                })
              }
              return result
            } catch (err) {
              if (_rpcTap && ns !== "console") {
                _rpcTap({
                  type: "bd_command",
                  id: crypto.randomUUID(),
                  timestamp: Date.now(),
                  command: ns,
                  args: tapArgs(ns, prop, args),
                  dbPath: null,
                  durationMs: Date.now() - startMs,
                  exitCode: 1,
                  resultSummary: null,
                  stderr: err instanceof Error ? err.message : String(err),
                  stdout: null,
                  source: "app",
                })
              }
              throw err
            }
          }
        },
      },
    )

  // List the namespaces we know about. Adding a new server namespace requires
  // adding it here too — the `satisfies RemoteApi` check below catches drift.
  const tauri = {
    aggregate: namespaceProxy("aggregate"),
    activity: namespaceProxy("activity"),
    beads: namespaceProxy("beads"),
    bdSettings: namespaceProxy("bdSettings"),
    console: namespaceProxy("console"),
    smoke: namespaceProxy("smoke"),
    diagnostics: namespaceProxy("diagnostics"),
    epics: namespaceProxy("epics"),
    formulas: namespaceProxy("formulas"),
    gates: namespaceProxy("gates"),
    health: namespaceProxy("health"),
    memories: namespaceProxy("memories"),
    memory: namespaceProxy("memory"),
    molecules: namespaceProxy("molecules"),
    recovery: namespaceProxy("recovery"),
    session: namespaceProxy("session"),
    subscribe: namespaceProxy("subscribe"),
    system: namespaceProxy("system"),
    trains: namespaceProxy("trains"),
    workspaces: namespaceProxy("workspaces"),
  } satisfies Record<keyof RemoteApi, unknown>

  return tauri as unknown as RemoteApi
}

type SidecarManager = ReturnType<typeof createSidecarManager>

/** Test-only: the tapped proxy over an injected manager, so tests drive it with a fake api. */
export function _buildTauriRpc(manager: Pick<SidecarManager, "call">): RemoteApi {
  return buildTauriRpc(manager)
}

function buildStubRpc(): RemoteApi {
  const namespaceStub = (ns: string): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop: string) {
          return async (): Promise<never> => {
            throw new RpcUnavailableError(`${ns}.${prop}`)
          }
        },
      },
    )

  return {
    activity: namespaceStub("activity"),
    beads: namespaceStub("beads"),
    bdSettings: namespaceStub("bdSettings"),
    console: namespaceStub("console"),
    smoke: namespaceStub("smoke"),
    diagnostics: namespaceStub("diagnostics"),
    epics: namespaceStub("epics"),
    formulas: namespaceStub("formulas"),
    gates: namespaceStub("gates"),
    health: namespaceStub("health"),
    memories: namespaceStub("memories"),
    memory: namespaceStub("memory"),
    molecules: namespaceStub("molecules"),
    recovery: namespaceStub("recovery"),
    session: namespaceStub("session"),
    subscribe: namespaceStub("subscribe"),
    system: namespaceStub("system"),
    trains: namespaceStub("trains"),
    workspaces: namespaceStub("workspaces"),
  } as unknown as RemoteApi
}

let _rpc: RemoteApi = hasSidecarTransport() ? buildTauriRpc() : buildStubRpc()

/**
 * Test-only override. Lets unit tests inject a mocked RemoteApi without
 * needing module-level mocking primitives (bun:test has limited surface
 * compared to vitest's `vi.mock`).
 */
export function _setRpc(mock: RemoteApi): void {
  _rpc = mock
}

/** Test-only reset. */
export function _resetRpc(): void {
  _rpc = hasSidecarTransport() ? buildTauriRpc() : buildStubRpc()
}

export const rpc: RemoteApi = new Proxy({} as RemoteApi, {
  get(_target, prop: string) {
    return (_rpc as unknown as Record<string, unknown>)[prop]
  },
})
