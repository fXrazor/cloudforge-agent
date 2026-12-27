export * as Superpower from "./superpower.js"

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import type { Graph } from "./graph.js"
import { Search } from "./search.js"

/**
 * The router over the skills. Workflows and the contract of each skill are data (`workflows.json` beside a SKILL.md),
 * so a workflow is added without touching code or any agent's prompt. A run lives in one conversation: it hands out
 * one step at a time, with only the skill sections and the tools of that step, and keeps what came out of each. Every
 * answer ends with the exact next call, which also restores the run when the server was started again in between
 * (Claude Code and Codex may start it for every message).
 *
 * It picks by words, without a model, so the same task always gets the same steps and picking costs nothing.
 */

/** What a skill takes, gives and may use. */
export interface Contract {
  /** The major version of the skill this contract was written for. */
  readonly version?: string
  readonly inputs: string
  readonly optional?: string
  readonly outputs: string
  readonly tools: readonly string[]
  /** When a person has to agree. The tools enforce it themselves; this tells the agent to expect it. */
  readonly approval?: string
  readonly check: string
  readonly fails?: string
  readonly needs?: readonly string[]
  readonly providers?: readonly string[]
}

export interface Step {
  readonly title: string
  /** A skill name. `{provider}` becomes the topology skill of the task's cloud. */
  readonly skill: string
  readonly also?: readonly string[]
  /** Headings of the sections to give. Left out: all of them. */
  readonly sections?: readonly string[]
  readonly result: string
  readonly optional?: boolean
  /** The user has to say something before the next step. */
  readonly waits?: boolean
}

export interface Workflow {
  readonly id: string
  readonly title: string
  readonly words: string
  readonly phrases?: readonly string[]
  readonly inputs?: string
  readonly steps: readonly Step[]
}

export interface Book {
  readonly skills: Readonly<Record<string, Contract>>
  readonly workflows: readonly Workflow[]
}

export type Outcome = "done" | "failed" | "skipped"

export interface Run {
  readonly task: string
  readonly workflow: Workflow
  readonly provider?: string
  step: number
  tries: number
  stopped?: boolean
  readonly trace: { readonly step: string; readonly outcome: Outcome; readonly note?: string }[]
}

const topologies: Readonly<Record<string, string>> = {
  azure: "azure-hub-spoke",
  aws: "aws-vpc",
  google: "gcp-network",
  kubernetes: "kubernetes",
}
const clouds: readonly (readonly [string, RegExp])[] = [
  ["kubernetes", /\b(kubernetes|k8s|aks|eks|gke|helm|ckad?|cks|namespaces?)\b/i],
  ["azure", /\b(azure\w*|az-\d+|entra|vnets?|nsgs?|resource groups?)\b/i],
  ["aws", /\b(aws\w*|amazon|vpcs?|ec2|s3|iam role|lambda)\b/i],
  ["google", /\b(gcp|google\w*|cloud run|bigquery)\b/i],
]
const MAX_TRIES = 2
/** Below this a task only shares a stray word with a workflow. Doing it directly is better than the wrong steps. */
const MIN_SCORE = 3
const strings = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string")

/** Every `workflows.json` of the skill folders. The first folder is CloudForge's own; later ones only add. */
export function load(dirs: readonly string[]): Book {
  const skills: Record<string, Contract> = {}
  const workflows = new Map<string, Workflow>()
  dirs
    .filter((dir) => existsSync(dir))
    .flatMap((dir) => [
      path.join(dir, "workflows.json"),
      ...readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map((entry) => path.join(dir, entry.name, "workflows.json")),
    ])
    .filter((file) => existsSync(file))
    .forEach((file) => {
      const book = parse(readFileSync(file, "utf8"))
      Object.entries(book.skills).forEach(([id, contract]) => (skills[id] ??= contract))
      book.workflows.forEach((workflow) => workflows.has(workflow.id) || workflows.set(workflow.id, workflow))
    })
  return { skills, workflows: [...workflows.values()] }
}

/** A file that cannot be read, or parts of it that make no sense, are left out: a broken add-on must not stop the agent. */
function parse(text: string): Book {
  const value = (() => {
    try {
      return JSON.parse(text) as { skills?: Record<string, Contract>; workflows?: Workflow[] }
    } catch {
      return {}
    }
  })()
  return {
    skills: Object.fromEntries(
      Object.entries(value.skills ?? {}).filter(
        ([, item]) =>
          typeof item?.inputs === "string" &&
          typeof item.outputs === "string" &&
          typeof item.check === "string" &&
          strings(item.tools),
      ),
    ),
    workflows: (Array.isArray(value.workflows) ? value.workflows : []).filter(
      (item) =>
        typeof item?.id === "string" &&
        typeof item.title === "string" &&
        typeof item.words === "string" &&
        Array.isArray(item.steps) &&
        item.steps.length > 0 &&
        item.steps.every(
          (step) =>
            typeof step?.title === "string" &&
            typeof step.skill === "string" &&
            typeof step.result === "string" &&
            (step.sections === undefined || strings(step.sections)) &&
            (step.also === undefined || strings(step.also)),
        ),
    ),
  }
}

/** The workflows that fit a task, best first. A phrase people really use counts more than a word in common. */
export function rank(book: Book, task: string) {
  const text = task.toLowerCase()
  const index = Search.index(
    book.workflows.map((item) => ({ id: item.id, kind: "skill", label: "", summary: item.words }) as Graph.Node),
  )
  const scores = new Map(Search.query(index, task).map((hit) => [hit.node.id, hit.score]))
  // Lettered options are the shape of an exam question, whatever it is about.
  const options = (task.match(/^\s*[A-F][.):]\s+\S/gm) ?? []).length >= 2
  // "5 projects" and "three small web apps as separate designs" ask for more than one of them.
  const several =
    /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|several|multiple|few)\s+(?:[\w-]+\s+){0,3}(projects|architectures|designs)\b/.test(
      text,
    )
  const makes = /\b(build|create|make|design|set up|generate)\b/.test(text)
  return book.workflows
    .map((workflow) => ({
      workflow,
      score:
        (scores.get(workflow.id) ?? 0) +
        4 * (workflow.phrases ?? []).filter((phrase) => text.includes(phrase)).length +
        (options && workflow.id === "study-question" ? 12 : 0) +
        (several && makes && workflow.id === "build-several" ? 12 : 0),
    }))
    .filter((item) => item.score >= MIN_SCORE)
    .toSorted((a, b) => b.score - a.score)
}

/** The cloud a task is about: from its words, otherwise from the architecture. */
export function providerOf(task: string, nodes: readonly Graph.Node[]) {
  const named = clouds.find(([, words]) => words.test(task))?.[0]
  if (named) return named
  const count = (prefix: RegExp) => nodes.filter((node) => node.kind === "resource" && prefix.test(node.id)).length
  const drawn = [
    ["azure", count(/^(azurerm|azapi)_/)],
    ["aws", count(/^aws_/)],
    ["google", count(/^google_/)],
    ["kubernetes", count(/^(kubernetes|helm)_/)],
  ] as const
  const most = drawn.toSorted((a, b) => b[1] - a[1])[0]
  return most[1] > 0 ? most[0] : undefined
}

export function begin(workflow: Workflow, task: string, provider?: string): Run {
  return { task, workflow, provider, step: 0, tries: 0, trace: [] }
}

/** The skills of a step that exist here, and those that do not. */
export function skillsOf(step: Step, provider: string | undefined, installed: ReadonlySet<string>) {
  const names = [step.skill, ...(step.also ?? [])].flatMap((name) =>
    name.includes("{provider}")
      ? provider && topologies[provider]
        ? [name.replace("{provider}", topologies[provider])]
        : []
      : [name],
  )
  return { found: names.filter((name) => installed.has(name)), missing: names.filter((name) => !installed.has(name)) }
}

/** Takes what came out of the current step. Returns what to say when the run does not simply go on. */
export function record(run: Run, outcome: Outcome, note?: string): "next" | "again" | "give-up" | "finished" {
  const step = run.workflow.steps[run.step]
  run.trace.push({
    step: step.title,
    outcome,
    ...(note ? { note: note.replace(/\s+/g, " ").trim().slice(0, 300) } : {}),
  })
  if (outcome === "failed" && ++run.tries < MAX_TRIES) return "again"
  if (outcome === "failed" && !step.optional) return "give-up"
  run.step++
  run.tries = 0
  return run.step < run.workflow.steps.length ? "next" : "finished"
}

/** What was done so far, one line per step. */
export function history(run: Run) {
  return run.trace.map((item) => `- ${item.step}: ${item.outcome}${item.note ? `. ${item.note}` : ""}`)
}

export interface Input {
  readonly task?: string
  readonly workflow?: string
  readonly step?: number
  readonly outcome?: Outcome
  readonly note?: string
  readonly stop?: boolean
  readonly about?: string
  readonly budget?: number
}

/** A run that this process does not know, from the call it was told to make. */
export function restore(book: Book, input: Input, nodes: readonly Graph.Node[]): Run | undefined {
  const workflow = book.workflows.find((item) => item.id === input.workflow)
  if (!workflow || !input.step || input.step > workflow.steps.length) return undefined
  return { ...begin(workflow, input.task ?? "", providerOf(input.task ?? "", nodes)), step: input.step - 1 }
}

export function menu(book: Book) {
  return `Workflows: ${book.workflows.map((item) => `${item.id} (${item.title})`).join("; ")}. Start one with task, or with workflow to choose it yourself.`
}

/** What a run says when it starts: the whole way in one line, and what else would fit. */
export function opening(run: Run, ranked: ReturnType<typeof rank>) {
  const others = ranked.filter((item) => item.workflow.id !== run.workflow.id).slice(0, 2)
  return [
    `${run.workflow.title} (${run.workflow.id}): ${run.workflow.steps.map((step, index) => `${index + 1} ${step.title}`).join(", ")}.`,
    run.workflow.inputs ? `Needs from the user: ${run.workflow.inputs}. Ask only if it is missing.` : "",
    others.length
      ? `If that is not what the user wants: ${others.map((item) => `${item.workflow.id} (${item.workflow.title})`).join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join("\n")
}

/** One step without its guidance: what to do, with what, and how to go on. */
export function card(
  book: Book,
  run: Run,
  skills: ReturnType<typeof skillsOf>,
  installed: ReadonlyMap<string, Graph.Node>,
) {
  const step = run.workflow.steps[run.step]
  const contracts = skills.found.flatMap((name) => (book.skills[name] ? [{ name, ...book.skills[name] }] : []))
  const main = contracts[0]
  const needs = contracts.flatMap((item) => item.needs ?? []).filter((name) => !installed.has(name))
  const changed = contracts.filter(
    (item) => item.version && installed.get(item.name)?.version?.split(".")[0] !== item.version,
  )
  const tools = [...new Set(contracts.flatMap((item) => item.tools))]
  return [
    `## Step ${run.step + 1} of ${run.workflow.steps.length}: ${step.title}${step.optional ? " (optional)" : ""}`,
    `Result: ${step.result}.`,
    tools.length ? `Tools: ${tools.join(", ")} (those you have).` : "",
    main?.approval ? `Agreement: ${main.approval}` : "",
    main ? `Check: ${main.check}` : "",
    skills.missing.length || !skills.found.length
      ? `No installed skill covers this step${skills.missing.length ? ` (${skills.missing.join(", ")} is missing)` : ""}. Work towards the result, or skip it.`
      : "",
    needs.length ? `Not installed, so do without: ${needs.join(", ")}.` : "",
    ...changed.map(
      (item) =>
        `${item.name} is another version than this workflow was written for. Where they differ, follow the skill.`,
    ),
    step.waits
      ? `Then stop and wait for the user. After their answer call cloudforge_superpower with ${next(run)}.`
      : `Then call cloudforge_superpower with ${next(run)}.`,
  ].filter(Boolean)
}

function next(run: Run) {
  return JSON.stringify({ workflow: run.workflow.id, step: run.step + 1, outcome: "done", note: "what came out of it" })
}

export function recovery(book: Book, run: Run, state: "again" | "give-up") {
  const step = run.workflow.steps[run.step]
  const fails = skillsOf(step, run.provider, new Set(Object.keys(book.skills))).found.flatMap(
    (name) => book.skills[name].fails ?? [],
  )
  if (state === "again")
    return [
      `Step ${run.step + 1} (${step.title}) did not work. ${fails.join(" ") || "Read the message, change one thing and try once more."}`,
      `Then call cloudforge_superpower with ${next(run)}, or with outcome failed again.`,
    ].join("\n")
  return `Step ${run.step + 1} (${step.title}) failed ${run.tries} times. Do not try it a third way. Tell the user in one or two sentences what does not work and what they can do, and ask whether to skip it (outcome skipped) or stop (stop true).`
}

export function progress(run: Run) {
  return [
    `${run.workflow.title}: step ${run.step + 1} of ${run.workflow.steps.length}.${run.task ? ` Task: ${run.task.replace(/\s+/g, " ").slice(0, 200)}` : ""}`,
    ...history(run),
  ]
}

export function finished(run: Run) {
  return [
    `${run.workflow.title}: all steps are through.`,
    ...history(run),
    "Tell the user the result in a few sentences: what there is now and what is left for them.",
  ].join("\n")
}

export function stopped(run: Run) {
  return [
    `${run.workflow.title} stopped at step ${run.step + 1} (${run.workflow.steps[run.step].title}).`,
    ...history(run),
    "Changes that were already made stay. Each can be undone in the Restore Center.",
  ].join("\n")
}

/** Everything known about one skill, for an agent or a person choosing one. */
export function describe(book: Book, name: string, installed: ReadonlyMap<string, Graph.Node>) {
  const id = [name, `cloudforge-${name}`].find((item) => installed.has(item) || book.skills[item])
  if (!id) return `There is no skill "${name}". Skills: ${[...installed.keys()].join(", ")}.`
  const node = installed.get(id)
  const contract = book.skills[id]
  const used = book.workflows.filter((item) => item.steps.some((step) => names(step, id))).map((item) => item.id)
  return [
    `${id}${node?.version ? ` ${node.version}` : ""}: ${node?.summary ?? "not installed"}`,
    ...(contract
      ? [
          `Takes: ${contract.inputs}${contract.optional ? ` (optional: ${contract.optional})` : ""}.`,
          `Gives: ${contract.outputs}.`,
          contract.tools.length ? `May use: ${contract.tools.join(", ")}.` : "",
          contract.approval ? `Agreement: ${contract.approval}` : "",
          `Check: ${contract.check}`,
          contract.fails ? `If it fails: ${contract.fails}` : "",
          contract.needs?.length
            ? `Needs: ${contract.needs.map((item) => `${item}${installed.has(item) ? "" : " (not installed)"}`).join(", ")}.`
            : "",
          `Clouds: ${contract.providers?.join(", ") ?? "all"}.`,
        ]
      : ["It has no contract, so use it as guidance only."]),
    used.length ? `Workflows: ${used.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n")
}

function names(step: Step, id: string) {
  return [step.skill, ...(step.also ?? [])].some((name) => {
    const [before, after] = name.split("{provider}")
    return after === undefined ? name === id : id.startsWith(before) && id.endsWith(after)
  })
}
