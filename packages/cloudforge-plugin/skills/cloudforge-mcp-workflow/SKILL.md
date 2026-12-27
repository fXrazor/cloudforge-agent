---
name: cloudforge-mcp-workflow
description: Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.
---

# Mcp workflow

Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.

## Build in one call

Call cloudforge_build with a title and every Terraform block of the design. Name ready-made designs and blocks from cloudforge_recall in `use`, and write only what differs or is missing in `hcl`. Nothing has to be read first: CloudForge merges the blocks into the current files, adds the provider setup and checks the result. The user sees each block on the canvas as soon as its text is complete, so put the most important ones first. If it lists problems, it keeps the blocks: send only the corrected ones, with finish = true. A small change, such as another VM size, is one call with that one block.

When the message has a number in it, such as 5 VMs, send it in `quantities`, as {"machine": 5}. One block is then enough: CloudForge makes that many, each with its own name and network card. It holds a build back that has fewer, and says what is missing.

For a large known design, such as a hub and spoke, start from the whole design in `use` and add what is missing. When a message from [CloudForge] says that something is on the canvas already, do not build it again.

Use a secret by reference: a sensitive variable, a key vault, or the name of a stored secret (`secret_name` in a container app). Never pass a password as a plain environment variable.

Problems can also come from the design itself: address ranges that overlap, also with a file you did not touch, a name the cloud refuses, or from TFLint, a machine size that does not exist. Correct them. Each is told once: the same blocks sent again are taken, with a warning, so do that only when it is meant to be like that.

## Look something up only when it is in doubt

cloudforge_explain_resource shows the arguments of one resource type. cloudforge_list_templates and cloudforge_get_template help when the user asks for a template or a lab. cloudforge_read_architecture_context gives the whole architecture when the message does not hold what you need.

## Complete files

Use cloudforge_submit_proposal with the exact baseSourceRevision only to rewrite whole files, such as provider settings or a backend. An answer with stored = false lists mistakes in the design: nothing was kept, so correct the files and submit them again.

## Never write files directly

Never write files directly, never request or echo secrets/.tfvars/raw state values, and always bind sensitive parameters to sensitive = true variables.
