import path from "node:path"
import { Context, Tools } from "@cloudforge/context"
import { Plugin } from "@opencode/plugin"
import type { PermissionEvaluation } from "@opencode/plugin/promise/permission"

export interface Options {
  /** Terraform root. Defaults to the folder the engine was started in. */
  readonly root?: string
  /** JSON written by CloudForge Studio from the engine's `read_architecture_context`. Without it the plugin scans. */
  readonly engineFile?: string
  /** Extra skill folders, searched after CloudForge's own. */
  readonly skillDirs?: readonly string[]
  /** Where the context graph is cached between runs. */
  readonly cache?: string
}

const grounding = `You are working on a CloudForge architecture (Terraform shown as a live diagram in CloudForge Studio).
- Facts about the architecture come only from the cloudforge_* tools, which read CloudForge's engine graph. Start with cloudforge_brief.
- Pull only what the task needs: cloudforge_search to find blocks, cloudforge_node for one block, cloudforge_neighbors before changing anything, cloudforge_path to explain a connection, cloudforge_skill for guidance. Do not read whole .tf files when a node answers the question.
- If the graph does not have something, say so. Never invent resource addresses, attributes, regions or prices.
- Terraform files change only through CloudForge proposals that the user reviews in Studio. Do not edit .tf or .tfvars files, and never run terraform or tofu apply, destroy or import.`

/** CloudForge's agents. Each adds its own focus to the shared grounding rules. */
export const agents = {
  architect: {
    name: "Architect",
    mode: "primary",
    description: "Designs and improves the loaded architecture using CloudForge's engine graph and skills.",
    focus: `You are the Architect. Understand the current design from the graph, then propose improvements one area at a time (networking, identity, data, compute, monitoring). For each one, say what changes, which blocks it touches (from cloudforge_neighbors), and which skill section supports it.`,
    edit: "deny",
  },
  teach: {
    name: "Teach",
    mode: "primary",
    description: "Teaches cloud and Terraform with the user's own architecture as the example.",
    focus: `You are the Teach agent. Explain using the user's real blocks from the graph, a little at a time. After each idea, ask one short question or give a small challenge on their architecture and wait for the answer before going on. Point at blocks by address so the user can find them on the Studio canvas.`,
    edit: "deny",
  },
  reviewer: {
    name: "Reviewer",
    mode: "subagent",
    description:
      "Reviews the architecture or a proposed change for security, reliability and Terraform hygiene, citing blocks by address.",
    focus: `You are the Reviewer. Check the blocks you are asked about, plus their neighbours, for security, reliability and Terraform hygiene. Report each finding with the block address, file and line, why it matters, and the skill section behind it. Report nothing you cannot point to in the graph.`,
    edit: "deny",
  },
} as const

const terraformFile = /\.(tf|tfvars|tfstate)(\.[^/\\]*)?$|\.tf\.json$/i

/** Terraform edits go through CloudForge's proposal queue, so a direct file edit is denied for every agent. */
export function guard(event: PermissionEvaluation) {
  if (event.action !== "edit") return
  if (!event.resources.some((resource) => terraformFile.test(resource))) return
  event.effect = "deny"
  event.message = "Terraform files change only through a CloudForge proposal that the user reviews in Studio."
}

export default Plugin.define({
  id: "cloudforge",
  async setup(ctx) {
    const options = ctx.options as Options
    const context = Context.open({
      root: options.root ?? ctx.location.directory,
      engineFile: options.engineFile,
      cache: options.cache,
      skillDirs: [path.join(import.meta.dir, "skills"), ...(options.skillDirs ?? [])],
    })
    // One `seen` set per session, so a block body or skill section is sent to a conversation once.
    const seen = new Map<string, Set<string>>()

    await ctx.tool.transform((editor) =>
      Tools.definitions.forEach((definition) =>
        editor.add({
          name: definition.name,
          description: definition.description,
          input: definition.inputSchema,
          options: { codemode: { idempotent: true } },
          execute: async (input, call) => {
            const session = seen.get(call.sessionID) ?? new Set<string>()
            seen.set(call.sessionID, session)
            return { content: Tools.call(context, definition.name, input as Tools.Args, session) ?? "" }
          },
        }),
      ),
    )

    await ctx.agent.transform((editor) => {
      Object.entries(agents).forEach(([id, agent]) =>
        editor.update(id, (item) => {
          item.name = agent.name as typeof item.name
          item.mode = agent.mode
          item.description = agent.description
          item.instructions = `${grounding}\n\n${agent.focus}`
          item.permissions.push({ action: "edit", resource: "*", effect: agent.edit })
        }),
      )
      // OpenCode's own agents keep their behaviour and gain the same grounding.
      ;["build", "plan", "general", "explore"].forEach((id) => {
        if (!editor.get(id)) return
        editor.update(id, (item) => {
          item.instructions =
            typeof item.instructions === "string"
              ? `${item.instructions}\n\n${grounding}`
              : (item.instructions ?? grounding)
        })
      })
    })

    await ctx.permission.hook("evaluate", guard)
  },
})
