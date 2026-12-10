// Shared subprocess environment builder for every `bd` invocation in Beadbox
// (sidecar app spawns, E2E harness, and unit/integration test helpers).
//
// Switches bd 1.x reads to disable anonymous usage metrics (gastownhall/beads
// internal/metrics/metrics.go + spawn.go):
//   - BD_DISABLE_METRICS=1: disables collection, user-config bootstrap,
//     machine-ID probing, first-run notice, and HTTP upload (highest
//     precedence; overrides DO_NOT_TRACK and ~/.config/bd/config.yaml).
//   - BD_DISABLE_EVENT_FLUSH=1: prevents CloseAndFlush from spawning a
//     detached `bd send-metrics` child even when an existing eventsData
//     backlog is present (GH#5712).

export const BD_NO_TELEMETRY_ENV = Object.freeze({
  BD_DISABLE_METRICS: "1",
  BD_DISABLE_EVENT_FLUSH: "1",
})

/**
 * Build a subprocess env for spawning `bd`, with bd's telemetry switched off.
 * Applied last so an ambient or caller-supplied BD_DISABLE_METRICS=0 cannot
 * re-enable telemetry. Pass a custom `base` for minimal-env spawns (e.g.
 * serveChildEnv) that must not inherit full process.env.
 */
export function bdEnv(
  extra?: NodeJS.ProcessEnv,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return { ...base, ...extra, ...BD_NO_TELEMETRY_ENV }
}
