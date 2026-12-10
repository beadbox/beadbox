// Preloaded before every server test file (bunfig.toml). Tests that spawn the
// real sidecar entry inherit this environment, and the sidecar mirrors its
// stderr into BEADBOX_LOG_PATH or, when unset, the user's real log
// (~/Library/Logs/Beadbox/beadbox-sidecar.log on macOS). Without this, every
// test run and every pre-push hook appended test sidecars' output, shutdown
// stamps included, to the log users attach to bug reports (beadbox-9j1).
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { BD_NO_TELEMETRY_ENV } from "../lib/bd-env"

// Defense-in-depth: keep bd telemetry off for every server test process and
// descendant (production code also sets these explicitly via bdEnv()).
Object.assign(process.env, BD_NO_TELEMETRY_ENV)

if (!process.env.BEADBOX_LOG_PATH) {
  process.env.BEADBOX_LOG_PATH = join(mkdtempSync(join(tmpdir(), "beadbox-test-log-")), "beadbox-sidecar.log")
}

// Resolver calls in any test (and inherited sidecars) must never read real preferences.
if (!process.env.BEADBOX_SETTINGS_PATH) {
  process.env.BEADBOX_SETTINGS_PATH = join(
    mkdtempSync(join(tmpdir(), "beadbox-test-settings-")), "settings.json",
  )
}
