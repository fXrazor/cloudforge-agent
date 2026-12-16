---
name: cloudforge-topology-aws-vpc
description: Build AWS 3-Tier VPC and Organizations Landing Zone topologies fast so Technical Graph recognizes aws-vpc-network and aws-landing-zone patterns.
---

# Topology aws vpc

Build AWS 3-Tier VPC and Organizations Landing Zone topologies fast so Technical Graph recognizes aws-vpc-network and aws-landing-zone patterns.

## Create aws_vpc first with DNS hostnames/support enabled

Create aws_vpc first with DNS hostnames/support enabled, then reference aws_vpc.main.id on every aws_subnet, aws_internet_gateway, aws_route_table, and aws_security_group.

## Separate public ingress subnets

Separate public ingress subnets (IGW route) from private application/data subnets (NAT Gateway route) with explicit aws_route_table_association blocks.

## For AWS Organizations landing zones

For AWS Organizations landing zones, chain aws_organizations_organization -> aws_organizations_organizational_unit (parent_id) -> aws_organizations_account (parent_id) and aws_organizations_policy_attachment.
