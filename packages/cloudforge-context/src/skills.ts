export * as Skills from "./skills.js"

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import type { Graph } from "./graph.js"

/** `SKILL.md` files directly in `dir` or one folder below it. */
export function files(dir: string) {
  if (!existsSync(dir)) return []
  const own = path.join(dir, "SKILL.md")
  const nested = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map((entry) => path.join(dir, entry.name, "SKILL.md"))
  return [own, ...nested].filter((file) => existsSync(file))
}

/**
 * Splits each skill into one node for the skill and one per `##` section. An agent then searches for the section it
 * needs instead of loading whole skills into its context.
 */
export function load(dir: string) {
  return files(dir).map((file) => {
    const text = readFileSync(file, "utf8").replace(/^﻿/, "")
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
    const meta = (key: string) =>
      front ? new RegExp(`^${key}:\\s*["']?(.+?)["']?\\s*$`, "m").exec(front[1])?.[1] : undefined
    const id = meta("name") ?? path.basename(path.dirname(file))
    const content = front ? text.slice(front[0].length) : text
    const parts = content.split(/^(?=## )/m)
    const intro = parts[0].trim()
    const sections = parts.slice(1).map((part, index) => {
      const heading = /^## (.+)$/m.exec(part)?.[1].trim() ?? `Part ${index + 1}`
      return {
        id: `skill:${id}#${slug(heading)}`,
        kind: "section",
        label: `${id}: ${heading}`,
        file,
        summary: firstSentence(part.replace(/^## .+$/m, "")),
        body: part.replace(/^## .+$/m, "").trim(),
      } satisfies Graph.Node
    })
    const node = {
      id: `skill:${id}`,
      kind: "skill",
      label: id,
      file,
      summary: meta("description") ?? firstSentence(intro),
      version: meta("version"),
      body: [
        intro,
        sections.length ? `Sections: ${sections.map((section) => section.label.split(": ")[1]).join("; ")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    } satisfies Graph.Node
    return { node, sections }
  })
}

function slug(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

function firstSentence(text: string) {
  const plain = text
    .replace(/^#+ .*$/gm, "")
    .replace(/\s+/g, " ")
    .trim()
  return (/^.*?[.!?](\s|$)/.exec(plain)?.[0] ?? plain).slice(0, 240).trim()
}
