import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { emit } from "@tauri-apps/api/event"
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks"
import { act, render, waitFor } from "@testing-library/react"
import { createElement } from "react"
import { beadIdFrom, OPEN_BEAD_EVENT, subscribeDeepLinks } from "../lib/deep-link"
import { getSelectedBead, setSelectedBead, subscribeSelectedBead } from "../lib/local-storage"
import { DeepLinkMount } from "../routes/__root"

let pending: unknown = null
const invokeCalls: string[] = []
const settle = () => new Promise((r) => setTimeout(r, 0))
const win = window as unknown as Record<string, unknown>

describe("beadIdFrom", () => {
  test.each(["-x", "--db", "_x"])("rejects the non-alphanumeric prefix in %s", (id) => {
    expect(beadIdFrom({ id })).toBeNull()
  })

  test("accepts a bead id and nothing else", () => {
    expect(beadIdFrom({ id: "7._-Z" })).toBe("7._-Z")
    expect(beadIdFrom({ id: "a".repeat(128) })).toBe("a".repeat(128))
    expect(beadIdFrom({ id: "auto-eeb" })).toBe("auto-eeb")
    expect(beadIdFrom({ id: "beadbox-d6l.2" })).toBe("beadbox-d6l.2")
    expect(beadIdFrom(null)).toBeNull()
    expect(beadIdFrom({})).toBeNull()
    expect(beadIdFrom({ id: 5 })).toBeNull()
    expect(beadIdFrom({ id: "" })).toBeNull()
    expect(beadIdFrom({ id: "a b" })).toBeNull()
    expect(beadIdFrom({ id: "../x" })).toBeNull()
    expect(beadIdFrom({ id: "a".repeat(129) })).toBeNull()
  })
})

describe("subscribeDeepLinks", () => {
  beforeEach(() => {
    pending = null
    invokeCalls.length = 0
    mockIPC(
      (name) => {
        invokeCalls.push(name)
        if (name !== "take_pending_open") throw new Error(`Unexpected command ${name}`)
        const answer = pending
        pending = null
        return answer
      },
      { shouldMockEvents: true },
    )
  })
  afterEach(() => {
    clearMocks()
    delete win.__TAURI_INTERNALS__
    delete win.__TAURI_EVENT_PLUGIN_INTERNALS__
  })

  test("does nothing outside the Tauri shell", async () => {
    delete win.__TAURI_INTERNALS__
    const opened: string[] = []
    subscribeDeepLinks((id) => opened.push(id))()
    await settle()
    expect(invokeCalls).toEqual([])
    expect(opened).toEqual([])
  })

  test("opens the link that launched the app", async () => {
    pending = { id: "auto-eeb" }
    const opened: string[] = []
    subscribeDeepLinks((id) => opened.push(id))
    await settle()
    expect(invokeCalls).toEqual(["take_pending_open"])
    expect(opened).toEqual(["auto-eeb"])
  })

  test("only the live subscriber takes the pending link after a remount", async () => {
    pending = { id: "auto-eeb" }
    const opened: string[] = []
    subscribeDeepLinks((id) => opened.push(id))()
    const stop = subscribeDeepLinks((id) => opened.push(id))
    await settle()
    stop()
    expect(opened).toEqual(["auto-eeb"])
    expect(invokeCalls).toEqual(["take_pending_open"])
  })

  test("opens a link that arrives later, once per event", async () => {
    const opened: string[] = []
    subscribeDeepLinks((id) => opened.push(id))
    await settle()
    expect(opened).toEqual([])
    pending = { id: "auto-n5l" }
    await emit(OPEN_BEAD_EVENT)
    await settle()
    expect(opened).toEqual(["auto-n5l"])
  })

  test("refuses an id the host should never have sent", async () => {
    pending = { id: "x; rm -rf" }
    const opened: string[] = []
    subscribeDeepLinks((id) => opened.push(id))
    await settle()
    expect(opened).toEqual([])
  })

  test("a link on Activity opens Home and a second link updates the mounted selection", async () => {
    const root = createRootRoute({ component: DeepLinkMount })
    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/activity"] }),
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/activity" }),
      ]),
    })
    const view = render(createElement(RouterProvider, { router }))
    const selections: (string | null)[] = []
    const unsubscribe = subscribeSelectedBead((id) => selections.push(id))
    try {
      await waitFor(() => expect(invokeCalls).toEqual(["take_pending_open"]))
      expect(router.state.location.pathname).toBe("/activity")
      pending = { id: "bead-1" }
      await act(async () => {
        await emit(OPEN_BEAD_EVENT)
      })
      await waitFor(() => expect(router.state.location.pathname).toBe("/"))
      expect(getSelectedBead()).toBe("bead-1")
      pending = { id: "bead-2" }
      await act(async () => {
        await emit(OPEN_BEAD_EVENT)
      })
      expect(selections).toEqual(["bead-1", "bead-2"])
    } finally {
      unsubscribe()
      view.unmount()
      setSelectedBead(null)
    }
  })

  test("stops listening when unsubscribed", async () => {
    const stop = subscribeDeepLinks(() => {})
    await settle()
    stop()
    pending = { id: "auto-eeb" }
    await emit(OPEN_BEAD_EVENT)
    await settle()
    expect(invokeCalls).toEqual(["take_pending_open"])
    expect(pending).toEqual({ id: "auto-eeb" })
  })
})
