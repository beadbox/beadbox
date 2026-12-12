// Read-only Memories view (GH #83): lists and filters persistent workspace
// memories returned by `bd memories --json` against synthetic workspaces.
//
// Verifies:
//   1. Empty state when a workspace has no stored memories.
//   2. Exact key/value and ordering parity with `bd memories --json` (excluding
//      bd 1.3's numeric `schema_version` metadata field).
//   3. Keyword filtering across keys and values, including CJK keywords.
//   4. Workspace isolation when switching projects from the left workspace rail.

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
