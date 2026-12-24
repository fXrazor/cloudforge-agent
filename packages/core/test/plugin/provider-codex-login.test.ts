import { describe, expect, test } from "bun:test"
import { CodexLogin } from "@opencode/core/plugin/provider/codex-login"

const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`
const now = 1_800_000_000_000

describe("CodexLogin", () => {
  test("uses Codex's access token and never takes its refresh token", () => {
    const access = token({ exp: now / 1000 + 86_400 })
    const text = JSON.stringify({
      auth_mode: "chatgpt",
      tokens: { id_token: "i", access_token: access, refresh_token: "rt", account_id: "acc" },
    })
    const value = CodexLogin.parse(text, now)
    expect(value).toMatchObject({ methodID: "codex-login", access, refresh: "", metadata: { accountID: "acc" } })
    expect(JSON.stringify(value)).not.toContain('rt"')
  })

  test("reads the file again within minutes, and sooner when the token ends sooner", () => {
    const at = (exp: number) => CodexLogin.parse(JSON.stringify({ tokens: { access_token: token({ exp }) } }), now)
    expect(at(now / 1000 + 86_400)).toMatchObject({ expires: now + 600_000 })
    expect(at(now / 1000 + 60)).toMatchObject({ expires: now + 60_000 })
    expect(at(now / 1000 - 1)).toBeInstanceOf(Error)
  })

  test("does not use an API key, a signed-out file or a broken one", () => {
    const secret = "sk-secret"
    for (const text of [
      undefined,
      "",
      "{",
      `{"OPENAI_API_KEY":"${secret}"}`,
      `{"OPENAI_API_KEY":"${secret}","tokens":null}`,
    ]) {
      const value = CodexLogin.parse(text, now)
      expect(value).toBeInstanceOf(Error)
      expect(String(value)).not.toContain(secret)
    }
  })

  test("follows CODEX_HOME", () => {
    expect(CodexLogin.file({ CODEX_HOME: "/x" }).replaceAll("\\", "/")).toBe("/x/auth.json")
  })
})
