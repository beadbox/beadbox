// beadbox-vju: only parentless P4 items sit in Backlog; a P4 child with a
// parent stays in the active tree and keeps its priority when moved.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { useRef, useState } from "react"

import { useBeadActions } from "../hooks/use-bead-actions"
import { _resetRpc, _setRpc, type RemoteApi } from "../lib/rpc"
import type { Bead, Epic, Workspace } from "../lib/types"

const DB_PATH = "/tmp/ws/.beads"

let updateBeadParent: ReturnType<typeof mock>
let updateBeadPriority: ReturnType<typeof mock>
let updateBeadType: ReturnType<typeof mock>
let archiveBead: ReturnType<typeof mock>

beforeEach(() => {
  updateBeadParent = mock(async () => ({ success: true }))
  updateBeadPriority = mock(async () => ({ success: true }))
  updateBeadType = mock(async () => ({ success: true }))
  archiveBead = mock(async () => ({ success: true }))
  _setRpc({
    beads: {
      updateBeadParent,
      updateBeadPriority,
      updateBeadType,
      archiveBead,
    },
  } as unknown as RemoteApi)
})

afterEach(() => {
  cleanup()
  _resetRpc()
})

const task = (id: string, extra: Partial<Bead> = {}): Bead =>
  ({
    id,
    title: id,
    type: "task",
    description: "",
    status: "open",
    priority: "medium",
    assignee: "",
    comments: [],
    children: [],
    ...extra,
  }) as Bead

const epic = (id: string, children: Bead[], extra: Partial<Epic> = {}): Epic =>
  ({
    id,
    title: id,
    type: "epic",
    description: "",
    status: "open",
    priority: "medium",
    assignee: "",
    comments: [],
    children,
    childEpics: [],
    ...extra,
  }) as Epic

function renderMoveActions() {
  const initial: Epic[] = [
    epic("epic-a", [task("p4-child", { priority: "backlog", parentId: "epic-a" })], {
      priority: "high",
    }),
    epic("epic-b", []),
    epic("_standalone", [task("p4-loose", { priority: "backlog" })]),
  ]
  const loadEpics = mock(async () => {})
  const workspace = { id: "ws-1", name: "Test", databasePath: DB_PATH } as Workspace

  const hook = renderHook(() => {
    const [epics, setEpics] = useState(initial)
    const [selectedBead, setSelectedBead] = useState<Bead | null>(null)
    const treeContainerRef = useRef<HTMLDivElement>(null)
    return useBeadActions({
      epics,
      setEpics,
      currentWorkspace: workspace,
      selectedBead,
      setSelectedBead,
      loadEpics,
      handleCloseDetail: () => {},
      treeContainerRef,
      backlogEpics: [],
      archivedEpics: [],
      archivedBeads: [],
    })
  })

  return { ...hook, loadEpics }
}

describe("handleBeadMove with P4 beads (beadbox-vju)", () => {
  test("a nested P4 child moved from epic A to epic B reparents without changing priority", async () => {
    const { result, loadEpics } = renderMoveActions()

    await act(async () => {
      await result.current.handleBeadMove("p4-child", "epic-b")
    })
    await waitFor(() => expect(loadEpics).toHaveBeenCalledTimes(1))

    expect(updateBeadParent).toHaveBeenCalledTimes(1)
    expect(updateBeadParent).toHaveBeenCalledWith("p4-child", "epic-b", DB_PATH)
    expect(updateBeadPriority).not.toHaveBeenCalled()
  })

  test("a parentless P4 bead moved to epic B reparents and restores priority to medium", async () => {
    const { result, loadEpics } = renderMoveActions()

    await act(async () => {
      await result.current.handleBeadMove("p4-loose", "epic-b")
    })
    await waitFor(() => expect(loadEpics).toHaveBeenCalledTimes(1))

    expect(updateBeadParent).toHaveBeenCalledTimes(1)
    expect(updateBeadParent).toHaveBeenCalledWith("p4-loose", "epic-b", DB_PATH)
    expect(updateBeadPriority).toHaveBeenCalledTimes(1)
    expect(updateBeadPriority).toHaveBeenCalledWith("p4-loose", "medium", DB_PATH)
  })

  test("a nested P4 child dropped on its own epic writes nothing", async () => {
    const { result, loadEpics } = renderMoveActions()

    await act(async () => {
      await result.current.handleBeadMove("p4-child", "epic-a")
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(updateBeadParent).not.toHaveBeenCalled()
    expect(updateBeadPriority).not.toHaveBeenCalled()
    expect(loadEpics).not.toHaveBeenCalled()
  })
})
