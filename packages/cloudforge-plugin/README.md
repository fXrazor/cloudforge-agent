# @cloudforge/agent-plugin

CloudForge's OpenCode plugin, loaded by `@cloudforge/agent-engine` through the `plugins` config entry.

- Registers the context graph tools from `@cloudforge/context` (`cloudforge_brief`, `cloudforge_search`,
  `cloudforge_node`, `cloudforge_neighbors`, `cloudforge_path`, `cloudforge_skill`), with one "already sent" set per
  session.
- Adds the Architect and Teach agents and the Reviewer subagent. They cannot edit files. OpenCode's own agents keep
  their behaviour and get the same grounding rules: facts come from the graph, say when something is not there,
  Terraform changes go through CloudForge proposals.
- Denies every direct edit of `.tf`, `.tfvars`, `.tfstate` and `.tf.json` files, for every agent, through the
  `permission.evaluate` hook. Applying stays blocked by the engine's shell policies.
- Ships CloudForge's built-in skills in `skills/`, searched section by section rather than loaded whole. They are
  generated from `service/src/skills.rs` in cloudforge-backend; keep the two in step.

Options (`ctx.options`): `root`, `engineFile`, `skillDirs`, `cache`, `commentsFile` (canvas comments shared with CloudForge Studio). See `index.ts`.
