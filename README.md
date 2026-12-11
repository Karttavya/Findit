# FINDit — Zero-Friction Multimodal Campus Lost & Found

FINDit is a serverless, zero-caption campus Lost & Found portal deployed on **Cloudflare Workers** + **Supabase (`pgvector` + Auth + Storage + Edge Functions)**, using **`jina-embeddings-v5-omni-nano`** (with **`gemini-embedding-2-preview`** cloud fallback) to project photographs, voice memos, and terse text into a single unified 768-dimensional vector space.

## Architecture Highlights

- **No VLM Captioning:** Raw images, spoken audio memos, and text queries are embedded directly into a shared 768-dim hypersphere (`retrieval.passage` for found items, `retrieval.query` for seekers).
- **Spatiotemporal Gating:** Enforces causal timestamp boundaries (`found_at >= lost_after - grace_hours`) and campus zone proximity before ranking cosine similarity in Postgres `pgvector` (HNSW index).
- **Asymmetric Matching & Alerts:** High-confidence matches trigger immediate email notifications via Resend + in-app alerts; moderate-confidence matches populate a ranked discovery feed.
- **Blind Ownership Verification:** Public feeds display only downsampled blurred thumbnails. Full-resolution photos live in a private Supabase Storage bucket and pickup desk coordinates live in a locked table (`item_custody_secrets`), unlocked via short-lived signed URLs only after verifying a hidden physical detail.
- **Resilience:** Includes duplicate-report detection in the same/adjacent zone within 24h and automatic background embedding retries via Cloudflare Cron Triggers (`*/15 * * * *`).

## Setup & Deployment

1. Copy `.env.example` to `.dev.vars` for local `vite` development and populate your secrets.
2. Push secrets to Cloudflare Workers:
   ```bash
   npx wrangler secret put JINA_API_KEY
   npx wrangler secret put GOOGLE_AI_API_KEY
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put WORKER_PRIVATE_KEY
   ```
3. Build and deploy:
   ```bash
   npm run build
   npx wrangler deploy
   ```
