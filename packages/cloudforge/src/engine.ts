export * as Engine from "./engine.js"

import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import path from "node:path"
import { createInterface } from "node:readline"

// This module runs inside CloudForge's VS Code extension host, which is Node, not Bun, so it uses node: APIs only.

/** Shell commands the engine refuses outright, whatever an agent, a project config or a saved approval says. */
export const blockedShell = [
  "terraform apply*",
  "terraform destroy*",
  "terraform import*",
  "terraform state rm*",
  "terraform state mv*",
  "terraform state push*",
  "terraform force-unlock*",
  "tofu apply*",
  "tofu destroy*",
  "tofu import*",
  "tofu state rm*",
  "tofu state mv*",
  "tofu state push*",
  "tofu force-unlock*",
  "terragrunt apply*",
  "terragrunt destroy*",
  "terragrunt run-all apply*",
  "terragrunt run-all destroy*",
  "* -auto-approve*",
]

/**
 * Tools the agents never see. Without `execute` (Code Mode) the engine offers every tool by its own name. With it,
 * CloudForge's tools can only be reached by writing a script, which smaller models get wrong, and AI Studio cannot show
 * what an agent does or proposes. The others manage OpenCode itself: its sessions, machines, automations and artifacts.
 */
const hiddenTools = ["execute", "opencode_*", "machine_*", "automation_*", "cd"]

/**
 * The engine config CloudForge always applies. It turns off OpenCode's cloud features (sharing, updates, pairing and
 * remote access, the OpenCode-hosted free models and web search) and blocks Terraform commands that change real
 * infrastructure. Deploying stays in CloudForge's Deployment Center, behind its own confirmation.
 */
export function config(extras: Extras = {}) {
  return {
    update: "disable" as const,
    share: "disabled" as const,
    automations: false,
    // Parts of OpenCode that a "dev" build turns on by itself and CloudForge does not offer. home_memory is a folder
    // every agent may write in, 420 tokens in every message, and once a day a run nobody asked for that sends the
    // conversations of all projects to a model.
    experimental: { home_memory: false, console_watches: false, machines: false, sqlite_fts: false },
    policies: [
      ...(extras.noTools ? [{ action: "tool.use" as const, resource: "*", effect: "deny" as const }] : []),
      ...blockedShell.map((command) => ({
        action: "tool.use" as const,
        resource: `shell:${command}`,
        effect: "deny" as const,
      })),
      { action: "experimental.server.pair" as const, resource: "*", effect: "deny" as const },
      { action: "provider.use" as const, resource: "opencode", effect: "deny" as const },
      { action: "websearch.use" as const, resource: "opencode", effect: "deny" as const },
    ],
    permissions: [
      ...hiddenTools.map((action) => ({ action, resource: "*", effect: "deny" })),
      { action: "read", resource: "*.tfstate", effect: "deny" },
      { action: "read", resource: "*.tfstate.*", effect: "deny" },
      { action: "read", resource: "*.tfstate.backup", effect: "deny" },
      // The policy above refuses every call. This keeps the tools out of the request too, so no model tries them.
      ...(extras.noTools ? [{ action: "*", resource: "*", effect: "deny" }] : []),
    ],
    ...(extras.plugin ? { plugins: [{ package: extras.plugin.dir, options: extras.plugin.options ?? {} }] } : {}),
    ...(extras.mcp
      ? {
          mcp: {
            servers: Object.fromEntries(
              Object.entries(extras.mcp).map(([name, server]) => [name, { type: "local" as const, ...server }]),
            ),
          },
        }
      : {}),
    ...(extras.providers ? { providers: extras.providers } : {}),
  }
}

/** What CloudForge adds to the engine's config for one launch. */
export interface Extras {
  readonly noTools?: boolean
  readonly plugin?: PluginInput
  /**
   * Local MCP servers, such as CloudForge's own service with a scoped grant
   * (`{ cloudforge: { command: [service, "--mcp", "--grant", id] } }`), which gives agents `cloudforge_build`.
   */
  readonly mcp?: Readonly<
    Record<string, { readonly command: readonly string[]; readonly environment?: Record<string, string> }>
  >
  /** Model providers the user set up in CloudForge, in OpenCode's `providers` config shape. */
  readonly providers?: Readonly<Record<string, unknown>>
}

/** CloudForge's own plugin (packages/cloudforge-plugin): context graph tools, grounded agents, Terraform edit guard. */
export interface PluginInput {
  /** Absolute path of the plugin folder. OpenCode loads an absolute path as a local plugin. */
  readonly dir: string
  /** Passed to the plugin as `ctx.options`, such as `{ engineFile, skillDirs, cache }`. */
  readonly options?: Record<string, unknown>
}

export interface EnvironmentInput {
  /** CloudForge's folder for engine data, such as `%LOCALAPPDATA%\CloudForge\agent`. */
  readonly dataRoot: string
  /** The per-launch server password; the engine removes it from what its own tools inherit. */
  readonly password: string
  /** The environment the engine starts from, normally the extension host's. */
  readonly base?: NodeJS.ProcessEnv
  readonly extras?: Extras
}

/**
 * The environment for one engine process. Every OpenCode folder (data, cache, config, state) moves under
 * `dataRoot`, so CloudForge never reads or changes a separate OpenCode install on the same machine.
 */
export function environment(input: EnvironmentInput): NodeJS.ProcessEnv {
  return {
    ...input.base,
    XDG_DATA_HOME: path.join(input.dataRoot, "data"),
    XDG_CACHE_HOME: path.join(input.dataRoot, "cache"),
    XDG_CONFIG_HOME: path.join(input.dataRoot, "config"),
    XDG_STATE_HOME: path.join(input.dataRoot, "state"),
    OPENCODE_CLIENT: "cloudforge",
    OPENCODE_PASSWORD: input.password,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config(input.extras)),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_FREE_MODELS: "1",
    // A user's own Claude Code setup must not change what the CloudForge agent may do.
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    // A user's own ~/.agents/skills setup must not bloat or change CloudForge AI Studio prompts.
    OPENCODE_DISABLE_AGENTS_SKILLS: "1",
    // Project opencode.json files could loosen CloudForge's rules, so only CloudForge's config applies.
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
  }
}

export interface StartInput {
  /** The engine command, such as `["C:\\...\\cloudforge-agent.exe"]`, followed by any arguments before `serve`. */
  readonly command: readonly [string, ...string[]]
  readonly dataRoot: string
  /** The folder the engine starts in. */
  readonly cwd?: string
  readonly base?: NodeJS.ProcessEnv
  /** How long to wait for the engine to report its address. */
  readonly timeoutMs?: number
  /** How long a stopping engine may take before it is ended. */
  readonly stopTimeoutMs?: number
  readonly extras?: Extras
}

export interface Running {
  readonly url: string
  /** HTTP headers that authorize a client, for example `OpenCode.make({ baseUrl: url, headers })`. */
  readonly headers: Readonly<Record<string, string>>
  readonly pid: number | undefined
  /** Closes the engine's stdin, which stops it, and resolves when it has exited. */
  readonly stop: () => Promise<void>
}

/**
 * Starts the engine with `serve --stdio`. It listens on a free loopback port with a fresh password, prints
 * `{"url": ...}` on its first line, and runs until its stdin closes, so it cannot outlive CloudForge. Port 0 matters:
 * without it the engine takes OpenCode's default 4096 and cannot start beside a separate OpenCode install.
 */
export async function start(input: StartInput): Promise<Running> {
  const password = randomBytes(32).toString("base64url")
  const child = spawn(input.command[0], [...input.command.slice(1), "serve", "--stdio", "--port", "0"], {
    cwd: input.cwd,
    env: environment({ dataRoot: input.dataRoot, password, base: input.base ?? process.env, extras: input.extras }),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
  // "close" also fires when the spawn itself fails (a missing binary emits "error", then "close"), unlike "exit".
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()))
  const failed = new Promise<never>((_, reject) => child.once("error", reject))
  const stderr: string[] = []
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString()))
  const stop = async () => {
    child.stdin.end()
    // A hung engine must not hold up CloudForge closing or starting a new one.
    const timer = setTimeout(() => child.kill("SIGKILL"), input.stopTimeoutMs ?? 5_000)
    await exited
    clearTimeout(timer)
  }
  const url = await Promise.race([firstUrl(child.stdout, exited, input.timeoutMs ?? 60_000), failed]).catch(
    async (cause: Error) => {
      child.kill()
      await exited
      throw new Error(`${cause.message}\n${stderr.join("").slice(-2000)}`.trim())
    },
  )
  return {
    url,
    headers: { authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}` },
    pid: child.pid,
    stop,
  }
}

function firstUrl(stdout: NodeJS.ReadableStream, exited: Promise<void>, timeoutMs: number) {
  return new Promise<string>((resolve, reject) => {
    const lines = createInterface({ input: stdout })
    const timer = setTimeout(
      () => reject(new Error(`engine did not report its address within ${timeoutMs} ms`)),
      timeoutMs,
    )
    // The reader stays attached after the address arrives, so later output keeps draining and never fills the pipe.
    const settle = () => clearTimeout(timer)
    void exited.then(() => {
      settle()
      reject(new Error("engine exited before reporting its address"))
    })
    lines.on("line", (line) => {
      const url = parseUrl(line)
      if (url === undefined) return
      settle()
      resolve(url)
    })
  })
}

/** Reads the `{"url": ...}` line `serve --stdio` prints; other output, such as logs, is skipped. */
export function parseUrl(line: string) {
  if (!line.startsWith("{")) return undefined
  const value = json(line)
  if (typeof value !== "object" || value === null || !("url" in value) || typeof value.url !== "string")
    return undefined
  return value.url
}

function json(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}
