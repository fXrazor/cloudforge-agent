export * as Hcl from "./hcl.js"

/** A top-level Terraform block found by a syntactic scan. Lines are 1-based and inclusive. */
export interface Block {
  readonly kind: "resource" | "data" | "module" | "variable" | "output" | "provider" | "locals" | "terraform"
  readonly type?: string
  readonly name: string
  readonly address: string
  readonly line: number
  readonly endLine: number
  readonly text: string
}

const header =
  /^(resource|data)\s+"([^"]+)"\s+"([^"]+)"\s*\{|^(module|variable|output|provider)\s+"([^"]+)"\s*\{|^(locals|terraform)\s*\{/

/**
 * Finds top-level blocks and their line ranges. This is not a parser: CloudForge's engine owns the real graph.
 * The scan only slices block text for search and fills in blocks the engine graph does not list (variables,
 * outputs, providers), so a malformed file yields fewer blocks rather than wrong ones.
 */
export function blocks(text: string) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/)
  return lines.flatMap((line, index) => {
    const match = header.exec(line)
    if (!match) return []
    const end = closing(lines, index)
    if (end === undefined) return []
    const kind = (match[1] ?? match[4] ?? match[6]) as Block["kind"]
    const type = match[2]
    const name = match[3] ?? match[5] ?? kind
    return [
      {
        kind,
        type,
        name,
        address: address(kind, type, name),
        line: index + 1,
        endLine: end + 1,
        text: lines.slice(index, end + 1).join("\n"),
      } satisfies Block,
    ]
  })
}

export function address(kind: Block["kind"], type: string | undefined, name: string) {
  if (kind === "resource") return `${type}.${name}`
  if (kind === "data") return `data.${type}.${name}`
  if (kind === "variable") return `var.${name}`
  if (kind === "module") return `module.${name}`
  if (kind === "output") return `output.${name}`
  if (kind === "provider") return `provider.${name}`
  return `${kind}`
}

/** Addresses another block's text refers to, limited to addresses that exist. */
export function references(text: string, known: ReadonlySet<string>) {
  const found = new Set<string>()
  for (const match of text.matchAll(/\b(data\.)?([a-z][a-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_-]*)/g)) {
    const candidate = `${match[1] ?? ""}${match[2]}.${match[3]}`
    if (known.has(candidate)) found.add(candidate)
  }
  return [...found]
}

const secret =
  /^(\s*[A-Za-z0-9_]*(password|secret|token|api_key|access_key|private_key|connection_string|sas)[A-Za-z0-9_]*\s*=\s*)/i
const holder = /^\s*(resource|data)\s+"[^"]*(secret|password|credential)[^"]*"|^\s*sensitive\s*=\s*true/im
const held = /^(\s*(value|default|content)\s*=\s*)/i

/**
 * Masks literal values of secret-looking attributes before text reaches an index or a model. Blocks that hold a
 * secret as a whole (a `*_secret` resource, a `sensitive = true` variable) also have `value`, `default` and
 * `content` masked. Heredoc values are dropped up to their closing tag.
 */
export function redact(text: string) {
  const whole = holder.test(text)
  const state = { until: undefined as string | undefined }
  return text
    .split("\n")
    .flatMap((line) => {
      if (state.until !== undefined) {
        if (line.trim() === state.until) state.until = undefined
        return []
      }
      const prefix = secret.exec(line)?.[1] ?? (whole ? held.exec(line)?.[1] : undefined)
      if (prefix === undefined) return [line]
      const rest = line.slice(prefix.length)
      const heredoc = /^<<-?([A-Za-z_]\w*)\s*$/.exec(rest)
      if (heredoc) state.until = heredoc[1]
      if (heredoc || rest.startsWith('"')) return [`${prefix}"<redacted>"`]
      return [line]
    })
    .join("\n")
}

function closing(lines: readonly string[], start: number) {
  const state = { depth: 0, opened: false, block: false, heredoc: undefined as string | undefined }
  for (const index of lines.keys()) {
    if (index < start) continue
    const line = lines[index]
    if (state.heredoc !== undefined) {
      if (line.trim() === state.heredoc) state.heredoc = undefined
      continue
    }
    const scan = { quoted: false, escaped: false }
    for (const position of line.split("").keys()) {
      const char = line[position]
      const next = line[position + 1]
      if (state.block) {
        if (char === "*" && next === "/") state.block = false
        continue
      }
      if (scan.quoted) {
        if (scan.escaped) scan.escaped = false
        else if (char === "\\") scan.escaped = true
        else if (char === '"') scan.quoted = false
        continue
      }
      if (char === "#" || (char === "/" && next === "/")) break
      if (char === "/" && next === "*") {
        state.block = true
        continue
      }
      if (char === '"') {
        scan.quoted = true
        continue
      }
      if (char === "<" && next === "<") {
        const tag = /^<<-?([A-Za-z_]\w*)\s*$/.exec(line.slice(position))
        if (tag) {
          state.heredoc = tag[1]
          break
        }
      }
      if (char === "{") {
        state.depth++
        state.opened = true
      }
      if (char === "}") {
        state.depth--
        if (state.opened && state.depth === 0) return index
      }
    }
  }
  return undefined
}
