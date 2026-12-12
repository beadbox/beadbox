import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test"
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
import { filterMemories } from "../lib/memories"
import { queryClient } from "../lib/query-client"
import { _resetRpc, _setRpc, type RemoteApi } from "../lib/rpc"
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
          workspaces: [wsAlpha, wsBeta],
          activeWorkspaceId: requestedId || wsAlpha.id,
          healthCheck: { ok: true as const },
          bdVersion: "1.3.4",
          bdPath: "/opt/homebrew/bin/bd",
        }),
      ),
    },
    workspaces: new Proxy(
      { getWorkspaces: mock(() => Promise.resolve([wsAlpha, wsBeta])) },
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
  }
  failDb = null
  listMemories.mockClear()
  setWorkspaceCookie(wsAlpha.id)
})

afterEach(() => {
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
})
