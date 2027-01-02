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

const REFUSED = /ECONNREFUSED|connection refused/i
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i

/**
 * Claude Code says "a firewall or proxy may be blocking it" for every refused connection. With a gateway on this computer
 * the reason is nearly always that the gateway is not running, and nobody can tell that from those words.
 */
export function gatewayDown(
  message: string,
  baseURL: string | undefined,
  /** The address comes from Claude Code's own settings, so that is where a person can change it. */
  fromSettings: boolean,
): string | undefined {
  if (!baseURL || !REFUSED.test(message) || !URL.canParse(baseURL)) return
  const url = new URL(baseURL)
  if (!LOOPBACK.test(url.hostname)) return
  // Only the address: the rest of the URL may hold a key.
  const where = fromSettings ? " That address is ANTHROPIC_BASE_URL in Claude Code's settings.json." : ""
  return `Claude Code is set to reach its models through a gateway on this computer (${url.host}), and nothing answers there. Start the gateway and try again, or choose a model that is not from Claude.${where}`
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
