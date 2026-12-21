import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test"
import { QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { StartupGate } from "../components/startup-gate"
import {
  _resetMemoriesRefetchIntervalForTests,
  _setMemoriesRefetchIntervalForTests,
} from "../hooks/use-memories"
import type { BdCommandEvent } from "../lib/console-types"
import { filterMemories } from "../lib/memories"
import { collectSample } from "../lib/memory-diagnostic"
import * as posthogSafe from "../lib/posthog-safe"
import { queryClient } from "../lib/query-client"
import { _buildTauriRpc, _resetRpc, _setRpc, type RemoteApi, setRpcTap } from "../lib/rpc"
import type { Workspace } from "../lib/types"
import { clearWorkspaceCookie, setWorkspaceCookie } from "../lib/workspace-cookie"
import { _resetWorkspaceSessions } from "../lib/workspace-session-cache"

const wsAlpha: Workspace = {
  id: "11111111-0000-4000-8000-000000000001",
  name: "synthetic-alpha",
  path: "/tmp/synthetic-alpha",
  databasePath: "/tmp/synthetic-alpha/.beads",
  mode: "embedded",
}

const wsBeta: Workspace = {
  id: "22222222-0000-4000-8000-000000000002",
  name: "synthetic-beta",
  path: "/tmp/synthetic-beta",
  databasePath: "/tmp/synthetic-beta/.beads",
  mode: "embedded",
}

const wsServer: Workspace = {
  id: "33333333-0000-4000-8000-000000000003",
  name: "synthetic-server",
  path: "/tmp/synthetic-server",
  databasePath: "/tmp/synthetic-server/.beads",
  mode: "server",
}

type Entry = { key: string; value: string }

let memoriesByDb: Record<string, Entry[]> = {}
let failDb: string | null = null

const listMemories = mock(async (dbPath?: string) => {
  if (dbPath && failDb === dbPath) {
    return { success: false as const, error: "simulated bd error" }
  }
  return {
    success: true as const,
    data: (dbPath ? memoriesByDb[dbPath] : undefined) ?? [],
  }
})

let MemoriesPage: typeof import("../components/memories-page").MemoriesPage

beforeAll(async () => {
  const anyCall = () => mock(() => Promise.resolve({ success: true, data: [], epics: [] }))
  const api = {
    health: {
      runStartupHealth: mock((requestedId?: string) =>
        Promise.resolve({
          platform: "darwin",
          hasWorkspaces: true,
          workspaces: [wsAlpha, wsBeta, wsServer],
          activeWorkspaceId: requestedId || wsAlpha.id,
          healthCheck: { ok: true as const },
          bdVersion: "1.3.4",
          bdPath: "/opt/homebrew/bin/bd",
        }),
      ),
    },
    workspaces: new Proxy(
      { getWorkspaces: mock(() => Promise.resolve([wsAlpha, wsBeta, wsServer])) },
      { get: (t, k) => (k in t ? t[k as keyof typeof t] : mock(() => Promise.resolve())) },
    ),
    gates: {
      hasOpenGate: mock(async () => ({ success: true as const, data: false })),
      listWaiting: mock(async () => ({ success: true as const, data: [] })),
    },
    memories: { listMemories },
  }
  _setRpc(
    new Proxy(api, {
      get: (t, k) => (k in t ? t[k as keyof typeof t] : new Proxy({}, { get: anyCall })),
    }) as unknown as RemoteApi,
  )
  MemoriesPage = (await import("../components/memories-page")).MemoriesPage
})

afterAll(() => {
  _resetRpc()
})

beforeEach(() => {
  memoriesByDb = {
    [wsAlpha.databasePath!]: [
      { key: "build-check", value: "Always run lint and unit tests before push" },
      { key: "cjk-guideline", value: "合成测试规范：使用虚拟工作区验证中文检索与列表展示" },
    ],
    [wsBeta.databasePath!]: [
      { key: "beta-only-key", value: "Second workspace synthetic memory entry" },
    ],
    [wsServer.databasePath!]: [
      { key: "server-initial", value: "Server mode synthetic memory entry" },
    ],
  }
  failDb = null
  listMemories.mockClear()
  setWorkspaceCookie(wsAlpha.id)
})

afterEach(() => {
  _resetMemoriesRefetchIntervalForTests()
  cleanup()
  queryClient.clear()
  _resetWorkspaceSessions()
  clearWorkspaceCookie()
})

function renderMemories() {
  const rootRoute = createRootRoute({
    component: () => (
      <StartupGate>
        <Outlet />
      </StartupGate>
    ),
  })
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/memories", component: MemoriesPage }),
    createRoute({ getParentRoute: () => rootRoute, path: "/workspaces", component: () => null }),
    createRoute({ getParentRoute: () => rootRoute, path: "/", component: () => <p>beads-home</p> }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/memories"] }),
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return router
}

describe("filterMemories", () => {
  const sample: Entry[] = [
    { key: "alpha-key", value: "First English rule" },
    { key: "cjk-rule", value: "合成规范：按工作区隔离记忆视图" },
  ]

  test("returns all entries when query is blank or whitespace", () => {
    expect(filterMemories(sample, "")).toEqual(sample)
    expect(filterMemories(sample, "   ")).toEqual(sample)
  })

  test("matches keys and values case-insensitively across English and CJK keywords", () => {
    expect(filterMemories(sample, "ALPHA")).toEqual([sample[0]!])
    expect(filterMemories(sample, "english rule")).toEqual([sample[0]!])
    expect(filterMemories(sample, "工作区隔离")).toEqual([sample[1]!])
    expect(filterMemories(sample, "nonexistent")).toEqual([])
  })
})

describe("MemoriesPage", () => {
  test("renders the Memories tab as active and lists read-only entries without flashing empty state", async () => {
    let flashedEmpty = false
    const check = (node: Node) => {
      if (node.textContent?.includes("No memories stored in this workspace")) flashedEmpty = true
    }
    const proto = Node.prototype
    const { appendChild, insertBefore } = proto
    proto.appendChild = function <T extends Node>(this: Node, node: T): T {
      check(node)
      return appendChild.call(this, node) as T
    }
    proto.insertBefore = function <T extends Node>(this: Node, node: T, child: Node | null): T {
      check(node)
      return insertBefore.call(this, node, child) as T
    }

    try {
      renderMemories()
      await screen.findByRole("heading", { name: "Memories" }, { timeout: 5_000 })
      const cards = await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })
      expect(cards.length).toBe(2)
    } finally {
      proto.appendChild = appendChild
      proto.insertBefore = insertBefore
    }

    expect(flashedEmpty).toBe(false)
    const tab = screen.getByRole("button", { name: "Memories" })
    expect(tab.className).toContain("bg-accent text-foreground")
    expect(screen.getByTestId("memories-count").textContent).toBe("2 memories")
    // Read-only step: no create, edit or delete buttons on memory cards.
    expect(screen.queryByRole("button", { name: /delete|forget|edit|add memory/i })).toBeNull()
  })

  test("filters by CJK and English keywords and clears via Escape or Clear filter button", async () => {
    renderMemories()
    await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })
    const input = screen.getByTestId("memories-search")

    fireEvent.change(input, { target: { value: "虚拟工作区" } })
    expect(screen.getAllByTestId("memory-card").length).toBe(1)
    expect(screen.getByTestId("memory-key").textContent).toBe("cjk-guideline")
    expect(screen.getByTestId("memories-count").textContent).toBe("Showing 1 of 2")

    fireEvent.change(input, { target: { value: "找不到此词" } })
    expect(screen.queryAllByTestId("memory-card").length).toBe(0)
    expect(screen.getByTestId("memories-no-matches").textContent).toContain(
      'No memories matching "找不到此词"',
    )

    fireEvent.keyDown(input, { key: "Escape" })
    expect(screen.getAllByTestId("memory-card").length).toBe(2)
  })

  test("shows empty state when workspace has no memories and isolates data on workspace switch", async () => {
    memoriesByDb[wsBeta.databasePath!] = []
    renderMemories()
    await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })

    // Enter a filter in wsAlpha, then switch to wsBeta: filter resets and wsBeta shows empty state.
    fireEvent.change(screen.getByTestId("memories-search"), { target: { value: "build-check" } })
    expect(screen.getAllByTestId("memory-card").length).toBe(1)

    act(() => {
      setWorkspaceCookie(wsBeta.id)
    })
    await waitFor(() => expect(screen.queryByTestId("memories-empty")).toBeTruthy())
    expect(listMemories).toHaveBeenCalledWith(wsBeta.databasePath)
    expect(screen.queryAllByTestId("memory-card").length).toBe(0)
  })

  test("renders an error message when listMemories fails", async () => {
    failDb = wsAlpha.databasePath!
    renderMemories()
    const err = await screen.findByTestId("memories-error", {}, { timeout: 5_000 })
    expect(err.textContent).toContain("simulated bd error")
  })

  test("renders hostile HTML, Markdown, URL, javascript:, and beadbox:// values as plain text only (AC 2 / F4)", async () => {
    // All hostile-shaped strings are strictly inert (RFC 2606 .invalid / void 0).
    const hostileEntries: Entry[] = [
      {
        key: '<img src="about:blank" onerror="void 0">',
        value: '<a href="https://example.invalid/html">click</a><b>bold</b>',
      },
      {
        key: "[md-key](https://example.invalid/k) **bold**",
        value: "[md-val](https://example.invalid/v) ![img](https://example.invalid/p.png)",
      },
      {
        key: "https://example.invalid/key-url",
        value: "https://example.invalid/value-url",
      },
      {
        key: "javascript:void(0)",
        value: "javascript:void(0)",
      },
      {
        key: "beadbox://bead/bb-test-key",
        value: "beadbox://bead/bb-test-value",
      },
    ]
    memoriesByDb[wsAlpha.databasePath!] = hostileEntries

    renderMemories()
    const cards = await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })
    expect(cards).toHaveLength(hostileEntries.length)

    for (let i = 0; i < hostileEntries.length; i++) {
      const card = cards[i]!
      const expected = hostileEntries[i]!
      const keyEl = card.querySelector('[data-testid="memory-key"]') as HTMLElement
      const valEl = card.querySelector('[data-testid="memory-value"]') as HTMLElement

      expect(keyEl.textContent).toBe(expected.key)
      expect(valEl.textContent).toBe(expected.value)
      // Plain text only: no nested elements, no anchors, no images, no mirrored data attribute.
      expect(keyEl.children.length).toBe(0)
      expect(valEl.children.length).toBe(0)
      expect(card.querySelectorAll("a, img, script, b, strong, em, iframe, svg")).toHaveLength(0)
      expect(card.querySelectorAll("*")).toHaveLength(3) // wrapper div + code + p
      expect(card.hasAttribute("data-memory-key")).toBe(false)

      // Clicking rendered text does not trigger navigation.
      const beforeHref = window.location.href
      fireEvent.click(keyEl)
      fireEvent.click(valEl)
      expect(window.location.href).toBe(beforeHref)
    }
  })

  test("keeps memory keys, text, and filter queries out of Commands tab, PostHog, diagnostics, and logs (AC 3)", async () => {
    const canaryKey = "CANARY-MEM-KEY-44a1"
    const canaryVal = "CANARY-MEM-VAL-88b2"
    const canaryQuery = "CANARY-FILTER-99c3"
    memoriesByDb[wsAlpha.databasePath!] = [{ key: canaryKey, value: canaryVal }]

    const tapEvents: BdCommandEvent[] = []
    const captureCalls: unknown[] = []
    const consoleLogs: string[] = []

    const captureSpy = spyOn(posthogSafe, "safeCapture").mockImplementation((name, props) => {
      captureCalls.push({ name, props })
    })
    const logSpy = spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      consoleLogs.push(a.map(String).join(" "))
    })
    const warnSpy = spyOn(console, "warn").mockImplementation((...a: unknown[]) => {
      consoleLogs.push(a.map(String).join(" "))
    })
    const errSpy = spyOn(console, "error").mockImplementation((...a: unknown[]) => {
      consoleLogs.push(a.map(String).join(" "))
    })

    // Drive the real _buildTauriRpc tap wrapper for memories.listMemories.
    const tappedApi = _buildTauriRpc({
      call: (invoke) =>
        invoke({
          memories: { listMemories },
        } as unknown as RemoteApi) as never,
    })
    setRpcTap((evt) => tapEvents.push(evt))

    try {
      await tappedApi.memories.listMemories(wsAlpha.databasePath)
      renderMemories()
      await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })

      // Type a filter query and click rendered memory text.
      const search = screen.getByTestId("memories-search")
      fireEvent.change(search, { target: { value: canaryQuery } })
      await screen.findByTestId("memories-no-matches")
      fireEvent.change(search, { target: { value: "" } })
      fireEvent.click(screen.getByTestId("memory-value"))

      // Memory diagnostic sample reports counts + fixed route id only.
      const sample = collectSample(
        {
          queries: () => queryClient.getQueryCache().getAll(),
          epics: () => ({ epics: 0, beads: 0 }),
          detail: () => 0,
          listeners: () => 0,
          pathname: () => "/memories",
          activity: () => 0,
          sessionWorkspaces: () => 0,
        },
        "ab12cd34",
        0,
        60,
      )
      expect(sample.view).toBe("memories")

      const sinks = [
        JSON.stringify(tapEvents),
        JSON.stringify(captureCalls),
        JSON.stringify(sample),
        consoleLogs.join("\n"),
      ].join("\n")

      for (const canary of [canaryKey, canaryVal, canaryQuery]) {
        expect(sinks).not.toContain(canary)
      }
    } finally {
      setRpcTap(null)
      captureSpy.mockRestore()
      logSpy.mockRestore()
      warnSpy.mockRestore()
      errSpy.mockRestore()
    }
  })

  test("embedded mode does not poll; server mode auto-refreshes while visible without spinning Refresh and pauses when hidden (AC 5)", async () => {
    _setMemoriesRefetchIntervalForTests(40)

    // Embedded workspace: relies on change subscription, so no polling timer.
    renderMemories()
    await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })
    const embeddedCached = queryClient
      .getQueryCache()
      .find({ queryKey: ["memories", wsAlpha.databasePath, "list"] })
    expect(embeddedCached?.observers[0]?.options.refetchInterval).toBe(false)
    expect(embeddedCached?.observers[0]?.options.refetchOnWindowFocus).toBe(false)
    const callsBeforeWait = listMemories.mock.calls.length
    await new Promise((r) => setTimeout(r, 120))
    expect(listMemories.mock.calls.length).toBe(callsBeforeWait)

    cleanup()
    queryClient.clear()
    _resetWorkspaceSessions()

    // Server workspace: polls while visible without spinning Refresh, pauses when hidden.
    setWorkspaceCookie(wsServer.id)
    renderMemories()
    await screen.findAllByTestId("memory-card", {}, { timeout: 5_000 })

    const serverCached = queryClient
      .getQueryCache()
      .find({ queryKey: ["memories", wsServer.databasePath, "list"] })
    expect(serverCached).toBeTruthy()
    const observerOpts = serverCached?.observers[0]?.options
    expect(observerOpts?.refetchInterval).toBe(40)
    expect(observerOpts?.refetchIntervalInBackground).toBe(false)
    expect(observerOpts?.refetchOnWindowFocus).toBe("always")

    // Background refetch does not spin or disable the Header Refresh button.
    const refreshBtn = screen.getByRole("button", { name: "Refresh" })
    expect(refreshBtn.hasAttribute("disabled")).toBe(false)

    // Add, update, and remove without clicking Refresh -> DOM tracks every change.
    memoriesByDb[wsServer.databasePath!] = [
      ...memoriesByDb[wsServer.databasePath!]!,
      { key: "added-live", value: "Appeared without clicking Refresh" },
    ]
    await waitFor(
      () =>
        expect(screen.getAllByTestId("memory-card").map((c) => c.textContent)).toContain(
          "added-liveAppeared without clicking Refresh",
        ),
      { timeout: 2_000 },
    )
    expect(refreshBtn.querySelector(".animate-spin")).toBeNull()

    memoriesByDb[wsServer.databasePath!] = [{ key: "added-live", value: "Updated live text" }]
    await waitFor(
      () => {
        expect(screen.getAllByTestId("memory-card")).toHaveLength(1)
        expect(screen.getByTestId("memory-value").textContent).toBe("Updated live text")
      },
      { timeout: 2_000 },
    )

    // Hide document -> interval skips polling while hidden, then catches up on return.
    const origVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState")
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" })
    document.dispatchEvent(new Event("visibilitychange"))

    try {
      const callsWhileHiddenStart = listMemories.mock.calls.length
      memoriesByDb[wsServer.databasePath!] = [
        { key: "after-hide", value: "Waits for visibility" },
      ]
      await new Promise((r) => setTimeout(r, 120))
      expect(listMemories.mock.calls.length).toBe(callsWhileHiddenStart)

      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" })
      document.dispatchEvent(new Event("visibilitychange"))
      await waitFor(() => expect(screen.getByTestId("memory-key").textContent).toBe("after-hide"), {
        timeout: 2_000,
      })
    } finally {
      if (origVisibility) {
        Object.defineProperty(document, "visibilityState", origVisibility)
      } else {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "visible",
        })
      }
      document.dispatchEvent(new Event("visibilitychange"))
    }
  })
})
