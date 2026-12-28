# @cloudforge/agent-plugin

CloudForge's OpenCode plugin, loaded by `@cloudforge/agent-engine` through the `plugins` config entry.

- Registers the context graph tools from `@cloudforge/context` (`cloudforge_brief`, `cloudforge_search`,
  `cloudforge_node`, `cloudforge_neighbors`, `cloudforge_path`, `cloudforge_skill`, `cloudforge_superpower` and others), with one "already sent" set per
  session.
- Adds the Architect, Troubleshooter and Teach agents and the Reviewer and Builder subagents. They cannot edit files. OpenCode's own agents keep
  their behaviour and get the same grounding rules: facts come from the graph, say when something is not there,
  Terraform changes go through CloudForge proposals. A change that takes nothing out lands by itself; for one that does, the
  agent asks in the chat and calls `cloudforge_apply_change` after a yes.
- Denies every direct edit of `.tf`, `.tfvars`, `.tfstate` and `.tf.json` files, for every agent, through the
  `permission.evaluate` hook. Applying stays blocked by the engine's shell policies.
- Ships CloudForge's skills in `skills/`, searched section by section rather than loaded whole. Eight of them
  (`cloudforge-mcp-workflow`, `-learning-lab`, `-diagram-authoring`, `-visual-layout` and the four `-topology-*`) are
  generated from `service/src/skills.rs` in cloudforge-backend; keep the two in step. The others are written here.
- Routes work of more than one step with `cloudforge_superpower` (see below).

## One index for all agents

`cloudforge_explore` comes from CloudForge's service (`service/src/project_index` in cloudforge-backend), over the same MCP
connection as `cloudforge_build`. One question returns the Terraform and the pages themselves, what they are connected to and
what a change reaches; without a query it is a map with who built what, what waits for the user and what is unfinished. The
service makes it from the files, so agents write nothing for it. The graph tools of `@cloudforge/context` stay for chats
where the service is not there. The rules for its use are in `grounding` (`index.ts`) and in four skills.

## Several architectures

An agent makes them with `cloudforge_new_architecture` and builds in each with `architecture` on `cloudforge_build` and
`cloudforge_project`; it documents them with `cloudforge_write_page`. All three come from the service
(`service/src/own_projects.rs`), and only CloudForge's own agents get them. The workflow `build-several` and the section
"Several architectures" of `cloudforge-mcp-workflow` hold the steps.

## One agent or several

The chat beside the canvas is one agent. Everything with several agents belongs in the CloudForge Agents window. `grounding` in `choices.ts`
tells each agent which of the two it is in (`only`), and "Lead several agents" in `cloudforge-live-editing` says how one leads
others with the window's own program. Do not add orchestration to the chat. `cloudforge_project` is not that: it is one
request of one agent, written in parts to save time.

## Whole projects

`cloudforge_project` (`project.ts`) builds a project of several layers in about the time of its largest part. The
Architect only plans: the parts, and the address of every block in each. One Builder per part then writes at the same
time, in a session of its own with a short prompt and one tool. The service keeps each part (`cloudforge_build` with
`part`), and the Architect joins them with one `cloudforge_build` call with `finish`, which makes a single change for the
user to apply. The hooks in `project.ts` put in the title and the part, so a Builder can neither overwrite the work of
another nor finish the design. Stopping the chat stops the Builders.

The option `helperModel` (`{ providerID, id }`) lets the Builders use a faster or cheaper model than the chat.

## Agents of your own

Every Markdown file in the folders of `agentDirs` becomes an agent, in the format of OpenCode's agent files: `name`,
`description`, `tools` and `permission` in the front matter, the instructions below it (`own-agents.ts`). It gets
CloudForge's grounding rules too. A file can switch tools off and never on, its `model` is not used (the person picks
one in CloudForge), and an id that is taken gets `my-` in front. `README.md` and names that start with `_` are skipped.

To add an agent for everyone, add it to `agents` in `index.ts`.

## CloudForge Superpower

A router over the skills, not one more large prompt. `skills/cloudforge-superpower/workflows.json` holds the workflows
and a contract for every skill: what it takes and gives, the tools it may use, when a person has to agree, how to check
the result, what to do when it fails, the skills it needs, the clouds it covers and the major version it was written
for. `packages/cloudforge-context/src/superpower.ts` picks a workflow by words (no model, no network), then hands out one
step at a time with only the skill sections of that step.

- **Start** with `task`. **Report** with `outcome` (`done`, `failed`, `skipped`) and a `note`. **End** with `stop`.
  Without arguments it shows the trace. `about` describes one skill.
- A failed step gives its recovery text once. After the second failure the agent tells the user instead of trying on.
- Every answer names the exact next call. That call also restores the run when the tool server was started again.
- A workflow gives no rights. Live editing, proposals, canvas edits and the Terraform guard keep their own checks.
- **Add a workflow**: put a `workflows.json` beside a `SKILL.md` in a skill folder (`skillDirs`). It can add workflows
  and contracts and cannot replace CloudForge's own. `{provider}` in a skill name becomes the topology skill of the
  task's cloud. `bun test` in `packages/cloudforge-context` checks that every skill, section and tool exists.

Options (`ctx.options`): `root`, `engineFile`, `skillDirs`, `cache`, `commentsFile` (canvas comments shared with CloudForge Studio), `agentDirs`, `helperModel`. See `index.ts`.
