---
name: cloudforge-topology-kubernetes
description: Build AKS, EKS, and GKE managed Kubernetes cluster topologies fast with explicit network integration and honest manifest boundaries.
---

# Topology kubernetes

Build AKS, EKS, and GKE managed Kubernetes cluster topologies fast with explicit network integration and honest manifest boundaries.

## Azure AKS

Azure AKS: place azurerm_kubernetes_cluster inside azurerm_resource_group, attach default_node_pool.vnet_subnet_id to a dedicated azurerm_subnet, and use SystemAssigned managed identity.

## AWS EKS

AWS EKS: pair aws_eks_cluster (vpc_config.subnet_ids across >= 2 AZ subnets + cluster IAM role) with aws_eks_node_group (cluster_name, node_role_arn, subnet_ids).

## GCP GKE

GCP GKE: reference google_compute_network and google_compute_subnetwork on google_container_cluster and attach google_container_node_pool.

## Keep Kubernetes YAML/Helm workload manifests clearly separated from

Keep Kubernetes YAML/Helm workload manifests clearly separated from Terraform infrastructure plumbing and never embed kubeconfig secrets in outputs.
