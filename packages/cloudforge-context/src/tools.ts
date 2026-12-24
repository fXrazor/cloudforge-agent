export * as Tools from "./tools.js"

import type { Comments } from "./comments.js"
import type { Context } from "./context.js"
import type { Graph } from "./graph.js"
import { Quiz } from "./quiz.js"
import type { Rules } from "./rules.js"
import type { Superpower } from "./superpower.js"

const kinds = [
  "file",
  "resource",
  "data",
  "module",
  "variable",
  "output",
  "provider",
  "diagnostic",
  "area",
  "skill",
  "section",
]
const kindList = {
  type: "array",
  items: { type: "string", enum: kinds },
  description: "Only return these kinds of node.",
}
const budget = { type: "integer", minimum: 200, maximum: 8000, description: "Most tokens to return." }

/**
 * One definition per retrieval tool, shared by the OpenCode plugin and the MCP server so every harness (OpenCode,
 * Claude, Codex) sees the same names, words and limits.
 */
export const definitions = [
  {
    name: "cloudforge_brief",
    description:
      "Start here. A short map of the loaded CloudForge architecture: counts, providers, areas, most connected blocks, diagnostics and how many skills exist. Costs a few hundred tokens.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "cloudforge_search",
    description:
      "Find blocks, files, diagnostics, areas or skill sections by words, addresses or resource types (for example 'storage account', 'azurerm_subnet.app', 'private endpoint'). Returns one line per hit.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        kinds: kindList,
        limit: { type: "integer", minimum: 1, maximum: 50 },
        budget,
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_node",
    description:
      "One block or node in full: location, what it uses, what uses it, and its Terraform text with secrets masked. Takes an address such as 'azurerm_subnet.app', 'var.location' or 'module.network'.",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "string" }, budget },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_neighbors",
    description:
      "Blocks connected to one block, up to three hops away, one line each. Use it to see the impact of a change before proposing it.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string" },
        depth: { type: "integer", minimum: 1, maximum: 3 },
        kinds: kindList,
        budget,
      },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_path",
    description: "How two blocks are connected through references, as a chain of addresses.",
    inputSchema: {
      type: "object",
      properties: { from: { type: "string" }, to: { type: "string" } },
      required: ["from", "to"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_skill",
    description:
      "The skill sections that match a task (for example 'hub spoke peering', 'terraform test', 'module refactor'). Returns only the matching sections, not whole skills.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, budget },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_superpower",
    description:
      "For a task with more than one step (an exam question, designing or improving an architecture, a lab, fixing a problem, documentation, working with other agents): picks the workflow and gives one step at a time, with only the guidance and tools of that step. Start with the user's words as task. After each step call it with outcome. Without arguments it shows where the work is. Not for a question you can answer directly.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", maxLength: 8000, description: "What the user wants, in their words." },
        workflow: { type: "string", description: "Take this workflow instead of the best match." },
        step: { type: "integer", minimum: 1, description: "The step the outcome is about." },
        outcome: { type: "string", enum: ["done", "failed", "skipped"] },
        note: { type: "string", maxLength: 300, description: "One line: what came out of the step, or why it failed." },
        stop: { type: "boolean", description: "End the workflow, because the user wants something else." },
        about: { type: "string", description: "A skill name, to see what it takes, gives, needs and may use." },
        budget,
      },
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_review",
    description:
      "Run CloudForge's rule packs (security, reliability, cost, naming, tagging for Azure, AWS and Google Cloud) over the architecture, one area, file or block. Use it for 'improve this architecture' and reviews: findings are facts from fixed rules, with file and line.",
    inputSchema: {
      type: "object",
      properties: {
        categories: {
          type: "array",
          items: { type: "string", enum: ["security", "reliability", "cost", "naming", "tagging"] },
          description: "Only these categories.",
        },
        ref: { type: "string", description: "A block address, area id (such as 'area:networking') or file name." },
        budget,
      },
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_impact",
    description:
      "What-if: every block that depends on a block, directly or through others, and the files involved. Use it before proposing to change, rename or remove something.",
    inputSchema: {
      type: "object",
      properties: { ref: { type: "string" }, depth: { type: "integer", minimum: 1, maximum: 6 }, budget },
      required: ["ref"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_comment",
    description:
      "Pin a comment to a block on the CloudForge Studio canvas, where the user sees it next to the resource, or reply to an existing comment. Use it to point at review findings, explain a design choice or ask the user about one block. It never changes Terraform. One short comment per block and topic. To change the drawing or the design (rename, connect, move, style, add, document), send `edits` from cloudforge_canvas with it: the user sees every change and applies them with one button.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "The block address to comment on, such as 'azurerm_subnet.app'." },
        text: { type: "string", description: "The comment, one or two sentences." },
        severity: { type: "string", enum: ["info", "suggestion", "warning", "risk"] },
        reply_to: { type: "string", description: "A comment id from cloudforge_comments, to reply instead." },
        edits: {
          type: "array",
          maxItems: 60,
          items: {
            type: "object",
            properties: { do: { type: "string" } },
            required: ["do"],
            additionalProperties: true,
          },
          description:
            'Changes to propose, such as [{"do":"connect","from":"this","to":"azurerm_linux_virtual_machine.web"}]. Look the edits up with cloudforge_canvas first.',
        },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_canvas",
    description:
      "Look up how to change the drawing on the CloudForge Studio canvas: every edit it knows, with inputs and an example. Search in plain words, such as 'connect two blocks', 'sticky note' or 'swimlanes'; leave query out for the full list. It changes nothing.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What you want to change, or the name of an edit." },
        budget,
      },
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_quiz",
    description:
      "Open a multiple-choice quiz in AI Studio that the user answers by clicking. Studio keeps the score and explains each answer from `why`. Use it when the user asks to be quizzed or tested. Look the blocks up first: every address a question names must exist. Write at the level of a professional certification exam: each question gives a situation with settings and limits and asks what to do, so that the user has to combine facts. Never ask what a service is or what a word means. Wrong options are what an experienced colleague could propose, each wrong for one stated reason, and only one option may be right.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What the quiz is about, in a few words." },
        questions: {
          type: "array",
          minItems: 1,
          maxItems: Quiz.limits.questions,
          items: {
            type: "object",
            properties: {
              question: { type: "string" },
              options: { type: "array", items: { type: "string" }, minItems: 2, maxItems: Quiz.limits.options },
              answer: { type: "integer", minimum: 0, description: "Position of the right option, counted from 0." },
              why: { type: "string", description: "The rule that decides, then why each other option fails here." },
              topic: { type: "string", description: "The skill it tests, such as 'Subnets'. Used for weak areas." },
            },
            required: ["question", "options", "answer", "why"],
            additionalProperties: false,
          },
        },
      },
      required: ["questions"],
      additionalProperties: false,
    },
  },
  {
    name: "cloudforge_comments",
    description:
      "The comments on the Studio canvas, from agents and from the user, with their replies. Check them when the user mentions a comment or asks you to look at the canvas.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "Only comments on this block." },
        resolved: { type: "boolean", description: "Include resolved comments." },
        budget,
      },
      additionalProperties: false,
    },
  },
] as const

/** Tools that must not run twice for one call: comments, quizzes and the steps of a workflow. The rest only reads. */
export const writes = new Set<string>(["cloudforge_comment", "cloudforge_quiz", "cloudforge_superpower"])

export type Name = (typeof definitions)[number]["name"]

export interface Args extends Superpower.Input {
  readonly query?: string
  readonly kinds?: readonly Graph.Kind[]
  readonly limit?: number
  readonly ref?: string
  readonly depth?: number
  readonly from?: string
  readonly to?: string
  readonly categories?: readonly Rules.Category[]
  readonly text?: string
  readonly severity?: Comments.Severity
  readonly reply_to?: string
  readonly resolved?: boolean
  readonly edits?: readonly unknown[]
  readonly title?: string
  readonly questions?: readonly unknown[]
}

export function call(context: Context.Instance, name: string, args: Args, seen?: Set<string>, author?: string) {
  if (name === "cloudforge_brief") return context.brief()
  if (name === "cloudforge_search") return context.search({ ...args, query: args.query ?? "" })
  if (name === "cloudforge_node") return context.node({ ...args, ref: args.ref ?? "" }, seen)
  if (name === "cloudforge_neighbors") return context.neighbors({ ...args, ref: args.ref ?? "" })
  if (name === "cloudforge_path") return context.path({ from: args.from ?? "", to: args.to ?? "" })
  if (name === "cloudforge_review") return context.review(args)
  if (name === "cloudforge_impact") return context.impact({ ...args, ref: args.ref ?? "" })
  if (name === "cloudforge_comment")
    return context.comment({
      ref: args.ref,
      text: args.text ?? "",
      severity: args.severity,
      replyTo: args.reply_to,
      author,
      edits: args.edits,
    })
  if (name === "cloudforge_quiz") return context.quiz({ title: args.title, questions: args.questions, author })
  if (name === "cloudforge_canvas") return context.canvas(args)
  if (name === "cloudforge_comments") return context.comments(args)
  if (name === "cloudforge_superpower") return context.superpower(args, seen)
  if (name === "cloudforge_skill") return context.skill({ ...args, query: args.query ?? "" }, seen)
  return undefined
}
