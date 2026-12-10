import type { Locator } from "@playwright/test"
import { expect, test } from "../fixtures/harness"
import type { Listed } from "./helpers"

const latin = "Reconcile the outstanding release notes with the changes shipped in each client so reviewers can see which platforms need an updated screenshot"
const cjk = "改善多言語対応の表示幅を確認して長い課題名が正しく折り返されるようにする。中文和 iOS 混合的標題也應該可以清楚閱讀，並且保留完整的資訊。"
const epicTitle = "Review the release checklist for all supported clients and confirm the translated instructions match the latest changes"

async function expectWrapped(row: Locator, text: string) {
  const title = row.getByText(text, { exact: true })
  await expect(title).toBeVisible()
  const box = await title.evaluate((el) => {
    const css = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    const parent = el.parentElement!.getBoundingClientRect()
    return {
      whitespace: css.whiteSpace,
      lines: rect.height / Number.parseFloat(css.lineHeight),
      width: rect.width,
      minimum: 8 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      inside: rect.left >= parent.left - 1 && rect.right <= parent.right + 1,
      clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
    }
  })
  expect.soft(box.whitespace, text).not.toBe("nowrap")
  expect.soft(box.lines, text).toBeGreaterThanOrEqual(1.99)
  expect.soft(box.width + 0.02, text).toBeGreaterThanOrEqual(box.minimum)
  expect.soft(box.inside, text).toBe(true)
  expect.soft(box.clipped, text).toBe(false)
}

test("long titles stay readable in the tree, narrow detail split, grouped rows and Chart", async ({ page, workspace }, info) => {
  test.setTimeout(120_000)
  const create = (title: string, ...args: string[]) => workspace.bdJson<Listed>(["create", title, ...args])
  const root = create("Translation rollout", "--type=epic")
  const child = create("Client documentation", "--type=epic", `--parent=${root.id}`)
  const epic = create(epicTitle, "--type=epic", `--parent=${child.id}`)
  const latinBead = create(latin, `--parent=${epic.id}`, "--estimate=45", "--labels=release,documentation,translation")
  const cjkBead = create(cjk, `--parent=${epic.id}`)
  const shortBead = create("Copy", `--parent=${epic.id}`)
  workspace.bd(["dep", "add", cjkBead.id, latinBead.id])

  const row = (id: string) => page.locator(`[data-item-id="${id}"]`)
  try {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto("/")
    for (const id of [root.id, child.id, epic.id]) await row(id).locator("button").first().click()

    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    const checkTree = async () => {
      await expectWrapped(row(latinBead.id), latin)
      await expectWrapped(row(cjkBead.id), cjk)
      await expectWrapped(row(epic.id).locator("> div").first(), epicTitle)
      await expect(row(latinBead.id).getByRole("img", { name: "Size S, about 45m" })).toBeVisible()
    }
    await checkTree()
    const height = (el: Locator) => el.evaluate((element) => element.getBoundingClientRect().height)
    // Baseline heights from the same fixture before wrapping, within a CSS pixel.
    expect(Math.abs(await height(row(shortBead.id)) - 82.66)).toBeLessThan(1)
    await row(cjkBead.id).scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath("tree-1280.png") })

    await row(latinBead.id).getByText(latin, { exact: true }).click()
    await expect(page.getByRole("button", { name: "Add label" })).toBeVisible()
    const panel = page.locator('[data-slot="resizable-panel"]').first()
    const handle = await page.getByRole("separator").boundingBox()
    const pane = await panel.boundingBox()
    if (!pane || !handle) throw new Error("Missing detail split")
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(pane.x + 420, handle.y + handle.height / 2, { steps: 5 })
    await page.mouse.up()
    expect((await panel.boundingBox())!.width).toBeCloseTo(420, -1)
    await checkTree()
    expect(Math.abs(await height(row(shortBead.id)) - 113.75)).toBeLessThan(1)
    await row(cjkBead.id).scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath("tree-420.png") })

    const select = row(cjkBead.id).getByRole("checkbox")
    await select.click()
    await expect(select).toBeChecked()
    await select.click()

    const siblings = row(epic.id).locator(".bead-row")
    const nextId = await siblings.nth(1).getAttribute("data-item-id")
    const nextTitle = [latinBead, cjkBead, shortBead].find((bead) => bead.id === nextId)!.title
    await siblings.first().locator(".bead-row-title").click()
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    await expect(page.locator('[data-slot="resizable-panel"]').last().getByText(nextTitle, { exact: true })).toBeVisible()

    // Keep both ends of the native drag on screen.
    await page.setViewportSize({ width: 1280, height: 1800 })
    await row(shortBead.id).getByText(shortBead.title, { exact: true }).dragTo(row(child.id).getByText(child.title, { exact: true }))
    await expect.poll(() => workspace.bdJson<Listed[]>(["list", `--parent=${child.id}`, "--flat"]).map((bead) => bead.id)).toContain(shortBead.id)
    await page.getByRole("button", { name: "Status filter" }).click()
    await page.locator("[data-multi-select-row]").filter({ hasText: "Grouped" }).click()
    await page.keyboard.press("Escape")
    const group = page.locator('[data-group-status="open"]')
    await expectWrapped(group.locator(`[data-item-id="${latinBead.id}"]`), latin)
    await expectWrapped(group.locator(`[data-item-id="${cjkBead.id}"]`), cjk)

    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto("/chart")
    const chartRow = (text: string) => page.getByTestId("gantt-row-title").filter({ hasText: text })
    await expectWrapped(page.getByTestId("gantt-section").filter({ hasText: epicTitle }), epicTitle)
    await expectWrapped(chartRow(latin), latin)
    await expectWrapped(chartRow(cjk), cjk)
    expect(await height(chartRow(shortBead.title))).toBe(28)
    const checkBars = async () => {
      for (const bead of [latinBead, cjkBead, shortBead]) {
        const bar = page.locator(`rect[data-bead-id="${bead.id}"]`)
        await expect.poll(async () => {
          const rect = await bar.boundingBox()
          const label = await chartRow(bead.title).boundingBox()
          return rect && label ? Math.abs(rect.y + rect.height / 2 - label.y - label.height / 2) : Infinity
        }).toBeLessThan(1)
      }
    }
    const arrow = page.locator(`path[data-from="${latinBead.id}"][data-to="${cjkBead.id}"]`)
    const checkArrow = async () => {
      const ends = await arrow.evaluate((el: SVGPathElement) =>
        [el.getPointAtLength(0).y, el.getPointAtLength(el.getTotalLength()).y],
      )
      for (const [i, bead] of [latinBead, cjkBead].entries()) {
        const bar = page.locator(`rect[data-bead-id="${bead.id}"]`)
        const y = Number(await bar.getAttribute("y"))
        expect(ends[i]).toBeGreaterThan(y)
        expect(ends[i]).toBeLessThan(y + Number(await bar.getAttribute("height")))
      }
    }
    await checkBars()
    await checkArrow()
    const before = await height(chartRow(latin))
    const resize = page.getByRole("separator", { name: "Resize bead titles" })
    await resize.focus()
    for (let i = 0; i < 12; i++) await resize.press("ArrowRight")
    expect(await height(chartRow(latin))).toBeLessThan(before)
    await checkBars()
    await checkArrow()
    await page.screenshot({ path: info.outputPath("chart.png") })

    // Returning to Chart should also restore a position inside the extra
    // height contributed by wrapped titles.
    await page.setViewportSize({ width: 1280, height: 550 })
    const scroller = page.getByTestId("gantt-scroll")
    const scrollTop = await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    expect(scrollTop).toBeGreaterThan(0)
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(sessionStorage.getItem("beadbox:chart-view") ?? "{}").scrollTop,
    )).toBe(scrollTop)

    // The flat cross-project list also puts a project badge beside each title.
    await page.goto("/all-projects")
    const flat = page.locator(`.bead-row[data-bead-id="${cjkBead.id}"]`)
    await expectWrapped(flat, cjk)
    await expect(flat.getByTestId("project-badge")).toBeVisible()
    await page.goto("/chart")
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(scrollTop)
  } finally {
    workspace.bd(["delete", latinBead.id, cjkBead.id, shortBead.id, epic.id, child.id, root.id, "--force"])
  }
})
