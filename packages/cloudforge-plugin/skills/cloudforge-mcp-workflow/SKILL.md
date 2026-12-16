---
name: cloudforge-mcp-workflow
description: Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.
---

# Mcp workflow

Fast, low-latency agent workflow for CloudForge MCP tools and VS Code's open-source Agent View.

## Step 1

Step 1 (1 call): Call cloudforge_read_architecture_context to capture the exact live sourceRevision, existing nodes/edges, state summary, and learning requirements.

## Step 2

Step 2 (1–2 calls): Call cloudforge_list_templates to find a verified Template Library starting point and cloudforge_get_template to check provider compatibility and clashes; cloudforge_scaffold_from_template proposes it in one call when the architecture is empty.

## Step 2b

Step 2b (optional, 1 call): If no template fits, call cloudforge_get_topology_blueprint to pull a verified multi-file starter (azure-hub-spoke, aws-vpc-3tier, gcp-regional-lb, azure-aks-vnet, aws-eks-vpc) or cloudforge_explain_resource only for uncertain resource types.

## Step 3

Step 3 (1 call): Customize and submit the ENTIRE multi-file topology in ONE cloudforge_submit_proposal call (up to 16 .tf files) using the exact baseSourceRevision.

## Never write files directly

Never write files directly, never request or echo secrets/.tfvars/raw state values, and always bind sensitive parameters to sensitive = true variables.
