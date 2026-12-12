# FINDit — Project Report

**Project Name:** FINDit (`findit-campus`)  
**Live Deployment:** https://findit-campus.campusfind-in.workers.dev/  
**GitHub Repository:** https://github.com/Karttavya/Findit.git (`main` branch)  
**Database & Storage Backend:** Supabase (`findit-campus`, `ap-south-1`, `https://xwfbbhvazgomfzmcbmhi.supabase.co`)  
**Report Date:** 2026-12-12  

---

## 1. Executive Summary

FINDit is a serverless, zero-caption campus Lost & Found matching portal engineered to run entirely on free-tier cloud infrastructure with zero local AI inference or local databases. It replaces manual form-filling and text-based item tagging with direct multimodal vector retrieval across images, spoken voice memos, and terse text clues, paired with spatiotemporal metadata gating and blind ownership verification.

The application originated from the **CampusFind** Lost & Found Matching Portal concept ([Prompt.md](Prompt.md) & [Pitch_Deck.pdf](Pitch_Deck.pdf)) and was architected and deployed end-to-end across **Cloudflare Workers**, **Supabase (`pgvector` + Storage + Auth + Edge Functions)**, **Jina AI**, **Google AI Studio**, and **Resend**.

---

## 2. Core Architecture & Design Principles

### 2.1 Zero-Caption Multimodal Vector Space
Rather than running uploaded photos through a vision-language model to generate lossy text captions, raw visual, acoustic, and textual inputs are embedded directly into a unified **768-dimensional L2-normalized vector space**:
- **Primary Model:** `jina-embeddings-v5-omni-nano` (`https://api.jina.ai/v1/embeddings`), using asymmetric task adapters (`retrieval.passage` when indexing found items and `retrieval.query` when embedding seeker queries or ownership proofs).
- **Cloud Fallback:** `gemini-embedding-2-preview` (`outputDimensionality: 768`, `RETRIEVAL_DOCUMENT` / `RETRIEVAL_QUERY` via Google AI Studio), invoked automatically if the primary provider fails.
- **Multimodal Fusion:** Implemented in [src/worker/embeddings.ts](src/worker/embeddings.ts). When a seeker supplies multiple modalities (e.g., voice note + reference photo + short clue), vectors are averaged and L2-normalized onto the unit hypersphere.

### 2.2 Spatiotemporal Gating & Asymmetric Matching
Before computing cosine similarity, Postgres RPC functions enforce causal boundaries and campus zone proximity:
- **Causal Window:** Found items logged earlier than `lost_after - grace_hours` (`3` hours default) are excluded.
- **Zone Proximity Scoring:** Exact campus area receives a `1.04` multiplier, adjacent zones receive `1.0`, and distant campus zones receive `0.90`.
- **Calibrated Thresholds (`public.system_config`):**
  - Same-modality (Image ↔ Image): High confidence `>= 0.72`, Moderate discovery `>= 0.45`, Duplicate guard `>= 0.90`
  - Cross-modality (Text/Audio/Mixed ↔ Image): High confidence `>= 0.34`, Moderate discovery `>= 0.18`
- **Asymmetric Alerting:** High-confidence matches trigger email notifications via Resend ([src/worker/email.ts](src/worker/email.ts)) and create entries in `match_notifications`, while moderate-confidence matches populate the ranked discovery feed. Reverse matching also runs automatically whenever a newly found item is ingested.

### 2.3 Blind Ownership Verification & Privacy
- **True Preview Isolation:** On upload, the client ([src/react-app/lib/media.ts](src/react-app/lib/media.ts)) downsamples the photo to `24px` wide and applies a blur filter to produce a low-resolution preview stored in the public `found-items-blurred` bucket. The full-resolution image is uploaded separately to the private `found-items-private` bucket.
- **Protected Custody Secrets:** Pickup desk details, reporter contact info, and optional secret cues are isolated in `public.item_custody_secrets` (RLS enabled with zero `anon`/`authenticated` policies).
- **Challenge-Response Gate:** Claimants submit a distinguishing detail (text, voice note, or close-up photo) in [src/react-app/components/VerificationModal.tsx](src/react-app/components/VerificationModal.tsx). Only upon passing `score_claim_verification` (or reporter 1-click approval) does the backend unlock `custody_desk` and issue a 120-second signed URL for the full-resolution image.

### 2.4 Operational Resilience
- **Duplicate Guard:** `find_duplicate_found_item` detects near-identical items (`>= 0.90` similarity) within `±24` hours in the same or adjacent zone and links `duplicate_of_item_id` to keep the campus feed clean.
- **Background Retries:** If embedding fails during ingestion, the item is still persisted immediately with `embedding_status = 'retry_needed'`. A Cloudflare Cron Trigger (`*/15 * * * *` in [wrangler.jsonc](wrangler.jsonc)) invokes `processRetryEmbeddings` to re-embed pending items asynchronously.

---

## 3. Infrastructure & Tech Stack

| Layer | Technology / Service | Details |
| :--- | :--- | :--- |
| **Frontend** | React `19.2.1`, Vite `7.x`, Framer Motion `15.0.2`, Lucide React `1.90.0` | Minimal Google-style UI, `Poppins` typography, mobile bottom navigation bar (`<= 720px`), bottom-sheet modals, in-browser 16kHz WAV recording (`VoiceRecorder.tsx`) |
| **API & Edge Hosting** | Cloudflare Workers + Hono `4.11.1` + Workers Static Assets | Single-Worker deployment (`findit-campus`) serving `/api/*`, SPA assets (`./dist/client`), and Cron handler (`scheduled`) |
| **Database & Vectors** | Supabase Postgres 17 + `pgvector` (`0.8.2`) | HNSW cosine indexes (`vector_cosine_ops`) on 768-dim columns; strict RLS and `service_role`-only RPCs |
| **Storage & Auth** | Supabase Storage + Supabase Auth | `found-items-blurred` (public), `found-items-private` (private), `seeker-media-private` (private); Email OTP / Magic Link login (`AuthModal.tsx`) |
| **Vault Bridge** | Supabase Edge Function (`vault-gateway`) | Verifies ECDSA P-256 request signatures (`x-vault-ts`, `x-vault-sig`) from the Cloudflare Worker via [src/worker/vault.ts](src/worker/vault.ts) |
| **AI Embeddings** | Jina AI + Google AI Studio | `jina-embeddings-v5-omni-nano` (primary) and `gemini-embedding-2-preview` (fallback) |
| **Email Alerts** | Resend REST API | `POST https://api.resend.com/emails` via `ctx.waitUntil(...)` |
| **CI/CD** | GitHub + Cloudflare Workers Builds | Pushes to `Karttavya/Findit` (`main`) automatically trigger `npm run build` and `npx wrangler deploy` |

---

## 4. Database Schema & API Endpoints

### 4.1 Supabase Migrations & Tables
Applied migrations: `init_pgvector_and_schema`, `storage_and_vector_rpcs`, `public_service_role_rpcs`.
- `public.campus_zones` — 8 seeded campus areas (`library`, `academic`, `canteen`, `lab`, `hostel`, `sports`, `parking`, `admin`) with adjacency arrays and default pickup desk hints.
- `public.system_config` — Tunable similarity thresholds and causal grace hours.
- `public.found_items` — Found reports, blurred/private storage paths, `vector(768)` embedding, retry status, and duplicate reference.
- `public.item_custody_secrets` — Locked pickup desk, optional reporter contact, hashed secret cue, and cue embedding.
- `public.seeker_queries` — Multimodal lost-item queries, spatiotemporal bounds, and `vector(768)` query embeddings.
- `public.claims` — Verification submissions (`verified`, `pending_review`, `rejected`) and similarity scores.
- `public.match_notifications` — High-confidence match records and email delivery status.

### 4.2 Worker API Routes (`src/worker/index.ts`)
- `GET /api/health` — Service health check.
- `GET /api/config` — Returns Supabase public URL/key, campus zones, and threshold config.
- `GET /api/feed` — Lists open, non-duplicate found items with blurred preview URLs (optional `zone_id` filter).
- `POST /api/found` — Ingests a found item, uploads blurred + private images, embeds via `retrieval.passage`, checks duplicates, and alerts matching open seekers.
- `POST /api/seek` — Embeds voice/image/text query via `retrieval.query`, runs spatiotemporal-gated vector matching, and returns high-confidence alerts + discovery feed.
- `POST /api/claims` — Evaluates blind ownership proof and returns `custody` + 120s signed URL upon verification.
- `POST /api/claims/:id/unlock` — Refreshes a 120s signed URL and pickup details for an approved claim.
- `POST /api/claims/:id/decision` — Allows the original reporter to approve or decline a `pending_review` claim.
- `GET /api/activity` — Fetches user/session reported items, seeker queries, claims, incoming claims, and match alerts.
- `POST /api/retry-embeddings` — Manual trigger for pending embedding retries (also run via 15-minute Cron).

---

## 5. Key Project Files

- [wrangler.jsonc](wrangler.jsonc) — Worker bindings, observability (logs + traces), SPA static assets, and `*/15 * * * *` Cron trigger.
- [index.html](index.html) & [src/react-app/index.css](src/react-app/index.css) — Google Fonts `Poppins`, responsive styling, mobile bottom bar, and modal bottom sheets.
- [src/react-app/App.tsx](src/react-app/App.tsx) — Role prompt homepage (`Seeker` / `Reporter`), submission/search flows, campus feed, and activity dashboard.
- [src/react-app/components/VoiceRecorder.tsx](src/react-app/components/VoiceRecorder.tsx) — In-browser 16kHz PCM WAV voice memo recorder.
- [src/react-app/components/VerificationModal.tsx](src/react-app/components/VerificationModal.tsx) — Blind ownership verification modal and unblurred reveal.
- [src/react-app/components/AuthModal.tsx](src/react-app/components/AuthModal.tsx) — Supabase Email OTP / Magic Link authentication modal.
- [src/react-app/lib/media.ts](src/react-app/lib/media.ts), [src/react-app/lib/api.ts](src/react-app/lib/api.ts), [src/react-app/lib/supabase.ts](src/react-app/lib/supabase.ts) — Client image downsampling/blurring, WAV encoder, typed API client, and Supabase client initialization.
- [src/worker/index.ts](src/worker/index.ts), [src/worker/embeddings.ts](src/worker/embeddings.ts), [src/worker/vault.ts](src/worker/vault.ts), [src/worker/email.ts](src/worker/email.ts) — Hono API, multimodal embedding provider abstraction, ECDSA P-256 vault client, and Resend email templates.
- [.env.example](.env.example) & [.gitignore](.gitignore) — Secret template and local secret exclusion (`.dev.vars` excluded from Git).

---

## 6. Security & Secrets Management

- **Zero Secrets in Source Control:** Secret keys are excluded from Git via [.gitignore](.gitignore) and bound on Cloudflare Workers (`findit-campus`) as encrypted `secret_text` bindings:
  - `JINA_API_KEY`
  - `GOOGLE_AI_API_KEY`
  - `RESEND_API_KEY`
  - `WORKER_PRIVATE_KEY`
- **Service Role Isolation:** `SUPABASE_SERVICE_ROLE_KEY` never leaves the `vault-gateway` Supabase Edge Function; all Worker requests to `vault-gateway` are signed with ECDSA P-256 and verified within a `±120s` replay window.
- **Row-Level Security:** Enabled across all tables in `public`, verified via Supabase Security Advisors (`get_advisors`).

---

## 7. Verification & Deployment Log

- **End-to-End API Verification (Local Preview + Live Supabase + Jina AI):**
  - `/api/health` (`200 OK`)
  - `/api/config` (`200 OK`, `8` zones)
  - `/api/found` (`200 OK`, embedded via `jina-embeddings-v5-omni-nano`)
  - `/api/seek` (`200 OK`, cross-modal text-to-image match returned)
  - `/api/claims` (`200 OK`, `status=verified`, `proof_similarity=0.3510`, `cue_similarity=0.8619`, custody desk + signed URL returned)
  - `/api/feed` & `/api/activity` (`200 OK`)
- **Lint & Production Build:** `npm run lint` passed (`0` errors) and `npm run build` (`tsc -b && vite build`) succeeded cleanly.
- **Git & CI/CD Deployments:**
  - Initial commit `791996f` pushed to `Karttavya/Findit` (`main`); Cloudflare Workers build `9e149a6f-f2d1-442a-90db-f4620b3b7ef6` succeeded.
  - Mobile-first redesign & student-copy commit `5ebc17b` pushed to `main`; Cloudflare Workers build `0012be2b-ae47-429c-9a3d-33faaeb35bbd` (`npm run build` -> `npx wrangler deploy`) succeeded.
  - Account `workers.dev` subdomain updated to `campusfind-in`; live checks on `https://findit-campus.campusfind-in.workers.dev/` confirmed `HTTP 200` with updated bundle (`/assets/index-CHdrcTJg.js`, `/assets/index-C5Ox07qy.css`), `/api/health` (`ok: true`), and `/api/config` (`zones: 8`).
