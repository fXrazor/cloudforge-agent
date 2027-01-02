import { expect, test } from "bun:test"
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk"
import { mkdtemp, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { ClaudeOwnSignIn } from "@opencode/core/plugin/provider/claude-agent/claude/own-sign-in"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"
import { FakeClaude } from "../lib/fake-claude"
import { FakeIO } from "../lib/fake-io"
import { ClaudeSessions } from "@opencode/core/plugin/provider/claude-agent/claude/sessions"
import { ClaudeStatus } from "@opencode/core/plugin/provider/claude-agent/claude/status"
import { Effect } from "effect"
import { it } from "../../../../lib/effect"
import { TestSessions } from "../lib/sessions"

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

const REFUSED = "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"

test("a refused connection names the gateway only when one on this computer is set", () => {
  const down = ClaudeOwnSignIn.gatewayDown(REFUSED, "http://127.0.0.1:31415/v1?key=secret", true)
  expect(down).toContain("127.0.0.1:31415")
  expect(down).toContain("settings.json")
  expect(down).not.toContain("secret")
  expect(ClaudeOwnSignIn.gatewayDown(REFUSED, "http://localhost:8080", false)).not.toContain("settings.json")
  expect(ClaudeOwnSignIn.gatewayDown(REFUSED, "https://gateway.example.com", true)).toBeUndefined()
  expect(ClaudeOwnSignIn.gatewayDown(REFUSED, undefined, false)).toBeUndefined()
  expect(ClaudeOwnSignIn.gatewayDown(REFUSED, "not an address", true)).toBeUndefined()
  expect(ClaudeOwnSignIn.gatewayDown("Invalid API key", "http://127.0.0.1:31415", true)).toBeUndefined()
})

it.effect("a chat says that the gateway in Claude Code's settings is not running", () =>
  Effect.gen(function* () {
    const turn = FakeClaude.expectTurn({ recording: "api-error" })
    const replies = (turn.replies as SDKMessage[]).map((message) =>
      message.type === "result" && message.subtype === "success"
        ? { ...message, is_error: true, result: REFUSED, api_error_status: null }
        : message,
    )
    const claude = FakeClaude.make([FakeClaude.expectStartup(), { ...turn, replies }, FakeClaude.expectInterrupt()])
    const io = {
      ...FakeIO.make({ claude }),
      signIn: () => ({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:31415" }, settings: {} }),
    }
    const registry = ClaudeSessions.registry()
    yield* Effect.addFinalizer(() => registry.close())
    const status = yield* ClaudeStatus.make(
      io,
      () => Effect.succeed({}),
      () => Effect.succeed([]),
    )
    const sessions = yield* registry.attach({ io, status, storage: TestSessions.storage(), directory: "/tmp/opencode" })
    const model = yield* TestSessions.model(sessions)
    const prompt = TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker.")
    const parts = yield* TestSessions.reply(model, prompt)
    const error = parts.find((part) => part.type === "error")
    expect(String(error?.error)).toContain("gateway on this computer (127.0.0.1:31415)")
  }),
)
