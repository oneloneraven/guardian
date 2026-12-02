# An external check of the app's health endpoint. Better Stack's probe is a Cloudflare verified bot.
provider "betteruptime" {
  api_token = var.betterstack_api_token
}

variable "betterstack_api_token" {
  description = "Better Stack Uptime team token. Supplied by the BETTERSTACK_API_TOKEN Actions secret, never committed."
  type        = string
  sensitive   = true
}

resource "betteruptime_monitor" "app" {
  url                = "https://guardian-api.oneloneraven.com/api/health"
  pronounceable_name = "Guardian"
  monitor_type       = "keyword"
  required_keyword   = "\"ok\":true"
  check_frequency    = 180
  regions            = ["eu", "us"]
  ssl_expiration     = 14
  email              = true
  push               = true
}

output "uptime_monitor_id" {
  description = "The Better Stack monitor's id, for Engage's health registry."
  value       = betteruptime_monitor.app.id
}
