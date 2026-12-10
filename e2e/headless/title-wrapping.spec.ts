// beadbox-ekt (GH #84): long Latin, CJK, mixed-language and 3-level nested bead
// titles wrap cleanly onto multiple lines and keep a readable minimum width
// across Beads tree, Grouped view, All projects, and Chart view at both 1280px
// and a narrow (~420px) list pane beside the detail panel. Short titles keep
// their single-line height, and selection, keyboard nav, size badge and drag
// remain unchanged.

import { mkdirSync } from "node:fs"
import { join } from "node:path"
import type { Locator, Page } from "@playwright/test"
import { expect, test } from "../fixtures/harness"
import type { Listed } from "./helpers"

const MIN_READABLE_TITLE_WIDTH = 180

const SHORT_TITLE = "Short probe"
const LONG_LATIN_TITLE =
  "[UI/UX] Long bead titles wrap cleanly onto multiple lines instead of being squeezed beside metadata badges and narrow detail panes"
const LONG_CJK_TITLE =
  "修复在窄列表面板和深层嵌套史诗中长中文标题无法换行且被状态和优先级标签挤压的问题并验证混合文本排版"
const NESTED_TITLE =
  "[nested/lvl3] 深层嵌套子任务长标题验证 — mixed CJK and English title with three labels keeps readable width"
const LONG_EPIC_L0 =
  "[Epic L0] Top-level epic with a descriptive long title for verifying epic header wrapping at desktop and narrow widths"
const LONG_EPIC_L1 = "[Epic L1] Nested child epic level one — 嵌套史诗第一层长标题测试"
const LONG_EPIC_L2 = "[Epic L2] Nested grandchild epic level two — 嵌套史诗第二层长标题测试"

async function measureTitle(titleEl: Locator) {
  await expect(titleEl).toBeVisible()
  const box = await titleEl.boundingBox()
  expect(box).not.toBeNull()
  const style = await titleEl.evaluate((el) => {
    const cs = getComputedStyle(el)
    const lh = Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.4
    return {
      whiteSpace: cs.whiteSpace,
      overflowWrap: cs.overflowWrap,
      lineHeight: lh,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      titleAttr: el.getAttribute("title"),
    }
  })
  return { box: box!, ...style }
}

async function saveScreenshot(page: Page, name: string) {
  const dir = process.env.E2E_SCREENSHOT_DIR
  if (dir) {
    mkdirSync(dir, { recursive: true })
    await page.screenshot({ path: join(dir, name) })
  } else {
    await page.screenshot({ path: test.info().outputPath(name) })
  }
}

async function resizeListPaneTo(page: Page, targetWidth: number) {
  const handle = page.locator('[data-slot="resizable-handle"]').first()
  const panel = page.locator('[data-slot="resizable-panel"]').first()
  await expect(handle).toBeVisible()
  const panelBox = await panel.boundingBox()
  const handleBox = await handle.boundingBox()
  expect(panelBox).not.toBeNull()
  expect(handleBox).not.toBeNull()
  const delta = targetWidth - panelBox!.width
  const cx = handleBox!.x + handleBox!.width / 2
  const cy = handleBox!.y + handleBox!.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + delta, cy, { steps: 12 })
  await page.mouse.up()
  await expect
    .poll(async () => Math.round((await panel.boundingBox())?.width ?? 0))
    .toBeGreaterThanOrEqual(targetWidth - 40)
  await expect
    .poll(async () => Math.round((await panel.boundingBox())?.width ?? 0))
    .toBeLessThanOrEqual(targetWidth + 40)
}

async function resizeTableContainerTo(page: Page, tableContainer: Locator, targetWidth: number) {
  const handle = page.locator('[data-slot="resizable-handle"]').first()
  await expect(handle).toBeVisible()
  await expect(tableContainer).toBeVisible()
  for (let attempt = 0; attempt < 2; attempt++) {
    const tableBox = (await tableContainer.boundingBox())!
    const handleBox = (await handle.boundingBox())!
    const delta = targetWidth - tableBox.width
    if (Math.abs(delta) <= 20) break
    const cx = handleBox.x + handleBox.width / 2
    const cy = handleBox.y + handleBox.height / 2
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + delta, cy, { steps: 12 })
    await page.mouse.up()
  }
  await expect
    .poll(async () => Math.round((await tableContainer.boundingBox())?.width ?? 0))
    .toBeGreaterThanOrEqual(targetWidth - 30)
  await expect
    .poll(async () => Math.round((await tableContainer.boundingBox())?.width ?? 0))
    .toBeLessThanOrEqual(targetWidth + 30)
}

async function assertWideSingleRowBadges(row: Locator, titleLocator: Locator, label: string) {
  const flexWrap = await row.evaluate((el) => getComputedStyle(el).flexWrap)
  expect(flexWrap, `${label}: wide .bead-row stays nowrap`).toBe("nowrap")
  const overflow = await row.evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(overflow, `${label}: no horizontal overflow`).toBeLessThanOrEqual(2)
  const titleBox = (await titleLocator.boundingBox())!
  const statusBox = (await row.locator(".bead-row-status").boundingBox())!
  const priorityBox = (await row.locator(".bead-row-priority").boundingBox())!
  const assigneeBox = (await row.locator(".bead-row-assignee").boundingBox())!
  // Status, priority and assignee stay to the right of the title on the same row (never drop under headers).
  expect(statusBox.x, `${label}: status right of title`).toBeGreaterThan(titleBox.x + titleBox.width - 2)
  expect(priorityBox.x, `${label}: priority right of status`).toBeGreaterThan(statusBox.x)
  expect(assigneeBox.x, `${label}: assignee right of priority`).toBeGreaterThan(priorityBox.x)
  const statusCenterY = statusBox.y + statusBox.height / 2
  const priorityCenterY = priorityBox.y + priorityBox.height / 2
  const assigneeCenterY = assigneeBox.y + assigneeBox.height / 2
  expect(Math.abs(priorityCenterY - statusCenterY), `${label}: status/priority aligned`).toBeLessThanOrEqual(3)
  expect(Math.abs(assigneeCenterY - statusCenterY), `${label}: status/assignee aligned`).toBeLessThanOrEqual(3)
}

test("long Latin, CJK and 3-level nested titles wrap with readable width across tree, grouped and Chart views", async ({
  page,
  workspace: ws,
}) => {
  test.setTimeout(90_000)
  const listed = ws.bdJson<Listed[]>(["list", "--status", "all", "--limit", "0", "--flat"])
  const baseEpic = listed.find((b) => b.title === "E2E Test Epic")!
  const created: string[] = []
  const make = (title: string, extraArgs: string[] = []) => {
    const bead = ws.bdJson<Listed>(["create", title, ...extraArgs])
    created.push(bead.id)
    return bead
  }

  try {
    const shortBead = make(SHORT_TITLE, [`--parent=${baseEpic.id}`])
    const longLatin = make(LONG_LATIN_TITLE, [`--parent=${baseEpic.id}`])
    const longCjk = make(LONG_CJK_TITLE, [`--parent=${baseEpic.id}`])
    ws.bd(["update", shortBead.id, "--estimate=45"])
    ws.bd(["update", longLatin.id, "--estimate=60", "--assignee=alexander-longname"])
    ws.bd(["update", longCjk.id, "--estimate=180"])

    // 3-level nested epic chain -> child task with 3 labels + dependency chip + size badge.
    const epicL0 = make(LONG_EPIC_L0, ["--type=epic"])
    const epicL1 = make(LONG_EPIC_L1, ["--type=epic", `--parent=${epicL0.id}`])
    const epicL2 = make(LONG_EPIC_L2, ["--type=epic", `--parent=${epicL1.id}`])
    const nestedChild = make(NESTED_TITLE, [`--parent=${epicL2.id}`])
    ws.bd([
      "update",
      nestedChild.id,
      "--estimate=10",
      "--add-label=wrap-alpha",
      "--add-label=wrap-beta",
      "--add-label=wrap-gamma",
    ])
    ws.bd(["dep", "add", nestedChild.id, shortBead.id])

    // ── 1. Desktop 1280x800: Beads tree view ──────────────────────────────
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto("/")
    for (const epicId of [baseEpic.id, epicL0.id, epicL1.id, epicL2.id]) {
      const row = page.locator(`[data-item-id="${epicId}"]`)
      await expect(row).toBeVisible()
      await row.locator("button").first().click()
    }

    const shortRow = page.locator(`[data-item-id="${shortBead.id}"]`)
    const latinRow = page.locator(`[data-item-id="${longLatin.id}"]`)
    const cjkRow = page.locator(`[data-item-id="${longCjk.id}"]`)
    const nestedRow = page.locator(`[data-item-id="${nestedChild.id}"]`)
    const epicL2Row = page.locator(`[data-item-id="${epicL2.id}"]`)

    const shortTitle1280 = await measureTitle(shortRow.getByText(SHORT_TITLE, { exact: true }))
    const shortRowHeight1280 = (await shortRow.boundingBox())!.height
    console.log(
      `[metrics] short @1280 rowHeight=${Math.round(shortRowHeight1280)}px titleHeight=${Math.round(shortTitle1280.box.height)}px`,
    )
    // Short title stays single-line with unchanged row height (pre-change baseline: 83px).
    expect(shortTitle1280.box.height).toBeLessThanOrEqual(shortTitle1280.lineHeight * 1.45)
    expect(Math.abs(shortRowHeight1280 - 83)).toBeLessThanOrEqual(2)

    for (const [label, row, expectedTitle] of [
      ["long Latin @1280", latinRow, LONG_LATIN_TITLE],
      ["long CJK @1280", cjkRow, LONG_CJK_TITLE],
      ["nested child (3 levels, 3 labels) @1280", nestedRow, NESTED_TITLE],
    ] as const) {
      const m = await measureTitle(row.getByText(expectedTitle, { exact: true }))
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px height=${Math.round(m.box.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(shortTitle1280.box.height * 1.4)
      expect(m.titleAttr, `${label}: full title tooltip`).toBe(expectedTitle)
      expect(m.scrollWidth, `${label}: no horizontal overflow`).toBeLessThanOrEqual(m.clientWidth + 2)
    }

    // Nested epic header also wraps and keeps readable width.
    const epicL2Title1280 = await measureTitle(epicL2Row.getByText(LONG_EPIC_L2, { exact: true }))
    expect(epicL2Title1280.whiteSpace).not.toBe("nowrap")
    expect(epicL2Title1280.box.width).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
    expect(epicL2Title1280.box.height).toBeGreaterThan(shortTitle1280.box.height * 1.4)
    expect(epicL2Title1280.titleAttr).toBe(LONG_EPIC_L2)

    // Size badges remain visible and accurate.
    await expect(shortRow.getByRole("img", { name: "Size S, about 45m", exact: true })).toBeVisible()
    await expect(nestedRow.getByRole("img", { name: "Size XS, about 10m", exact: true })).toBeVisible()

    // Click nested bead to open detail panel beside list pane, then capture 1280 screenshot.
    await nestedRow.getByText(NESTED_TITLE, { exact: true }).click()
    await expect(page.getByRole("button", { name: "Add label" })).toBeVisible()
    await saveScreenshot(page, "tree-1280.png")

    // ── 2. Narrow list pane (~420px) beside detail panel ──────────────────
    await resizeListPaneTo(page, 420)

    const shortTitleNarrow = await measureTitle(shortRow.getByText(SHORT_TITLE, { exact: true }))
    expect(shortTitleNarrow.box.height).toBeLessThanOrEqual(shortTitleNarrow.lineHeight * 1.45)
    expect(Math.abs((await shortRow.boundingBox())!.height - shortRowHeight1280)).toBeLessThanOrEqual(2)

    for (const [label, row, expectedTitle] of [
      ["long Latin @420", latinRow, LONG_LATIN_TITLE],
      ["long CJK @420", cjkRow, LONG_CJK_TITLE],
      ["nested child (3 levels, 3 labels) @420", nestedRow, NESTED_TITLE],
    ] as const) {
      const m = await measureTitle(row.getByText(expectedTitle, { exact: true }))
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px height=${Math.round(m.box.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(shortTitleNarrow.box.height * 1.4)
      expect(m.titleAttr, `${label}: full title tooltip`).toBe(expectedTitle)
      expect(m.scrollWidth, `${label}: no horizontal overflow`).toBeLessThanOrEqual(m.clientWidth + 2)
    }

    const epicL2TitleNarrow = await measureTitle(epicL2Row.getByText(LONG_EPIC_L2, { exact: true }))
    expect(epicL2TitleNarrow.whiteSpace).not.toBe("nowrap")
    expect(epicL2TitleNarrow.box.width).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
    expect(epicL2TitleNarrow.box.height).toBeGreaterThan(shortTitleNarrow.box.height * 1.4)

    await saveScreenshot(page, "tree-narrow-420.png")

    // Scroll long Latin, CJK and short rows into view for a second narrow-pane screenshot.
    await shortRow.scrollIntoViewIfNeeded()
    await saveScreenshot(page, "tree-narrow-420-rows.png")

    // ── 2b. Wide list layouts (~900px in 865-960px band, and ~1100px) ─────
    // Outcome 5 + LEAD READ bc4280c: above 864px the table header stays visible,
    // short-title rows keep their single-row height (~46px, never doubled to 83px),
    // status/priority/assignee stay on the title line (nowrap), and long titles
    // still wrap with >= 180px readable width.
    const baseTableContainer = page.locator(`[data-item-id="${baseEpic.id}"] .bead-table-container`).first()
    const baseTableHeader = baseTableContainer.locator(".bead-row-header").first()

    await page.setViewportSize({ width: 1680, height: 800 })
    await resizeTableContainerTo(page, baseTableContainer, 900)
    const width900 = Math.round((await baseTableContainer.boundingBox())!.width)
    await expect(baseTableHeader, `header visible at ${width900}px`).toBeVisible()

    const shortTitle900 = await measureTitle(shortRow.getByText(SHORT_TITLE, { exact: true }))
    const shortRowHeight900 = (await shortRow.boundingBox())!.height
    console.log(
      `[metrics] wide @${width900}px short rowHeight=${Math.round(shortRowHeight900)}px titleHeight=${Math.round(shortTitle900.box.height)}px`,
    )
    expect(shortRowHeight900, `short row stays single-row wide height at ${width900}px`).toBeLessThanOrEqual(52)
    expect(shortTitle900.box.height).toBeLessThanOrEqual(shortTitle900.lineHeight * 1.45)
    await assertWideSingleRowBadges(shortRow, shortRow.getByText(SHORT_TITLE, { exact: true }), `short @${width900}px`)

    for (const [label, row, expectedTitle] of [
      [`long Latin @${width900}px`, latinRow, LONG_LATIN_TITLE],
      [`long CJK @${width900}px`, cjkRow, LONG_CJK_TITLE],
    ] as const) {
      const titleLoc = row.getByText(expectedTitle, { exact: true })
      const m = await measureTitle(titleLoc)
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px height=${Math.round(m.box.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(shortTitle900.box.height * 1.4)
      await assertWideSingleRowBadges(row, titleLoc, label)
    }
    await shortRow.scrollIntoViewIfNeeded()
    await saveScreenshot(page, "tree-wide-900.png")

    await page.setViewportSize({ width: 1760, height: 800 })
    await resizeTableContainerTo(page, baseTableContainer, 1100)
    const width1100 = Math.round((await baseTableContainer.boundingBox())!.width)
    await expect(baseTableHeader, `header visible at ${width1100}px`).toBeVisible()

    const shortTitle1100 = await measureTitle(shortRow.getByText(SHORT_TITLE, { exact: true }))
    const shortRowHeight1100 = (await shortRow.boundingBox())!.height
    console.log(
      `[metrics] wide @${width1100}px short rowHeight=${Math.round(shortRowHeight1100)}px titleHeight=${Math.round(shortTitle1100.box.height)}px`,
    )
    expect(shortRowHeight1100, `short row stays single-row wide height at ${width1100}px`).toBeLessThanOrEqual(52)
    expect(Math.abs(shortRowHeight1100 - shortRowHeight900)).toBeLessThanOrEqual(2)
    await assertWideSingleRowBadges(shortRow, shortRow.getByText(SHORT_TITLE, { exact: true }), `short @${width1100}px`)

    for (const [label, row, expectedTitle] of [
      [`long Latin @${width1100}px`, latinRow, LONG_LATIN_TITLE],
      [`long CJK @${width1100}px`, cjkRow, LONG_CJK_TITLE],
      [`nested child @${width1100}px`, nestedRow, NESTED_TITLE],
    ] as const) {
      const titleLoc = row.getByText(expectedTitle, { exact: true })
      const m = await measureTitle(titleLoc)
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px height=${Math.round(m.box.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(shortTitle1100.box.height * 1.4)
      await assertWideSingleRowBadges(row, titleLoc, label)
    }
    await saveScreenshot(page, "tree-wide-1100.png")

    // Return to 1280x800 narrow pane (~420px) for interaction and Grouped checks.
    await page.setViewportSize({ width: 1280, height: 800 })
    await resizeListPaneTo(page, 420)

    // ── 3. Interactions: checkbox selection, keyboard focus, drag-and-drop ─
    const checkbox = latinRow.getByRole("checkbox", { name: `Select bead ${longLatin.id}` })
    await checkbox.click()
    await expect(checkbox).toHaveAttribute("aria-checked", "true")
    await checkbox.click()
    await expect(checkbox).toHaveAttribute("aria-checked", "false")

    // Keyboard navigation moves focus ring between wrapped rows and Enter opens the focused bead.
    await shortRow.getByText(SHORT_TITLE, { exact: true }).click()
    await expect(shortRow).toHaveClass(/\bring-1\b/)
    await page.keyboard.press("ArrowUp")
    await expect(shortRow).not.toHaveClass(/\bring-1\b/)
    const focusedAfterUp = page.locator("[data-item-id].ring-1").first()
    await expect(focusedAfterUp).toBeVisible()
    const focusedId = await focusedAfterUp.getAttribute("data-item-id")
    expect(focusedId).toBeTruthy()
    expect(focusedId).not.toBe(shortBead.id)
    await page.keyboard.press("Enter")
    await expect(page.getByText(focusedId!, { exact: true }).first()).toBeVisible()

    // Drag a bead row onto another epic (reparenting still works).
    // Scroll nestedRow + epicL1 header into view together so HTML5 drag/drop hits the target cleanly.
    const dragTargetHeader = page.locator(`[data-item-id="${epicL1.id}"] > [draggable="true"]`).first()
    await dragTargetHeader.scrollIntoViewIfNeeded()
    await expect(nestedRow).toHaveAttribute("draggable", "true")
    await nestedRow.dragTo(dragTargetHeader)
    await expect
      .poll(() => {
        const shown = ws.bdJson<{ parent?: string }[] | { parent?: string }>(["show", nestedChild.id])
        const rec = Array.isArray(shown) ? shown[0] : shown
        return rec.parent
      })
      .toBe(epicL1.id)

    // ── 4. Grouped view at narrow ~420px pane ─────────────────────────────
    const toggleGrouped = async () => {
      await page.getByRole("button", { name: "Status filter", exact: true }).click()
      const groupedCheckbox = page.getByRole("checkbox", { name: "Grouped", exact: true })
      await page.locator("[data-multi-select-row]").filter({ has: groupedCheckbox }).click()
      await page.keyboard.press("Escape")
      await expect(groupedCheckbox).toBeHidden()
    }
    await toggleGrouped()
    const groupedNestedRow = page.locator(`[data-item-id="${nestedChild.id}"]`)
    await expect(groupedNestedRow).toBeVisible()
    const groupedNestedTitle = await measureTitle(groupedNestedRow.getByText(NESTED_TITLE, { exact: true }))
    console.log(
      `[metrics] grouped nested @420: width=${Math.round(groupedNestedTitle.box.width)}px height=${Math.round(groupedNestedTitle.box.height)}px`,
    )
    expect(groupedNestedTitle.whiteSpace).not.toBe("nowrap")
    expect(groupedNestedTitle.box.width).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
    expect(groupedNestedTitle.box.height).toBeGreaterThan(shortTitleNarrow.box.height * 1.4)
    await saveScreenshot(page, "grouped-narrow-420.png")
    // Turn Grouped back off so shared localStorage preference stays clean for later specs.
    await toggleGrouped()

    // ── 5. Chart view (/chart) ────────────────────────────────────────────
    await page.goto("/chart")
    await expect(page.getByRole("heading", { name: "Chart", exact: true })).toBeVisible()
    const ganttShortRow = page.locator(`[data-testid="gantt-row-title"][title^="${shortBead.id}:"]`)
    const ganttLatinRow = page.locator(`[data-testid="gantt-row-title"][title^="${longLatin.id}:"]`)
    const ganttCjkRow = page.locator(`[data-testid="gantt-row-title"][title^="${longCjk.id}:"]`)
    const ganttNestedRow = page.locator(`[data-testid="gantt-row-title"][title^="${nestedChild.id}:"]`)

    await expect(ganttShortRow).toBeVisible()
    const ganttShortBox = (await ganttShortRow.boundingBox())!
    console.log(`[metrics] chart short rowHeight=${Math.round(ganttShortBox.height)}px`)
    // Short Gantt row stays single-line 28px.
    expect(ganttShortBox.height).toBeLessThanOrEqual(30)

    for (const [label, gRow, id, expectedTitle] of [
      ["chart Latin", ganttLatinRow, longLatin.id, LONG_LATIN_TITLE],
      ["chart CJK", ganttCjkRow, longCjk.id, LONG_CJK_TITLE],
      ["chart nested", ganttNestedRow, nestedChild.id, NESTED_TITLE],
    ] as const) {
      const m = await measureTitle(gRow.getByText(expectedTitle, { exact: true }))
      const rowBox = (await gRow.boundingBox())!
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px titleH=${Math.round(m.box.height)}px rowH=${Math.round(rowBox.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(22)
      expect(rowBox.height, `${label}: row expands beyond 28px`).toBeGreaterThan(34)

      // Corresponding SVG bar stays vertically centred on its wrapped row.
      const bar = page.locator(`[data-testid="gantt-bar"][data-bead-id="${id}"]`)
      if ((await bar.count()) > 0) {
        const barBox = (await bar.boundingBox())!
        const rowCenterY = rowBox.y + rowBox.height / 2
        const barCenterY = barBox.y + barBox.height / 2
        expect(Math.abs(barCenterY - rowCenterY), `${label}: SVG bar aligned with row`).toBeLessThanOrEqual(2)
      }
    }
    await saveScreenshot(page, "chart-1280.png")

    // ── 6. All projects wide table (/all-projects @ 1280px) ───────────────
    await page.goto("/all-projects")
    await expect(page.getByRole("heading", { name: "All projects", exact: true })).toBeVisible()
    const allProjLatin = page.locator("[data-item-id]").filter({ hasText: LONG_LATIN_TITLE }).first()
    const allProjCjk = page.locator("[data-item-id]").filter({ hasText: LONG_CJK_TITLE }).first()
    const allProjShort = page.locator("[data-item-id]").filter({ hasText: SHORT_TITLE }).first()
    const allShortTitle = await measureTitle(allProjShort.getByText(SHORT_TITLE, { exact: true }))
    expect(allShortTitle.box.height).toBeLessThanOrEqual(allShortTitle.lineHeight * 1.45)
    for (const [label, row, expectedTitle] of [
      ["all-projects Latin @1280", allProjLatin, LONG_LATIN_TITLE],
      ["all-projects CJK @1280", allProjCjk, LONG_CJK_TITLE],
    ] as const) {
      const m = await measureTitle(row.getByText(expectedTitle, { exact: true }))
      console.log(
        `[metrics] ${label}: width=${Math.round(m.box.width)}px height=${Math.round(m.box.height)}px ws=${m.whiteSpace}`,
      )
      expect(m.whiteSpace, `${label}: white-space`).not.toBe("nowrap")
      expect(m.box.width, `${label}: title width`).toBeGreaterThanOrEqual(MIN_READABLE_TITLE_WIDTH)
      expect(m.box.height, `${label}: wraps to 2+ lines`).toBeGreaterThan(allShortTitle.box.height * 1.4)
    }
  } finally {
    // Delete created beads in reverse dependency order so the shared worker workspace stays clean.
    for (const id of [...created].reverse()) {
      ws.bd(["delete", id, "--force"])
    }
  }
})
