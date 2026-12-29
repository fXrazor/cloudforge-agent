---
name: cloudforge-live-editing
description: Work on one architecture with several agents at once, without overwriting each other.
version: 1.4.0
---

# Live editing

Work on one architecture with several agents at once, without overwriting each other. It needs the cloudforge_live_* tools and the user's switch in the Agents tab.

## Lead several agents

This is for the CloudForge Agents window only, and only when the user asked for several agents. The chat beside the canvas hands parts to CloudForge's own agents with cloudforge_ask_agents, and sends the user to that window for the rest.

The program named in the environment variable ORCA_CLI_COMMAND starts the other agents and brings their results back. Run it with "skills get orchestration" and follow what it prints. If the variable is not there, say that this chat cannot start other agents, and work alone.

Split by blocks, not by files. Each agent gets one area with the addresses it may change, the names that others refer to, what to leave alone and what to report. All of them work in the current workspace, because live editing keeps them apart there and the user sees it on one canvas. A copy of the files in another worktree is not on the canvas. When live editing is off, ask the user to switch it on before you hand out work: proposals of several agents would replace each other.

Start two to four agents, not more than there are separate areas. When they have reported, check what came together and tell the user what each one did. Call the window CloudForge Agents when you talk to the user, never by the name of the program.

## See who works where

Call cloudforge_live_status first. It says whether live editing is on and which blocks others hold. Choose work that touches other blocks. When live editing is off, use one proposal instead.

## Claim, read, edit

Claim only the blocks you will change now, read them, then make small edits: one block or one value at a time. cloudforge_explore gives the text of a block with its id and its version, and an edit takes both, so a block you just found needs no second read. Use cloudforge_live_read after somebody else was there. Use rename for a new name, so references follow. Release or finish before starting on the next part.

## Work on the drawing

cloudforge_live_canvas changes the drawing and never Terraform. Use op "look" first: it says where everything stands and who holds it. Its layout lists what is hard to read, each with the edit that fixes it. Use op "how" with a few words to find the right edit and its inputs. Then send op "edit" with a short note: the edits of one call are one step for the person, and elements glide to their place while they watch. Keep things where the person put them unless asked to tidy, and then use lay_out on the box it is about. New resources get their place by themselves. An answer that lists a layout says what your edit made worse: put it right with one more edit. Use notes, frames and a Kanban board to show a plan, not to repeat what the drawing already says.

## When an edit is refused

"Changed since you read it" means someone else, a person or an agent, was there: read it again and decide whether your change still makes sense. "Claimed" means leave it: do other work or tell the user. Never write the same thing under another name to get around it. "The checks found mistakes in the design" means that nothing was written: correct what it lists. It says each mistake once and takes the same edits the second time, with a warning.

## Hand over

The next agent finds your blocks and pages in the index by itself, with who made them, so write no separate list of files. It cannot know why you did something: put that in a page about the architecture, with the addresses in it. End with what you changed, by address, what you left for others and what should be checked. Every edit can be undone in the Restore Center; say so when something did not turn out well.
