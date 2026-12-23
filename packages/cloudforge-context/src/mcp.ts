#!/usr/bin/env node
export * as Mcp from "./mcp.js"

import { createInterface } from "node:readline"
import { existsSync } from "node:fs"
import path from "node:path"
import { Context } from "./context.js"
import { Tools } from "./tools.js"

/**
 * A stdio MCP server over the context graph, for harnesses that are not OpenCode (the Claude Agent SDK and Codex in
 * the Code OSS Agent Host). Newline-delimited JSON-RPC 2.0, tools only. It reads the graph and, with --comments, also
 * writes canvas comments; it never changes Terraform.
 *
 *   cloudforge-context --root <terraform folder> [--engine <context.json>] [--skills <dir>]... [--cache <graph.json>]
 *                      [--comments <comments.json>] [--author <name>]
 */
export function serve(
  context: Context.Instance,
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
  author = "agent",
  authorized: () => boolean = () => true,
) {
  const seen = new Set<string>()
  const send = (message: object) => output.write(`${JSON.stringify(message)}\n`)
  const lines = createInterface({ input })
  lines.on("line", (text) => {
    const message = parse(text)
    if (!message) return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
    if (message.id === undefined) return
    if (!authorized())
      return send({ jsonrpc: "2.0", id: message.id, error: { code: -32001, message: "Architecture access expired" } })
    const reply = (result: object) => send({ jsonrpc: "2.0", id: message.id, result })
    if (message.method === "initialize")
      return reply({
        protocolVersion:
          typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "cloudforge-context", version: "0.1.0" },
        instructions:
          "Call cloudforge_brief first, then pull only what the task needs. For work with more than one step, start with cloudforge_superpower.",
      })
    if (message.method === "ping") return reply({})
    if (message.method === "tools/list") return reply({ tools: Tools.definitions })
    if (message.method === "tools/call") {
      const text = attempt(() =>
        Tools.call(
          context,
          String(message.params?.name),
          (message.params?.arguments ?? {}) as Tools.Args,
          seen,
          author,
        ),
      )
      if (text instanceof Error)
        return reply({ content: [{ type: "text", text: `That did not work: ${text.message}` }], isError: true })
      if (text === undefined)
        return send({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "Unknown tool" } })
      return reply({ content: [{ type: "text", text }], isError: false })
    }
    send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } })
  })
  return lines
}

export function options(argv: readonly string[]): Context.Options {
  const value = (flag: string) =>
    argv.flatMap((arg, index) => (arg === flag && argv[index + 1] ? [argv[index + 1]] : []))
  const root = path.resolve(value("--root")[0] ?? process.cwd())
  return {
    root,
    engineFile: value("--engine")[0],
    skillDirs: value("--skills"),
    cache: value("--cache")[0],
    commentsFile: value("--comments")[0],
    name: value("--name")[0],
  }
}

function parse(text: string) {
  const value = json(text)
  if (typeof value !== "object" || value === null) return undefined
  return value as {
    id?: string | number | null
    method?: string
    params?: Record<string, unknown> & { arguments?: unknown }
  }
}

// Arguments of the wrong type must answer with an error, not end the server and with it the whole conversation.
function attempt(work: () => string | undefined) {
  try {
    return work()
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

// A malformed line must answer with a parse error, not end the server.
function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const author = argv[argv.indexOf("--author") + 1]
  const lease = argv.indexOf("--lease")
  const file = argv[lease + 1]
  const expiry = Number(argv[lease + 2])
  const authorized = () => lease < 0 || (!!file && Date.now() < expiry && existsSync(file))
  if (!authorized()) throw new Error("Architecture access expired")
  serve(
    Context.open(options(argv)),
    process.stdin,
    process.stdout,
    argv.includes("--author") ? author : undefined,
    authorized,
  )
}
