export * as CodexLogin from "./codex-login.js"

import { readFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Option, Schema } from "effect"
import { Credential } from "../../credential.js"
import { Integration } from "../../integration.js"

/**
 * The ChatGPT sign-in of the Codex command line on this computer. Its file is only read, never changed: OpenAI replaces
 * a refresh token each time it is used, so renewing Codex's own would sign the person out of Codex. Codex renews it.
 */
export const methodID = Integration.MethodID.make("codex-login")
export const label = "Codex sign-in on this computer"

/** Read again this often, so signing out of Codex or changing its account counts here too. */
const rereadAfter = 10 * 60 * 1000

const File = Schema.fromJsonString(
  Schema.Struct({
    tokens: Schema.optional(
      Schema.NullOr(
        Schema.Struct({ access_token: Schema.String, account_id: Schema.optional(Schema.NullOr(Schema.String)) }),
      ),
    ),
  }),
)
const decodeFile = Schema.decodeUnknownOption(File)
const decodeExpiry = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ exp: Schema.Number })))

export const file = (env: NodeJS.ProcessEnv = process.env) =>
  path.join(env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json")

/** The credential in Codex's file, or why it cannot be used. The messages never contain anything from the file. */
export function parse(text: string | undefined, now: number): Credential.OAuth | Error {
  // An API key saved in Codex is billed per use, so it is not taken for a subscription.
  const tokens = text === undefined ? undefined : Option.getOrUndefined(decodeFile(text))?.tokens
  if (!tokens?.access_token) return new Error("Codex is not signed in with ChatGPT on this computer.")
  const claims = Buffer.from(tokens.access_token.split(".")[1] ?? "", "base64url").toString()
  const expires = (Option.getOrUndefined(decodeExpiry(claims))?.exp ?? Infinity) * 1000
  if (expires <= now) return new Error("The Codex sign-in on this computer has expired. Open Codex once to renew it.")
  return Credential.OAuth.make({
    type: "oauth",
    methodID,
    access: tokens.access_token,
    refresh: "",
    expires: Math.min(expires, now + rereadAfter),
    metadata: tokens.account_id ? { accountID: tokens.account_id } : undefined,
  })
}

export const read = Effect.suspend(() =>
  Effect.promise(() => readFile(file(), "utf8").catch(() => undefined)).pipe(
    Effect.map((text) => parse(text, Date.now())),
    Effect.flatMap((result) => (result instanceof Error ? Effect.fail(result) : Effect.succeed(result))),
  ),
)
