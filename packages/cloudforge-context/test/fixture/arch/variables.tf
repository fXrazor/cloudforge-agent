variable "location" {
  description = "Azure region for every resource"
  type        = string
  default     = "uksouth"
}

variable "prefix" {
  description = "Short name prefix"
  type        = string
}

variable "admin_password" {
  type      = string
  sensitive = true
  default   = "not-a-real-password"
}
