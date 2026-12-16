---
name: cloudforge-topology-gcp-network
description: Build GCP custom-mode VPCs and Regional/Global HTTP Load Balancer chains fast so Technical Graph recognizes gcp-load-balancer-chain.
---

# Topology gcp network

Build GCP custom-mode VPCs and Regional/Global HTTP Load Balancer chains fast so Technical Graph recognizes gcp-load-balancer-chain.

## Set auto_create_subnetworks = false on google_compute_network

Set auto_create_subnetworks = false on google_compute_network and attach explicit google_compute_subnetwork blocks with disjoint ip_cidr_range allocations.

## For Regional HTTP LBs

For Regional HTTP LBs, chain all four hops via explicit references: google_compute_forwarding_rule -> google_compute_region_target_http_proxy -> google_compute_region_url_map -> google_compute_region_backend_service.

## For Global HTTP LBs

For Global HTTP LBs, chain google_compute_global_forwarding_rule -> google_compute_target_http_proxy -> google_compute_url_map -> google_compute_backend_service.
