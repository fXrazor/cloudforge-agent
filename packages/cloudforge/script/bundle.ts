// Bundles what CloudForge ships next to the engine binary, into dist/:
//   studio/cloudforge-agent-studio.cjs  Engine + Studio for the VS Code extension host (Node, CommonJS)
//   plugin/index.js + plugin/skills/   CloudForge's OpenCode plugin, loaded by the engine as a local plugin
//   context/cloudforge-context-mcp.mjs the context graph MCP server for the Claude and Codex harnesses (Node)
//   THIRD-PARTY-NOTICES.txt            licences for the engine and the bundles (script/notices.ts)
//
//   bun run bundle
import { $ } from "bun"
import { cp, rm } from "node:fs/promises"
import path from "node:path"

const dir = path.resolve(import.meta.dir, "..")
const dist = path.join(dir, "dist")
const plugin = path.resolve(dir, "../cloudforge-plugin")
const context = path.resolve(dir, "../cloudforge-context")

await rm(path.join(dist, "studio"), { recursive: true, force: true })
await rm(path.join(dist, "plugin"), { recursive: true, force: true })
await rm(path.join(dist, "context"), { recursive: true, force: true })

const builds = [
  {
    entry: path.join(dir, "src/bundle.ts"),
    outdir: path.join(dist, "studio"),
    naming: "cloudforge-agent-studio.cjs",
    target: "node",
    format: "cjs",
  },
  {
    entry: path.join(plugin, "index.ts"),
    outdir: path.join(dist, "plugin"),
    naming: "index.js",
    target: "bun",
    format: "esm",
  },
  {
    entry: path.join(context, "src/mcp.ts"),
    outdir: path.join(dist, "context"),
    naming: "cloudforge-context-mcp.mjs",
    target: "node",
    format: "esm",
  },
] as const

for (const build of builds) {
  const result = await Bun.build({
    entrypoints: [build.entry],
    outdir: build.outdir,
    naming: build.naming,
    target: build.target,
    format: build.format,
  })
  if (!result.success) throw new AggregateError(result.logs, `Bundling ${build.entry} failed`)
}
await cp(path.join(plugin, "skills"), path.join(dist, "plugin", "skills"), { recursive: true })
await $`bun run script/notices.ts`.cwd(dir)
console.log(JSON.stringify({ dist, outputs: builds.map((build) => path.join(build.outdir, build.naming)) }, null, 2))
