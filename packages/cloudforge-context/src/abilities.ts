export * as Abilities from "./abilities.js"

import data from "./canvas-abilities.json" with { type: "json" }

/**
 * Every edit the CloudForge Studio canvas can carry out, as a graph: what each edit does, what it works on, its inputs
 * and what usually follows it. Studio generates the file from its own code (`pnpm abilities` in the Studio folder), so
 * an agent looks an edit up here instead of guessing. An agent only proposes edits; the person applies them.
 */
interface Input {
  readonly about: string
  readonly type: string
  readonly choices?: readonly string[]
  readonly optional?: boolean
}

interface Node {
  readonly id: string
  readonly kind: string
  readonly label: string
  readonly about: string
  readonly words?: string
  readonly input?: Readonly<Record<string, Input>>
  readonly example?: Readonly<Record<string, unknown>>
  readonly terraform?: boolean
}

const nodes = (data as unknown as { nodes: readonly Node[] }).nodes
const links = (data as { links: readonly { source: string; target: string; relation: string }[] }).links
const edits = nodes.filter((node) => node.kind === "ability")
const name = (node: Node) => node.id.replace("ability:", "")
const stems = (text: string) =>
  new Set((text.toLowerCase().match(/[a-z]{2,}/g) ?? []).map((word) => word.replace(/(?:ing|ed|es|s|e)$/, "")))

export const names = edits.map(name)
export const limit = 60

/** Edits that fit the words of a request, best first, each followed by what usually comes next. */
export function find(query: string, max = 6) {
  const asked = stems(query)
  const exact = edits.filter((node) => asked.size > 0 && query.trim().toLowerCase() === name(node))
  const scored = edits
    .map((node) => {
      const known = stems(`${name(node).replaceAll("_", " ")} ${node.label} ${node.words ?? ""}`)
      const about = stems(node.about)
      return {
        node,
        score: [...asked].reduce((sum, word) => sum + (known.has(word) ? 3 : 0) + (about.has(word) ? 1 : 0), 0),
      }
    })
    .filter((item) => item.score > 1)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.node)
  const best = [...new Set([...exact, ...scored])].slice(0, max)
  const next = links
    .filter((link) => link.relation === "often followed by" && best.slice(0, 2).some((node) => node.id === link.source))
    .flatMap((link) => edits.filter((node) => node.id === link.target))
  return [...new Set([...best, ...next])]
}

export function describe(node: Node) {
  const works = links
    .filter((link) => link.source === node.id && link.relation === "works on")
    .map((link) => link.target.replace("element:", ""))
  const input = Object.entries(node.input ?? {}).map(
    ([key, value]) =>
      `${key}${value.optional ? "?" : ""}: ${value.about}${value.choices ? ` (${value.choices.join("|")})` : ""}`,
  )
  return [
    `${name(node)}: ${node.about}${node.terraform ? " Changes Terraform too." : ""}`,
    `  works on: ${works.join(", ")}`,
    `  ${input.join("; ")}`,
    `  e.g. ${JSON.stringify(node.example)}`,
  ].join("\n")
}

/** What is wrong with a list of edits before it is shown to a person. Studio checks names and values against the design. */
export function check(value: unknown): string | undefined {
  if (!Array.isArray(value) || value.length === 0) return "edits must be a list with at least one edit."
  if (value.length > limit) return `At most ${limit} edits fit in one comment.`
  return (
    value
      .flatMap((edit: unknown, index) => {
        const at = `Edit ${index + 1}`
        if (typeof edit !== "object" || edit === null || Array.isArray(edit)) return [`${at} is not an object.`]
        const given = edit as Record<string, unknown>
        const node = edits.find((item) => name(item) === given.do)
        if (!node) return [`${at}: "${String(given.do)}" is not an edit. Look it up with cloudforge_canvas.`]
        const input = node.input ?? {}
        return [
          ...Object.entries(input)
            .filter(([key, item]) => !item.optional && (given[key] === undefined || given[key] === ""))
            .map(([key]) => `${at} (${name(node)}): "${key}" is missing.`),
          ...Object.keys(given)
            .filter((key) => key !== "do" && !Object.hasOwn(input, key))
            .map((key) => `${at} (${name(node)}): there is no "${key}".`),
          ...Object.entries(input)
            .filter(
              ([key, item]) => item.choices && given[key] !== undefined && !item.choices.includes(String(given[key])),
            )
            .map(([key, item]) => `${at} (${name(node)}): "${key}" is one of ${item.choices?.join(", ")}.`),
        ]
      })
      .slice(0, 8)
      .join("\n") || undefined
  )
}
