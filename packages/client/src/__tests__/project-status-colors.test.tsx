// beadbox-t6x: in the All projects view each project's rows use that
// project's own status colors (o3h), one scoped stylesheet per project.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { ProjectStatusColors } from "../components/project-status-colors"
import { _resetRpc, _setRpc, type RemoteApi } from "../lib/rpc"

const COLORS: Record<string, Record<string, string>> = {
  a: { open: "#ff0000" },
  b: { open: "#0000ff" },
  plain: {},
}

beforeEach(() => {
  _setRpc({
    workspaces: {
      getStatusColors: (id: string) => Promise.resolve({ success: true, colors: COLORS[id] ?? {} }),
    },
    beads: {
      getAvailableStatuses: () => Promise.resolve(["open", "in_progress", "closed"]),
      getCustomStatusList: () => Promise.resolve([]),
    },
  } as unknown as RemoteApi)
})

afterEach(() => {
  cleanup()
  _resetRpc()
})

const source = (id: string) => ({ id, databasePath: `/p/${id}/.beads/beads.db` })
const sheet = (id: string) =>
  document.querySelector<HTMLStyleElement>(`style[data-beadbox-status-colors-project="${id}"]`)

function mount(ids: string[], client = new QueryClient()) {
  const ui = (list: string[]) => (
    <QueryClientProvider client={client}>
      <ProjectStatusColors sources={list.map(source)} />
    </QueryClientProvider>
  )
  const view = render(ui(ids))
  return { rerender: (list: string[]) => view.rerender(ui(list)) }
}

test("each project gets its own block, scoped to its rows, in its own colors", async () => {
  mount(["a", "b"])
  await waitFor(() => expect(sheet("a")?.textContent).toContain("rgb(255 0 0 / 0.2)"))
  await waitFor(() => expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)"))
  const a = sheet("a")?.textContent ?? ""
  const b = sheet("b")?.textContent ?? ""
  for (const rule of a.split("\n")) expect(rule.startsWith('[data-project-id="a"] ')).toBe(true)
  for (const rule of b.split("\n")) expect(rule.startsWith('[data-project-id="b"] ')).toBe(true)
  // No color crosses projects.
  expect(a).not.toContain("0 0 255")
  expect(b).not.toContain("255 0 0")
})

test("a project with no colors chosen adds no rules, so its rows keep the default classes", async () => {
  mount(["a", "plain"])
  await waitFor(() => expect(sheet("a")?.textContent).toContain("rgb(255 0 0 / 0.2)"))
  expect(sheet("plain")?.textContent ?? "").toBe("")
})

test("a project that leaves the registry drops its block", async () => {
  const view = mount(["a", "b"])
  await waitFor(() => expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)"))
  view.rerender(["a"])
  await waitFor(() => expect(sheet("b")).toBeNull())
  expect(sheet("a")?.textContent).toContain("rgb(255 0 0 / 0.2)")
})

test("keeps a project stylesheet populated while databasePath normalizes from .beads to .beads/beads.db", async () => {
  let resolveStatuses!: (value: string[]) => void
  let resolveCustoms!: (value: string[]) => void
  const normalizedPath = "/p/b/.beads/beads.db"
  _setRpc({
    workspaces: {
      getStatusColors: (id: string) => Promise.resolve({ success: true, colors: COLORS[id] ?? {} }),
    },
    beads: {
      getAvailableStatuses: (dbPath: string) =>
        dbPath === normalizedPath
          ? new Promise<string[]>((resolve) => {
              resolveStatuses = resolve
            })
          : Promise.resolve(["open", "in_progress", "closed"]),
      getCustomStatusList: (dbPath: string) =>
        dbPath === normalizedPath
          ? new Promise<string[]>((resolve) => {
              resolveCustoms = resolve
            })
          : Promise.resolve([]),
    },
  } as unknown as RemoteApi)

  const client = new QueryClient()
  const ui = (databasePath: string) => (
    <QueryClientProvider client={client}>
      <ProjectStatusColors sources={[{ id: "b", databasePath }]} />
    </QueryClientProvider>
  )
  const view = render(ui("/p/b/.beads"))
  await waitFor(() => expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)"))

  // AllProjectsPage normalizes workspace.databasePath to .beads/beads.db on the
  // same render that mounts the project's rows. The stylesheet must stay
  // populated while the normalized-path queries are in flight.
  view.rerender(ui(normalizedPath))
  expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)")

  resolveStatuses(["open", "in_progress", "closed", "review"])
  resolveCustoms(["review"])
  await waitFor(() => expect(sheet("b")?.textContent).toContain('[data-status="review"]'))
  expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)")
})

test("waits for getStatusColors before publishing custom-status rules and emits transition:none on badges", async () => {
  let resolveColors!: (value: { success: true; colors: Record<string, string> }) => void
  _setRpc({
    workspaces: {
      getStatusColors: () =>
        new Promise((resolve) => {
          resolveColors = resolve
        }),
    },
    beads: {
      getAvailableStatuses: () => Promise.resolve(["open", "in_progress", "closed", "review"]),
      getCustomStatusList: () => Promise.resolve(["review"]),
    },
  } as unknown as RemoteApi)

  mount(["b"])
  // Give statuses/customs time to resolve while getStatusColors is still pending:
  // the sheet must stay empty rather than publishing a generated fallback color
  // for "review" before the user's saved color overrides arrive.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30))
  })
  expect(sheet("b")?.textContent ?? "").toBe("")

  await act(async () => {
    resolveColors({ success: true, colors: { open: "#0000ff", review: "#00ff00" } })
  })
  await waitFor(() => expect(sheet("b")?.textContent).toContain("rgb(0 0 255 / 0.2)"))
  expect(sheet("b")?.textContent).toContain("rgb(0 255 0 / 0.2)")
  expect(sheet("b")?.textContent).toContain("transition:none")
})
