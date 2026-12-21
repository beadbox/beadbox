// beadbox-44u + #80: backlog priority selects the lane of a root, not
// the parent of a child. Each bead appears once, and the epic's n/m includes
// its whole visible subtree, even when a child is P4.

import { afterEach, expect, mock, test } from "bun:test"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"

import { EpicTree } from "../components/epic-tree"
import {
  collectBacklogBeads,
  filterActiveEpicTree,
  partitionInactiveEpics,
} from "../components/home-page"
import type { Bead, Epic } from "../lib/types"

afterEach(cleanup)

function epic(id: string, type: Epic["type"], priority: Epic["priority"]): Epic {
  return {
    id,
    title: `title ${id}`,
    type,
    description: "",
    status: "open",
    priority,
    assignee: "",
    comments: [],
    children: [],
    childEpics: [],
  }
}

function bead(id: string, priority: Bead["priority"]): Bead {
  return { ...epic(id, "task", priority), childEpics: undefined } as Bead
}

// The fixture, as bd would report it:
//   E4 (P4 epic)       -> t1 (P4); N4 (P4 epic, nested) -> t4 (P4)
//   E1 (P1 epic)       -> t5 (P2), t2 (P4)
//   M  (P1 milestone)  -> N5 (P4 epic, nested under an ACTIVE milestone) -> t7 (P4)
//   _standalone        -> t3 (P4), t6 (P2)
function fixture() {
  const e4 = epic("E4", "epic", "backlog")
  const n4 = epic("N4", "epic", "backlog")
  n4.children = [bead("t4", "backlog")]
  e4.children = [bead("t1", "backlog")]
  e4.childEpics = [n4]

  const e1 = epic("E1", "epic", "high")
  e1.children = [bead("t5", "medium"), bead("t2", "backlog")]

  const m = epic("M", "milestone", "high")
  const n5 = epic("N5", "epic", "backlog")
  n5.children = [bead("t7", "backlog")]
  m.childEpics = [n5]

  const standalone = epic("_standalone", "epic", "medium")
  standalone.children = [bead("t3", "backlog"), bead("t6", "medium")]

  const sorted = [e1, e4, standalone]
  const milestones = [m]
  return { sorted, milestones, all: [...sorted, ...milestones] }
}

function looseIds(): string[] {
  const { all } = fixture()
  return collectBacklogBeads(all).map((b) => b.id)
}

test("AC1: a P4 bead under a P4 epic is not in the loose table, at any depth inside that epic", () => {
  const loose = looseIds()
  expect(loose).not.toContain("t1")
  expect(loose).not.toContain("t4")
})

test("P4 children of active and nested epics stay out of the loose table", () => {
  const loose = looseIds()
  expect(loose).not.toContain("t2")
  expect(loose).not.toContain("t7")
})

test("only standalone roots change lanes; neither lane leaks archived subtasks", () => {
  const standalone = epic("_standalone", "epic", "medium")
  const active = bead("active", "medium")
  const deferred = bead("deferred", "backlog")
  const archived = { ...bead("archived", "backlog"), labels: ["archived"] }
  active.children = [bead("active-child", "backlog")]
  deferred.children = [bead("deferred-child", "backlog"), archived]
  standalone.children = [active, deferred, { ...archived, id: "archived-root" }]

  expect(filterActiveEpicTree(standalone).children).toEqual([active])
  expect(collectBacklogBeads([standalone])).toEqual([{ ...deferred, children: [deferred.children[0]] }])
  expect(deferred.children).toHaveLength(2)
})

test("AC3: a P4 bead with no parent is in the loose table; non-P4 beads never are", () => {
  const loose = looseIds()
  expect(loose).toContain("t3")
  expect(loose).not.toContain("t5")
  expect(loose).not.toContain("t6")
})

test("rendered: every P4 bead appears exactly once, under the right parent, and n/m matches the expansion", () => {
  const { sorted, milestones, all } = fixture()
  const parent = sorted[0]
  parent.children[0].status = "closed"
  parent.children[1].children = [
    bead("sub1", "medium"),
    bead("sub2", "backlog"),
    { ...bead("hidden", "backlog"), labels: ["archived"] },
  ]
  const { backlogEpics } = partitionInactiveEpics(all)
  const backlogBeads = collectBacklogBeads(all)
  const active = sorted.filter((e) => e.priority !== "backlog" && e.id !== "_standalone").map(filterActiveEpicTree)
  const expanded = new Set(["E4", "N4", "E1", "M", "N5"])

  const { container } = render(
    <EpicTree
      epics={active}
      milestones={milestones.map(filterActiveEpicTree)}
      backlogEpics={backlogEpics}
      backlogBeads={backlogBeads}
      expandedEpics={expanded}
      expandedBeads={new Set(["t2"])}
      onToggleEpic={mock(() => {})}
      onBeadClick={mock(() => {})}
    />,
  )
  // The entire branch must be reachable without opening Backlog (#80).
  const underParent = container.querySelector('[data-item-id="E1"]')
  for (const id of ["t2", "sub1", "sub2"]) {
    expect(underParent?.querySelectorAll(`[data-item-id="${id}"]`)).toHaveLength(1)
  }
  expect(container.querySelectorAll('[data-item-id="hidden"]')).toHaveLength(0)
  // The Backlog section starts collapsed; open it the way a user does.
  const header = screen.getByText("Backlog").closest("button")
  expect(header).not.toBeNull()
  fireEvent.click(header as HTMLButtonElement)
  const rows = (id: string) => container.querySelectorAll(`[data-item-id="${id}"]`).length
  const within = (epicId: string, id: string) =>
    container.querySelector(`[data-item-id="${epicId}"]`)?.querySelector(`[data-item-id="${id}"]`) != null

  // Each P4 bead exactly once (AC1-AC3).
  for (const id of ["t1", "t4", "t2", "t3", "t7", "sub1", "sub2"]) expect({ id, rows: rows(id) }).toEqual({ id, rows: 1 })
  // AC1: the backlog epic's subtree is rendered under its row.
  expect(within("E4", "t1")).toBe(true)
  expect(within("E4", "t4")).toBe(true)
  expect(within("E1", "t5")).toBe(true)
  expect(within("E1", "t2")).toBe(true)
  expect(within("N5", "t7")).toBe(true)
  // E4: t1 + t4 (via N4). E1: closed t5 + open t2 and its two live subtasks.
  expect(container.querySelector('[data-item-id="E4"]')?.textContent).toContain("0/2")
  expect(underParent?.textContent).toContain("1/4")
})

test("dragging a nested P4 bead offers restore even when there are no Backlog roots", () => {
  const { sorted } = fixture()
  const onBacklog = mock(() => {})
  render(
    <EpicTree
      epics={[sorted[0]]}
      expandedEpics={new Set(["E1"])}
      onToggleEpic={mock(() => {})}
      onBeadClick={mock(() => {})}
      draggedBeadId="t2"
      onBacklog={onBacklog}
    />,
  )
  expect(screen.queryAllByText("Drop here to move to backlog")).toHaveLength(0)
  fireEvent.drop(screen.getByText("Drop here to restore from backlog"), {
    dataTransfer: { getData: () => JSON.stringify({ beadId: "t2" }) },
  })
  expect(onBacklog).toHaveBeenCalledWith("t2", false)
})
