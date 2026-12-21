import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { listMemories as listMemoriesHandler } from "../handlers/memories"
import { __resetBdPathCache, listMemories, parseBdJson } from "../lib/bd"
import { buildMemoriesListArgs } from "../lib/bd-argv"
import { parseMemoriesOutput } from "../lib/memories"

describe("parseMemoriesOutput", () => {
  test("returns an empty list for bd 1.1–1.2 empty map and bd 1.3+ schema_version-only map", () => {
    expect(parseMemoriesOutput({})).toEqual([])
    expect(parseMemoriesOutput({ schema_version: 1 })).toEqual([])
    expect(parseMemoriesOutput([])).toEqual([])
  })

  test("extracts string entries, strips numeric schema_version, and sorts keys in code-point order", () => {
    const parsed = parseMemoriesOutput({
      "zeta-rule": "Run lint before commit",
      schema_version: 1,
      "alpha-rule": "Keep CLI as single source of truth",
      "cjk-note": "合成测试记忆：支持中文内容与多行说明\n第二行内容",
    })
    expect(parsed).toEqual([
      { key: "alpha-rule", value: "Keep CLI as single source of truth" },
      { key: "cjk-note", value: "合成测试记忆：支持中文内容与多行说明\n第二行内容" },
      { key: "zeta-rule", value: "Run lint before commit" },
    ])
  })

  test("throws on unexpected non-object shapes instead of silently returning empty", () => {
    expect(() => parseMemoriesOutput("not-an-object")).toThrow(/unexpected JSON/)
    expect(() => parseMemoriesOutput(42)).toThrow(/unexpected JSON/)
    expect(() => parseMemoriesOutput(null)).toThrow(/unexpected JSON/)
    expect(() => parseMemoriesOutput([{ key: "a", value: "b" }])).toThrow(/unexpected JSON/)
  })
})

describe("listMemories and handlers/memories", () => {
  const originalBdPath = process.env.BD_PATH
  let root: string
  let db: string
  let argvLog: string
  let replyPath: string
  let exitCodePath: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "beadbox-memories-test-"))
    db = join(root, ".beads")
    await mkdir(db)
    await writeFile(join(db, "metadata.json"), JSON.stringify({ dolt_mode: "server" }))
    argvLog = join(root, "argv.log")
    replyPath = join(root, "reply.json")
    exitCodePath = join(root, "exit.code")
    await writeFile(exitCodePath, "0")
    const fakeBd = join(root, "bd")
    await writeFile(
      fakeBd,
      `#!/bin/sh
printf '%s\\037' "$@" >> "${argvLog}"
printf '\\036' >> "${argvLog}"
code=$(cat "${exitCodePath}")
if [ "$code" != "0" ]; then
  echo "simulated bd failure" >&2
  exit "$code"
fi
cat "${replyPath}"
`,
      { mode: 0o700 },
    )
    process.env.BD_PATH = fakeBd
    __resetBdPathCache()
  })

  afterEach(async () => {
    if (originalBdPath === undefined) delete process.env.BD_PATH
    else process.env.BD_PATH = originalBdPath
    __resetBdPathCache()
    await rm(root, { recursive: true, force: true })
  })

  async function spawned(): Promise<string[][]> {
    const raw = await readFile(argvLog, "utf8").catch(() => "")
    return raw
      .split("\x1e")
      .filter(Boolean)
      .map((rec) => rec.split("\x1f").slice(0, -1))
  }

  test("spawns `bd memories --readonly --sandbox --json` with fixed argv and parses the response", async () => {
    expect(buildMemoriesListArgs()).toEqual(["memories", "--readonly", "--sandbox"])
    await writeFile(
      replyPath,
      JSON.stringify({
        schema_version: 1,
        "workflow-tip": "Use synthetic fixtures in headless specs",
        "cjk-search": "合成工作区说明：中文关键词检索",
      }),
    )

    const entries = await listMemories({ db })
    expect(entries).toEqual([
      { key: "cjk-search", value: "合成工作区说明：中文关键词检索" },
      { key: "workflow-tip", value: "Use synthetic fixtures in headless specs" },
    ])

    const calls = await spawned()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([
      "--db",
      join(db, "dolt"),
      "memories",
      "--readonly",
      "--sandbox",
      "--json",
    ])
  })

  test("handler returns success payload on valid JSON and failure payload when bd fails", async () => {
    await writeFile(replyPath, JSON.stringify({ schema_version: 1, "k-1": "value one" }))
    const ok = await listMemoriesHandler(db)
    expect(ok).toEqual({
      success: true,
      data: [{ key: "k-1", value: "value one" }],
    })

    await writeFile(exitCodePath, "1")
    const failed = await listMemoriesHandler(db)
    expect(failed.success).toBe(false)
  })

  test("non-JSON bd reply never leaks canary key or text into logs or handler error (AC 3 / F2)", async () => {
    const canaryKey = "CANARY-MEM-KEY-9f3a"
    const canaryVal = "CANARY-MEM-TEXT-7c1b private memory"
    const malformed = `note: upgraded {"${canaryKey}":"${canaryVal}"}`
    const expectedBytes = Buffer.byteLength(malformed, "utf8")

    expect(() => parseBdJson(malformed)).toThrow(/unexpected output format/)
    try {
      parseBdJson(malformed)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      expect(msg).not.toContain(canaryKey)
      expect(msg).not.toContain(canaryVal)
      expect(msg).toContain(`${expectedBytes} bytes`)
    }

    await writeFile(replyPath, malformed)
    const logged: string[] = []
    const errSpy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "))
    })
    try {
      const failed = await listMemoriesHandler(db)
      expect(failed.success).toBe(false)
      if (!failed.success) {
        expect(failed.error).toContain(`${expectedBytes} bytes`)
        expect(failed.error).not.toContain(canaryKey)
        expect(failed.error).not.toContain(canaryVal)
      }
      const allLogs = logged.join("\n")
      expect(allLogs).not.toContain(canaryKey)
      expect(allLogs).not.toContain(canaryVal)
    } finally {
      errSpy.mockRestore()
    }
  })
})
