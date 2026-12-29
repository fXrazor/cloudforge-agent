---
name: cloudforge-documentation
description: Write short, true documentation, such as the flow diagram and pages that go with a new design, a page on a block, a runbook, a decision record.
version: 1.2.0
---

# Documentation

Write short, true documentation, on the canvas and in the project.

## Pages that go with a design

A new design comes with a flow diagram and the pages somebody needs to understand and run it. Skip this when the user says they want no documentation, for a single resource, and for a small change to a design that has its pages.

What to write: one page on how it works, always. A decision page when the design has a choice that somebody could question, such as one region or a public endpoint. A runbook when somebody has to do something by hand after it is deployed, such as filling in a secret or pointing a domain at it. Three pages at most. When the user names the documents they want, write those.

The page on how it works starts with one or two sentences on what the design is for, then the flow diagram, then how a request or the data goes through it, then what the user still has to fill in. The diagram is a code block with the language mermaid that starts with flowchart LR. It shows how things work, not what is inside what, because the canvas shows that already: people and systems outside, the main parts by the name the user knows, and on each arrow what goes over it. Four to twelve parts. Write only what the design really has.

How to hand them over: with cloudforge_project, name them in "pages" and write none yourself. When the message says how to give the pages back, do exactly that and nothing more, because CloudForge then files them and puts them on the canvas with the change. Otherwise, when you can write files, first ask cloudforge_explore for the pages about this architecture and update those instead of adding a second one. Write each page as a file the way cloudforge-project-work says, with the property architecture. Then put each on the canvas with the edit add_card and its file, and the flow with add_diagram: through cloudforge_live_canvas when live editing is on, through cloudforge_comment when it is off. When you cannot write files, put the text on the card itself with body.

With cloudforge_write_page you write a page of the project in one call, without file tools: title, text, type and architecture. Use it for every architecture you made with cloudforge_new_architecture, and for a page about the project as a whole, with * as the architecture. To change a page, ask cloudforge_explore for it and send the whole new text with its version.

Last, say in one sentence which pages there are.

## Pages that the next agent finds

CloudForge keeps an index of the blocks and the pages of a project, and every agent asks it with cloudforge_explore. A page is found with its block when it names the block by its full address, such as azurerm_key_vault.shop, and with its architecture when it has the property architecture. So write the address at least once where you explain a block, and one heading per subject. Call cloudforge_explore without a query after a build: it lists which pages name a block that is gone, and whether the design has a page at all. Put those right before you finish.

## A page on a block

Two to five sentences: what it is for, what depends on it, what to know before changing it. Take facts from cloudforge_explore with the address of the block. Leave out what the block already shows, such as its size or region.

## A runbook

One task per runbook: when to use it, the steps in order with the exact command or screen, how to see that it worked, how to go back. Commands are for the user to run. No secrets, keys or tokens, not even as an example.

## A decision record

What was decided, what else was considered and why not, and what follows from it. One page at most. Write it when the user decides, not when you suggest.
