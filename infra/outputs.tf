output "d1_database_id" {
  description = "api/wrangler.toml の database_id に書く値"
  value       = cloudflare_d1_database.main.id
}

output "api_url" {
  value = cloudflare_worker.api.subdomain.url
}

output "front_url" {
  value = cloudflare_worker.front.subdomain.url
}
