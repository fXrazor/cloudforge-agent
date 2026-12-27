export * as ClaudeOwnSignIn from "./own-sign-in.js"

import { readFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

/** How the person's own Claude Code reaches a model: a gateway, a key, a cloud provider or a program that gives a key. */
export interface SignIn {
  readonly env: Readonly<Record<string, string>>
  readonly settings: Readonly<Record<string, string>>
}

// Where requests go and who pays for them, and nothing about how Claude Code behaves.
const VARIABLES =
  /^(ANTHROPIC_\w+|CLAUDE_CODE_(USE|SKIP)_\w+|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CODE_API_KEY_HELPER_TTL_MS|AWS_\w+|GOOGLE_\w+|GCLOUD_PROJECT|VERTEX_\w+|CLOUD_ML_REGION|(HTTPS?|NO)_PROXY|NODE_EXTRA_CA_CERTS)$/i
const PROGRAMS = ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh"]

/**
 * The engine runs Claude Code without the person's settings, so that their hooks, rules and plugins stay out of it.
 * That also left out a sign-in kept there, and a Claude Code that works in a terminal was "not logged in" here.
 */
export function read(configDir: string | undefined): SignIn {
  const settings = parse(path.join(configDir ?? path.join(os.homedir(), ".claude"), "settings.json"))
  return { env: pick(settings.env, (name) => VARIABLES.test(name)), settings: pick(settings, (name) => PROGRAMS.includes(name)) }
}

function parse(file: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
    return typeof value === "object" && value !== null ? { ...value } : {}
  } catch {
    return {}
  }
}

function pick(from: unknown, wanted: (name: string) => boolean): Record<string, string> {
  if (typeof from !== "object" || from === null) return {}
  return Object.fromEntries(
    Object.entries(from).flatMap(([name, value]) =>
      wanted(name) && (typeof value === "string" || typeof value === "number") ? [[name, String(value)]] : [],
    ),
  )
}
