---
name: cloudforge-architecture-planning
description: Decide what an architecture consists of and what contains what, before any Terraform or drawing.
version: 1.1.0
---

# Architecture planning

Decide what an architecture consists of and what contains what, before any Terraform or drawing.

## Ask what decides the design

Ask at most three questions, only those whose answer changes the design: who reaches it (public or private), which region, what must keep working when something fails. State what you assume for the rest and go on.

## Write the parts list first

List every resource with its address, what contains it, what it depends on and one reason it is there. No reason, no resource. Then check the list: every private service has a way in, every subnet has a purpose, nothing is there twice. Only then write Terraform.

## Count what was asked

Go through the message for numbers and lists: "5 VMs", "two regions", "a web, an api and a database". Write each down with its number, and check the finished design against that list before you say it is done. Pass the numbers in "quantities" of cloudforge_build, such as {"machine": 5, "subnet": 3}. A design from the library has one of most things. When the message leaves a number open ("a few servers"), choose one and say which.

## What goes with what

Nobody names the parts that make something work, so add them. A virtual machine: a network card, a disk, a way to sign in, and a security group on the subnet. A load balancer: a backend pool, a probe, a rule, and an association for every machine. A private endpoint: a private DNS zone and its link to the network. A public service: a public address with a zone-redundant SKU, and a security group that lets only its port in. A database: a backup setting, no public access, and a password from a sensitive variable or a managed identity. cloudforge_explain_resource says what goes with one resource type.

## What contains what

Azure: subscription, resource group, virtual network, subnet. AWS: account, VPC, subnet; the subnet sits in one availability zone. Google Cloud: project, network, subnet; the subnet belongs to a region, the network does not. Kubernetes: cluster, namespace. A region is where something runs, not what owns it: a resource group can hold resources of several regions.

## Names and addresses

Use names that say what a block is for (web, data, hub). Give every network its own range that no other network uses, and leave room to grow. Every subnet lies inside its network and beside the others. Clouds keep some addresses of each subnet (five in Azure and AWS), and some services want a subnet of their own with a fixed name and size: AzureFirewallSubnet /26, AzureBastionSubnet /26, GatewaySubnet /27. Names follow the rules of the cloud: a storage account takes 3 to 24 lower case letters and digits and nothing else, and a bucket name is unique in the world. Mark values the user did not give as assumptions.
