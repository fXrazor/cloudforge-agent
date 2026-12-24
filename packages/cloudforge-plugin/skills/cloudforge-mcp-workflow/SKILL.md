---
name: cloudforge-mcp-workflow
description: Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.
---

# Mcp workflow

Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.

## Build in one call

Call cloudforge_build with a title and every Terraform block of the design. Name ready-made designs and blocks from cloudforge_recall in `use`, and write only what differs or is missing in `hcl`. Nothing has to be read first: CloudForge merges the blocks into the current files, adds the provider setup and checks the result. If it lists problems, correct them and send all blocks again.

## Look something up only when it is in doubt

cloudforge_explain_resource shows the arguments of one resource type. cloudforge_list_templates and cloudforge_get_template help when the user asks for a template or a lab. cloudforge_read_architecture_context gives the whole architecture when the message does not hold what you need.

## Complete files

Use cloudforge_submit_proposal with the exact baseSourceRevision only to rewrite whole files, such as provider settings or a backend.

## Never write files directly

Never write files directly, never request or echo secrets/.tfvars/raw state values, and always bind sensitive parameters to sensitive = true variables.
