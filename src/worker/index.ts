import { Hono } from "hono";
import { generateMultimodalEmbedding } from "./embeddings";
import { callVaultGateway } from "./vault";
import { sendMatchEmail } from "./email";

export interface WorkerEnv extends Env {
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;
  SUPABASE_ANON_KEY: string;
  RESEND_FROM_EMAIL: string;
  JINA_API_KEY: string;
  GOOGLE_AI_API_KEY: string;
  RESEND_API_KEY: string;
  WORKER_PRIVATE_KEY: string;
}

const app = new Hono<{ Bindings: WorkerEnv }>();

interface AuthUser {
  id: string;
  email: string | null;
}

async function resolveAuthUser(req: Request, env: WorkerEnv): Promise<AuthUser | null> {
  const authHeader = req.headers.get("authorization");
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY,
      },
    });
    if (!res.ok) return null;
    const u = (await res.json()) as { id?: string; email?: string };
    if (!u.id) return null;
    return { id: u.id, email: u.email ?? null };
  } catch {
    return null;
  }
}

function parseDataUrlMeta(dataUrl?: string): { mime: string; base64: string } | null {
  if (!dataUrl) return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mime: match[1], base64: match[2] };
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim().toLowerCase()));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function computeDisplayMatchPct(similarity: number, isSameModal: boolean): number {
  // Maps cosine similarity into an intuitive 0-99% display score calibrated for omni-modal retrieval
  const min = isSameModal ? 0.35 : 0.14;
  const max = isSameModal ? 0.90 : 0.52;
  const norm = Math.max(0, Math.min(1, (similarity - min) / (max - min)));
  return Math.round(norm * 95 + 4);
}

async function processRetryEmbeddings(env: WorkerEnv, appOrigin: string): Promise<{ processed: number }> {
  const listRes = await callVaultGateway<{
    items: Array<{ id: string; zone_id: string; found_at: string; signed_url: string }>;
  }>(env, { action: "list_retry_items" });

  let processed = 0;
  for (const item of listRes.items ?? []) {
    try {
      const imgRes = await fetch(item.signed_url);
      if (!imgRes.ok) throw new Error(`Fetch signed image failed: ${imgRes.status}`);
      const mime = imgRes.headers.get("content-type") || "image/jpeg";
      const bytes = new Uint8Array(await imgRes.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const dataUrl = `data:${mime};base64,${btoa(bin)}`;

      const emb = await generateMultimodalEmbedding({ imageDataUrl: dataUrl }, "retrieval.passage", env);
      const doneRes = await callVaultGateway<{
        duplicate_of_item_id: string | null;
        matched_seekers: Array<{
          seeker_query_id: string;
          seeker_session_id: string;
          seeker_user_id: string | null;
          seeker_email: string | null;
          modalities: string[];
          cosine_similarity: number;
        }>;
      }>(env, {
        action: "complete_found_embedding",
        item_id: item.id,
        embedding: emb.vector,
        embedding_model: emb.model,
      });

      await dispatchReverseMatchAlerts(env, item.id, item.zone_id, doneRes.matched_seekers ?? [], appOrigin);
      processed++;
    } catch (err) {
      await callVaultGateway(env, {
        action: "complete_found_embedding",
        item_id: item.id,
        embedding: null,
        embedding_error: err instanceof Error ? err.message : String(err),
      }).catch(() => undefined);
    }
  }
  return { processed };
}

async function dispatchReverseMatchAlerts(
  env: WorkerEnv,
  foundItemId: string,
  zoneNameOrId: string,
  matchedSeekers: Array<{
    seeker_query_id: string;
    seeker_session_id: string;
    seeker_user_id: string | null;
    seeker_email: string | null;
    modalities: string[];
    cosine_similarity: number;
  }>,
  appOrigin: string
) {
  const notifications: Array<Record<string, unknown>> = [];

  for (const s of matchedSeekers) {
    const isSameModal = (s.modalities ?? []).includes("image") && s.modalities.length === 1;
    const highThresh = isSameModal ? 0.72 : 0.34;
    const modThresh = isSameModal ? 0.45 : 0.18;
    if (s.cosine_similarity < modThresh) continue;

    const tier = s.cosine_similarity >= highThresh ? "high" : "moderate";
    let emailSent = false;
    let emailError: string | null = null;

    if (tier === "high" && s.seeker_email) {
      const pct = computeDisplayMatchPct(s.cosine_similarity, isSameModal);
      const mail = await sendMatchEmail(env, {
        to: s.seeker_email,
        subject: "Possible match spotted on campus — FINDit",
        zoneName: zoneNameOrId,
        similarityPct: pct,
        appOrigin,
        heading: "A newly reported item matches your search",
        bodyText:
          "Someone just logged a found item in our multimodal vector space that aligns closely with your search fragment. Open FINDit to complete blind ownership verification and unlock the pickup desk.",
        ctaLabel: "Verify Ownership",
      });
      emailSent = mail.sent;
      emailError = mail.error ?? null;
    }

    notifications.push({
      seeker_query_id: s.seeker_query_id,
      found_item_id: foundItemId,
      seeker_session_id: s.seeker_session_id,
      seeker_user_id: s.seeker_user_id,
      similarity: s.cosine_similarity,
      confidence_tier: tier,
      email_sent: emailSent,
      email_error: emailError,
    });
  }

  if (notifications.length > 0) {
    await callVaultGateway(env, { action: "record_notifications", notifications });
  }
}

app.get("/api/health", (c) => c.json({ ok: true, service: "findit-campus", timestamp: new Date().toISOString() }));

app.get("/api/config", async (c) => {
  const vault = await callVaultGateway<{ zones: unknown[]; thresholds: unknown }>(c.env, { action: "health" });
  return c.json({
    supabaseUrl: c.env.SUPABASE_URL,
    supabasePublishableKey: c.env.SUPABASE_PUBLISHABLE_KEY || c.env.SUPABASE_ANON_KEY,
    zones: vault.zones,
    thresholds: vault.thresholds,
  });
});

app.get("/api/feed", async (c) => {
  const zoneId = c.req.query("zone_id") || undefined;
  const limit = Number(c.req.query("limit") || 30);
  const res = await callVaultGateway(c.env, { action: "list_feed", zone_id: zoneId, limit });
  return c.json(res);
});

app.post("/api/found", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const body = (await c.req.json()) as {
    zone_id: string;
    found_at?: string;
    image_data_url: string;
    blurred_data_url: string;
    custody_desk?: string;
    reporter_contact?: string;
    secret_cue?: string;
    session_id: string;
  };

  if (!body.zone_id || !body.image_data_url || !body.blurred_data_url || !body.session_id) {
    return c.json({ error: "Missing required found item fields (photo, blurred preview, zone, session)" }, 400);
  }

  const origMeta = parseDataUrlMeta(body.image_data_url);
  const blurMeta = parseDataUrlMeta(body.blurred_data_url);
  if (!origMeta || !blurMeta) {
    return c.json({ error: "Invalid image data URL format" }, 400);
  }

  let embedding: number[] | null = null;
  let embeddingModel: string | null = null;
  let embeddingStatus: "ready" | "retry_needed" = "ready";
  let embeddingError: string | null = null;

  try {
    const embRes = await generateMultimodalEmbedding(
      { imageDataUrl: body.image_data_url },
      "retrieval.passage",
      c.env
    );
    embedding = embRes.vector;
    embeddingModel = embRes.model;
  } catch (err) {
    embeddingStatus = "retry_needed";
    embeddingError = err instanceof Error ? err.message : String(err);
  }

  let secretCueEmbedding: number[] | null = null;
  let secretCueHash: string | null = null;
  const trimmedCue = body.secret_cue?.trim();
  if (trimmedCue) {
    secretCueHash = await sha256Hex(trimmedCue);
    try {
      const cueEmb = await generateMultimodalEmbedding({ text: trimmedCue }, "retrieval.passage", c.env);
      secretCueEmbedding = cueEmb.vector;
    } catch {
      // Non-fatal: item vector still powers blind verification
    }
  }

  const vaultRes = await callVaultGateway<{
    ok: boolean;
    id: string;
    blurred_url: string;
    duplicate_of_item_id: string | null;
    duplicate_similarity: number | null;
    matched_seekers: Array<{
      seeker_query_id: string;
      seeker_session_id: string;
      seeker_user_id: string | null;
      seeker_email: string | null;
      modalities: string[];
      cosine_similarity: number;
    }>;
  }>(c.env, {
    action: "ingest_found",
    reporter_user_id: user?.id ?? null,
    reporter_session_id: body.session_id,
    zone_id: body.zone_id,
    found_at: body.found_at || new Date().toISOString(),
    image_base64: origMeta.base64,
    image_mime: origMeta.mime,
    blurred_base64: blurMeta.base64,
    blurred_mime: blurMeta.mime,
    custody_desk: body.custody_desk,
    reporter_contact: body.reporter_contact || user?.email || null,
    secret_cue_hash: secretCueHash,
    secret_cue_embedding: secretCueEmbedding,
    has_secret_cue: Boolean(trimmedCue),
    embedding,
    embedding_model: embeddingModel,
    embedding_status: embeddingStatus,
    embedding_error: embeddingError,
  });

  const origin = new URL(c.req.url).origin;
  if (vaultRes.matched_seekers && vaultRes.matched_seekers.length > 0) {
    c.executionCtx.waitUntil(
      dispatchReverseMatchAlerts(c.env, vaultRes.id, body.zone_id, vaultRes.matched_seekers, origin)
    );
  }

  return c.json({
    ok: true,
    id: vaultRes.id,
    blurred_url: vaultRes.blurred_url,
    embedding_status: embeddingStatus,
    embedding_model: embeddingModel,
    duplicate_of_item_id: vaultRes.duplicate_of_item_id,
    duplicate_similarity: vaultRes.duplicate_similarity,
    notified_seekers_count: vaultRes.matched_seekers?.length ?? 0,
  });
});

app.post("/api/seek", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const body = (await c.req.json()) as {
    zone_id?: string | null;
    lost_after?: string | null;
    text?: string;
    image_data_url?: string;
    audio_data_url?: string;
    seeker_email?: string;
    session_id: string;
  };

  if (!body.session_id) {
    return c.json({ error: "Missing session_id" }, 400);
  }

  const modalities: string[] = [];
  if (body.image_data_url) modalities.push("image");
  if (body.audio_data_url) modalities.push("audio");
  if (body.text?.trim()) modalities.push("text");

  if (modalities.length === 0) {
    return c.json({ error: "Provide a voice note, reference photo, or terse text fragment" }, 400);
  }

  const imgMeta = parseDataUrlMeta(body.image_data_url);
  const audMeta = parseDataUrlMeta(body.audio_data_url);

  const emb = await generateMultimodalEmbedding(
    {
      text: body.text,
      imageDataUrl: body.image_data_url,
      audioDataUrl: body.audio_data_url,
    },
    "retrieval.query",
    c.env
  );

  const seekerEmail = body.seeker_email?.trim() || user?.email || null;

  const vaultRes = await callVaultGateway<{
    ok: boolean;
    seeker_query_id: string;
    matches: Array<{
      item_id: string;
      zone_id: string;
      zone_name: string;
      found_at: string;
      blurred_url: string;
      has_secret_cue: boolean;
      cosine_similarity: number;
      zone_proximity: string;
      effective_score: number;
      embedding_model: string | null;
    }>;
    thresholds: {
      same_modal_high: number;
      same_modal_moderate: number;
      cross_modal_high: number;
      cross_modal_moderate: number;
    };
  }>(c.env, {
    action: "seek_match",
    seeker_user_id: user?.id ?? null,
    seeker_session_id: body.session_id,
    seeker_email: seekerEmail,
    zone_id: body.zone_id || null,
    lost_after: body.lost_after || null,
    modalities,
    query_text: body.text?.trim() || null,
    audio_base64: audMeta?.base64 ?? null,
    audio_mime: audMeta?.mime ?? null,
    image_base64: imgMeta?.base64 ?? null,
    image_mime: imgMeta?.mime ?? null,
    embedding: emb.vector,
    embedding_model: emb.model,
  });

  const isSameModal = modalities.includes("image") && modalities.length === 1;
  const highThresh = isSameModal ? vaultRes.thresholds.same_modal_high : vaultRes.thresholds.cross_modal_high;
  const modThresh = isSameModal ? vaultRes.thresholds.same_modal_moderate : vaultRes.thresholds.cross_modal_moderate;

  const enriched = (vaultRes.matches ?? []).map((m) => {
    const tier: "high" | "moderate" | "exploratory" =
      m.cosine_similarity >= highThresh
        ? "high"
        : m.cosine_similarity >= modThresh
          ? "moderate"
          : "exploratory";
    return {
      ...m,
      confidence_tier: tier,
      display_confidence_pct: computeDisplayMatchPct(m.cosine_similarity, isSameModal),
    };
  });

  const highAlerts = enriched.filter((m) => m.confidence_tier === "high");
  const discoveryFeed = enriched.filter((m) => m.confidence_tier !== "high");

  const origin = new URL(c.req.url).origin;
  if (highAlerts.length > 0) {
    c.executionCtx.waitUntil(
      (async () => {
        const notifications: Array<Record<string, unknown>> = [];
        for (const hit of highAlerts.slice(0, 3)) {
          let emailSent = false;
          let emailError: string | null = null;
          if (seekerEmail) {
            const mail = await sendMatchEmail(c.env, {
              to: seekerEmail,
              subject: `High-confidence match found in ${hit.zone_name} — FINDit`,
              zoneName: hit.zone_name,
              similarityPct: hit.display_confidence_pct,
              appOrigin: origin,
              heading: "Your lost item may already be on campus",
              bodyText:
                "Our multimodal vector search located a high-confidence match within your spatiotemporal window. Verify a distinguishing detail to unlock the pickup desk.",
              ctaLabel: "Complete Blind Verification",
            });
            emailSent = mail.sent;
            emailError = mail.error ?? null;
          }
          notifications.push({
            seeker_query_id: vaultRes.seeker_query_id,
            found_item_id: hit.item_id,
            seeker_session_id: body.session_id,
            seeker_user_id: user?.id ?? null,
            similarity: hit.cosine_similarity,
            confidence_tier: "high",
            email_sent: emailSent,
            email_error: emailError,
          });
        }
        await callVaultGateway(c.env, { action: "record_notifications", notifications });
      })()
    );
  }

  return c.json({
    ok: true,
    seeker_query_id: vaultRes.seeker_query_id,
    embedding_model: emb.model,
    modalities,
    high_confidence_alerts: highAlerts,
    discovery_feed: discoveryFeed,
  });
});

app.post("/api/claims", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const body = (await c.req.json()) as {
    item_id: string;
    seeker_query_id?: string | null;
    proof_text?: string;
    proof_image_data_url?: string;
    proof_audio_data_url?: string;
    claimant_email?: string;
    session_id: string;
  };

  if (!body.item_id || !body.session_id) {
    return c.json({ error: "Missing item_id or session_id" }, 400);
  }

  const proofModalities: string[] = [];
  if (body.proof_image_data_url) proofModalities.push("image");
  if (body.proof_audio_data_url) proofModalities.push("audio");
  if (body.proof_text?.trim()) proofModalities.push("text");

  if (proofModalities.length === 0) {
    return c.json({ error: "Describe a distinguishing physical detail, speak a voice proof, or upload a close-up photo" }, 400);
  }

  const emb = await generateMultimodalEmbedding(
    {
      text: body.proof_text,
      imageDataUrl: body.proof_image_data_url,
      audioDataUrl: body.proof_audio_data_url,
    },
    "retrieval.query",
    c.env
  );

  const res = await callVaultGateway(c.env, {
    action: "verify_claim",
    item_id: body.item_id,
    seeker_query_id: body.seeker_query_id || null,
    claimant_user_id: user?.id ?? null,
    claimant_session_id: body.session_id,
    claimant_email: body.claimant_email?.trim() || user?.email || null,
    proof_modalities: proofModalities,
    proof_text: body.proof_text?.trim() || null,
    proof_embedding: emb.vector,
  });

  return c.json(res);
});

app.post("/api/claims/:id/unlock", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const body = (await c.req.json()) as { session_id: string };
  const claimId = c.req.param("id");
  const res = await callVaultGateway(c.env, {
    action: "get_claim_unlock",
    claim_id: claimId,
    session_id: body.session_id,
    user_id: user?.id ?? null,
  });
  return c.json(res);
});

app.post("/api/claims/:id/decision", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const body = (await c.req.json()) as { session_id: string; decision: "approve" | "reject" };
  const claimId = c.req.param("id");
  const res = await callVaultGateway<{ ok: boolean; status: string; claimant_email?: string | null }>(c.env, {
    action: "decide_claim",
    claim_id: claimId,
    decision: body.decision,
    session_id: body.session_id,
    user_id: user?.id ?? null,
  });

  if (res.status === "verified" && res.claimant_email) {
    const origin = new URL(c.req.url).origin;
    c.executionCtx.waitUntil(
      sendMatchEmail(c.env, {
        to: res.claimant_email,
        subject: "Ownership approved — Pickup details unlocked on FINDit",
        zoneName: "Campus Custody Desk",
        similarityPct: 100,
        appOrigin: origin,
        heading: "Your ownership claim was approved",
        bodyText:
          "The reporter or campus authority approved your verification proof. Open FINDit Activity to view the unblurred photo and pickup coordinates.",
        ctaLabel: "Open Pickup Coordinates",
      })
    );
  }

  return c.json(res);
});

app.get("/api/activity", async (c) => {
  const user = await resolveAuthUser(c.req.raw, c.env);
  const sessionId = c.req.query("session_id");
  if (!sessionId && !user?.id) {
    return c.json({ error: "Missing session_id" }, 400);
  }
  const res = await callVaultGateway(c.env, {
    action: "get_activity",
    session_id: sessionId || "anonymous",
    user_id: user?.id ?? null,
  });
  return c.json(res);
});

app.post("/api/retry-embeddings", async (c) => {
  const origin = new URL(c.req.url).origin;
  const out = await processRetryEmbeddings(c.env, origin);
  return c.json({ ok: true, ...out });
});

app.onError((err, c) => {
  console.error(JSON.stringify({ event: "worker_error", message: err.message }));
  return c.json({ error: err.message || "Internal server error" }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext) {
    ctx.waitUntil(processRetryEmbeddings(env, "https://findit-campus.campusfind-in.workers.dev"));
  },
};
