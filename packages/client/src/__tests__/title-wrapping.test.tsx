// beadbox-ekt (GH #84): long Latin, CJK and nested bead titles wrap (3-line
// clamp with full title tooltip) and keep a readable minimum width across list,
// tree, grouped and Chart views while short titles stay single-line.

import { afterEach, describe, expect, mock, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { cleanup, render } from "@testing-library/react"
import { BeadTable } from "../components/bead-table"
import { EpicTree } from "../components/epic-tree"
import { GanttChart } from "../components/gantt-chart"
import { GroupedStatusView } from "../components/grouped-status-view"
import { TooltipProvider } from "../components/ui/tooltip"
import { buildGanttModel } from "../lib/gantt-model"
import { groupTreeByStatus } from "../lib/grouped-layout"
import type { Bead, Epic } from "../lib/types"

afterEach(cleanup)

const AT = new Date("2026-12-10T00:00:00Z")

function makeBead(id: string, extra: Partial<Bead> = {}): Bead {
  return {
    id,
    title: `Title ${id}`,
    type: "task",
    description: "",
    status: "open",
    priority: "medium",
    assignee: "",
    labels: [],
    comments: [],
    createdAt: AT,
    updatedAt: AT,
    ...extra,
  }
}

function makeEpic(id: string, extra: Partial<Epic> = {}): Epic {
  return {
    ...makeBead(id, { type: "epic", ...extra }),
    children: extra.children ?? [],
    childEpics: extra.childEpics ?? [],
  }
}

const LONG_LATIN =
  "[UI/UX] Long bead titles wrap cleanly across multiple lines instead of getting squeezed beside badges and nested indentation"
const LONG_CJK =
  "修复在窄列表面板和深层嵌套史诗中长中文标题无法换行且被状态和优先级标签挤压的问题"

describe("title wrapping & readable width contract (beadbox-ekt)", () => {
  test("index.css defines wrapping 3-line clamp with CJK/anywhere breaking and preserves 864px wide nowrap layout", () => {
    const css = readFileSync(join(import.meta.dir, "..", "index.css"), "utf-8")
    expect(css).toContain(".bead-title-text")
    expect(css).toMatch(/\.bead-title-text\s*\{[^}]*-webkit-line-clamp:\s*3/s)
    expect(css).toMatch(/\.bead-title-text\s*\{[^}]*white-space:\s*normal/s)
    expect(css).toMatch(/\.bead-title-text\s*\{[^}]*overflow-wrap:\s*anywhere/s)
    // Wide bead rows stay single-row nowrap above the original 864px compact breakpoint.
    expect(css).toMatch(/\.bead-row\s*\{[^}]*flex-wrap:\s*nowrap/s)
    expect(css).toMatch(/\.bead-row-title\s*\{[^}]*min-width:\s*12rem/s)
    expect(css).toMatch(/\.bead-row-assignee\s*\{[^}]*max-width:\s*6rem/s)
    expect(css).toMatch(/@container\s*\(\s*max-width:\s*864px\s*\)/)
    expect(css).not.toMatch(/@container\s*\(\s*max-width:\s*960px\s*\)/)
    expect(css).toContain(".epic-row-card")
    expect(css).toMatch(/\.epic-row-card\s*\{[^}]*container-type:\s*inline-size/s)
    expect(css).toMatch(/@container\s*\(\s*max-width:\s*660px\s*\)[\s\S]*?\.epic-row-progress-track\s*\{[^}]*display:\s*none/s)
  })

  test("BeadTable rows wrap titles with full hover title, flex-wrap secondary chips, and preserve size/drag", () => {
    const b = makeBead("bb-long-1", {
      title: LONG_LATIN,
      estimatedMinutes: 45,
      labels: ["ui", "i18n", "p1"],
      blockedBy: [{ id: "bb-blocker", title: "Blocker" }] as Bead["blockedBy"],
    })
    const { container } = render(
      <TooltipProvider>
        <BeadTable
          beads={[b]}
          epicId="e1"
          sourceForBead={() => ({ id: "ws1", name: "Very Long Workspace Name" })}
          onBeadClick={() => {}}
          onToggleSelect={() => {}}
          selectedIds={new Set()}
        />
      </TooltipProvider>,
    )

    const titleEl = container.querySelector('[data-bead-title]') as HTMLElement | null
    expect(titleEl).not.toBeNull()
    expect(titleEl!.textContent).toBe(LONG_LATIN)
    expect(titleEl!.getAttribute("title")).toBe(LONG_LATIN)
    expect(titleEl!.className).toContain("bead-title-text")
    expect(titleEl!.className.split(/\s+/)).not.toContain("truncate")

    // Secondary chips (project badge, blocked-by) live in a flex-wrap container so they wrap instead of crushing the title.
    expect(titleEl!.parentElement!.className).toContain("flex-wrap")
    expect(container.querySelector('[data-bead-size="S"]')).not.toBeNull()
  })

  test("EpicRow wraps titles with full hover title, uses container card, and uses linear nested indentation", () => {
    const childBead = makeBead("bb-leaf", { title: LONG_CJK, labels: ["a", "b", "c"] })
    const l2 = makeEpic("bb-e2", { title: LONG_CJK, children: [childBead] })
    const l1 = makeEpic("bb-e1", { title: LONG_LATIN, childEpics: [l2] })
    const l0 = makeEpic("bb-e0", { title: "Root Epic", childEpics: [l1] })

    const { container } = render(
      <TooltipProvider>
        <EpicTree
          epics={[l0]}
          expandedEpics={new Set(["bb-e0", "bb-e1", "bb-e2"])}
          onToggleEpic={mock(() => {})}
          onBeadClick={mock(() => {})}
        />
      </TooltipProvider>,
    )

    const e0Card = container.querySelector('[data-item-id="bb-e0"]') as HTMLElement
    const e1Card = container.querySelector('[data-item-id="bb-e1"]') as HTMLElement
    const e2Card = container.querySelector('[data-item-id="bb-e2"]') as HTMLElement
    expect(e0Card.className).toContain("epic-row-card")
    expect(e1Card.className).toContain("epic-row-card")
    expect(e2Card.className).toContain("epic-row-card")

    // Linear per-level margin (not quadratic depth * 12 accumulating across nested DOM ancestors).
    expect(e0Card.style.marginLeft).toBe("0px")
    expect(e1Card.style.marginLeft).toBe("12px")
    expect(e2Card.style.marginLeft).toBe("12px")

    const epicTitle = e1Card.querySelector('[data-epic-title]') as HTMLElement | null
    expect(epicTitle).not.toBeNull()
    expect(epicTitle!.textContent).toBe(LONG_LATIN)
    expect(epicTitle!.getAttribute("title")).toBe(LONG_LATIN)
    expect(epicTitle!.className).toContain("bead-title-text")
    expect(epicTitle!.className.split(/\s+/)).not.toContain("truncate")
    expect(e0Card.querySelector(".epic-row-main")).not.toBeNull()
    expect(e0Card.querySelector(".epic-row-progress-track.w-24")).not.toBeNull()
    expect(e0Card.querySelector(".epic-row-progress-count")).not.toBeNull()

    const leafTitle = container.querySelector('[data-item-id="bb-leaf"] [data-bead-title]') as HTMLElement | null
    expect(leafTitle).not.toBeNull()
    expect(leafTitle!.textContent).toBe(LONG_CJK)
    expect(leafTitle!.getAttribute("title")).toBe(LONG_CJK)
  })

  test("GroupedStatusView renders wrapped epic card titles and bead row titles", () => {
    const e = makeEpic("bb-g1", {
      title: LONG_LATIN,
      children: [makeBead("bb-g1.1", { title: LONG_CJK })],
    })
    const sections = groupTreeByStatus([e], [])
    const { container } = render(
      <TooltipProvider>
        <GroupedStatusView
          sections={sections}
          expandedEpics={new Set(["bb-g1"])}
          onToggleEpic={mock(() => {})}
          onBeadClick={mock(() => {})}
        />
      </TooltipProvider>,
    )
    const epicTitle = container.querySelector('[data-epic-title]') as HTMLElement | null
    const beadTitle = container.querySelector('[data-bead-title]') as HTMLElement | null
    expect(epicTitle?.className).toContain("bead-title-text")
    expect(epicTitle?.getAttribute("title")).toBe(LONG_LATIN)
    expect(beadTitle?.className).toContain("bead-title-text")
    expect(beadTitle?.getAttribute("title")).toBe(LONG_CJK)
  })

  test("GanttChart wraps section and bead titles without fixed single-line height or truncate", () => {
    const epic = makeEpic("bb-ce", {
      title: LONG_LATIN,
      children: [makeBead("bb-ct", { title: LONG_CJK })],
    })
    const model = buildGanttModel(
      [epic],
      {},
      {
        status: ["open", "in_progress", "closed", "blocked", "deferred"],
        assignee: "all",
        priority: [],
        showMessages: false,
        showWaves: false,
        hasSpec: false,
        hasDeadline: false,
        search: "",
        rig: "all",
        grouped: false,
        type: "all",
        includeSystem: false,
      },
      AT.getTime() + 86_400_000,
      [],
      ["open", "in_progress", "closed"],
    )
    const { container } = render(
      <TooltipProvider>
        <GanttChart model={model} now={AT.getTime() + 86_400_000} onOpenBead={() => {}} />
      </TooltipProvider>,
    )

    const section = container.querySelector('[data-testid="gantt-section"]') as HTMLElement
    const sectionTitle = section.querySelector('[data-gantt-title]') as HTMLElement | null
    expect(section.getAttribute("title")).toBe(LONG_LATIN)
    expect(section.style.minHeight).toBe("28px")
    expect(section.style.height).toBe("")
    expect(sectionTitle?.className).toContain("bead-title-text")
    expect(sectionTitle?.className.split(/\s+/)).not.toContain("truncate")

    const row = container.querySelector('[data-testid="gantt-row-title"]') as HTMLElement
    const rowTitle = row.querySelector('[data-gantt-title]') as HTMLElement | null
    expect(row.getAttribute("title")).toBe(`bb-ct: ${LONG_CJK}`)
    expect(row.style.minHeight).toBe("28px")
    expect(row.style.height).toBe("")
    expect(rowTitle?.className).toContain("bead-title-text")
    expect(rowTitle?.className.split(/\s+/)).not.toContain("truncate")
    // Never force a 180px min-width/flex-basis on the title span itself, which
    // would push short nested titles ("Done soon") onto a second line at 300px.
    expect(rowTitle?.className).not.toContain("180px")
  })
})
