---
name: cloudforge-live-editing
description: Work on one architecture with several agents at once, without overwriting each other.
version: 1.3.0
---

# Live editing

Work on one architecture with several agents at once, without overwriting each other. It needs the cloudforge_live_* tools and the user's switch in the Agents tab.

## See who works where

Call cloudforge_live_status first. It says whether live editing is on and which blocks others hold. Choose work that touches other blocks. When live editing is off, use one proposal instead.

## Claim, read, edit

Claim only the blocks you will change now, read them again with cloudforge_live_read, then make small edits: one block or one value at a time. Use rename for a new name, so references follow. Release or finish before starting on the next part.

## Work on the drawing

cloudforge_live_canvas changes the drawing and never Terraform. Use op "look" first: it says where everything stands and who holds it. Its layout lists what is hard to read, each with the edit that fixes it. Use op "how" with a few words to find the right edit and its inputs. Then send op "edit" with a short note: the edits of one call are one step for the person, and elements glide to their place while they watch. Keep things where the person put them unless asked to tidy, and then use lay_out on the box it is about. New resources get their place by themselves. An answer that lists a layout says what your edit made worse: put it right with one more edit. Use notes, frames and a Kanban board to show a plan, not to repeat what the drawing already says.

## When an edit is refused

"Changed since you read it" means someone else, a person or an agent, was there: read it again and decide whether your change still makes sense. "Claimed" means leave it: do other work or tell the user. Never write the same thing under another name to get around it. "The checks found mistakes in the design" means that nothing was written: correct what it lists. It says each mistake once and takes the same edits the second time, with a warning.

## Hand over

End with what you changed, by address, what you left for others and what should be checked. Every edit can be undone in the Restore Center; say so when something did not turn out well.
