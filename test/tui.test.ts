// The TUI entrypoint's one sentence (D8). The toast is the only place a user learns
// about a missing or too-old runtime without selecting a model first, and the server
// part has no surface that could say it.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { PluginOptions } from "@opencode/plugin"
import { startupNotices, startupToast } from "../src/tui.ts"

describe("the TUI startup toast", () => {
  test("a missing runtime says so, and carries the install command", async () => {
    const home = mkdtempSync(join(tmpdir(), "vibe-tui-home-"))
    try {
      const toast = await startupToast({}, { env: { PATH: "" }, home })
      expect(toast?.title).toBe("Vibe Agent")
      expect(toast?.message).toContain("uv tool install mistral-vibe")
      expect(toast?.message).toContain("VIBE_ACP_PATH")
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  test("a runtime below the floor says so, and the configured binary is the one judged", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vibe-tui-bin-"))
    try {
      const exe = join(dir, "vibe-acp.exe")
      writeFileSync(exe, "", "utf8")
      const toast = await startupToast({ binary: exe }, { env: {}, home: tmpdir(), run: async () => "vibe-acp 3.1.4\r\n" })
      expect(toast?.message).toContain("3.1.4")
      expect(toast?.message).toContain("uv tool upgrade mistral-vibe")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("a runtime at the floor says nothing at all", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vibe-tui-ok-"))
    try {
      const exe = join(dir, "vibe-acp.exe")
      writeFileSync(exe, "", "utf8")
      expect(await startupToast({ binary: exe }, { env: {}, home: tmpdir(), run: async () => "vibe-acp 3.2.0\r\n" })).toBeUndefined()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("what the TUI entry shows at startup", () => {
  interface Rig {
    readonly directory: string
    readonly exe: string
    readonly settings: string
  }

  /**
   * One temp directory, one stub `vibe-acp`, one settings file, disposed whatever the case
   * does. `file` receives the stub's path and returns the settings file's text, because most
   * cases point the file at it and one case has to write a value that is not a setting.
   */
  async function withRig(file: (exe: string) => string, body: (rig: Rig) => Promise<void>): Promise<void> {
    const directory = mkdtempSync(join(tmpdir(), "vibe-tui-notices-"))
    try {
      const exe = join(directory, "vibe-acp.exe")
      writeFileSync(exe, "", "utf8")
      const settings = join(directory, "vibe-agent.json")
      writeFileSync(settings, file(exe), "utf8")
      await body({ directory, exe, settings })
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  }

  /** What the entry says about one probe answer, with the file and the environment injected. */
  function notices(rig: Rig, options: PluginOptions, version: string) {
    return startupNotices(options, {
      env: {},
      home: tmpdir(),
      settings: rig.settings,
      run: async () => `vibe-acp ${version}

`,
    })
  }

  test("a good runtime and a clean file say nothing at all", async () => {
    await withRig(
      (exe) => JSON.stringify({ binary: exe }),
      async (rig) => {
        expect(await notices(rig, {}, "3.2.0")).toEqual([])
      },
    )
  })

  test("the file's `binary` is the one judged, not the option OpenCode passed", async () => {
    // The host hands a server-reported TUI entry no plugin options at all, so a toast that
    // read only `options` judged a different runtime than the one the server refused. The
    // file is what both parts read, and it wins.
    await withRig(
      (exe) => JSON.stringify({ binary: exe }),
      async (rig) => {
        const shown = await notices(rig, { binary: join(rig.directory, "nowhere", "vibe-acp") }, "3.1.9")
        expect(shown).toHaveLength(1)
        expect(shown[0]?.level).toBe("error")
        expect(shown[0]?.message).toContain("3.1.9")
        expect(shown[0]?.message).toContain("uv tool upgrade mistral-vibe")
      },
    )
  })

  test("a file it had to ignore is one warning naming that file", async () => {
    await withRig(
      (exe) => JSON.stringify({ binary: exe, prestart: "yes" }),
      async (rig) => {
        const shown = await notices(rig, {}, "3.2.0")
        expect(shown).toHaveLength(1)
        expect(shown[0]?.level).toBe("warning")
        expect(shown[0]?.message).toContain(rig.settings)
        expect(shown[0]?.message).toContain('"prestart"')
      },
    )
  })

  test("a file-only option passed through OpenCode's options is named as ignored", async () => {
    await withRig(
      (exe) => JSON.stringify({ binary: exe }),
      async (rig) => {
        const shown = await notices(rig, { containment: "taskkill" }, "3.2.0")
        expect(shown.map((notice) => notice.message)).toEqual([
          `vibe-agent: the plugin option "containment" is ignored: it is read only from ${rig.settings}`,
        ])
      },
    )
  })
})
