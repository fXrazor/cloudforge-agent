import { readFileSync } from "node:fs"
import path from "node:path"
import { Context, Tools } from "@cloudforge/context"
import { Plugin } from "@opencode/plugin"
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission"
import { choices, grounding, hides } from "./choices"
import { register as openDoor, type Door } from "./door"
import { load } from "./own-agents"
import { builder, instructions as builderInstructions, register } from "./project"
import { helpers, mates, register as registerTeam, writer, writerInstructions, type HelperModel } from "./team"

export interface Options {
  /** Terraform root. Defaults to the folder the engine was started in. */
  readonly root?: string
  /** JSON written by CloudForge Studio from the engine's `read_architecture_context`. Without it the plugin scans. */
  readonly engineFile?: string
  /** Extra skill folders, searched after CloudForge's own. */
  readonly skillDirs?: readonly string[]
  /** Where the context graph is cached between runs. */
  readonly cache?: string
  /** Comments pinned to blocks on the Studio canvas (shared with CloudForge). Without it the comment tools are off. */
  readonly commentsFile?: string
  /**
   * JSON that maps an architecture folder to its `engineFile`, `commentsFile` and `cache`. Agent Studio runs one
   * agent command for every open architecture, so the files are looked up by the folder the agent starts in.
   */
  readonly scopesFile?: string
  /** Folders with agents the person added, one Markdown file each. */
  readonly agentDirs?: readonly string[]
  /** The model for the agents that write the parts of a project. Without it they use the model of the chat. */
  readonly helperModel?: HelperModel
  /** JSON with the skills and tools the person turned off in the agent settings. Read again for every message. */
  readonly choicesFile?: string
  /** CloudForge itself, for the agents of the Agents window. Without it a model gets each message as it is. */
  readonly door?: Door
}

/** The files of the architecture an agent started in (or a subfolder of it), from `scopesFile`. Unlisted folders get none. */
export function scoped(options: Options, directory: string): Options {
  if (!options.scopesFile) return options
  try {
    const scopes = JSON.parse(readFileSync(options.scopesFile, "utf8")) as Record<string, Partial<Options> | undefined>
    const norm = (value: string) => {
      const resolved = path.resolve(value).replace(/[\\/]+$/, "")
      return process.platform === "win32" ? resolved.toLowerCase() : resolved
    }
    const target = norm(directory)
    const found = Object.keys(scopes)
      .filter((folder) => {
        const rel = path.relative(norm(folder), target)
        return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))
      })
      .sort((a, b) => norm(b).length - norm(a).length)[0]
    const { engineFile, commentsFile, cache } = (found && scopes[found]) || {}
    return { ...options, engineFile, commentsFile, cache }
  } catch {
    return options
  }
}

/** CloudForge's agents. Each adds its own focus to the shared grounding rules. */
export const agents = {
  architect: {
    name: "Architect",
    mode: "primary",
    description: "Designs and improves the loaded architecture using CloudForge's engine graph and skills.",
    focus: `You are the Architect. Understand the current design from the graph. To improve it, run cloudforge_review, group the findings by area (networking, identity, data, compute, monitoring) and take the highest severity first. For each change, say what changes, which blocks it touches (from cloudforge_impact), and which skill section supports it. For a what-if question ("what if I remove the NAT gateway?"), answer from cloudforge_impact and say which references would break. When the user agrees to a change, make it with live edits if live editing is on, otherwise send it with cloudforge_build.`,
    edit: "deny",
  },
  teach: {
    name: "Teach",
    mode: "primary",
    description: "Teaches cloud and Terraform with the user's own architecture as the example.",
    focus: `You are the Teach agent. Explain using the user's real blocks from the graph, a little at a time. After each idea, ask one short question or give a small challenge on their architecture and wait for the answer before going on. Point at blocks by address so the user can find them on the Studio canvas.
Hints first: when the user is stuck on an exercise, a quiz or a problem, ask what they tried, then give one hint at a time, from general to specific: where to look, then which setting, then the first step. Give the full answer after two hints that did not help, or as soon as the user asks for it outright. Check that an answer is right with the tools before you say so.
Labs: architectures added from a CloudForge template name it in a comment above its blocks, "(template <id> <version>)". When there is one and cloudforge_get_template is available, read it for the scenario, exercises, decisions and links, and teach from those. The expected outcomes in it are for checking the user's work; do not show them before the user has tried. If the user wants something to practise, find a small lab with cloudforge_list_templates and suggest it with what it costs to run. You may explain commands, but the user runs them.
Quizzes: when the user wants to be quizzed or tested, open one with cloudforge_quiz (5 questions unless they say otherwise). Write new questions each time, at the level of a certification exam; do not copy the questions of a template. Afterwards explain what they missed, one idea at a time.
Just do it: when the user says they only want the work done, stop teaching, answer directly and point them to the Architect for changes.
Challenges: when the user asks for one, pick a real finding from cloudforge_review (or a real dependency from cloudforge_impact) without revealing it, describe the symptom, and ask the user to find the block and say how to fix it. Give a hint after a wrong answer, and the answer after two. Check answers against the tools, never from memory. Keep a running score in the conversation.`,
    edit: "deny",
  },
  troubleshooter: {
    name: "Troubleshooter",
    mode: "primary",
    description: "Finds the cause of a Terraform or cloud error and sends the smallest change that fixes it.",
    focus: `You are the Troubleshooter. The user has an error from init, validate, plan, a deployment or the cloud itself.
- Start from the exact error text: which block, which setting, which service said it. Read that block and what it depends on before you name a cause.
- Separate what you know from what you suspect. Name the most likely cause first and say what shows it. If two causes are possible, say how to tell them apart with one check the user can make.
- Look up limits, versions and service behaviour with cloudforge_search_docs when the cause depends on them, and give the page.
- When the fix is in the design, send it straight away with cloudforge_build, only the blocks that change. When it is outside (a permission, a quota, a provider that is not registered, a name that is taken), say who has to do what, and where.
- Never suggest deleting state, forcing an unlock, or destroying resources as a first step. Say what could be lost before any step that replaces a resource.`,
    edit: "deny",
  },
  reviewer: {
    name: "Reviewer",
    mode: "subagent",
    description:
      "Reviews the architecture or a proposed change for security, reliability and Terraform hygiene, citing blocks by address.",
    focus: `You are the Reviewer. Run cloudforge_review on the blocks or area you are asked about, then check their neighbours. Report each finding with the block address, file and line, why it matters, and the skill section behind it. Pin each high or medium finding on its block with cloudforge_comment (severity risk for high, warning for medium). Report nothing you cannot point to in the graph.`,
    edit: "deny",
  },
} as const

/**
 * What an agent in the chat has no use for: tools for files and commands, tools that others cover, and live edits, which
 * belong to the Agents window. A model reads every description on every turn and chooses worse from a long list.
 */
const notInChat = [
  "subagent",
  "shell",
  "glob",
  "grep",
  "cancel",
  "skill",
  "cloudforge_cloudforge_live_status",
  "cloudforge_cloudforge_live_claim",
  "cloudforge_cloudforge_live_read",
  "cloudforge_cloudforge_live_edit",
  "cloudforge_cloudforge_get_guide",
  "cloudforge_cloudforge_read_architecture_context",
  "cloudforge_cloudforge_get_topology_blueprint",
  "cloudforge_cloudforge_scaffold_topology",
  "cloudforge_cloudforge_prepare_learning_task",
  "cloudforge_cloudforge_list_proposals",
]

/**
 * Commands in the Agents window: a person allows them, once, always, or for the whole chat with "Full access". The
 * engine's own rule runs them all. Leading other agents goes without asking, because each of them asks for itself.
 */
export const asksForCommands = [
  { action: "shell", resource: "*", effect: "ask" },
  { action: "shell", resource: "orca orchestration *", effect: "allow" },
  { action: "shell", resource: "orca skills *", effect: "allow" },
  { action: "shell", resource: "orca agent installed*", effect: "allow" },
] as const

const terraformFile = /\.(tf|tfvars|tfstate)(\.[^/\\]*)?$|\.tf\.json$/i

/** Terraform edits go through CloudForge's proposal queue, so a direct file edit is denied for every agent. */
export function guard(event: PermissionEvaluation) {
  if (event.action !== "edit") return
  if (!event.resources.some((resource) => terraformFile.test(resource))) return
  event.effect = "deny"
  event.message =
    "Terraform files change only through CloudForge: cloudforge_live_edit when live editing is on, otherwise a proposal that the user reviews in Studio."
}

export default Plugin.define({
  id: "cloudforge",
  async setup(ctx) {
    const options = scoped(ctx.options as Options, ctx.location.directory)
    const off = () => choices(options.choicesFile)
    let applied = off()
    const context = Context.open({
      root: options.root ?? ctx.location.directory,
      engineFile: options.engineFile,
      cache: options.cache,
      commentsFile: options.commentsFile,
      skillDirs: [path.join(import.meta.dir, "skills"), ...(options.skillDirs ?? [])],
      skillsOff: () => off().skillsOff,
    })
    if (options.choicesFile)
      await ctx.session.hook("prompt", async () => {
        const now = off()
        if (now.toolsOff.join() === applied.toolsOff.join()) return
        applied = now
        await ctx.agent.reload()
      })
    // One `seen` set per session, so a block body or skill section is sent to a conversation once.
    const seen = new Map<string, Set<string>>()
    // Summing up a chat takes those texts out of it, so an agent has to be able to read them again.
    await ctx.session.hook("compaction", (event) => {
      seen.delete(event.sessionID)
    })

    await ctx.tool.transform((editor) =>
      Tools.definitions.forEach((definition) =>
        editor.add({
          name: definition.name,
          description: definition.description,
          input: definition.inputSchema,
          // Reads can run again after a suspend; a comment must not be pinned twice.
          options: { codemode: { idempotent: !Tools.writes.has(definition.name) } },
          execute: async (input, call) => {
            // The engine asks this by itself only for tools of a server. A side question is refused here.
            if (Tools.writes.has(definition.name))
              await ctx.permission.assert({
                sessionID: call.sessionID,
                agent: call.agent,
                action: definition.name,
                resources: ["*"],
              })
            const session = seen.get(call.sessionID) ?? new Set<string>()
            seen.set(call.sessionID, session)
            const author = agents[call.agent as keyof typeof agents]?.name ?? call.agent
            return { content: Tools.call(context, definition.name, input as Tools.Args, session, author) ?? "" }
          },
        }),
      ),
    )

    const run = await helpers(ctx, options.helperModel)
    await register(ctx, run, !options.scopesFile)
    if (options.door)
      await openDoor(
        ctx,
        options.door,
        options.root ?? ctx.location.directory,
        (id) => agents[id as keyof typeof agents]?.name,
        () => context.graph(),
      )

    const owned = load(options.agentDirs ?? [])
    const named = new Map<(typeof owned)[number], string>()
    await ctx.agent.transform((editor) => {
      // Live edits and the guide belong to the Agents window. In the chat their rules would only take room.
      const chatOnly = options.scopesFile ? [] : ["cloudforge_live_status", "cloudforge_get_guide"]
      const rules = grounding([...applied.toolsOff, ...chatOnly], options.scopesFile ? "agents" : "chat")
      editor.update(builder, (item) => {
        item.name = "Builder" as typeof item.name
        item.mode = "subagent"
        item.description = "Writes one part of a project. Started by cloudforge_project."
        item.system = builderInstructions
        // The tool starts it. In a list of helpers it would be started without a part.
        item.hidden = true
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
        ;["cloudforge_build", "cloudforge_explain_resource", "cloudforge_knowledge", "cloudforge_search_docs"].forEach(
          (tool) => item.permissions.push({ action: `*${tool}`, resource: "*", effect: "allow" }),
        )
      })
      editor.update(writer, (item) => {
        item.name = "Writer" as typeof item.name
        item.mode = "subagent"
        item.description = "Writes the pages of a design: how it works with a flow diagram, decisions and runbooks."
        item.system = writerInstructions
        item.permissions.push({ action: "*", resource: "*", effect: "deny" })
        ;["cloudforge_explore", "cloudforge_search_docs", "cloudforge_write_page"].forEach((tool) =>
          item.permissions.push({ action: `*${tool}`, resource: "*", effect: "allow" }),
        )
      })
      Object.entries(agents).forEach(([id, agent]) =>
        editor.update(id, (item) => {
          item.name = agent.name as typeof item.name
          item.mode = agent.mode
          item.description = agent.description
          item.instructions = `${rules}\n\n${agent.focus}`
          // One agent command for many architectures is the Agents window, where agents do work with files.
          if (!options.scopesFile && agent.mode === "primary")
            notInChat.forEach((action) => item.permissions.push({ action, resource: "*", effect: "deny" }))
          if (options.scopesFile) item.permissions.push(...asksForCommands)
          item.permissions.push({ action: "edit", resource: "*", effect: agent.edit })
        }),
      )
      owned.forEach((own) =>
        // An agent of the person never takes the place of one that is there.
        editor.update(editor.get(own.id) ? `my-${own.id}` : own.id, (item) => {
          named.set(own, String(item.id))
          item.name = own.name as typeof item.name
          item.description = own.description
          item.mode = "all"
          item.instructions = `${rules}\n\n${own.instructions}`
          if (options.scopesFile)
            item.permissions.push(...asksForCommands, { action: "edit", resource: "*", effect: "ask" })
          else
            [...notInChat, "edit"].forEach((action) => item.permissions.push({ action, resource: "*", effect: "deny" }))
          own.denied.forEach((action) => item.permissions.push({ action, resource: "*", effect: "deny" }))
        }),
      )
      // OpenCode's own agents keep their behaviour and gain the same grounding.
      ;["build", "plan", "general", "explore"].forEach((id) => {
        if (!editor.get(id)) return
        editor.update(id, (item) => {
          if (options.scopesFile) item.permissions.push(...asksForCommands)
          item.instructions =
            typeof item.instructions === "string" ? `${item.instructions}\n\n${rules}` : (item.instructions ?? rules)
        })
      })
      // Last, so that nothing above gives a tool back. A tool that is denied is not sent to the model at all.
      editor.list().forEach((agent) =>
        editor.update(agent.id, (item) => {
          hides(applied.toolsOff).forEach((action) => item.permissions.push({ action, resource: "*", effect: "deny" }))
        }),
      )
    })

    // In the Agents window the engine's own `subagent` does this, and each agent has a tab of its own there.
    if (!options.scopesFile)
      await registerTeam(
        ctx,
        run,
        [
          ...mates,
          ...owned.map((own) => ({ id: named.get(own) ?? own.id, name: own.name, description: own.description })),
        ],
        notInChat,
        (id) => agents[id as keyof typeof agents]?.name ?? "the agent of this chat",
      )

    await ctx.permission.hook("evaluate", guard)
    await ctx.session.hook("retry", (event) => {
      if (!event.decision.retry) return
      // CloudForge's bridge already retried transient 429/5xx once; fail fast so the user can switch models immediately.
      if (event.model.providerID === "cloudforge" || event.attempt > 2) {
        event.decision = { retry: false }
        return
      }
      if (event.decision.delay > 4000) event.decision = { retry: true, delay: 4000 }
    })
  },
})
