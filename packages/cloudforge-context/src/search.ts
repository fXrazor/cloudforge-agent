export * as Search from "./search.js"

import type { Graph } from "./graph.js"

/** Field weights: a hit in the address counts more than a hit deep in a block body. */
const weight = { label: 4, type: 3, summary: 2, body: 1 }
const bm25 = { k1: 1.2, b: 0.75 }

export interface Index {
  readonly docs: readonly {
    readonly node: Graph.Node
    readonly terms: ReadonlyMap<string, number>
    readonly length: number
  }[]
  readonly frequency: ReadonlyMap<string, number>
  readonly average: number
}

export function index(nodes: readonly Graph.Node[]): Index {
  const docs = nodes.map((node) => {
    const terms = new Map<string, number>()
    Object.entries(weight).forEach(([field, factor]) =>
      tokens(String(node[field as keyof typeof weight] ?? "")).forEach((term) =>
        terms.set(term, (terms.get(term) ?? 0) + factor),
      ),
    )
    return { node, terms, length: [...terms.values()].reduce((sum, value) => sum + value, 0) }
  })
  const frequency = docs.reduce((all, doc) => {
    doc.terms.forEach((_, term) => all.set(term, (all.get(term) ?? 0) + 1))
    return all
  }, new Map<string, number>())
  return { docs, frequency, average: docs.reduce((sum, doc) => sum + doc.length, 0) / Math.max(docs.length, 1) }
}

export function query(index: Index, text: string, kinds?: readonly Graph.Kind[]) {
  const terms = [...new Set(tokens(text))]
  const exact = text.trim().toLowerCase()
  return index.docs
    .filter((doc) => !kinds?.length || kinds.includes(doc.node.kind))
    .map((doc) => {
      const score = terms.reduce((sum, term) => {
        const count = doc.terms.get(term)
        if (!count) return sum
        const idf = Math.log(
          1 + (index.docs.length - (index.frequency.get(term) ?? 0) + 0.5) / ((index.frequency.get(term) ?? 0) + 0.5),
        )
        return (
          sum + (idf * count * (bm25.k1 + 1)) / (count + bm25.k1 * (1 - bm25.b + (bm25.b * doc.length) / index.average))
        )
      }, 0)
      const boost = doc.node.id.toLowerCase() === exact || doc.node.label.toLowerCase() === exact ? 10 : 0
      return { node: doc.node, score: score + boost }
    })
    .filter((hit) => hit.score > 0)
    .toSorted((a, b) => b.score - a.score)
}

/**
 * Lower-case words, with identifiers kept whole and split into parts, so `azurerm_storage_account` matches both
 * itself and "storage account". A plural "s" is dropped so "subnets" finds "subnet".
 */
export function tokens(text: string) {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .filter(Boolean)
    .flatMap((word) => {
      const parts = word.split(/[_.-]+/).filter((part) => part.length > 1)
      return parts.length > 1 ? [word, ...parts] : parts
    })
    .map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word))
}
