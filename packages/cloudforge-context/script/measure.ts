// Compares what an agent would load without the context graph (every .tf file and every skill, which is what
// "paste the project and the skills into the prompt" costs) with what it pulls through the graph for typical asks.
//
//   bun run measure -- <terraform folder> [skill folder]... [-- "question words" ...]
import { readFileSync } from "node:fs"
import path from "node:path"
import { Context } from "../src/context"
import { Graph } from "../src/graph"
import { Superpower } from "../src/superpower"

const split = process.argv.indexOf("--", 2)
const args = split === -1 ? process.argv.slice(2) : process.argv.slice(2, split)
const asks = split === -1 ? ["subnet", "storage account", "private endpoint"] : process.argv.slice(split + 1)
const root = path.resolve(args[0] ?? "test/fixture/arch")
const skillDirs = args.slice(1).map((dir) => path.resolve(dir))
const tokens = (text: string) => Math.ceil(text.length / 4)

const context = Context.open({ root, skillDirs })
const graph = context.graph()
const naive = [
  ...new Set(graph.nodes.flatMap((node) => (node.kind === "file" || node.kind === "skill" ? [node.file!] : []))),
]
  .map((file) => readFileSync(path.isAbsolute(file) ? file : path.join(root, file), "utf8"))
  .reduce((sum, text) => sum + tokens(text), 0)
const brief = tokens(context.brief())
const perAsk = asks.map((ask) => {
  const hit = context.search({ query: ask, kinds: ["resource", "data", "module"], limit: 1 }).split("\n")[0]
  const address = /\] (\S+)/.exec(hit)?.[1] ?? ask
  const pulled = [
    context.search({ query: ask }),
    context.node({ ref: address }),
    context.neighbors({ ref: address }),
    context.skill({ query: ask }),
  ]
  return { ask, address, tokens: pulled.reduce((sum, text) => sum + tokens(text), 0) }
})
// What a workflow costs when every step is taken, and its largest step, against loading every skill up front.
const workflows = Superpower.load(skillDirs).workflows.map((workflow) => {
  const seen = new Set<string>()
  const steps = workflow.steps.map((_, index) =>
    tokens(context.superpower(index ? { outcome: "done" } : { workflow: workflow.id, task: "azure" }, seen)),
  )
  return {
    workflow: workflow.id,
    steps: steps.length,
    largest: Math.max(...steps),
    all: steps.reduce((a, b) => a + b, 0),
  }
})
const started = performance.now()
Array.from({ length: 200 }).forEach(() => context.superpower({ task: "review my network security" }, new Set()))
console.log(
  JSON.stringify(
    {
      root,
      source: graph.source,
      blocks: graph.nodes.filter((node) => Graph.isBlock(node.kind)).length,
      skillSections: graph.nodes.filter((node) => node.kind === "section").length,
      naiveTokens: naive,
      briefTokens: brief,
      asks: perAsk,
      averageAskTokens: Math.round(perAsk.reduce((sum, ask) => sum + ask.tokens, 0) / perAsk.length),
      workflows,
      superpowerMilliseconds: Number(((performance.now() - started) / 200).toFixed(2)),
      reduction: `${(naive / (brief + perAsk.reduce((sum, ask) => sum + ask.tokens, 0) / perAsk.length)).toFixed(1)}x`,
    },
    null,
    2,
  ),
)
