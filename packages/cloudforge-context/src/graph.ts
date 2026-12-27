export * as Graph from "./graph.js"

import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { Hcl } from "./hcl.js"
import { Skills } from "./skills.js"

// node:fs rather than Bun.file: the MCP server in mcp.ts also runs under Node inside the Code OSS Agent Host,
// where the Claude and Codex harnesses live.

export type Kind =
  | "file"
  | "resource"
  | "data"
  | "module"
  | "variable"
  | "output"
  | "provider"
  | "diagnostic"
  | "area"
  | "skill"
  | "section"

export type EdgeKind = "references" | "depends_on" | "defined_in" | "in_area" | "uses_provider" | "about" | "part_of"

export interface Node {
  readonly id: string
  readonly kind: Kind
  readonly label: string
  readonly type?: string
  readonly file?: string
  readonly line?: number
  readonly endLine?: number
  readonly summary: string
  readonly body?: string
  /** Of a skill, from its front matter. */
  readonly version?: string
}

export interface Edge {
  readonly from: string
  readonly to: string
  readonly kind: EdgeKind
}

export interface Info {
  readonly limited?: boolean
  readonly version: 1
  readonly name: string
  readonly revision?: string
  /** "engine" when CloudForge's engine supplied resources and edges; "scan" when they came from the block scan. */
  readonly source: "engine" | "scan"
  readonly stamp: string
  readonly builtAt: string
  readonly nodes: readonly Node[]
  readonly edges: readonly Edge[]
}

/** The shape CloudForge's `read_architecture_context` MCP tool returns (service/src/mcp_server.rs). */
export interface EngineContext {
  readonly limited?: boolean
  readonly architectureName?: string
  readonly sourceRevision?: string
  readonly graph: {
    readonly nodes: readonly {
      readonly id: string
      readonly kind: "resource" | "data" | "module"
      readonly resourceType?: string | null
      readonly name: string
      readonly label: string
      readonly source?: { readonly file: string; readonly line: number; readonly endLine: number } | null
    }[]
    readonly edges: readonly { readonly from: string; readonly to: string; readonly kind: "reference" | "explicit" }[]
    readonly diagnostics: readonly {
      readonly code: string
      readonly severity: "warning" | "error"
      readonly message: string
      readonly source?: { readonly file: string; readonly line: number } | null
    }[]
  }
}

export interface BuildInput {
  /** Terraform root folder. Local modules under it are indexed too. */
  readonly root: string
  readonly name?: string
  readonly engine?: EngineContext
  /** Folders holding `<skill>/SKILL.md` files. */
  readonly skillDirs?: readonly string[]
  /** Names of skills the person turned off. They stay installed, and no agent finds them. */
  readonly skillsOff?: readonly string[]
}

const ignored = new Set([".git", ".terraform", "node_modules", ".cloudforge"])
const limit = { files: 500, body: 6000 }

export function build(input: BuildInput): Info {
  const files = terraformFiles(input.root)
  const texts = files.map((file) => ({ file, text: readFileSync(path.join(input.root, file), "utf8") }))
  const scanned = texts.flatMap((item) => Hcl.blocks(item.text).map((block) => ({ ...block, file: item.file })))
  const nodes = new Map<string, Node>()
  const edges = new Map<string, Edge>()
  const add = (node: Node) => nodes.set(node.id, node)
  const link = (from: string, to: string, kind: EdgeKind) => {
    if (from !== to && nodes.has(from) && nodes.has(to)) edges.set(`${from}|${to}|${kind}`, { from, to, kind })
  }

  texts.forEach((item) =>
    add({ id: `file:${item.file}`, kind: "file", label: item.file, file: item.file, summary: fileSummary(item.text) }),
  )
  const body = (file: string, line: number, endLine: number) =>
    scanned.find((block) => block.file === file && block.line === line)?.text ??
    texts
      .find((item) => item.file === file)
      ?.text.split(/\r?\n/)
      .slice(line - 1, endLine)
      .join("\n")

  if (input.engine) {
    const ids = new Map<string, string>()
    input.engine.graph.nodes.forEach((node) => {
      const address = scoped(scopeOf(node.source?.file), node.kind === "data" ? `data.${node.label}` : node.label)
      ids.set(node.id, address)
      const text = node.source ? body(node.source.file, node.source.line, node.source.endLine) : undefined
      add({
        id: address,
        kind: node.kind,
        label: address,
        type: node.resourceType ?? undefined,
        file: node.source?.file,
        line: node.source?.line,
        endLine: node.source?.endLine,
        summary: blockSummary(node.kind, node.resourceType ?? undefined, text),
        body: text === undefined ? undefined : clip(Hcl.redact(text)),
      })
    })
    scanned
      .filter((block) => ["variable", "output", "provider"].includes(block.kind))
      .forEach((block) => add(fromBlock(block)))
    input.engine.graph.edges.forEach((edge) => {
      const from = ids.get(edge.from)
      const to = ids.get(edge.to)
      if (from && to) link(from, to, edge.kind === "explicit" ? "depends_on" : "references")
    })
    input.engine.graph.diagnostics.forEach((diagnostic, index) =>
      add({
        id: `diagnostic:${index + 1}`,
        kind: "diagnostic",
        label: `${diagnostic.severity}: ${diagnostic.code}`,
        file: diagnostic.source?.file,
        line: diagnostic.source?.line,
        summary: diagnostic.message,
      }),
    )
  }
  if (!input.engine) {
    scanned
      .filter((block) => block.kind !== "locals" && block.kind !== "terraform")
      .forEach((block) => add(fromBlock(block)))
  }

  const terraform = [...nodes.values()].filter((node) => isBlock(node.kind))
  const known = terraform.reduce<Map<string, Set<string>>>((all, node) => {
    const scope = scopeOf(node.file)
    all.set(scope, (all.get(scope) ?? new Set()).add(unscoped(node.id)))
    return all
  }, new Map())
  terraform.forEach((node) => {
    const scope = scopeOf(node.file)
    if (node.file) link(node.id, `file:${node.file}`, "defined_in")
    // Variables and outputs are not engine graph nodes, so their references always come from the scan.
    const scanEdges = !input.engine || node.kind === "variable" || node.kind === "output" || scope !== ""
    if (scanEdges && node.body)
      Hcl.references(node.body, known.get(scope) ?? new Set()).forEach((to) =>
        link(node.id, scoped(scope, to), "references"),
      )
    if (!scanEdges && node.body)
      [...node.body.matchAll(/\bvar\.([A-Za-z_][\w-]*)/g)].forEach((match) =>
        link(node.id, `var.${match[1]}`, "references"),
      )
    if (node.type) link(node.id, `provider.${node.type.split("_")[0]}`, "uses_provider")
    if (node.kind === "module" && node.body) moduleInputs(node, scope).forEach((to) => link(node.id, to, "references"))
  })
  ;[...nodes.values()]
    .filter((node) => node.kind === "diagnostic" && node.file)
    .forEach((diagnostic) => {
      const owner = terraform.find(
        (node) =>
          node.file === diagnostic.file &&
          node.line !== undefined &&
          node.endLine !== undefined &&
          diagnostic.line !== undefined &&
          node.line <= diagnostic.line &&
          diagnostic.line <= node.endLine,
      )
      link(diagnostic.id, owner?.id ?? `file:${diagnostic.file}`, "about")
    })

  areas(terraform).forEach((area) => {
    add(area.node)
    area.members.forEach((member) => link(member, area.node.id, "in_area"))
  })

  const types = new Set(terraform.flatMap((node) => (node.type ? [node.type] : [])))
  const skills = (input.skillDirs ?? [])
    .flatMap((dir) => Skills.load(dir))
    .filter((skill) => !input.skillsOff?.includes(skill.node.label))
  skills.forEach((skill) => {
    add(skill.node)
    skill.sections.forEach((section) => {
      add(section)
      link(section.id, skill.node.id, "part_of")
      mentioned(`${section.label}\n${section.body ?? ""}`, types, terraform).forEach((to) =>
        link(section.id, to, "about"),
      )
    })
  })

  return {
    version: 1,
    limited: input.engine?.limited,
    name: input.name ?? input.engine?.architectureName ?? path.basename(path.resolve(input.root)),
    revision: input.engine?.sourceRevision,
    source: input.engine ? "engine" : "scan",
    stamp: stamp(input),
    builtAt: new Date().toISOString(),
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  }
}

/**
 * A cheap fingerprint of everything a graph is built from: file names, sizes and modification times, the engine
 * revision, and the skill folders. A graph whose stamp still matches does not need rebuilding.
 */
export function stamp(input: BuildInput) {
  const hash = createHash("sha256")
  hash.update(input.engine?.sourceRevision ?? "scan")
  hash.update(input.engine?.limited ? "limited" : "full")
  hash.update(String(input.engine?.graph.nodes.length ?? 0))
  terraformFiles(input.root).forEach((file) => {
    const info = statSync(path.join(input.root, file))
    hash.update(`${file}:${info.size}:${info.mtimeMs}`)
  })
  hash.update((input.skillsOff ?? []).join())
  ;(input.skillDirs ?? []).forEach((dir) =>
    Skills.files(dir).forEach((file) => {
      const info = statSync(file)
      hash.update(`${file}:${info.size}:${info.mtimeMs}`)
    }),
  )
  return hash.digest("hex").slice(0, 16)
}

export function isBlock(kind: Kind) {
  return ["resource", "data", "module", "variable", "output", "provider"].includes(kind)
}

function terraformFiles(root: string) {
  const walk = (dir: string): string[] =>
    readdirSync(path.join(root, dir), { withFileTypes: true })
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .flatMap((entry) => {
        const relative = dir ? `${dir}/${entry.name}` : entry.name
        if (entry.isDirectory()) return ignored.has(entry.name) ? [] : walk(relative)
        return entry.isFile() && entry.name.endsWith(".tf") ? [relative] : []
      })
  return walk("").slice(0, limit.files)
}

/**
 * Blocks in a local module folder are scoped by that folder (`modules/net::var.location`), because a module's
 * `var.location` is a different variable from the root's.
 */
function scopeOf(file: string | undefined) {
  if (!file) return ""
  const dir = path.posix.dirname(file)
  return dir === "." ? "" : dir
}

function scoped(scope: string, address: string) {
  return scope ? `${scope}::${address}` : address
}

function unscoped(id: string) {
  return id.includes("::") ? id.slice(id.indexOf("::") + 2) : id
}

/** A local module's arguments are the variables of the folder it points at. */
function moduleInputs(node: Node, scope: string) {
  const source = /^\s*source\s*=\s*"(\.{1,2}\/[^"]+)"/m.exec(node.body ?? "")?.[1]
  if (!source) return []
  const target = path.posix.normalize(path.posix.join(scope || ".", source)).replace(/\/$/, "")
  return [...(node.body ?? "").matchAll(/^\s{2}([a-z_][a-z0-9_]*)\s*=/gm)]
    .map((match) => match[1])
    .filter((name) => name !== "source" && name !== "version" && name !== "providers" && name !== "depends_on")
    .map((name) => `${target}::var.${name}`)
}

function fromBlock(block: Hcl.Block & { readonly file: string }): Node {
  const id = scoped(scopeOf(block.file), block.address)
  return {
    id,
    kind: block.kind as Kind,
    label: id,
    type: block.type,
    file: block.file,
    line: block.line,
    endLine: block.endLine,
    summary: blockSummary(block.kind, block.type, block.text),
    body: clip(Hcl.redact(block.text)),
  }
}

function blockSummary(kind: string, type: string | undefined, text: string | undefined) {
  const description = text ? /^\s*description\s*=\s*"([^"]*)"/m.exec(text)?.[1] : undefined
  const keys = text
    ? [...new Set([...text.matchAll(/^\s{2}([a-z_][a-z0-9_]*)\s*(=|\{)/gm)].map((match) => match[1]))].slice(0, 12)
    : []
  return [description ?? (type ? `${kind} ${type}` : kind), keys.length ? `keys: ${keys.join(", ")}` : ""]
    .filter(Boolean)
    .join(". ")
}

function fileSummary(text: string) {
  const counts = Hcl.blocks(text).reduce<Record<string, number>>((all, block) => {
    all[block.kind] = (all[block.kind] ?? 0) + 1
    return all
  }, {})
  return Object.entries(counts)
    .map(([kind, count]) => `${count} ${kind}`)
    .join(", ")
}

function clip(text: string) {
  return text.length > limit.body ? `${text.slice(0, limit.body)}\n# ... clipped, read the file for the rest` : text
}

const categories: readonly (readonly [string, RegExp])[] = [
  ["Identity and security", /key_vault|kms|iam|role|policy|identity|secret|certificate|security_center|defender|waf/],
  [
    "Networking",
    /network|subnet|vpc|vnet|security_group|route|gateway|nat|lb\b|load_balancer|dns|firewall|peering|public_ip|private_endpoint|interface|cdn|front_door/,
  ],
  [
    "Compute and containers",
    /virtual_machine|vm\b|instance|kubernetes|aks|eks|gke|container|function|app_service|web_app|lambda|scale_set|autoscaling|batch|compute_/,
  ],
  [
    "Data and storage",
    /storage|bucket|s3|sql|database|db_|cosmos|redis|dynamodb|rds|disk|blob|bigquery|spanner|queue|topic|eventhub|servicebus/,
  ],
  ["Monitoring", /log|monitor|insights|cloudwatch|alarm|diagnostic|alert|metric/],
  ["Foundation", /resource_group|project|account|subscription|management_group|organization|folder/],
]

/** Groups resources into named areas by what they are, so an agent can ask for "the networking" by name. */
function areas(nodes: readonly Node[]) {
  const groups = nodes
    .filter((node) => node.kind === "resource" || node.kind === "data" || node.kind === "module")
    .reduce<Map<string, string[]>>((all, node) => {
      const name =
        node.kind === "module"
          ? "Modules"
          : (categories.find((entry) => entry[1].test(node.type ?? ""))?.[0] ?? "Other")
      all.set(name, [...(all.get(name) ?? []), node.id])
      return all
    }, new Map())
  return [...groups].map(([name, members]) => ({
    members,
    node: {
      id: `area:${name.toLowerCase().replace(/[^a-z]+/g, "-")}`,
      kind: "area",
      label: name,
      summary: `${members.length} blocks: ${members.slice(0, 6).join(", ")}${members.length > 6 ? ", ..." : ""}`,
    } satisfies Node,
  }))
}

function mentioned(text: string, types: ReadonlySet<string>, nodes: readonly Node[]) {
  const hits = [...types].filter((type) => text.includes(type))
  return nodes
    .filter((node) => node.type !== undefined && hits.includes(node.type))
    .slice(0, 20)
    .map((node) => node.id)
}
