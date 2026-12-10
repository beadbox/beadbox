// Every bd subprocess spawned by Beadbox (app sidecar, E2E harness, unit/
// integration test helpers, pre-push hook, CI scripts and workflows) must run
// with bd's telemetry switched off:
//   BD_DISABLE_METRICS=1      disables collection, config bootstrap and upload
//   BD_DISABLE_EVENT_FLUSH=1  prevents detached `bd send-metrics` children
//
// Poisoning process.env with "0" proves each path enforces the switches itself
// through the shared env builder rather than relying on ambient inheritance.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import * as ts from "typescript"
import { childEnv } from "../../../../e2e/fixtures/dolt-server"
import { run as consoleRun } from "../handlers/console"
import { runDiagnostics } from "../handlers/diagnostics"
import { checkBdHealth, getToolVersions, runWorkspaceMigration } from "../handlers/health"
import { migrateToServerMode, runRecoveryCommand } from "../handlers/recovery"
import {
  __resetBdPathCache,
  buildEnv,
  initServerScaffold,
  initWorkspace,
  listActivity,
  listBeads,
} from "../lib/bd"
import { BD_NO_TELEMETRY_ENV, bdEnv } from "../lib/bd-env"
import { resetPathCaches, validateBdPath } from "../lib/bd-paths"
import { _testOverrides, createChangeDetector } from "../lib/change-detector"
import { ServeManager, serveChildEnv } from "../lib/serve-manager"
import { checkHealth, probeBdVersion } from "../lib/workspace-health"
import type { RegistryEntry } from "../lib/workspace-registry"
import { _cleanEnvForTesting } from "./fixtures/bd-workspace"

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..", "..")

interface RecordedSpawn {
  metrics: string
  flush: string
  argv: string
}

/** Extract every key in bd-spawn-census.security.test.ts REVIEWED with spawnsBd: true. */
function censusBdSpawnSites(): string[] {
  const censusPath = join(import.meta.dir, "bd-spawn-census.security.test.ts")
  const sf = ts.createSourceFile(
    censusPath,
    readFileSync(censusPath, "utf-8"),
    ts.ScriptTarget.Latest,
    true,
  )
  const keys: string[] = []
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "REVIEWED" &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (
          ts.isPropertyAssignment(prop) &&
          ts.isStringLiteral(prop.name) &&
          ts.isObjectLiteralExpression(prop.initializer)
        ) {
          const spawnsBd = prop.initializer.properties.find(
            (p) =>
              ts.isPropertyAssignment(p) &&
              ts.isIdentifier(p.name) &&
              p.name.text === "spawnsBd" &&
              p.initializer.kind === ts.SyntaxKind.TrueKeyword,
          )
          if (spawnsBd) keys.push(prop.name.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return keys.sort()
}

describe("every app bd spawn disables bd telemetry (beadbox-1sn)", () => {
  const savedEnv = {
    BD_PATH: process.env.BD_PATH,
    BD_DISABLE_METRICS: process.env.BD_DISABLE_METRICS,
    BD_DISABLE_EVENT_FLUSH: process.env.BD_DISABLE_EVENT_FLUSH,
    BEADBOX_REGISTRY_PATH: process.env.BEADBOX_REGISTRY_PATH,
    BEADS_REGISTRY_PATH: process.env.BEADS_REGISTRY_PATH,
    BEADBOX_SETTINGS_PATH: process.env.BEADBOX_SETTINGS_PATH,
  }

  let root: string
  let fakeBd: string
  let envLog: string
  let failVersionJsonMarker: string
  let failFirstListMarker: string
  let localProj: string
  let localBeads: string
  let serverProj: string
  let serverBeads: string
  let scaffoldDir: string
  let scaffoldBeads: string
  let registryPath: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "beadbox-1sn-"))
    envLog = join(root, "bd-env.log")
    failVersionJsonMarker = join(root, "fail-version-json")
    failFirstListMarker = join(root, "fail-first-list")
    fakeBd = join(root, "bd")

    writeFileSync(
      fakeBd,
      [
        "#!/bin/sh",
        `printf '%s\\t%s\\t%s\\n' "\${BD_DISABLE_METRICS-<unset>}" "\${BD_DISABLE_EVENT_FLUSH-<unset>}" "$*" >> '${envLog}'`,
        'if [ "$1" = "serve" ]; then',
        '  echo "bd serve: listening on http://127.0.0.1:19876"',
        "  exec sleep 30",
        "fi",
        'case "$*" in',
        '  *--version*) echo "bd version 1.3.4 (test)" ;;',
        "  *version*--json*)",
        `    if [ -f '${failVersionJsonMarker}' ]; then rm -f '${failVersionJsonMarker}'; exit 1; fi`,
        '    echo \'{"version":"1.3.4"}\'',
        "    ;;",
        '  *doctor*) echo \'{"overall_ok":true,"summary":"1 checks passed.","diagnostics":[]}\' ;;',
        '  *DOLT_HASHOF_TABLE*) echo \'[{"ih":"111111","ch":"222222","lh":"333333","dh":"444444","wh":"555555","wch":"666666","wlh":"777777","wdh":"888888"}]\' ;;',
        "  *list*)",
        `    if [ -f '${failFirstListMarker}' ]; then rm -f '${failFirstListMarker}'; echo "Dolt server unreachable" >&2; exit 1; fi`,
        "    echo '[]'",
        "    ;;",
        "  *) echo '[]' ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o700 },
    )

    localProj = join(root, "local-proj")
    localBeads = join(localProj, ".beads")
    mkdirSync(localBeads, { recursive: true })
    writeFileSync(
      join(localBeads, "metadata.json"),
      JSON.stringify({ dolt_mode: "embedded", dolt_database: "test" }),
    )

    serverProj = join(root, "server-proj")
    serverBeads = join(serverProj, ".beads")
    mkdirSync(serverBeads, { recursive: true })
    writeFileSync(
      join(serverBeads, "metadata.json"),
      JSON.stringify({ dolt_mode: "server", dolt_server_port: 1, dolt_database: "test" }),
    )
    writeFileSync(join(serverBeads, "dolt-server.port"), "1")

    const wsId = "11111111-1111-4111-8111-111111111111"
    scaffoldDir = join(root, "workspaces", wsId)
    scaffoldBeads = join(scaffoldDir, ".beads")
    mkdirSync(scaffoldBeads, { recursive: true })
    writeFileSync(
      join(scaffoldBeads, "metadata.json"),
      JSON.stringify({
        backend: "dolt",
        dolt_mode: "server",
        dolt_database: "remote_db",
        dolt_server_host: "127.0.0.1",
        dolt_server_port: 1,
        dolt_server_user: "root",
      }),
    )
    writeFileSync(join(scaffoldBeads, "config.yaml"), "dolt.auto-start: false\n")

    registryPath = join(root, "registry.json")
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 2,
        activeWorkspace: wsId,
        workspaces: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            name: "local-proj",
            addedAt: "2026-12-10T00:00:00.000Z",
            local: { path: localBeads },
            server: null,
            mode: "embedded",
          },
        ],
      }),
    )

    // Poison ambient env so only explicit bdEnv() wiring can pass.
    process.env.BD_DISABLE_METRICS = "0"
    process.env.BD_DISABLE_EVENT_FLUSH = "0"
    process.env.BD_PATH = fakeBd
    process.env.BEADBOX_REGISTRY_PATH = registryPath
    process.env.BEADS_REGISTRY_PATH = join(root, "legacy-registry.json")
    process.env.BEADBOX_SETTINGS_PATH = join(root, "settings.json")
    __resetBdPathCache()
    resetPathCaches()
  })

  afterEach(() => {
    _testOverrides.serverPollMs = null
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    __resetBdPathCache()
    resetPathCaches()
    rmSync(root, { recursive: true, force: true })
  })

  function readSpawns(): RecordedSpawn[] {
    if (!existsSync(envLog)) return []
    return readFileSync(envLog, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [metrics = "", flush = "", ...rest] = line.split("\t")
        return { metrics, flush, argv: rest.join("\t") }
      })
  }

  function clearSpawns(): void {
    if (existsSync(envLog)) writeFileSync(envLog, "")
  }

  function assertAllTelemetryOff(site: string, minSpawns = 1): RecordedSpawn[] {
    const spawns = readSpawns()
    expect(spawns.length, `${site}: expected at least ${minSpawns} bd spawn(s)`).toBeGreaterThanOrEqual(
      minSpawns,
    )
    for (const s of spawns) {
      expect(
        { site, argv: s.argv, BD_DISABLE_METRICS: s.metrics, BD_DISABLE_EVENT_FLUSH: s.flush },
      ).toEqual({
        site,
        argv: s.argv,
        BD_DISABLE_METRICS: "1",
        BD_DISABLE_EVENT_FLUSH: "1",
      })
    }
    return spawns
  }

  // Every bd-spawning site in bd-spawn-census.security.test.ts has a runner
  // here. If a new bd spawn is added to REVIEWED, the coverage check below
  // fails until it is exercised here too.
  const siteRunners: Record<string, () => Promise<void>> = {
    "lib/bd.ts::execBdWithRetry::execFileAsync": async () => {
      await listBeads({ db: localBeads })
      assertAllTelemetryOff("lib/bd.ts::execBdWithRetry::execFileAsync")
    },
    "lib/bd.ts::initServerScaffold::execFileAsync": async () => {
      const targetDir = join(root, "workspaces", "33333333-3333-4333-8333-333333333333")
      mkdirSync(targetDir, { recursive: true })
      await initServerScaffold(targetDir, {
        host: "127.0.0.1",
        port: 3307,
        database: "scaf",
        user: "root",
      })
      assertAllTelemetryOff("lib/bd.ts::initServerScaffold::execFileAsync")
    },
    "lib/bd.ts::initWorkspace::execFileAsync": async () => {
      const initDir = join(root, "fresh-init")
      mkdirSync(initDir, { recursive: true })
      await initWorkspace(initDir)
      assertAllTelemetryOff("lib/bd.ts::initWorkspace::execFileAsync")
    },
    "lib/bd.ts::listActivity::execFileAsync": async () => {
      await listActivity({ db: localBeads })
      assertAllTelemetryOff("lib/bd.ts::listActivity::execFileAsync")
    },
    "lib/bd-paths.ts::validateBdPath::execFileAsync": async () => {
      await validateBdPath(fakeBd)
      assertAllTelemetryOff("lib/bd-paths.ts::validateBdPath::execFileAsync")
    },
    "handlers/console.ts::run::execFileAsync": async () => {
      // Both without db (previously passed env: undefined) and with db.
      await consoleRun({ args: ["help"] })
      await consoleRun({ args: ["list"], db: localBeads })
      assertAllTelemetryOff("handlers/console.ts::run::execFileAsync", 2)
    },
    "handlers/diagnostics.ts::runDiagnostics::execFileAsync": async () => {
      await runDiagnostics(localBeads)
      assertAllTelemetryOff("handlers/diagnostics.ts::runDiagnostics::execFileAsync")
    },
    "handlers/health.ts::checkBdHealth::execFileAsync": async () => {
      await checkBdHealth()
      assertAllTelemetryOff("handlers/health.ts::checkBdHealth::execFileAsync")
    },
    "handlers/health.ts::getToolVersions::execFileAsync": async () => {
      await getToolVersions()
      // Force fallback to `--version` so both spawns in getToolVersions run.
      writeFileSync(failVersionJsonMarker, "1")
      await getToolVersions()
      assertAllTelemetryOff("handlers/health.ts::getToolVersions::execFileAsync", 3)
    },
    "handlers/health.ts::runWorkspaceMigration::execFileAsync": async () => {
      await runWorkspaceMigration(localBeads)
      assertAllTelemetryOff("handlers/health.ts::runWorkspaceMigration::execFileAsync")
    },
    "handlers/recovery.ts::runRecoveryCommand::execFileAsync": async () => {
      await runRecoveryCommand("bd init", localBeads)
      assertAllTelemetryOff("handlers/recovery.ts::runRecoveryCommand::execFileAsync")
    },
    "handlers/recovery.ts::migrateToServerMode>run::execFileAsync": async () => {
      await migrateToServerMode(localBeads)
      assertAllTelemetryOff("handlers/recovery.ts::migrateToServerMode>run::execFileAsync", 3)
    },
    "lib/change-detector.ts::bdServerPoll::execFile": async () => {
      _testOverrides.serverPollMs = 10
      const detector = await createChangeDetector(serverBeads, () => {})
      try {
        const deadline = Date.now() + 4000
        while (readSpawns().length === 0 && Date.now() < deadline) await Bun.sleep(25)
      } finally {
        await detector.stop()
      }
      assertAllTelemetryOff("lib/change-detector.ts::bdServerPoll::execFile")
    },
    "lib/change-detector.ts::startServerPollChild::spawn": async () => {
      const detector = await createChangeDetector(serverBeads, () => {}, "sub-1sn")
      try {
        const deadline = Date.now() + 4000
        while (readSpawns().length === 0 && Date.now() < deadline) await Bun.sleep(25)
      } finally {
        await detector.stop()
      }
      assertAllTelemetryOff("lib/change-detector.ts::startServerPollChild::spawn")
    },
    "lib/serve-manager.ts::spawnServeChild::spawn": async () => {
      const manager = new ServeManager({ bdPath: () => fakeBd, tokenRoot: root })
      try {
        await manager.get({ key: "k", workspaceDir: root, env: {} })
      } finally {
        await manager.stopAll()
      }
      assertAllTelemetryOff("lib/serve-manager.ts::spawnServeChild::spawn")
    },
    "lib/workspace-health.ts::probeBdVersion::execFileAsync": async () => {
      await probeBdVersion(fakeBd)
      assertAllTelemetryOff("lib/workspace-health.ts::probeBdVersion::execFileAsync")
    },
    "lib/workspace-health.ts::checkLocalWorkspace::execFileAsync": async () => {
      const entry: RegistryEntry = {
        id: "22222222-2222-4222-8222-222222222222",
        name: "local-proj",
        addedAt: "2026-12-10T00:00:00.000Z",
        local: { path: localBeads },
        server: null,
        mode: "embedded",
      }
      await checkHealth(entry)
      assertAllTelemetryOff("lib/workspace-health.ts::checkLocalWorkspace::execFileAsync", 2)
    },
    "lib/workspace-health.ts::probeScaffoldIdentity::execFileAsync": async () => {
      const entry: RegistryEntry = {
        id: "11111111-1111-4111-8111-111111111111",
        name: "remote_db",
        addedAt: "2026-12-10T00:00:00.000Z",
        local: { path: scaffoldBeads },
        server: { host: "127.0.0.1", port: 1, database: "remote_db", user: "root", tls: false },
        mode: "server",
        serverOwnership: "external",
      }
      await checkHealth(entry)
      const spawns = assertAllTelemetryOff(
        "lib/workspace-health.ts::probeScaffoldIdentity::execFileAsync",
        2,
      )
      expect(spawns.some((s) => s.argv.includes("list"))).toBe(true)
    },
    "lib/workspace-health.ts::tryAutoRecoverDolt::execFileAsync": async () => {
      writeFileSync(failFirstListMarker, "1")
      const entry: RegistryEntry = {
        id: "22222222-2222-4222-8222-222222222222",
        name: "local-proj",
        addedAt: "2026-12-10T00:00:00.000Z",
        local: { path: localBeads },
        server: { host: "127.0.0.1", port: 1, database: "test", user: "root", tls: false },
        mode: "server",
        serverOwnership: "managed",
      }
      const res = await checkHealth(entry)
      expect(res.ok).toBe(true)
      const spawns = assertAllTelemetryOff(
        "lib/workspace-health.ts::tryAutoRecoverDolt::execFileAsync",
        4,
      )
      expect(spawns.some((s) => s.argv.includes("dolt start"))).toBe(true)
    },
  }

  test("bdEnv sets both switches, overrides poisoned base/extra, and preserves custom minimal base", () => {
    expect(BD_NO_TELEMETRY_ENV).toEqual({
      BD_DISABLE_METRICS: "1",
      BD_DISABLE_EVENT_FLUSH: "1",
    })
    const custom = bdEnv(
      { BD_DISABLE_METRICS: "0", BD_DISABLE_EVENT_FLUSH: "0", EXTRA: "ok" },
      { PATH: "/bin", BD_DISABLE_METRICS: "false" },
    )
    expect(custom).toEqual({
      PATH: "/bin",
      EXTRA: "ok",
      BD_DISABLE_METRICS: "1",
      BD_DISABLE_EVENT_FLUSH: "1",
    })
  })

  test("the runtime test covers every bd-spawning site enumerated by the spawn census", () => {
    expect(Object.keys(siteRunners).sort()).toEqual(censusBdSpawnSites())
  })

  test("buildEnv always sets BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1, even with empty options or poisoned env", () => {
    const plain = buildEnv({})
    expect(plain?.BD_DISABLE_METRICS).toBe("1")
    expect(plain?.BD_DISABLE_EVENT_FLUSH).toBe("1")
    const overrideAttempt = buildEnv({
      db: localBeads,
      env: { BD_DISABLE_METRICS: "0", BD_DISABLE_EVENT_FLUSH: "0" },
    })
    expect(overrideAttempt?.BD_DISABLE_METRICS).toBe("1")
    expect(overrideAttempt?.BD_DISABLE_EVENT_FLUSH).toBe("1")
  })

  test("serveChildEnv includes BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1 while keeping its minimal allowlist", () => {
    const env = serveChildEnv(
      { key: "k", workspaceDir: "/ws", env: { BEADS_DOLT_SERVER_PORT: "3307" } },
      { PATH: "/bin", HOME: "/h", BD_DISABLE_METRICS: "0", BD_DISABLE_EVENT_FLUSH: "0", SECRET: "x" },
    )
    expect(env.BD_DISABLE_METRICS).toBe("1")
    expect(env.BD_DISABLE_EVENT_FLUSH).toBe("1")
    expect(env.SECRET).toBeUndefined()
  })

  for (const [site, runner] of Object.entries(siteRunners)) {
    test(`census site ${site} passes BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1`, async () => {
      clearSpawns()
      await runner()
    })
  }
})

describe("test harnesses, pre-push hook, CI scripts, and workflows disable bd telemetry (beadbox-1sn)", () => {
  test("e2e childEnv enforces BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1 over poisoned process.env", () => {
    const prevM = process.env.BD_DISABLE_METRICS
    const prevF = process.env.BD_DISABLE_EVENT_FLUSH
    process.env.BD_DISABLE_METRICS = "0"
    process.env.BD_DISABLE_EVENT_FLUSH = "0"
    try {
      const env = childEnv()
      expect(env.BD_DISABLE_METRICS).toBe("1")
      expect(env.BD_DISABLE_EVENT_FLUSH).toBe("1")
    } finally {
      if (prevM === undefined) delete process.env.BD_DISABLE_METRICS
      else process.env.BD_DISABLE_METRICS = prevM
      if (prevF === undefined) delete process.env.BD_DISABLE_EVENT_FLUSH
      else process.env.BD_DISABLE_EVENT_FLUSH = prevF
    }
  })

  test("bd-workspace fixture _cleanEnvForTesting enforces BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1", () => {
    const env = _cleanEnvForTesting({
      PATH: "/usr/bin",
      BD_DISABLE_METRICS: "0",
      BD_DISABLE_EVENT_FLUSH: "0",
    })
    expect(env.BD_DISABLE_METRICS).toBe("1")
    expect(env.BD_DISABLE_EVENT_FLUSH).toBe("1")
  })

  test("server test preload (_test-log-isolation.ts) sets BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1", () => {
    const preload = join(import.meta.dir, "_test-log-isolation.ts")
    const child = Bun.spawnSync(
      [
        process.execPath,
        "--preload",
        preload,
        "-e",
        'console.log(JSON.stringify([process.env.BD_DISABLE_METRICS, process.env.BD_DISABLE_EVENT_FLUSH]))',
      ],
      {
        env: { ...process.env, BD_DISABLE_METRICS: "0", BD_DISABLE_EVENT_FLUSH: "0" },
        stdout: "pipe",
      },
    )
    expect(child.exitCode).toBe(0)
    expect(JSON.parse(child.stdout.toString().trim())).toEqual(["1", "1"])
  })

  test("pre-push hook and test/CI/smoke shell scripts export BD_DISABLE_METRICS=1 and BD_DISABLE_EVENT_FLUSH=1", () => {
    const scripts = [
      ".husky/pre-push",
      "scripts/prepush-tests.sh",
      "scripts/ci-tests.sh",
      "scripts/packaged-smoke.sh",
      "src-tauri/scripts/install-smoke-helpers/burst-bd-create.sh",
    ]
    for (const rel of scripts) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf-8")
      expect(content, `${rel} must export BD_DISABLE_METRICS=1`).toMatch(
        /^\s*export\b.*\bBD_DISABLE_METRICS=1\b/m,
      )
      expect(content, `${rel} must export BD_DISABLE_EVENT_FLUSH=1`).toMatch(
        /^\s*export\b.*\bBD_DISABLE_EVENT_FLUSH=1\b/m,
      )
    }
  })

  test("GitHub Actions workflows that invoke bd set BD_DISABLE_METRICS and BD_DISABLE_EVENT_FLUSH", () => {
    const workflows = [
      ".github/workflows/quality-gates.yml",
      ".github/workflows/nightly.yml",
      ".github/workflows/packaged-smoke.yml",
      ".github/workflows/install-smoke.yml",
      ".github/workflows/release.yml",
    ]
    for (const rel of workflows) {
      const content = readFileSync(join(REPO_ROOT, rel), "utf-8")
      expect(content, `${rel} must set BD_DISABLE_METRICS: "1"`).toMatch(
        /^\s*BD_DISABLE_METRICS:\s*["']?1["']?\s*$/m,
      )
      expect(content, `${rel} must set BD_DISABLE_EVENT_FLUSH: "1"`).toMatch(
        /^\s*BD_DISABLE_EVENT_FLUSH:\s*["']?1["']?\s*$/m,
      )
    }
  })
})
