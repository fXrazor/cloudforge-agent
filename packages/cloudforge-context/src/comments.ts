export * as Comments from "./comments.js"

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * Comments that agents and people pin to blocks on the CloudForge Studio canvas. They live in one JSON file per
 * architecture that the agent engine, the context MCP server (Claude, Codex) and the CloudForge extension all read and
 * write, so a comment made by any of them shows on the canvas and in AI Studio. Comments are notes about the design:
 * they never change Terraform and never enter the architecture's undo history.
 */
export const severities = ["info", "suggestion", "warning", "risk"] as const
export type Severity = (typeof severities)[number]

export interface Reply {
  readonly author: string
  readonly text: string
  readonly createdAt: string
}

export interface Comment {
  readonly id: string
  /** Block address, such as `azurerm_subnet.app`. Always a node that exists in the graph when the comment is made. */
  readonly target: string
  readonly file?: string
  readonly line?: number
  readonly text: string
  readonly severity: Severity
  /** `user` for a person in Studio; otherwise the agent or harness that wrote it. */
  readonly author: string
  readonly createdAt: string
  readonly resolved: boolean
  readonly replies: readonly Reply[]
  /** Canvas edits an agent proposes (see abilities.ts). Studio lists them with an Apply button; nothing changes before that. */
  readonly edits?: readonly unknown[]
}

export interface File {
  readonly version: 1
  readonly comments: readonly Comment[]
}

/** Open comments beyond this are refused, so a looping agent cannot bury the canvas. */
export const limit = 200
const maxText = 2000

export function read(file: string): File {
  if (!existsSync(file)) return { version: 1, comments: [] }
  const value = parse(readFileSync(file, "utf8"))
  if (!value || !Array.isArray(value.comments)) return { version: 1, comments: [] }
  return { version: 1, comments: value.comments.filter(valid) }
}

/** Writes through a temporary file and a rename, so a reader never sees half a file. */
export function write(file: string, data: File) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(temp, file)
}

export function add(
  file: string,
  input: {
    target: string
    file?: string
    line?: number
    text: string
    severity?: Severity
    author: string
    edits?: readonly unknown[]
  },
) {
  const current = read(file)
  const text = input.text.trim().slice(0, maxText)
  if (!text) return { error: "A comment needs text." as const }
  const same = current.comments.find(
    (comment) => !comment.resolved && comment.target === input.target && comment.text === text,
  )
  if (same && !input.edits) return { comment: same, duplicate: true }
  if (current.comments.filter((comment) => !comment.resolved).length >= limit)
    return { error: `There are already ${limit} open comments. Resolve some in Studio first.` as const }
  const comment: Comment = {
    id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    target: input.target,
    file: input.file,
    line: input.line,
    text,
    severity: severities.includes(input.severity as Severity) ? (input.severity as Severity) : "info",
    author: input.author,
    createdAt: new Date().toISOString(),
    resolved: false,
    replies: [],
    edits: input.edits,
  }
  write(file, { version: 1, comments: [...current.comments, comment] })
  return { comment, duplicate: false }
}

export function reply(file: string, id: string, input: { text: string; author: string; edits?: readonly unknown[] }) {
  const current = read(file)
  const found = current.comments.find((comment) => comment.id === id)
  if (!found) return undefined
  const text = input.text.trim().slice(0, maxText)
  if (!text) return found
  const next: Comment = {
    ...found,
    replies: [...found.replies, { author: input.author, text, createdAt: new Date().toISOString() }],
    edits: input.edits ?? found.edits,
  }
  write(file, { version: 1, comments: current.comments.map((comment) => (comment.id === id ? next : comment)) })
  return next
}

export function resolve(file: string, id: string, resolved = true) {
  const current = read(file)
  if (!current.comments.some((comment) => comment.id === id)) return false
  write(file, {
    version: 1,
    comments: current.comments.map((comment) => (comment.id === id ? { ...comment, resolved } : comment)),
  })
  return true
}

export function format(comment: Comment) {
  const where = comment.file && comment.line ? ` (${comment.file}:${comment.line})` : ""
  const replies = comment.replies.map((item) => `\n    ${item.author}: ${item.text}`).join("")
  return `- ${comment.id} [${comment.severity}${comment.resolved ? ", resolved" : ""}] ${comment.target}${where} by ${comment.author}: ${comment.text}${replies}${comment.edits?.length ? `\n    (${comment.edits.length} proposed changes: a drawing can land by itself, anything else waits for the user)` : ""}`
}

function valid(value: unknown): value is Comment {
  if (typeof value !== "object" || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === "string" &&
    typeof item.target === "string" &&
    typeof item.text === "string" &&
    typeof item.author === "string" &&
    Array.isArray(item.replies)
  )
}

// A file someone broke by hand must read as empty, not stop the agent.
function parse(text: string): { comments?: unknown } | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "object" && value !== null ? (value as { comments?: unknown }) : undefined
  } catch {
    return undefined
  }
}
