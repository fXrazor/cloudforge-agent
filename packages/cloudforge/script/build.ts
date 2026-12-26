#!/usr/bin/env bun

// Builds the CloudForge agent engine: OpenCode's headless CLI (no web UI) compiled into one executable,
// copied to dist/ as cloudforge-agent(.exe) with a manifest that CloudForge's installer build checks.
//
//   bun run build                         # windows-x64, the target CloudForge ships
//   OPENCODE_TARGET=linux-x64 bun run build

import { $ } from "bun"
import { createHash } from "node:crypto"
import { copyFile, mkdir, rm } from "node:fs/promises"
import path from "node:path"

const dir = path.resolve(import.meta.dirname, "..")
const cli = path.resolve(dir, "../cli")
const dist = path.join(dir, "dist")
const target = process.env.OPENCODE_TARGET ?? "windows-x64"
const windows = target.startsWith("windows")
const staging = path.join(dist, "cli")
const version: string = (await Bun.file(path.join(cli, "package.json")).json()).version

await rm(dist, { recursive: true, force: true })
await mkdir(dist, { recursive: true })
await $`bun run script/build.ts --skip-web-ui --outdir=${staging}`
  .cwd(cli)
  // CloudForge Agents opens chats only with an engine that reports a release version. The channel keeps its conversations.
  .env({ OPENCODE_VERSION: version, OPENCODE_CHANNEL: "dev", ...process.env, OPENCODE_TARGET: target })

const built = path.join(staging, `cli-${target}`, "bin", windows ? "opencode.exe" : "opencode")
const output = path.join(dist, windows ? "cloudforge-agent.exe" : "cloudforge-agent")
await copyFile(built, output)
await rm(staging, { recursive: true, force: true })

const bytes = await Bun.file(output).bytes()
const manifest = {
  name: "cloudforge-agent",
  target,
  opencodeVersion: version,
  commit: (await $`git rev-parse HEAD`.cwd(dir).text()).trim(),
  bytes: bytes.length,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  builtAt: new Date().toISOString(),
}
await Bun.write(path.join(dist, "cloudforge-agent.json"), JSON.stringify(manifest, null, 2) + "\n")
console.log(JSON.stringify(manifest, null, 2))
