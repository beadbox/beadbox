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
const SHORT_EPIC_TITLE = "Layout audit"
const DEEP_SHORT_TITLE = "Done soon"
const LONG_LATIN_TITLE =
  "[UI/UX] Long bead titles wrap cleanly onto multiple lines instead of being squeezed beside metadata badges and narrow detail panes"
const LONG_CJK_TITLE =
  "修复在窄列表面板和深层嵌套史诗中长中文标题无法换行且被状态和优先级标签挤压的问题并验证混合文本排版"
const MIXED_LONG_TITLE =
  "Review 分析報告 and prepare the release checklist 核對每個環節並保留所有說明 before the deployment rehearsal when the operator has several similarly named pending tasks."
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
    const mixedBead = make(MIXED_LONG_TITLE, ["--id=e2e-qa12345678"])
    ws.bd(["update", mixedBead.id, `--parent=${baseEpic.id}`, "--estimate=60", "--assignee=synthetic-layout-reviewer"])
    ws.bd(["update", shortBead.id, "--estimate=45"])
    ws.bd(["update", longLatin.id, "--estimate=60", "--assignee=alexander-longname"])
    ws.bd(["update", longCjk.id, "--estimate=180"])

    // Short top-level epic matching the natural 1280 split regression fixture ("Layout audit", 10-char ID).
    const shortEpic = make(SHORT_EPIC_TITLE, ["--id=e2e-qabase", "--type=epic"])
    const shortEpicChild = make("Audit task", [`--parent=${shortEpic.id}`])
    ws.bd(["update", shortEpicChild.id, "--estimate=30"])

    // 3-level nested epic chain -> long child + short child ("Done soon", 14-char ID).
    const epicL0 = make(LONG_EPIC_L0, ["--type=epic"])
    const epicL1 = make(LONG_EPIC_L1, ["--type=epic", `--parent=${epicL0.id}`])
    const epicL2 = make(LONG_EPIC_L2, ["--type=epic", `--parent=${epicL1.id}`])
    const nestedChild = make(NESTED_TITLE, [`--parent=${epicL2.id}`])
    const deepShortChild = make(DEEP_SHORT_TITLE, ["--id=e2e-deep.1.1.2"])
    ws.bd(["update", deepShortChild.id, `--parent=${epicL2.id}`, "--estimate=60"])
    ws.bd([
      "update",
      nestedChild.id,
      "--estimate=10",
      "--add-label=wrap-alpha",
      "--add-label=wrap-beta",
      "--add-label=wrap-gamma",
    ])
    ws.bd(["dep", "add", nestedChild.id, shortBead.id])

    // ── 1. Desktop 1280x900: full width & natural split (~526px list pane) ─
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto("/")
    for (const epicId of [baseEpic.id, shortEpic.id, epicL0.id, epicL1.id, epicL2.id]) {
      const row = page.locator(`[data-item-id="${epicId}"]`)
      await expect(row).toBeVisible()
      await row.locator("button").first().click()
    }

    const shortEpicCard = page.locator(`[data-item-id="${shortEpic.id}"]`)
    const shortEpicHeader = shortEpicCard.locator(":scope > [draggable]").first()

    const shortRow = page.locator(`[data-item-id="${shortBead.id}"]`)
    const latinRow = page.locator(`[data-item-id="${longLatin.id}"]`)
    const cjkRow = page.locator(`[data-item-id="${longCjk.id}"]`)
    const mixedRow = page.locator(`[data-item-id="${mixedBead.id}"]`)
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

    // Click nested bead to open detail panel beside list pane (natural ~526px split), then verify short epic + capture screenshot.
    await nestedRow.getByText(NESTED_TITLE, { exact: true }).click()
    await expect(page.getByRole("button", { name: "Add label" })).toBeVisible()

    // Natural 1280 split (~526px list pane): short epic keeps 49px single-row height,
    // its title stays visible (not clipped to 0px), and its numeric progress stays visible.
    const shortEpicSplitMetrics = await shortEpicHeader.evaluate((el) => {
      const hRect = el.getBoundingClientRect()
      const titleEl = el.querySelector("[data-epic-title]") as HTMLElement
      const tRect = titleEl.getBoundingClientRect()
      const countEl =
        (el.querySelector(".epic-row-progress-count") as HTMLElement | null) ??
        (Array.from(el.querySelectorAll("span")).find((s) => /\d+\/\d+\s*\(\d+%\)/.test(s.textContent ?? "")) as
          | HTMLElement
          | undefined) ??
        null
      const cRect = countEl?.getBoundingClientRect()
      const visibleLeft = Math.max(tRect.left, hRect.left)
      const visibleRight = Math.min(tRect.right, hRect.right)
      return {
        cardW: hRect.width,
        headerH: hRect.height,
        titleW: tRect.width,
        titleH: tRect.height,
        titleVisibleW: Math.max(0, visibleRight - visibleLeft),
        countText: countEl?.textContent?.trim() ?? "",
        countW: cRect?.width ?? 0,
        overflow: el.scrollWidth - el.clientWidth,
      }
    })
    console.log(
      `[metrics] short epic @1280-split (${Math.round(shortEpicSplitMetrics.cardW)}px): h=${shortEpicSplitMetrics.headerH.toFixed(2)}px titleVisibleW=${shortEpicSplitMetrics.titleVisibleW.toFixed(1)}px count="${shortEpicSplitMetrics.countText}" (${shortEpicSplitMetrics.countW.toFixed(1)}px)`,
    )
    expect(shortEpicSplitMetrics.headerH, "short epic @1280-split keeps 49px height").toBeLessThanOrEqual(51)
    expect(shortEpicSplitMetrics.titleVisibleW, "short epic title visible at 526px").toBeGreaterThanOrEqual(75)
    expect(shortEpicSplitMetrics.countW, "numeric progress stays visible below 660px").toBeGreaterThan(20)
    expect(shortEpicSplitMetrics.overflow, "short epic @1280-split 0px overflow").toBeLessThanOrEqual(1)

    await shortEpicHeader.scrollIntoViewIfNeeded()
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

    // ── 2b. Wide list layouts (exact 865px, ~900px, and ~1100px) ──────────
    // Above 864px the table header stays visible, short-title rows keep their
    // single-row height (~47px), status/priority/assignee stay on the title line
    // (nowrap), mixed titles keep >= 180px inner text width right at 865px, and
    // 14-char IDs stay whole.
    const baseTableContainer = page.locator(`[data-item-id="${baseEpic.id}"] .bead-table-container`).first()
    const baseTableHeader = baseTableContainer.locator(".bead-row-header").first()

    await page.setViewportSize({ width: 1920, height: 900 })
    // Pin exact 865px table width to exercise the tightest wide-mode boundary.
    const { actual: pinned865, prevFlex } = await baseTableContainer.evaluate((table) => {
      const panel = table.closest('[data-slot="resizable-panel"]') as HTMLElement
      const prev = panel.style.flex
      const desired = panel.getBoundingClientRect().width + 865 - table.getBoundingClientRect().width
      panel.style.setProperty("flex", `0 0 ${desired}px`, "important")
      return { actual: table.getBoundingClientRect().width, prevFlex: prev }
    })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    expect(Math.abs(pinned865 - 865)).toBeLessThan(0.5)
    await expect(baseTableHeader, "header visible at exact 865px").toBeVisible()

    const mixed865 = await mixedRow.evaluate((el) => {
      const titleEl = el.querySelector("[data-bead-title]") as HTMLElement
      const idBox = el.querySelector(".bead-row-id") as HTMLElement
      const inner = idBox.querySelector('[role="button"] > span') as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(inner)
      const ink = range.getBoundingClientRect()
      const clip = Math.min(
        inner.getBoundingClientRect().right,
        inner.parentElement!.getBoundingClientRect().right,
        idBox.getBoundingClientRect().right,
      )
      return {
        titleW: titleEl.getBoundingClientRect().width,
        titleH: titleEl.getBoundingClientRect().height,
        idClip: Math.max(0, ink.right - clip),
        overflow: el.scrollWidth - el.clientWidth,
      }
    })
    console.log(
      `[metrics] mixed @865px: titleW=${mixed865.titleW.toFixed(2)}px titleH=${mixed865.titleH.toFixed(2)}px idClip=${mixed865.idClip.toFixed(2)}px overflow=${mixed865.overflow}`,
    )
    expect(mixed865.titleW, "mixed title text box >= 180px at exact 865px").toBeGreaterThanOrEqual(
      MIN_READABLE_TITLE_WIDTH,
    )
    expect(mixed865.idClip, "14-char ID not clipped at exact 865px").toBeLessThanOrEqual(0.5)
    expect(mixed865.overflow, "mixed row @865px 0px overflow").toBeLessThanOrEqual(1)
    await assertWideSingleRowBadges(mixedRow, mixedRow.getByText(MIXED_LONG_TITLE, { exact: true }), "mixed @865px")

    // Short epic at 865px keeps 49px height and restores the w-24 progress bar track.
    const shortEpic865Box = (await shortEpicHeader.boundingBox())!
    const shortEpic865Bar = await shortEpicHeader.locator(".w-24.group").boundingBox()
    expect(shortEpic865Box.height, "short epic @865px keeps 49px height").toBeLessThanOrEqual(51)
    expect(shortEpic865Bar?.width ?? 0, "short epic @865px shows w-24 progress bar").toBeGreaterThanOrEqual(90)

    await mixedRow.scrollIntoViewIfNeeded()
    await saveScreenshot(page, "tree-wide-865.png")

    // Restore resizable-panel flex before drag-resizing to 900px / 1100px.
    await baseTableContainer.evaluate((table, prev) => {
      const panel = table.closest('[data-slot="resizable-panel"]') as HTMLElement
      panel.style.flex = prev
    }, prevFlex)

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
    const ganttDeepShortRow = page.locator(`[data-testid="gantt-row-title"][title^="${deepShortChild.id}:"]`)
    const ganttLatinRow = page.locator(`[data-testid="gantt-row-title"][title^="${longLatin.id}:"]`)
    const ganttCjkRow = page.locator(`[data-testid="gantt-row-title"][title^="${longCjk.id}:"]`)
    const ganttNestedRow = page.locator(`[data-testid="gantt-row-title"][title^="${nestedChild.id}:"]`)

    await expect(ganttShortRow).toBeVisible()
    const ganttShortBox = (await ganttShortRow.boundingBox())!
    console.log(`[metrics] chart short rowHeight=${Math.round(ganttShortBox.height)}px`)
    // Short Gantt row stays single-line 28px.
    expect(ganttShortBox.height).toBeLessThanOrEqual(30)

    // Deeply nested (3rd-level, 14-char ID) short Chart row stays 28px on one line beside its ID at default 300px column.
    await expect(ganttDeepShortRow).toBeVisible()
    const deepShortChart = await ganttDeepShortRow.evaluate((el) => {
      const [idEl, titleEl] = Array.from(el.children) as HTMLElement[]
      return {
        rowH: el.getBoundingClientRect().height,
        idY: idEl.getBoundingClientRect().y,
        titleY: titleEl.getBoundingClientRect().y,
      }
    })
    console.log(
      `[metrics] chart deepShort (${deepShortChild.id}) rowH=${deepShortChart.rowH.toFixed(2)}px dy=${Math.abs(deepShortChart.titleY - deepShortChart.idY).toFixed(2)}px`,
    )
    expect(deepShortChart.rowH, "nested short Chart row keeps 28px height at 300px column").toBeLessThanOrEqual(30)
    expect(
      Math.abs(deepShortChart.titleY - deepShortChart.idY),
      "nested short Chart title stays beside its ID on line 1",
    ).toBeLessThanOrEqual(4)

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
