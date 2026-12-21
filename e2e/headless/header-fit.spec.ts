// Header responsive fit matrix (beadbox-s7s): verifies that with 5, 6, and 7
// navigation tabs (including optional Trains and Waiting alongside Memories),
// at 1200x800 (default) and 800x600 (minimum window size), with the workspace
// rail both expanded and collapsed:
//   1. No two header controls overlap and nothing clips or overflows the viewport.
//   2. The workspace switcher stays usable (icon + readable name, or icon-only
//      at 800x600 with the rail expanded).
//   3. Icon-only tabs keep their accessible button names (role=button, exact
//      name) and tooltips.
//   4. When room is short at 800px, the BETA badge gives way first; Refresh and
//      Settings never disappear.
//   5. Resizing / jittering across the collapse threshold does not oscillate.

import { rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { expect, test } from "../fixtures/harness"

interface RectBox {
  label: string
  x: number
  y: number
  right: number
  bottom: number
  width: number
  height: number
}

interface HeaderMeasurement {
  viewportWidth: number
  docScrollWidth: number
  headerRight: number
  headerScrollWidth: number
  headerClientWidth: number
  wsWidth: number
  wsVisible: boolean
  betaVisible: boolean
  refreshVisible: boolean
  settingsVisible: boolean
  tabs: Array<{ name: string; width: number; height: number; right: number; labelVisible: boolean }>
  overlaps: string[]
  clipped: string[]
}

async function measureHeader(page: Page, expectedTabs: string[]): Promise<HeaderMeasurement> {
  return page.evaluate((tabNames) => {
    const header = document.querySelector("header")
    if (!header) throw new Error("missing <header>")
    const hr = header.getBoundingClientRect()
    const row = header.firstElementChild as HTMLElement

    const isVisibleBox = (el: Element): DOMRect | null => {
      const style = window.getComputedStyle(el)
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return null
      }
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) return null
      return r
    }

    const boxes: RectBox[] = []
    const addBox = (label: string, el: Element | null) => {
      if (!el) return
      const r = isVisibleBox(el)
      if (!r) return
      boxes.push({
        label,
        x: r.x,
        y: r.y,
        right: r.right,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
      })
    }

    const wsBtn = header.querySelector('button[aria-label="Switch workspace"]')
    const wsRect = wsBtn ? isVisibleBox(wsBtn) : null
    addBox("Switch workspace", wsBtn)

    const allButtons = Array.from(header.querySelectorAll("button"))
    const tabs = tabNames.map((name) => {
      const btn = allButtons.find((b) => b.textContent?.trim() === name)
      if (!btn) return { name, width: 0, height: 0, right: 0, labelVisible: false }
      addBox(`tab:${name}`, btn)
      const r = btn.getBoundingClientRect()
      // A visible text label sits outside any sr-only span (or as a non-sr-only span).
      const labelSpan = btn.querySelector("[data-tab-label]") as HTMLElement | null
      const labelVisible = labelSpan
        ? !labelSpan.classList.contains("sr-only") && labelSpan.getBoundingClientRect().width > 8
        : r.width >= 60
      return {
        name,
        width: Math.round(r.width),
        height: Math.round(r.height),
        right: Math.round(r.right),
        labelVisible,
      }
    })

    const rightGroup = row.children[1] as HTMLElement
    let betaVisible = false
    let refreshVisible = false
    let settingsVisible = false
    for (const child of Array.from(rightGroup.children)) {
      const text = (child.textContent ?? "").trim()
      const r = isVisibleBox(child)
      if (!r) continue
      if (text.toLowerCase() === "beta") {
        betaVisible = true
        addBox("right:Beta", child)
      } else if (text === "Refresh") {
        refreshVisible = true
        addBox("right:Refresh", child)
      } else if (text === "Settings") {
        settingsVisible = true
        addBox("right:Settings", child)
      } else {
        addBox(`right:${text || child.tagName}`, child)
      }
    }

    const overlaps: string[] = []
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!
        const b = boxes[j]!
        const xOverlap = Math.min(a.right, b.right) - Math.max(a.x, b.x)
        const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y)
        if (xOverlap > 0.5 && yOverlap > 0.5) {
          overlaps.push(`${a.label} overlaps ${b.label} by ${Math.round(xOverlap)}px`)
        }
      }
    }

    const clipped: string[] = []
    for (const box of boxes) {
      if (box.x < hr.x - 0.5 || box.right > Math.min(window.innerWidth, hr.right) + 0.5) {
        clipped.push(
          `${box.label} [${Math.round(box.x)}..${Math.round(box.right)}] outside [${Math.round(hr.x)}..${Math.round(Math.min(window.innerWidth, hr.right))}]`,
        )
      }
    }

    return {
      viewportWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      headerRight: Math.round(hr.right),
      headerScrollWidth: header.scrollWidth,
      headerClientWidth: header.clientWidth,
      wsWidth: wsRect ? Math.round(wsRect.width) : 0,
      wsVisible: Boolean(wsRect),
      betaVisible,
      refreshVisible,
      settingsVisible,
      tabs,
      overlaps,
      clipped,
    }
  }, expectedTabs)
}

async function setRailCollapsed(page: Page, collapsed: boolean) {
  const collapseBtn = page.getByRole("button", { name: "Collapse workspace sidebar" })
  const expandBtn = page.getByRole("button", { name: "Expand workspace sidebar" })
  if (collapsed) {
    if (await collapseBtn.isVisible()) await collapseBtn.click()
    await expect(expandBtn).toBeVisible()
  } else {
    if (await expandBtn.isVisible()) await expandBtn.click()
    await expect(collapseBtn).toBeVisible()
  }
}

test("header fits with 5, 6, and 7 tabs at 1200x800 and 800x600 with rail open and closed", async ({
  page,
  workspace: wsStandard,
  gatesWorkspace: wsGates,
}) => {
  const standardTrainPath = join(wsStandard.beadsDir, "header-fit-6.beadtrain")
  const gatesTrainPath = join(wsGates.beadsDir, "header-fit-7.beadtrain")

  const baseTabs = ["Beads", "Activity", "Formulas", "Chart", "Memories"]
  const sixTabs = [...baseTabs, "Trains"]
  const sevenTabs = [...baseTabs, "Trains", "Waiting"]

  async function verifyMatrixForTabs(expectedTabs: string[], caseLabel: string) {
    for (const tab of expectedTabs) {
      await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible({
        timeout: 10_000,
      })
    }

    const combos: Array<{ width: number; height: number; collapsed: boolean }> = [
      { width: 1200, height: 800, collapsed: false },
      { width: 1200, height: 800, collapsed: true },
      { width: 800, height: 600, collapsed: false },
      { width: 800, height: 600, collapsed: true },
    ]

    for (const { width, height, collapsed } of combos) {
      await page.setViewportSize({ width, height })
      await setRailCollapsed(page, collapsed)
      await page.waitForTimeout(100)

      // AC 3: every tab remains reachable by exact accessible button name.
      for (const tab of expectedTabs) {
        await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible()
      }

      const m = await measureHeader(page, expectedTabs)
      const tag = `${caseLabel} @ ${width}x${height} rail=${collapsed ? "closed" : "open"}`

      // AC 1: no overlap, nothing clipped or off screen.
      expect(m.overlaps, `${tag} overlaps`).toEqual([])
      expect(m.clipped, `${tag} clipped`).toEqual([])
      expect(m.docScrollWidth, `${tag} docScrollWidth`).toBeLessThanOrEqual(width)
      expect(m.headerScrollWidth, `${tag} headerScrollWidth`).toBeLessThanOrEqual(
        m.headerClientWidth,
      )

      // AC 2: workspace switcher stays usable (icon + readable name, or icon-only at 800 rail open).
      expect(m.wsVisible, `${tag} workspace button visible`).toBe(true)
      const minWsWidth = width === 800 && !collapsed ? 32 : 100
      expect(m.wsWidth, `${tag} workspace button width`).toBeGreaterThanOrEqual(minWsWidth)

      // AC 4: Refresh and Settings never disappear.
      expect(m.refreshVisible, `${tag} Refresh visible`).toBe(true)
      expect(m.settingsVisible, `${tag} Settings visible`).toBe(true)

      // Every tab renders single-line and non-zero.
      for (const tab of m.tabs) {
        expect(tab.width, `${tag} ${tab.name} width`).toBeGreaterThanOrEqual(28)
        expect(tab.height, `${tag} ${tab.name} single-line height`).toBeLessThanOrEqual(42)
      }

      // Approved baseline: 1200x800 rail open with 5 tabs keeps every label + BETA.
      if (expectedTabs.length === 5 && width === 1200 && !collapsed) {
        expect(m.betaVisible, `${tag} BETA visible`).toBe(true)
        for (const tab of m.tabs) {
          expect(tab.labelVisible, `${tag} ${tab.name} full label visible`).toBe(true)
        }
      }

      // 1200x800 rail open with 7 tabs: active tab ("Memories") keeps its label while others collapse.
      if (expectedTabs.length === 7 && width === 1200 && !collapsed) {
        const memoriesTab = m.tabs.find((t) => t.name === "Memories")
        expect(memoriesTab?.labelVisible, `${tag} active Memories label kept`).toBe(true)
        expect(m.betaVisible, `${tag} BETA visible`).toBe(true)
      }
    }
  }

  try {
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.goto("/")
    await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(
      wsStandard.name,
    )
    await page.getByRole("button", { name: "Memories", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Memories", exact: true })).toBeVisible()

    // 5 tabs (standard workspace, no trains, no open gates)
    await verifyMatrixForTabs(baseTabs, "5-tabs")

    // 6 tabs (standard workspace + Trains)
    writeFileSync(standardTrainPath, '[train]\nname = "fit-6"\n')
    await page.getByRole("button", { name: "Refresh", exact: true }).click()
    await expect(page.getByRole("button", { name: "Trains", exact: true })).toBeVisible({
      timeout: 10_000,
    })
    await verifyMatrixForTabs(sixTabs, "6-tabs")

    // 7 tabs (gates workspace + Trains + Waiting)
    writeFileSync(gatesTrainPath, '[train]\nname = "fit-7"\n')
    await setRailCollapsed(page, false)
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.getByRole("button", { name: `Open ${wsGates.name}` }).click()
    await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(wsGates.name)
    await verifyMatrixForTabs(sevenTabs, "7-tabs")

    // AC 3: icon-only tab keeps its tooltip, and keyboard view-switching still works.
    await setRailCollapsed(page, false)
    await page.setViewportSize({ width: 1200, height: 800 })
    await expect(page.locator("header")).toHaveAttribute("data-header-stage", "active-label")
    const activityTab = page.getByRole("button", { name: "Activity", exact: true })
    await activityTab.hover()
    await expect(page.getByRole("tooltip")).toContainText("Activity")
    await page.getByRole("button", { name: "Waiting", exact: true }).click()
    await expect(page).toHaveURL(/\/waiting/)
    await page.keyboard.press("Control+1")
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole("button", { name: "Memories", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Memories", exact: true })).toBeVisible()

    // AC 5: jittering across the 7-tab full/active-label threshold does not oscillate.
    // With rail expanded (240px), 7 tabs need ~1102px header (1342px window) to stay full,
    // and +16px hysteresis (~1358px window) to expand back once collapsed.
    await setRailCollapsed(page, false)
    await page.setViewportSize({ width: 1380, height: 800 })
    await expect(page.locator("header")).toHaveAttribute("data-header-stage", "full")

    // Drop below threshold -> collapses to active-label.
    await page.setViewportSize({ width: 1325, height: 800 })
    await expect(page.locator("header")).toHaveAttribute("data-header-stage", "active-label")

    // Jitter repeatedly across the 1342px collapse boundary inside the 16px hysteresis band:
    // stage must remain steady without oscillating back and forth.
    const jitterStages: string[] = []
    for (const w of [1336, 1350, 1338, 1352, 1336, 1350]) {
      await page.setViewportSize({ width: w, height: 800 })
      await page.waitForTimeout(60)
      jitterStages.push((await page.locator("header").getAttribute("data-header-stage")) ?? "")
    }
    expect(new Set(jitterStages)).toEqual(new Set(["active-label"]))

    // Expanding clearly past threshold + hysteresis restores full labels.
    await page.setViewportSize({ width: 1380, height: 800 })
    await expect(page.locator("header")).toHaveAttribute("data-header-stage", "full")
  } finally {
    rmSync(standardTrainPath, { force: true })
    rmSync(gatesTrainPath, { force: true })
  }
})
