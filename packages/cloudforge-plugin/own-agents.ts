import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

/** An agent the person added as a Markdown file, in the format of OpenCode's agent files. */
export interface OwnAgent {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly instructions: string
  /** Tools the file switches off. A file can take rights away, never give any. */
  readonly denied: readonly string[]
}

const maxFiles = 64
const maxBytes = 64 * 1024
/** OpenCode's older names for the same tools. */
const renamed: Readonly<Record<string, string>> = { bash: "shell", write: "edit", patch: "edit", task: "subagent" }

const record = (value: unknown) =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Tools set to `false` under `tools`, or to `deny` under `permission` or `permissions`. */
function denied(head: Record<string, unknown>) {
  const off = (Object.entries(record(head.tools)) as [string, unknown][]).filter(([, value]) => value === false)
  const refused = Object.entries(record(head.permission ?? head.permissions)).filter(([, value]) => value === "deny")
  const rules = (Array.isArray(head.permissions) ? head.permissions : [])
    .map(record)
    .filter((rule) => rule.effect === "deny" && (rule.resource ?? "*") === "*" && typeof rule.action === "string")
    .map((rule) => String(rule.action))
  return [...new Set([...off.map(([name]) => name), ...refused.map(([name]) => name), ...rules])].map(
    (name) => renamed[name] ?? name,
  )
}

export function parse(file: string, text: string): OwnAgent | undefined {
  const [, front = "", body = ""] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text) ?? [
    ,
    "",
    text,
  ]
  const instructions = body.trim()
  const id = path
    .basename(file, ".md")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  if (!id || !instructions) return undefined
  let head: Record<string, unknown> = {}
  try {
    head = record(Bun.YAML.parse(front))
  } catch {
    return undefined
  }
  if (head.disable === true || head.disabled === true) return undefined
  const words = (value: unknown, most: number) =>
    typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : ""
  return {
    id,
    name: words(head.name, 40) || id.replace(/-/g, " ").replace(/^./, (letter) => letter.toUpperCase()),
    description: words(head.description, 400) || "An agent you added.",
    instructions,
    denied: denied(head),
  }
}

/** The agents in the folders, first one wins. A file that cannot be read is left out, so it never stops the others. */
export function load(folders: readonly string[]): OwnAgent[] {
  const found = new Map<string, OwnAgent>()
  for (const folder of folders) {
    let files: string[] = []
    try {
      files = readdirSync(folder)
        .filter((file) => file.toLowerCase().endsWith(".md") && !/^(readme|_)/i.test(file))
        .toSorted()
    } catch {
      continue
    }
    for (const file of files.slice(0, maxFiles)) {
      try {
        const full = path.join(folder, file)
        if (statSync(full).size > maxBytes) continue
        const agent = parse(file, readFileSync(full, "utf8"))
        if (agent && !found.has(agent.id)) found.set(agent.id, agent)
      } catch {
        // The others still load.
      }
    }
  }
  return [...found.values()]
}
