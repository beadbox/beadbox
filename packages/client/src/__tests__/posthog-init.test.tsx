import { afterEach, describe, expect, mock, test } from "bun:test"
import { cleanup, render, waitFor } from "@testing-library/react"
import { PostHogProvider } from "../lib/posthog-provider"
import { _resetRpc, _setRpc, type RemoteApi } from "../lib/rpc"

// Verify PostHog client init explicitly disables autocapture, dead-click
// capture, session recording, and console-log recording so workspace memory
// text (and bead text) never depends solely on CSP or remote PostHog config.
describe("PostHogProvider init options (AC 3 / F3)", () => {
  afterEach(() => {
    cleanup()
    _resetRpc()
  })

  test("disables autocapture, dead clicks, session recording, and omits console log recording", async () => {
    const initSpy = mock((_token: string, _config?: Record<string, unknown>) => undefined)
    const registerSpy = mock((_props: Record<string, unknown>) => {})
    const doPageViewSpy = mock((_date: Date) => {})

    _setRpc({
      health: {
        getToolVersions: mock(async () => ({ bd_version: "1.3.4" })),
        getWorkspaceCount: mock(async () => 1),
      },
    } as unknown as RemoteApi)

    render(
      <PostHogProvider
        _testApiKey="phc_synthetic_test"
        _testClient={{
          init: initSpy,
          register: registerSpy,
          pageViewManager: { doPageView: doPageViewSpy },
        }}
      >
        <div>child</div>
      </PostHogProvider>,
    )

    await waitFor(() => expect(initSpy).toHaveBeenCalledTimes(1))
    const [, options] = initSpy.mock.calls[0] as [string, Record<string, unknown>]
    expect(options.autocapture).toBe(false)
    expect(options.capture_dead_clicks).toBe(false)
    expect(options.disable_session_recording).toBe(true)
    expect("enable_recording_console_log" in options).toBe(false)
  })
})
