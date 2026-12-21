// Read-only Memories view (GH #83): lists and filters persistent workspace
// memories returned by `bd memories --json` against synthetic workspaces.
//
// Verifies:
//   1. Empty state when a workspace has no stored memories.
//   2. Exact key/value and ordering parity with `bd memories --json` (excluding
//      bd 1.3's numeric `schema_version` metadata field).
//   3. Keyword filtering across keys and values, including CJK keywords.
//   4. Workspace isolation when switching projects from the left workspace rail.

import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { Page } from "@playwright/test"
import { expect, type HarnessWorkspace, test } from "../fixtures/harness"

type RenderedMemory = { key: string; value: string }

function cliMemories(ws: HarnessWorkspace): RenderedMemory[] {
  const raw = ws.bdJson<Record<string, unknown>>(["memories"])
  return Object.entries(raw)
    .filter(([k, v]) => !(k === "schema_version" && typeof v === "number") && typeof v === "string")
    .map(([key, value]) => ({ key, value: value as string }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

function renderedMemories(page: Page): Promise<RenderedMemory[]> {
  return page.$$eval('[data-testid="memory-card"]', (cards) =>
    cards.map((card) => ({
      key: card.querySelector('[data-testid="memory-key"]')?.textContent ?? "",
      value: card.querySelector('[data-testid="memory-value"]')?.textContent ?? "",
    })),
  )
}

test("empty state, exact CLI parity, CJK keyword search, and workspace switch isolation", async ({
  page,
  workspace: wsPrimary,
  statusesWorkspace: wsSecondary,
}) => {
  const primarySeeds: RenderedMemory[] = [
    {
      key: "alpha-test-policy",
      value: "Run lint and unit suites on synthetic fixtures before opening a pull request.",
    },
    {
      key: "cjk-verification-note",
      value: "合成测试规则：发布前在虚拟工作区核对中文关键词搜索与多行文本显示\n第二行补充说明",
    },
    {
      key: "zeta-cli-truth",
      value: "Treat bd CLI output as the single source of truth; do not duplicate state.",
    },
  ]
  const secondarySeeds: RenderedMemory[] = [
    {
      key: "secondary-only-rule",
      value: "第二虚拟工作区独立记忆：切换工作区时不得混入其他项目的数据",
    },
  ]

  const addedPrimary: string[] = []
  const addedSecondary: string[] = []

  try {
    // 1. Start with zero memories on the primary workspace -> verify empty state.
    expect(cliMemories(wsPrimary)).toEqual([])

    await page.goto("/")
    await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(
      wsPrimary.name,
    )
    await page.getByRole("button", { name: "Memories", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Memories", exact: true })).toBeVisible()
    await expect(page.getByTestId("memories-empty")).toBeVisible()
    await expect(page.getByTestId("memories-empty")).toContainText(
      "No memories stored in this workspace",
    )
    await expect(page.getByTestId("memory-card")).toHaveCount(0)

    // 2. Seed synthetic memories via real `bd remember` CLI in both workspaces.
    for (const item of primarySeeds) {
      wsPrimary.bd(["remember", item.value, `--key=${item.key}`])
      addedPrimary.push(item.key)
    }
    for (const item of secondarySeeds) {
      wsSecondary.bd(["remember", item.value, `--key=${item.key}`])
      addedSecondary.push(item.key)
    }

    // Refresh via Header Refresh button and assert exact parity with `bd memories --json`.
    await page.getByRole("button", { name: "Refresh", exact: true }).click()
    const expectedPrimary = cliMemories(wsPrimary)
    expect(expectedPrimary).toHaveLength(3)
    await expect.poll(() => renderedMemories(page)).toEqual(expectedPrimary)
    await expect(page.getByTestId("memories-count")).toHaveText("3 memories")

    // Read-only verification: no edit/delete/add controls exist in the Memories main view.
    await expect(
      page.locator("main").getByRole("button", { name: /delete|forget|edit|save|add memory/i }),
    ).toHaveCount(0)

    // 3. Filter by CJK keyword in value, English keyword in key, and unmatched query.
    const search = page.getByTestId("memories-search")
    await search.fill("中文关键词搜索")
    await expect(page.getByTestId("memory-card")).toHaveCount(1)
    await expect(page.getByTestId("memory-key")).toHaveText("cjk-verification-note")
    await expect(page.getByTestId("memories-count")).toHaveText("Showing 1 of 3")

    await search.fill("ZETA-CLI")
    await expect(page.getByTestId("memory-card")).toHaveCount(1)
    await expect(page.getByTestId("memory-key")).toHaveText("zeta-cli-truth")

    await search.fill("不存在的检索词")
    await expect(page.getByTestId("memory-card")).toHaveCount(0)
    await expect(page.getByTestId("memories-no-matches")).toContainText(
      'No memories matching "不存在的检索词"',
    )

    // Leave an active filter in place, then switch workspaces from the left rail:
    // the filter resets and only the secondary workspace's memories appear.
    await search.fill("alpha-test-policy")
    await expect(page.getByTestId("memory-card")).toHaveCount(1)

    // 4. Switch to secondary workspace -> no data leakage across workspaces.
    await page.getByRole("button", { name: `Open ${wsSecondary.name}` }).click()
    await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(
      wsSecondary.name,
    )
    const expectedSecondary = cliMemories(wsSecondary)
    expect(expectedSecondary).toHaveLength(1)
    await expect.poll(() => renderedMemories(page)).toEqual(expectedSecondary)
    await expect(page.getByTestId("memories-search")).toHaveValue("")
    await expect(page.getByTestId("memories-count")).toHaveText("1 memory")

    // Remove the secondary memory via CLI and refresh -> back to empty state on secondary,
    // while primary still retains its 3 memories when switching back.
    wsSecondary.bd(["forget", "secondary-only-rule"])
    addedSecondary.length = 0
    await page.getByRole("button", { name: "Refresh", exact: true }).click()
    await expect(page.getByTestId("memories-empty")).toBeVisible()

    await page.getByRole("button", { name: `Open ${wsPrimary.name}` }).click()
    await expect(page.getByRole("button", { name: "Switch workspace" })).toContainText(
      wsPrimary.name,
    )
    await expect.poll(() => renderedMemories(page)).toEqual(expectedPrimary)
  } finally {
    for (const key of addedPrimary) {
      try {
        wsPrimary.bd(["forget", key])
      } catch {
        // best-effort cleanup
      }
    }
    for (const key of addedSecondary) {
      try {
        wsSecondary.bd(["forget", key])
      } catch {
        // best-effort cleanup
      }
    }
  }
})

test("renders hostile values as plain text, keeps memories out of sidecar logs, and auto-refreshes open tab (AC 2, 3, 5)", async ({
  page,
  workspace: wsPrimary,
}) => {
  // All hostile-shaped strings are strictly inert (RFC 2606 .invalid / void 0).
  const hostileSeeds: RenderedMemory[] = [
    {
      key: '<img src="about:blank" onerror="void 0">',
      value: '<a href="https://example.invalid/html">click</a><b>CANARY-E2E-HTML-7a1</b>',
    },
    {
      key: "[md-key](https://example.invalid/k)",
      value: "[md-val](https://example.invalid/v) https://example.invalid/url javascript:void(0) beadbox://bead/bb-test",
    },
    {
      key: "beadbox://bead/bb-key",
      value: "CANARY-E2E-TEXT-9b2 plain text only",
    },
  ]
  const filterCanary = "CANARY-E2E-FILTER-3c4"
  const liveKey = "live-auto-refresh-key"
  const addedKeys: string[] = []

  try {
    for (const item of hostileSeeds) {
      wsPrimary.bd(["remember", `--key=${item.key}`, "--", item.value])
      addedKeys.push(item.key)
    }

    await page.goto("/")
    await page.getByRole("button", { name: "Memories", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Memories", exact: true })).toBeVisible()

    const expectedHostile = cliMemories(wsPrimary)
    await expect.poll(() => renderedMemories(page)).toEqual(expectedHostile)

    // AC 2: plain text only — zero injected elements, anchors, or mirrored data attributes.
    const cardAudit = await page.$$eval('[data-testid="memory-card"]', (cards) =>
      cards.map((card) => ({
        keyChildren: card.querySelector('[data-testid="memory-key"]')?.children.length ?? -1,
        valueChildren: card.querySelector('[data-testid="memory-value"]')?.children.length ?? -1,
        injectedCount: card.querySelectorAll("a, img, script, b, strong, em, iframe, svg").length,
        totalElements: card.querySelectorAll("*").length,
        hasDataMemoryKey: card.hasAttribute("data-memory-key"),
      })),
    )
    for (const item of cardAudit) {
      expect(item).toEqual({
        keyChildren: 0,
        valueChildren: 0,
        injectedCount: 0,
        totalElements: 3,
        hasDataMemoryKey: false,
      })
    }

    // Clicking hostile text does not navigate away from /memories.
    const urlBefore = page.url()
    await page.getByTestId("memory-value").first().click()
    expect(page.url()).toBe(urlBefore)

    // AC 5: open tab auto-refreshes on add, update, and remove WITHOUT clicking Refresh.
    wsPrimary.bd(["remember", `--key=${liveKey}`, "--", "live-initial-value"])
    addedKeys.push(liveKey)
    await expect
      .poll(() => renderedMemories(page), { timeout: 12_000 })
      .toContainEqual({ key: liveKey, value: "live-initial-value" })

    wsPrimary.bd(["remember", `--key=${liveKey}`, "--", "live-updated-value"])
    await expect
      .poll(() => renderedMemories(page), { timeout: 12_000 })
      .toContainEqual({ key: liveKey, value: "live-updated-value" })

    wsPrimary.bd(["forget", liveKey])
    addedKeys.splice(addedKeys.indexOf(liveKey), 1)
    await expect
      .poll(() => renderedMemories(page).then((list) => list.some((m) => m.key === liveKey)), {
        timeout: 12_000,
      })
      .toBe(false)

    // AC 3: filter query, keys, and values never appear in the sidecar log.
    const search = page.getByTestId("memories-search")
    await search.fill(filterCanary)
    await expect(page.getByTestId("memories-no-matches")).toBeVisible()

    const sidecarLog = readFileSync(join(dirname(wsPrimary.registryPath), "sidecar.log"), "utf-8")
    for (const canary of [
      "CANARY-E2E-HTML-7a1",
      "CANARY-E2E-TEXT-9b2",
      filterCanary,
      liveKey,
      "live-initial-value",
      "live-updated-value",
    ]) {
      expect(sidecarLog).not.toContain(canary)
    }
  } finally {
    for (const key of addedKeys) {
      try {
        wsPrimary.bd(["forget", key])
      } catch {
        // best-effort cleanup
      }
    }
  }
})
