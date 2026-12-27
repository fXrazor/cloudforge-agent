import { expect, test } from "bun:test"
import { mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { ClaudeOwnSignIn } from "@opencode/core/plugin/provider/claude-agent/claude/own-sign-in"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"
import { FakeClaude } from "../lib/fake-claude"
import { FakeIO } from "../lib/fake-io"

const folder = async (text?: string) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "claude-own-sign-in-"))
  if (text !== undefined) await writeFile(path.join(dir, "settings.json"), text)
  return dir
}

test("takes the sign-in from Claude Code's settings and nothing else", async () => {
  const dir = await folder(
    "\uFEFF" +
      JSON.stringify({
        env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:1", ANTHROPIC_AUTH_TOKEN: "t", MAX_THINKING_TOKENS: "9", PATH: "x" },
        apiKeyHelper: "get-key",
        model: "opus",
        hooks: { Stop: [] },
        permissions: { allow: ["Bash"] },
      }),
  )
  expect(ClaudeOwnSignIn.read(dir)).toEqual({
    env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:1", ANTHROPIC_AUTH_TOKEN: "t" },
    settings: { apiKeyHelper: "get-key" },
  })
})

test("a missing or broken settings file is no sign-in", async () => {
  const none = { env: {}, settings: {} }
  expect(ClaudeOwnSignIn.read(await folder())).toEqual(none)
  expect(ClaudeOwnSignIn.read(await folder("{ not json"))).toEqual(none)
  expect(ClaudeOwnSignIn.read(await folder('"text"'))).toEqual(none)
})

test("what is configured here counts before Claude Code's settings, and hooks stay off", () => {
  const io = {
    ...FakeIO.make({ claude: FakeClaude.make([]), env: { ANTHROPIC_BASE_URL: "environment", KEPT: "yes" } }),
    signIn: () => ({
      env: { ANTHROPIC_BASE_URL: "settings", ANTHROPIC_AUTH_TOKEN: "settings" },
      settings: { apiKeyHelper: "get-key" },
    }),
  }
  const options = ClaudeQueryOptions.base({
    executable: FakeIO.EXECUTABLE,
    io,
    connection: { ANTHROPIC_AUTH_TOKEN: "configured" },
  })
  expect(options.env).toMatchObject({
    ANTHROPIC_BASE_URL: "settings",
    ANTHROPIC_AUTH_TOKEN: "configured",
    KEPT: "yes",
  })
  expect(options.settings).toEqual({ apiKeyHelper: "get-key", disableAllHooks: true })
  expect(options.settingSources).toEqual([])
})
