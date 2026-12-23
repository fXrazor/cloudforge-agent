---
name: cloudforge-project-work
description: Read and write the project's own documents and work items, the Markdown pages in docs that CloudForge shows as pages, a board and a timeline.
version: 1.0.0
---

# Project documents and work

The project keeps its documentation and its work as Markdown files in the docs folder. CloudForge shows them in the side panel, as pages, on a board and on a timeline. Read and change them with your ordinary file tools. There is no database: the file is the page.

## What a page looks like

A page starts with properties between two lines of three dashes, then Markdown. The file name is the title. The property type says what it is and decides the folder: work in docs/work, runbook in docs/runbooks, decision in docs/decisions, incident in docs/incidents, meeting in docs/meetings, daily in docs/daily, concept in docs/concepts, api in docs/apis, slo in docs/slos, policy in docs/policies, and note in docs itself. If the project uses another folder, follow what is there.

## Links

Link to another page with its file name in double square brackets, as in [[Hub and spoke network]]. Link to a resource with its Terraform address after a hash, as in [the vault](#azurerm_key_vault.shop). When you rename a file, change the links to it too.

## Work items

Properties of type work: status is one of Backlog, To do, In progress, Done, Cancelled. priority is Urgent, High, Medium or Low. start, due and finished are dates written as 2026-12-31. owner is a name. part of holds the bigger item it belongs to, blocked by a list of what it waits for, both as quoted links: part of: "[[Move the shop]]". about holds the address of a resource. Checkboxes in the text are its steps.

## Keep the board true

Look in docs/work before you make an item: the work may be there already. Set the item to In progress when you start on it. Tick a step when it is finished. Set Done with finished: and today's date only when you have checked the result, and say in the page how you checked it. If you stop halfway, leave it In progress and write what is left. Do not give work to a person or set a due date unless the user says so.

## Change with care

Change only the lines you need and leave the other properties and the wording of others alone: the person may have the page open. Never write secrets, keys or tokens in a page. Do not delete a page; set the work to Cancelled or ask.
