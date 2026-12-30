---
name: cloudforge-visual-layout
description: Make a design that reads well on the canvas. What goes in which box, which way it reads, which lines to draw, and how to check it.
version: 2.1.0
---

# Visual layout

Make a design that reads well on the canvas. What goes in which box, which way it reads, which lines to draw, and how to check it.

## CloudForge places, you decide what belongs where

A new resource gets its place by itself, in the box that its references put it in. A machine lies in the subnet of its network card, a subnet in its network, a network in its resource group. So the way to a good drawing is a good design: write real references (azurerm_subnet.app.id) and never a name or an id as text, or the resource ends up beside the box instead of in it. Never write to .cloudforge/canvas.json. Studio keeps that file, and it follows by itself.

## Several of the same

A block with count or for_each is drawn as that many icons, each with the name it gets in the cloud, and a tag such as ×5. Give every copy its own name with count.index or each.key, or the drawing shows five times the same name and the cloud refuses the second. Use count for copies that are all alike, and for_each with telling keys (web, api, jobs) when they differ. Five machines need five network cards; one load balancer in front of them needs one association for each card.

## Boxes

One tier, one subnet: web, application, data, management. Each thing lies in one box. Put what several tiers share (logs, key vault, registry, DNS) in the resource group beside the network, not in a subnet it is not deployed into. A service without a private endpoint does not lie in the network, so do not draw it there; with one, the endpoint lies in the subnet and the service stays outside. Keep boxes to three or four levels. A box with more than about twelve things in it is usually two tiers.

## Direction

The canvas reads from left to right: what is used stands left of what uses it. lay_out keeps to that. Do not mix directions on one canvas.

## Lines

Terraform references are drawn already, so do not draw them again. Draw a line only for traffic or a step that Terraform does not show. Point it from the caller to what it calls, with one arrow head, and label it with what goes over it: HTTPS 443, SQL 1433, publishes orders. That something lies in a box says that it belongs there and needs no line.

## Notes, frames and colour

Use a frame for something the boxes cannot show, such as a trust boundary, a region pair or a phase. Use a note for one decision or one open question, close to what it is about. When colours mean something, add a small legend, and never let colour alone carry the meaning. Steps of a request belong in a flow diagram beside the design and not as twenty numbered lines on it.

## Check it — closed-loop canvas tidy (with live vision)

After a new design or a larger change, call `cloudforge_live_canvas(op: "look", picture: true)` once. You receive both:
- A live WebP screenshot image of the entire canvas (so you can visually spot overlapping edges, piled-up disks, crowded subnets, and hierarchy problems directly).
- Structured coordinates, `viewport`, `selected`, and `layout` (`hardToRead` covering sibling and cross-container overlaps, items sticking out of boxes, covered titles, partial frame collisions, or crossed lines) plus a deduplicated `suggestedEdits` array.

Send `cloudforge_live_canvas(op: "edit", note: "<short plain summary>", show: true, edits: [...])` — always include BOTH `note` and a non-empty `edits` array. Use `{ "do": "lay_out", "on": "all" }` to tidy the entire canvas (automatically grouping single-VM data disks and attachments into their VM subnets and eliminating overlaps), or `{ "do": "lay_out", "on": "<container>" }` for a single box. Every edit reply returns `remainingHardToRead`: stop once it is `0` (or only user-locked items remain). Respect `locked: true` items and what the person already arranged.

## Miro-style design elements beside Terraform

The canvas is a full visual design board, not only Terraform blocks. Through `cloudforge_live_canvas(op: "edit")` you can also build and edit:
- **Database diagrams (ERD):** `write_schema` (DBML or SQL `CREATE TABLE`), `edit_table`, `tidy_tables`
- **Mind maps:** `draw_design` (`what: "mind map"`), `add_branch`, `mind_move`, `mind_layout`
- **Kanban boards & swimlanes:** `add_board`, `edit_board`, `add_lanes`, `edit_lane`
- **Whiteboard & docs:** `add_diagram` (Mermaid), `add_frame`, `fit_frame`, `add_note`, `add_shape`, `add_text`, `add_card`, `connect`, `line`, `style`

Place these cleanly beside the cloud containers (using `near` / `side` or `lay_out`) so they never cover Terraform resources or container titles.

## Keep both dark and light themes readable

Never rely on raw colour alone to convey meaning — always pair colours with clear labels or a short legend. Keep frame borders from partially overlapping sibling frames (nested frames are fine).

## Files and names (code layout)

Keep Terraform code as clean and modular as the drawing:
- `cloudforge_build` automatically routes new resources into existing topic files when the architecture already uses them (for example new VMs into `compute.tf`, subnets/VNets into `network.tf`, storage into `storage.tf` or `data.tf`).
- When building a larger brand-new architecture (10+ resources), pass `organizeFiles: true` on `cloudforge_build` so CloudForge splits resources cleanly into `network.tf`, `security.tf`, `compute.tf`, `data.tf`, `monitoring.tf`, `modules.tf`, `variables.tf`, `outputs.tf`, `providers.tf`, and `versions.tf` automatically.
- To reorganize existing blocks across files without losing comments or formatting, use `cloudforge_live_edit` with `{ "op": "move", "address": "...", "toFile": "network.tf" }`.
- Use stable Terraform names that tell what a block is for (`hub`, `spoke_app`, `private_app`). A short comment above a block says why it is there.
