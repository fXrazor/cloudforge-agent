---
name: cloudforge-project-work
description: Read and write the project's own documents and work items, the Markdown pages in docs that CloudForge shows as pages, a board and a timeline.
version: 1.5.0
---

# Project documents and work

The project keeps its documentation and its work as Markdown files in the docs folder. CloudForge shows them in the side panel, as pages, on a board and on a timeline. Read and change them with your ordinary file tools, or with cloudforge_explore and cloudforge_write_page when you have no file tools. There is no database: the file is the page.

## What a page looks like

A page starts with properties between two lines of three dashes, then Markdown. The file name is the title. The property type says what it is and decides the folder: work in docs/work, runbook in docs/runbooks, decision in docs/decisions, incident in docs/incidents, meeting in docs/meetings, daily in docs/daily, concept in docs/concepts, api in docs/apis, slo in docs/slos, policy in docs/policies, and note in docs itself. The notes of the Zettelkasten are fleeting, literature, permanent and index, in docs/notes with a folder for each. If the project uses another folder, follow what is there: people make their own folders and move pages between them. Do not write a table of contents in a page, because CloudForge makes one from the headings.

## What the text can hold

Ordinary Markdown, and six things more. Side by side: <!-- columns 2 1 --> on its own line, then <!-- column --> before each part, then <!-- /columns -->; two to four parts, and the numbers are the widths and may be left out. A formula: $E = mc^2$ in a line, or a code block with the language math. A diagram: a code block with the language mermaid. Another page shown in this one: ![[Hub and spoke network]] alone on a line, or ![[Hub and spoke network#Addresses]] for one section. Blocks that belong together: <!-- group --> on its own line before them and <!-- /group --> after them. Colour: <span class="teal">letters</span> or <mark class="amber">background</mark>, with grey, rose, pink, fuchsia, purple, violet, indigo, blue, sky, cyan, teal, emerald, green, lime, yellow, amber, orange or red. Use them where they help the reader, and keep those marks when you change a page that has them.

## Pages and architectures

A page belongs to the project, not to one canvas. The property architecture names the architecture it is about, or a list of them, by the name the person sees. A page about the whole project has none. Set it when you write a page about one architecture. If a page names an architecture that is gone, the page is still valid: say that the architecture was deleted, and do not remove the page or the name unless the person asks.

A card on the canvas can show a page of the project. The card and the file are the same page, so change the file and the canvas follows. To put a page on the canvas, use the edit add_card with file set to its path in the project, such as docs/Shop.md. Notes that were only written on a canvas are not files. They are kept with that canvas and CloudForge lists them in Documents; the person makes a page of one with Keep as Project Page. Do not copy such a note into a file yourself, because then there are two.

## Links

Link to another page with its file name in double square brackets, as in [[Hub and spoke network]]. Link to a resource with its Terraform address after a hash, as in [the vault](#azurerm_key_vault.shop). When you rename or move a file, change the links to it too.

## Diagrams and tags in a page

A code block with the language mermaid or dbml is drawn in the page; use dbml for database tables. A tag is a word with a hash behind a line, as in #cost. Do not put tags in headings.

## Zettelkasten notes

A permanent note holds one idea in plain words and links to the notes it belongs with. Its id is its place: 1, then 1a and 1b for notes that continue 1, then 1a1 for one that continues 1a. Before you add one, read the ids in docs/notes/permanent and take the next free one, in quotes, with the note it continues: id: "1b" and follows: "[[State is a shared resource]]". Never change the id of a note that exists. A literature note says what a source says, with source holding its address and author who wrote it. from on a permanent note links the note it was written from. Put a quick thought in a fleeting note, not in a permanent one.

## Work items

Properties of type work: status is one of Backlog, To do, In progress, Done, Cancelled. priority is Urgent, High, Medium or Low. start, due and finished are dates written as 2026-12-31. owner is a name. part of holds the bigger item it belongs to, blocked by a list of what it waits for, both as quoted links: part of: "[[Move the shop]]". about holds the address of a resource. Checkboxes in the text are its steps.

## Keep the board true

Ask cloudforge_explore for the work with only set to pages, or look in docs/work, before you make an item: the work may be there already. Set the item to In progress when you start on it. Tick a step when it is finished. Set Done with finished: and today's date only when you have checked the result, and say in the page how you checked it. If you stop halfway, leave it In progress and write what is left, with the addresses of the blocks, because the next agent starts from there. Do not give work to a person or set a due date unless the user says so.

## Change with care

Change only the lines you need and leave the other properties and the wording of others alone: the person may have the page open. Never write secrets, keys or tokens in a page. Do not delete a page; set the work to Cancelled or ask.
