import { describe, expect, test } from "bun:test"
import {
  HEADER_STAGE_HYSTERESIS_PX,
  type HeaderLayoutInput,
  type HeaderLayoutStage,
  headerStageMinWidth,
  resolveHeaderStage,
} from "../components/header"

const baseDesktop: HeaderLayoutInput = {
  hasTrains: false,
  hasWaiting: false,
  isTablet: false,
  hasRefresh: true,
  hasSettings: true,
  hasUpdate: false,
  hasHealthDot: false,
}

describe("Header responsive layout stage selection and hysteresis", () => {
  test("selects full labels at 1200px rail-open for 5 tabs and active-label for 6 and 7 tabs", () => {
    const railOpen1200 = 960
    expect(resolveHeaderStage("full", railOpen1200, baseDesktop)).toBe("full")
    expect(resolveHeaderStage("full", railOpen1200, { ...baseDesktop, hasTrains: true })).toBe(
      "active-label",
    )
    expect(
      resolveHeaderStage("full", railOpen1200, {
        ...baseDesktop,
        hasTrains: true,
        hasWaiting: true,
      }),
    ).toBe("active-label")
  })

  test("fits all 7 full labels at 1200px when the rail is collapsed", () => {
    const railClosed1200 = 1144
    expect(
      resolveHeaderStage("active-label", railClosed1200, {
        ...baseDesktop,
        hasTrains: true,
        hasWaiting: true,
      }),
    ).toBe("full")
  })

  test("degrades cleanly at 800px rail-closed (active-label) and rail-open (icons -> no beta -> ws icon-only)", () => {
    const tablet5: HeaderLayoutInput = { ...baseDesktop, isTablet: true }
    const tablet6: HeaderLayoutInput = { ...tablet5, hasTrains: true }
    const tablet7: HeaderLayoutInput = { ...tablet6, hasWaiting: true }

    // 800px rail closed (header = 744px): active tab label + workspace name + BETA fit for 5/6/7 tabs,
    // even when expanding up from icons-compact after closing the rail.
    expect(resolveHeaderStage("full", 744, tablet5)).toBe("active-label")
    expect(resolveHeaderStage("full", 744, tablet6)).toBe("active-label")
    expect(resolveHeaderStage("full", 744, tablet7)).toBe("active-label")
    expect(resolveHeaderStage("icons-compact", 744, tablet7)).toBe("active-label")

    // 800px rail open (header = 560px): progressively drops labels -> BETA -> workspace name.
    expect(resolveHeaderStage("full", 560, tablet5)).toBe("icons")
    expect(resolveHeaderStage("full", 560, tablet6)).toBe("icons-no-beta")
    expect(resolveHeaderStage("full", 560, tablet7)).toBe("icons-compact")

    // With an Update button present at 800px rail closed + 7 tabs, drops one step instead of overflowing.
    expect(resolveHeaderStage("full", 744, { ...tablet7, hasUpdate: true })).toBe("icons")
  })

  test("hysteresis prevents oscillation when width jitters across every stage threshold", () => {
    const sevenDesktop: HeaderLayoutInput = {
      ...baseDesktop,
      hasTrains: true,
      hasWaiting: true,
    }
    const transitions: Array<[HeaderLayoutStage, HeaderLayoutStage]> = [
      ["full", "active-label"],
      ["active-label", "icons"],
      ["icons", "icons-no-beta"],
      ["icons-no-beta", "icons-compact"],
    ]

    for (const [wider, narrower] of transitions) {
      const threshold = headerStageMinWidth(wider, sevenDesktop)
      // Step just below threshold -> shrinks immediately to narrower.
      let stage = resolveHeaderStage(wider, threshold - 1, sevenDesktop)
      expect(stage).toBe(narrower)

      // Jitter inside [threshold - 2, threshold + HYSTERESIS - 1] -> never oscillates back.
      for (const w of [
        threshold,
        threshold + Math.floor(HEADER_STAGE_HYSTERESIS_PX / 2),
        threshold - 1,
        threshold + HEADER_STAGE_HYSTERESIS_PX - 1,
        threshold,
      ]) {
        stage = resolveHeaderStage(stage, w, sevenDesktop)
        expect(stage).toBe(narrower)
      }

      // Crossing threshold + HYSTERESIS expands cleanly back to wider.
      stage = resolveHeaderStage(stage, threshold + HEADER_STAGE_HYSTERESIS_PX, sevenDesktop)
      expect(stage).toBe(wider)
    }
  })

  test("keeps full stage when measured width is 0 (unmeasured / non-layout test environments)", () => {
    expect(
      resolveHeaderStage("full", 0, { ...baseDesktop, hasTrains: true, hasWaiting: true }),
    ).toBe("full")
  })
})
