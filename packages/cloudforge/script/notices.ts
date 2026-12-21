#!/usr/bin/env bun

// Writes dist/THIRD-PARTY-NOTICES.txt for what CloudForge ships from this repository: the engine executable (OpenCode's
// CLI and everything it depends on at run time) and the Studio, plugin and context bundles. It walks the runtime
// dependency graph from those packages, so the list follows the lockfile without being kept by hand.
//
//   bun run script/notices.ts

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import path from "node:path"

const dir = path.resolve(import.meta.dirname, "..")
const repo = path.resolve(dir, "../..")
const roots = ["../cli", ".", "../cloudforge-plugin", "../cloudforge-context"].map((root) => path.resolve(dir, root))

const found = new Map<string, { name: string; version: string; license: string; text: string }>()
const visited = new Set<string>()

roots.forEach((root) => walk(root, true))

const external = [...found.values()].toSorted(
  (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
)
const header = [
  "CloudForge AI Studio engine: third-party notices",
  "",
  "cloudforge-agent is built from OpenCode (https://github.com/anomalyco/opencode), MIT License:",
  "",
  readFileSync(path.join(repo, "LICENSE"), "utf8").trim(),
  "",
  `It includes the following ${external.length} packages.`,
  "",
]
const body = external.flatMap((item) => [
  "=".repeat(78),
  `${item.name} ${item.version} (${item.license})`,
  "=".repeat(78),
  item.text.trim() || `Licensed under ${item.license}. The package ships no licence file.`,
  "",
])
await Bun.write(path.join(dir, "dist", "THIRD-PARTY-NOTICES.txt"), [...header, ...body].join("\n"))
console.log(`Wrote notices for ${external.length} packages.`)

/**
 * Visits a package and its runtime dependencies. Workspace packages are walked but not listed: they are this repo.
 * Installed peer dependencies count too: the compiled executable bundles them (for example the Claude Agent SDK).
 */
function walk(packageDir: string, workspace: boolean) {
  const real = realpathSync(packageDir)
  if (visited.has(real)) return
  visited.add(real)
  const manifest = JSON.parse(readFileSync(path.join(real, "package.json"), "utf8"))
  if (!workspace) {
    found.set(`${manifest.name}@${manifest.version}`, {
      name: manifest.name,
      version: manifest.version,
      license: typeof manifest.license === "string" ? manifest.license : (manifest.license?.type ?? "see package"),
      text: licenseText(real),
    })
  }
  Object.entries({ ...manifest.peerDependencies, ...manifest.dependencies, ...manifest.optionalDependencies }).forEach(
    ([name, spec]) => {
      const location = resolve(real, name)
      if (!location) return
      walk(
        location,
        String(spec).startsWith("workspace:") || realpathSync(location).startsWith(path.join(repo, "packages")),
      )
    },
  )
}

/** Node's lookup: `node_modules/<name>` in this folder or any parent, plus siblings in Bun's isolated store. */
function resolve(from: string, name: string) {
  const parents = from
    .split(path.sep)
    .map((_, index, parts) => parts.slice(0, parts.length - index).join(path.sep) || path.sep)
  return parents
    .flatMap((parent) => [
      path.join(parent, "node_modules", name),
      ...(path.basename(parent) === "node_modules" ? [path.join(parent, name)] : []),
    ])
    .find((candidate) => existsSync(path.join(candidate, "package.json")))
}

function licenseText(packageDir: string) {
  const file = readdirSync(packageDir).find((entry) => /^(licen[cs]e|copying|notice)(\.(md|txt))?$/i.test(entry))
  return file ? readFileSync(path.join(packageDir, file), "utf8") : ""
}
