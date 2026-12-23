---
name: cloudforge-live-editing
description: Work on one architecture with several agents at once, without overwriting each other.
version: 1.0.0
---

# Live editing

Work on one architecture with several agents at once, without overwriting each other. It needs the cloudforge_live_* tools and the user's switch in the Agents tab.

## See who works where

Call cloudforge_live_status first. It says whether live editing is on and which blocks others hold. Choose work that touches other blocks. When live editing is off, use one proposal instead.

## Claim, read, edit

Claim only the blocks you will change now, read them again with cloudforge_live_read, then make small edits: one block or one value at a time. Use rename for a new name, so references follow. Release or finish before starting on the next part.

## When an edit is refused

"Changed since you read it" means someone else, a person or an agent, was there: read it again and decide whether your change still makes sense. "Claimed" means leave it: do other work or tell the user. Never write the same thing under another name to get around it.

## Hand over

End with what you changed, by address, what you left for others and what should be checked. Every edit can be undone in the Restore Center; say so when something did not turn out well.
