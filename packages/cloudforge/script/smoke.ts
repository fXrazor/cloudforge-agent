#!/usr/bin/env bun

// Starts a built cloudforge-agent the way CloudForge will and checks it end to end, without a model:
// the address handshake, password auth, CloudForge's config and rules, and shutdown when stdin closes.
//
//   bun run smoke                                   # dist/cloudforge-agent(.exe)
//   bun run smoke -- C:\path\to\cloudforge-agent.exe

import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { OpenCode } from "@opencode/client"
import { Engine } from "../src/engine"

const dir = path.resolve(import.meta.dirname, "..")
const binary =
  process.argv[2] ?? path.join(dir, "dist", process.platform === "win32" ? "cloudforge-agent.exe" : "cloudforge-agent")
const dataRoot = await mkdtemp(path.join(os.tmpdir(), "cloudforge-agent-smoke-"))
const started = Date.now()
const engine = await Engine.start({ command: [binary], dataRoot, cwd: dataRoot })
const client = OpenCode.make({ baseUrl: engine.url, headers: engine.headers })

const anonymous = await fetch(new URL("/api/info", engine.url))
const entries = await client.config.get()
const config = JSON.stringify(entries)
const agents = await waitForAgents()
await engine.stop()
await rm(dataRoot, { recursive: true, force: true })

const checks = {
  "listens on loopback": new URL(engine.url).hostname === "127.0.0.1",
  "refuses requests without the password": anonymous.status === 401,
  "loads CloudForge's config": config.includes('"share":"disabled"') && config.includes('"update":"disable"'),
  "blocks terraform apply": config.includes("shell:terraform apply*"),
  "loads the isolated CloudForge config folder": entries.some(
    (entry) => entry.type === "directory" && path.relative(path.join(dataRoot, "config", "opencode"), entry.path) === "",
  ),
  "loads the built-in agents": agents.length > 0,
}
console.log(JSON.stringify({ binary, url: engine.url, startMs: Date.now() - started, agents, checks }, null, 2))
if (Object.values(checks).includes(false)) process.exit(1)

// Plugins load asynchronously, so a cold engine can answer with an empty agent list for a moment.
async function waitForAgents() {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    const list = await client.agent.list()
    if (list.data.length > 0) return list.data.map((agent) => agent.id)
    await Bun.sleep(250)
  }
  return []
}
