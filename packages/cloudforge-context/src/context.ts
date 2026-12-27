export * as Context from "./context.js"

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Abilities } from "./abilities.js"
import { Comments } from "./comments.js"
import { Quiz } from "./quiz.js"
import { Graph } from "./graph.js"
import { Rules } from "./rules.js"
import { Search } from "./search.js"
import { Superpower } from "./superpower.js"

export interface Options extends Omit<Graph.BuildInput, "skillsOff"> {
  /** The skills that are off now. Asked for each time, so a switch works in the middle of a conversation. */
  readonly skillsOff?: () => readonly string[]
  /** Where the graph JSON is kept between runs. Without it the graph lives in memory only. */
  readonly cache?: string
  /** Reads the engine context again on refresh, so the graph follows Studio edits. */
  readonly engineFile?: string
  /** Comments pinned to blocks on the Studio canvas. Without it the comment tools say comments are off. */
  readonly commentsFile?: string
}

/** Roughly four characters per token for code and English. Budgets are in tokens. */
const chars = 4
const defaults = {
  search: 1500,
  node: 2500,
  skill: 2000,
  neighbors: 1200,
  review: 2500,
  impact: 1500,
  comments: 1500,
  canvas: 1800,
  superpower: 1100,
}

/**
 * The retrieval side of the context graph. The agent starts from `brief()` (a few hundred tokens) and pulls only
 * what a request needs with `search`, `node`, `neighbors`, `path` and `skill`. Every answer is cut to a token
 * budget, and a `seen` set per conversation stops the same block body being sent twice.
 */
/** A Terraform block address in prose, for the providers CloudForge draws. */
const blockAddress = /\b(?:data\.)?(?:azurerm|azuread|azapi|aws|google)_[a-z0-9_]+\.[A-Za-z_][\w-]*/g

export function open(options: Options) {
  const state = {
    graph: load(options),
    index: undefined as Search.Index | undefined,
    adjacency: undefined as Map<string, Graph.Edge[]> | undefined,
  }
  const graph = () => {
    const input = withEngine(options)
    if (Graph.stamp(input) !== state.graph.stamp) {
      state.graph = Graph.build(input)
      state.index = undefined
      state.adjacency = undefined
      save(options, state.graph)
    }
    return state.graph
  }
  const index = () => {
    const current = graph()
    state.index ??= Search.index(current.nodes)
    return state.index
  }
  const find = (ref: string) => {
    const nodes = graph().nodes
    const key = ref.trim()
    return (
      nodes.find((node) => node.id === key) ??
      nodes.find((node) => node.label === key) ??
      nodes.find((node) => node.id.toLowerCase() === key.toLowerCase()) ??
      // Free words may resolve to the best hit; an address that does not exist must not resolve to a different one.
      (/^[^\s]+\.[^\s]+$/.test(key) ? undefined : Search.query(index(), key)[0]?.node)
    )
  }
  const missing = (ref: string) => {
    const close = Search.query(index(), ref.replace(/[._:]+/g, " "))
      .filter((hit) => Graph.isBlock(hit.node.kind))
      .slice(0, 3)
      .map((hit) => hit.node.id)
    return `Not in the graph: ${ref}.${close.length ? ` Closest: ${close.join(", ")}.` : ""}`
  }
  const edgesOf = (id: string) => {
    const current = graph()
    state.adjacency ??= current.edges.reduce((all, edge) => {
      all.set(edge.from, [...(all.get(edge.from) ?? []), edge])
      all.set(edge.to, [...(all.get(edge.to) ?? []), edge])
      return all
    }, new Map<string, Graph.Edge[]>())
    return state.adjacency.get(id) ?? []
  }
  const book = Superpower.load(options.skillDirs ?? [])
  // A conversation is known by its `seen` set, so a run ends with its conversation.
  const runs = new WeakMap<Set<string>, Superpower.Run>()
  const alone = new Set<string>()
  const skillNodes = () => new Map(graph().nodes.flatMap((node) => (node.kind === "skill" ? [[node.label, node]] : [])))

  return {
    graph,

    brief() {
      const current = graph()
      const count = (kind: Graph.Kind) => current.nodes.filter((node) => node.kind === kind).length
      const degree = current.edges.reduce<Map<string, number>>((all, edge) => {
        if (edge.kind !== "references" && edge.kind !== "depends_on") return all
        all.set(edge.from, (all.get(edge.from) ?? 0) + 1)
        all.set(edge.to, (all.get(edge.to) ?? 0) + 1)
        return all
      }, new Map())
      const hubs = [...degree].toSorted((a, b) => b[1] - a[1]).slice(0, 5)
      const diagnostics = current.nodes.filter((node) => node.kind === "diagnostic")
      return [
        `# ${current.name}`,
        // In full: a proposal must name the whole revision, and a shortened one is refused.
        current.revision ? `Source revision (baseSourceRevision for a proposal): ${current.revision}` : "",
        `Source: ${current.source === "engine" ? "CloudForge engine graph" : "file scan (engine not connected; edges are syntactic)"}.`,
        current.limited
          ? `Shared blocks: ${count("resource")} resources, ${count("data")} data, ${count("module")} modules.`
          : `Blocks: ${count("resource")} resources, ${count("data")} data, ${count("module")} modules, ${count("variable")} variables, ${count("output")} outputs, ${count("provider")} providers in ${count("file")} files.`,
        current.limited
          ? "Provider declarations and file inventory were not shared."
          : `Providers: ${
              current.nodes
                .filter((node) => node.kind === "provider")
                .map((node) => node.label.replace("provider.", ""))
                .join(", ") || "none declared"
            }.`,
        "Areas:",
        ...current.nodes
          .filter((node) => node.kind === "area")
          .map((node) => `- ${node.label} (${node.id}): ${node.summary}`),
        hubs.length ? `Most connected: ${hubs.map(([id, value]) => `${id} (${value})`).join(", ")}.` : "",
        current.limited
          ? "Diagnostics: not shared."
          : diagnostics.length
            ? `Diagnostics: ${diagnostics.length}. ${diagnostics
                .slice(0, 3)
                .map((node) => `${node.label} at ${node.file}:${node.line}: ${node.summary}`)
                .join(" | ")}`
            : "Diagnostics: none.",
        `Skills: ${count("skill")} skills in ${count("section")} sections, fetched on demand with cloudforge_skill.${book.workflows.length ? " For work with more than one step, cloudforge_superpower picks the right ones and gives them step by step." : ""}`,
        "Pull more with cloudforge_search, cloudforge_node, cloudforge_neighbors and cloudforge_path. Facts come from this graph only: if it is not here, say so.",
      ]
        .filter(Boolean)
        .join("\n")
    },

    search(input: { query: string; kinds?: readonly Graph.Kind[]; limit?: number; budget?: number }) {
      const hits = Search.query(index(), input.query, input.kinds).slice(0, input.limit ?? 12)
      return fit(
        hits.map((hit) => line(hit.node)),
        input.budget ?? defaults.search,
        hits.length === 0
          ? `No match for "${input.query}". Try other words, or cloudforge_brief for the areas.`
          : undefined,
      )
    },

    node(input: { ref: string; budget?: number }, seen?: Set<string>) {
      const node = find(input.ref)
      if (!node) return missing(input.ref)
      const related = edgesOf(node.id)
      const outgoing = related.filter((edge) => edge.from === node.id)
      const incoming = related.filter((edge) => edge.to === node.id)
      const sent = seen?.has(node.id) && node.body !== undefined
      seen?.add(node.id)
      return fit(
        [
          line(node),
          node.file ? `Location: ${node.file}${node.line ? `:${node.line}-${node.endLine ?? node.line}` : ""}` : "",
          outgoing.length ? `Uses: ${outgoing.map((edge) => `${edge.to} [${edge.kind}]`).join(", ")}` : "",
          incoming.length ? `Used by: ${incoming.map((edge) => `${edge.from} [${edge.kind}]`).join(", ")}` : "",
          sent ? "Body: already sent in this conversation." : node.body ? `\n${node.body}` : "",
        ].filter(Boolean),
        input.budget ?? defaults.node,
      )
    },

    neighbors(input: { ref: string; depth?: number; kinds?: readonly Graph.Kind[]; budget?: number }) {
      const start = find(input.ref)
      if (!start) return missing(input.ref)
      const depth = Math.min(Math.max(input.depth ?? 1, 1), 3)
      const reached = new Map<string, number>([[start.id, 0]])
      Array.from({ length: depth }, (_, level) => level).forEach((level) =>
        [...reached]
          .filter((entry) => entry[1] === level)
          .forEach(([id]) =>
            // Files and areas join everything to everything; walking through them would return the whole graph.
            edgesOf(id)
              .filter((edge) => edge.kind !== "in_area" && edge.kind !== "defined_in")
              .forEach((edge) => {
                const other = edge.from === id ? edge.to : edge.from
                if (!reached.has(other)) reached.set(other, level + 1)
              }),
          ),
      )
      const nodes = graph().nodes.filter(
        (node) =>
          reached.has(node.id) && node.id !== start.id && (!input.kinds?.length || input.kinds.includes(node.kind)),
      )
      return fit(
        [
          `Around ${start.id} (depth ${depth}):`,
          ...nodes
            .toSorted((a, b) => reached.get(a.id)! - reached.get(b.id)!)
            .map((node) => `${reached.get(node.id)} ${line(node)}`),
        ],
        input.budget ?? defaults.neighbors,
      )
    },

    path(input: { from: string; to: string }) {
      const from = find(input.from)
      const to = find(input.to)
      if (!from || !to) return missing(!from ? input.from : input.to)
      const previous = new Map<string, string>([[from.id, ""]])
      const queue = [from.id]
      while (queue.length && !previous.has(to.id)) {
        const id = queue.shift()!
        edgesOf(id)
          .filter((edge) => edge.kind === "references" || edge.kind === "depends_on")
          .forEach((edge) => {
            const other = edge.from === id ? edge.to : edge.from
            if (previous.has(other)) return
            previous.set(other, id)
            queue.push(other)
          })
      }
      if (!previous.has(to.id)) return `No connection between ${from.id} and ${to.id} through references.`
      const chain = [to.id]
      while (chain[0] !== from.id) chain.unshift(previous.get(chain[0])!)
      return chain.join(" -> ")
    },

    /**
     * Runs CloudForge's rule packs. With `ref` (a block, area or file) it checks only what that covers, so
     * "review the network" costs a fraction of a full review.
     */
    review(input: { categories?: readonly Rules.Category[]; ref?: string; budget?: number }) {
      const current = graph()
      const scope = input.ref ? find(input.ref) : undefined
      if (input.ref && !scope) return missing(input.ref)
      const only = scope
        ? new Set(
            Graph.isBlock(scope.kind)
              ? [scope.id]
              : current.edges.filter((edge) => edge.to === scope.id).map((edge) => edge.from),
          )
        : undefined
      const findings = Rules.review(current.nodes, { categories: input.categories, only })
      const checked = current.nodes.filter((node) => node.kind === "resource" && (!only || only.has(node.id))).length
      const counts = (["high", "medium", "low"] as const).map(
        (severity) => `${findings.filter((finding) => finding.rule.severity === severity).length} ${severity}`,
      )
      return fit(
        [
          `Rule review of ${scope ? scope.id : current.name}: ${checked} resources checked, ${findings.length} findings (${counts.join(", ")}).`,
          findings.length
            ? "Each finding comes from a fixed CloudForge rule. Explain them and propose fixes; do not add findings of your own as facts."
            : "No rule matched. Say so rather than inventing problems; you may still suggest design ideas, marked as suggestions.",
          ...findings.map(
            (finding) =>
              `- [${finding.rule.severity} ${finding.rule.category}] ${finding.rule.id} ${finding.node.id}${finding.node.file && finding.node.line ? ` (${finding.node.file}:${finding.node.line})` : ""}: ${finding.message} Fix: ${finding.rule.fix}`,
          ),
        ],
        input.budget ?? defaults.review,
      )
    },

    /** What-if: everything that depends on a block, directly or through other blocks, and the files involved. */
    impact(input: { ref: string; depth?: number; budget?: number }) {
      const start = find(input.ref)
      if (!start) return missing(input.ref)
      const depth = Math.min(Math.max(input.depth ?? 3, 1), 6)
      const reached = new Map<string, number>([[start.id, 0]])
      Array.from({ length: depth }, (_, level) => level).forEach((level) =>
        [...reached]
          .filter((entry) => entry[1] === level)
          .forEach(([id]) =>
            edgesOf(id)
              .filter((edge) => edge.to === id && (edge.kind === "references" || edge.kind === "depends_on"))
              .forEach((edge) => {
                if (!reached.has(edge.from)) reached.set(edge.from, level + 1)
              }),
          ),
      )
      const dependents = graph()
        .nodes.filter((node) => reached.has(node.id) && node.id !== start.id)
        .toSorted((a, b) => reached.get(a.id)! - reached.get(b.id)! || a.id.localeCompare(b.id))
      const files = [...new Set([start, ...dependents].map((node) => node.file).filter(Boolean))]
      const direct = dependents.filter((node) => reached.get(node.id) === 1)
      return fit(
        [
          dependents.length
            ? `Changing or removing ${start.id} affects ${dependents.length} blocks (${direct.length} directly) in ${files.length} files: ${files.join(", ")}.`
            : `Nothing in the graph refers to ${start.id}; removing it breaks no references (other configurations or state may still use it).`,
          ...dependents.map((node) => `${reached.get(node.id)} ${line(node)}`),
        ],
        input.budget ?? defaults.impact,
      )
    },

    /**
     * Pins a comment to a block on the Studio canvas, or replies to one. The block must exist in the graph, so a
     * comment can never point at something the agent imagined.
     */
    comment(input: {
      ref?: string
      text: string
      severity?: Comments.Severity
      replyTo?: string
      author?: string
      edits?: readonly unknown[]
    }) {
      if (!options.commentsFile) return "Canvas comments are not available in this session."
      const author = input.author ?? "agent"
      const wrong = input.edits === undefined ? undefined : Abilities.check(input.edits)
      if (wrong) return `Nothing was posted. ${wrong}`
      if (input.replyTo) {
        const replied = Comments.reply(options.commentsFile, input.replyTo, {
          text: input.text,
          author,
          edits: input.edits,
        })
        return replied ? `Replied on the canvas:\n${Comments.format(replied)}` : `No comment ${input.replyTo}.`
      }
      if (!input.ref) return "Give ref (the block to comment on) or reply_to (a comment id)."
      const target = find(input.ref)
      if (!target) return missing(input.ref)
      if (!Graph.isBlock(target.kind) && target.kind !== "file")
        return `Comments go on blocks or files; ${target.id} is a ${target.kind}.`
      const result = Comments.add(options.commentsFile, {
        target: target.id,
        file: target.file,
        line: target.line,
        text: input.text,
        severity: input.severity,
        author,
        edits: input.edits,
      })
      if ("error" in result) return result.error ?? ""
      return result.duplicate
        ? `That comment is already on the canvas:\n${Comments.format(result.comment)}`
        : `Pinned on the canvas:\n${Comments.format(result.comment)}`
    },

    /**
     * Opens a clickable quiz in AI Studio. Every block a question names must exist in the graph, so a learner is never
     * asked about something the agent imagined.
     */
    quiz(input: { title?: string; questions?: unknown; author?: string }) {
      if (!options.commentsFile) return "Quizzes are not available in this session. Ask the questions in the chat."
      const checked = Quiz.check(input.questions)
      if ("error" in checked) return `No quiz was opened. ${checked.error}`
      const unknown = new Set(
        checked.questions
          .flatMap((item) => [item.question, ...item.options, item.why].join(" ").match(blockAddress) ?? [])
          .filter((address) => !find(address)),
      )
      if (unknown.size)
        return `No quiz was opened. These blocks are not in the architecture: ${[...unknown].slice(0, 10).join(", ")}. Use addresses from cloudforge_search.`
      const title = input.title?.trim().slice(0, 120) || "Quiz on this architecture"
      Quiz.write(Quiz.fileFor(options.commentsFile), {
        title,
        author: input.author ?? "agent",
        questions: checked.questions,
      })
      return `The quiz "${title}" is open in AI Studio with ${checked.questions.length} questions. Studio marks it. Say in one sentence that it is ready, do not repeat the questions or give away answers, and wait.`
    },

    /** How to change the drawing: the edits of the Studio canvas that fit a request. */
    canvas(input: { query?: string; budget?: number }) {
      const found = Abilities.find(input.query ?? "")
      if (!found.length)
        return `${input.query ? `Nothing fits "${input.query}". ` : ""}The canvas can do: ${Abilities.names.join(", ")}. Search for one to see its inputs.`
      return fit(
        [
          'Send these as `edits` on cloudforge_comment. The user sees each change on the canvas and applies it or not. Elements go by block address or by name; "this" is the commented block.',
          ...found.map(Abilities.describe),
        ],
        input.budget ?? defaults.canvas,
      )
    },

    /** The comments on the canvas, including the ones people wrote, so the agent can answer them. */
    comments(input: { ref?: string; resolved?: boolean; budget?: number }) {
      if (!options.commentsFile) return "Canvas comments are not available in this session."
      const target = input.ref ? find(input.ref) : undefined
      if (input.ref && !target) return missing(input.ref)
      const all = Comments.read(options.commentsFile).comments.filter(
        (comment) => (input.resolved || !comment.resolved) && (!target || comment.target === target.id),
      )
      return fit(
        [
          `${all.length} ${input.resolved ? "" : "open "}comments${target ? ` on ${target.id}` : ""}.`,
          ...all.map(Comments.format),
        ],
        input.budget ?? defaults.comments,
      )
    },

    skill(input: { query: string; budget?: number }, seen?: Set<string>) {
      const hits = Search.query(index(), input.query, ["section", "skill"]).slice(0, 6)
      if (!hits.length) return `No skill covers "${input.query}".`
      const parts = hits.map((hit) => {
        const sent = seen?.has(hit.node.id)
        seen?.add(hit.node.id)
        return sent
          ? `## ${hit.node.label}\n(already sent in this conversation)`
          : `## ${hit.node.label}\n${hit.node.body ?? hit.node.summary}`
      })
      return fit(parts, input.budget ?? defaults.skill)
    },

    /** Routes a task to a workflow and hands out one step at a time. See superpower.ts. */
    superpower(input: Superpower.Input, seen: Set<string> = alone) {
      const installed = skillNodes()
      if (!book.workflows.length) return "No workflows are installed here. Do the task directly with the other tools."
      if (input.about) return Superpower.describe(book, input.about, installed)

      const running = runs.get(seen)
      if (input.stop) {
        runs.delete(seen)
        return running ? Superpower.stopped(running) : "No workflow was running."
      }
      if (input.outcome) {
        const known = !!running && (!input.workflow || input.workflow === running.workflow.id)
        const run = known ? running : Superpower.restore(book, input, graph().nodes)
        if (!run) return `No workflow is running in this conversation. ${Superpower.menu(book)}`
        // The same report twice, after a lost answer: show where the work is instead of moving on again.
        if (known && input.step !== undefined && input.step !== run.step + 1)
          return show(run, `Step ${input.step} was already reported.`)
        const next = Superpower.record(run, input.outcome, input.note)
        if (next === "finished") {
          runs.delete(seen)
          return Superpower.finished(run)
        }
        runs.set(seen, run)
        if (next === "next") return show(run)
        return Superpower.recovery(book, run, next)
      }
      if (!input.task && !input.workflow)
        return running ? [...Superpower.progress(running), show(running)].join("\n") : Superpower.menu(book)

      const ranked = Superpower.rank(book, input.task ?? "")
      const workflow = input.workflow ? book.workflows.find((item) => item.id === input.workflow) : ranked[0]?.workflow
      if (!workflow)
        return `${input.workflow ? `There is no workflow "${input.workflow}".` : "No workflow fits this task, so do it directly with the other tools."} ${Superpower.menu(book)}`
      const task = (input.task ?? "").trim()
      const run = Superpower.begin(workflow, task, Superpower.providerOf(task, graph().nodes))
      runs.set(seen, run)
      return show(run, Superpower.opening(run, ranked))

      function show(run: Superpower.Run, first = "") {
        const step = run.workflow.steps[run.step]
        const skills = Superpower.skillsOf(step, run.provider, new Set(installed.keys()))
        const guidance = skills.found.flatMap((name) => {
          const skill = installed.get(name)!
          const only = name === step.skill ? step.sections : undefined
          return graph()
            .nodes.filter((node) => node.kind === "section" && node.id.startsWith(`${skill.id}#`))
            .filter((node) => !only || only.some((heading) => node.label === `${name}: ${heading}`))
            .map((node) => {
              const sent = seen.has(node.id)
              seen.add(node.id)
              return sent ? `### ${node.label}\n(already sent in this conversation)` : `### ${node.label}\n${node.body}`
            })
        })
        // The call that goes on comes before the guidance, so that a small budget cuts text and never the way on.
        return fit(
          [first, ...Superpower.card(book, run, skills, installed), ...guidance].filter(Boolean),
          input.budget ?? defaults.superpower,
        )
      }
    },
  }
}

export type Instance = ReturnType<typeof open>

function withEngine(options: Options): Graph.BuildInput {
  const input = { ...options, skillsOff: options.skillsOff?.() }
  if (!options.engineFile || !existsSync(options.engineFile)) return input
  return { ...input, engine: JSON.parse(readFileSync(options.engineFile, "utf8")) as Graph.EngineContext }
}

function load(options: Options) {
  const input = withEngine(options)
  if (options.cache && existsSync(options.cache)) {
    const cached = JSON.parse(readFileSync(options.cache, "utf8")) as Graph.Info
    if (cached.version === 1 && cached.stamp === Graph.stamp(input)) return cached
  }
  const built = Graph.build(input)
  save(options, built)
  return built
}

function save(options: Options, graph: Graph.Info) {
  if (!options.cache) return
  mkdirSync(path.dirname(options.cache), { recursive: true })
  writeFileSync(options.cache, JSON.stringify(graph))
}

function line(node: Graph.Node) {
  return `[${node.kind}] ${node.id}${node.file && node.line ? ` (${node.file}:${node.line})` : ""}: ${node.summary}`
}

/** Joins parts until the budget is spent, then says how much was left out so the agent can narrow its ask. */
function fit(parts: readonly string[], budget: number, empty?: string) {
  if (!parts.length) return empty ?? ""
  const max = budget * chars
  const kept = parts.reduce<string[]>((all, part) => {
    const used = all.reduce((sum, item) => sum + item.length + 1, 0)
    if (used >= max) return all
    return [...all, used + part.length > max ? `${part.slice(0, max - used)}\n...` : part]
  }, [])
  const left = parts.length - kept.length
  return left > 0
    ? `${kept.join("\n")}\n(${left} more left out to stay within ${budget} tokens; narrow the query)`
    : kept.join("\n")
}
