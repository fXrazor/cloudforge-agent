---
name: cloudforge-live-editing
description: Work on one architecture with several agents at once, without overwriting each other.
version: 1.6.0
---

# Live editing

Work on one architecture with several agents at once, without overwriting each other. It needs the cloudforge_live_* tools and the user's switch in the Agents tab.

## Lead several agents

This is for the CloudForge Agents window only, and only when the user asked for several agents. The chat beside the canvas hands parts to CloudForge's own agents with cloudforge_ask_agents, and sends the user to that window for the rest.

Who takes a part:

- A review or the pages of the design: the subagents reviewer and writer, and the agents the user added. They answer inside this chat, so they are the fastest. Start those that do not need each other in one turn.
- Another program that the user names, such as Codex or Claude, or a second CloudForge Agent for a separate area: a worker in a chat of its own. The user can watch it, talk to it and answer its questions there.

Start a worker with this command. For several, start them from one shell command so that they start at the same time:

    orca orchestration worker-start --environment local --worktree current --agent codex --task-title '<title>' --spec '<task>'

The names for --agent are opencode2 (CloudForge Agent), codex and claude; `orca agent installed` lists the rest. If there is no command orca, use the program in the environment variable ORCA_CLI_COMMAND in its place, and without either say that this chat cannot start other agents and work alone. Then end your turn: each report comes back as a message. A worker that asks you something gets its answer with `orca orchestration reply --id <message id> --body '<answer>'`, and more work with `orca orchestration send --to dispatch:<dispatch id> --subject '<title>' --body '<message>'`. Only when something fails or is not covered here, read `orca skills get orchestration`.

Write each task so that it stands on its own, because a worker does not see this chat: what the user wants, the blocks it may change by address, the names that others refer to, what to leave alone, and what to report. Split by blocks, not by files. All of them work in the current workspace, because live editing keeps them apart there and the user sees it on one canvas. A copy of the files in another worktree is not on the canvas. When live editing is off, workers may review and advise, but let only one agent change the design: proposals of several would replace each other. Ask the user to switch it on if several have to build.

Some parts need others. Start a review when what it reviews is there, and give the runbook to the writer with what the review found. Pass on only what the next one needs from a report, not the whole report. Two to four agents are enough, and never more than there are separate parts.

A whole project from nothing: decide the design yourself, build it with cloudforge_project and name its pages there, so that Builders and the Writer work at the same time and one change comes out. Then hand out what is left, such as a review by the reviewer or by a program the user named, and make the changes that come out of it.

When all have reported, check what came together, decide where they disagree, and tell the user in a few sentences who did what and what is still open. Call the window CloudForge Agents when you talk to the user, never by the name of the program.

## See who works where

Call cloudforge_live_status first. It says whether live editing is on, which blocks others hold, which multi-agent build parts (`stagedParts`) are waiting, and recent handoff notes (`changes`). Choose work that touches other blocks. When several agents build one large design together, each agent stages its layer with `cloudforge_build(part: "<name>", batch: "<optional-batch>")`, leaves a short `handoff` note (with resource `addresses`) in `cloudforge_live_status`, and one agent assembles and validates everything atomically with `cloudforge_build(finish: true, batch: "<optional-batch>")`. When live editing is off, builds still become reviewable proposals.

## Claim, read, edit

Claim only the blocks you will change now, read them, then make small edits: one block or one value at a time. `cloudforge_explore` gives the text of a block with its id and its version, and an edit takes both, so a block you just found needs no second read. Use `cloudforge_live_read` after somebody else was there. Use `rename` for a new name, so references follow. Pass `release: true` on `cloudforge_live_edit` to apply your edit and release claims on touched blocks in one step (claims from silent/hung agents also expire automatically after 3 minutes).

## Work on the drawing

`cloudforge_live_canvas` changes the visual drawing (layout, frames, notes, ERD tables, mind maps, Kanban boards, Mermaid diagrams) and never touches Terraform. Use `op: "look"` (add `picture: true` for a live WebP canvas screenshot) and `op: "how"` anytime — even while live editing is off or when the canvas tab is behind CloudForge Agents. `"look"` returns the live camera `viewport`, marks visible items with `inView: true`, supports `words: "in view"` or `"selected"`, shows what the user currently selected, and lists `layout.hardToRead` + ready-to-send `layout.suggestedEdits`. Send `op: "edit"` (works directly in Workbench Chat and whenever Live editing is on in CloudForge Agents) with BOTH `note` and a non-empty `edits` array (e.g. `[{"do":"lay_out","on":"all"}]` or `[{"do":"move","on":"<address>","near":"<other>","side":"right"}]`), plus `show: true` to gently pan off-screen edited items into view: the edits of one call are one `Ctrl+Z` undo step and elements glide smoothly while the person watches. Keep things where the person put them unless asked to tidy. Every edit reply returns `remainingHardToRead` — stop once it reaches `0`.

## When an edit is refused

"Changed since you read it" means someone else, a person or an agent, was there: read it again and decide whether your change still makes sense. "Claimed" means leave it: do other work or tell the user. Never write the same thing under another name to get around it. "The checks found mistakes in the design" means that nothing was written: correct what it lists. It says each mistake once and takes the same edits the second time, with a warning.

## Hand over

The next agent finds your blocks and pages in the index by itself, with who made them, so write no separate list of files. It cannot know why you did something: put that in a page about the architecture, with the addresses in it. End with what you changed, by address, what you left for others and what should be checked. Every edit can be undone in the Restore Center; say so when something did not turn out well.
