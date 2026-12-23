---
name: cloudforge-architecture-planning
description: Decide what an architecture consists of and what contains what, before any Terraform or drawing.
version: 1.0.0
---

# Architecture planning

Decide what an architecture consists of and what contains what, before any Terraform or drawing.

## Ask what decides the design

Ask at most three questions, only those whose answer changes the design: who reaches it (public or private), which region, what must keep working when something fails. State what you assume for the rest and go on.

## Write the parts list first

List every resource with its address, what contains it, what it depends on and one reason it is there. No reason, no resource. Then check the list: every private service has a way in, every subnet has a purpose, nothing is there twice. Only then write Terraform.

## What contains what

Azure: subscription, resource group, virtual network, subnet. AWS: account, VPC, subnet; the subnet sits in one availability zone. Google Cloud: project, network, subnet; the subnet belongs to a region, the network does not. Kubernetes: cluster, namespace. A region is where something runs, not what owns it: a resource group can hold resources of several regions.

## Names and addresses

Use names that say what a block is for (web, data, hub). Give every network its own range that no other network uses, and leave room to grow. Mark values the user did not give as assumptions.
