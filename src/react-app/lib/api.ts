export interface CampusZone {
  id: string;
  name: string;
  adjacent_zones: string[];
  pickup_hint: string;
  sort_order: number;
}

export interface AppConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  zones: CampusZone[];
}

export interface FoundFeedItem {
  id: string;
  zone_id: string;
  zone_name: string;
  found_at: string;
  blurred_url: string;
  has_secret_cue: boolean;
  embedding_status: string;
}

export interface SeekMatchItem {
  item_id: string;
  zone_id: string;
  zone_name: string;
  found_at: string;
  blurred_url: string;
  has_secret_cue: boolean;
  cosine_similarity: number;
  zone_proximity: string;
  confidence_tier: "high" | "moderate" | "exploratory";
  display_confidence_pct: number;
  embedding_model: string | null;
}

export interface ClaimResult {
  ok: boolean;
  claim_id: string;
  status: "verified" | "pending_review" | "rejected";
  proof_similarity: number;
  cue_similarity: number | null;
  signed_original_url: string | null;
  custody: {
    custody_desk: string;
    reporter_contact: string | null;
    zone_name: string;
    found_at: string;
  } | null;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, accessToken?: string | null): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  const res = await fetch(path, { ...init, headers });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getConfig: () => apiFetch<AppConfig>("/api/config"),
  getFeed: (zoneId?: string) =>
    apiFetch<{ ok: boolean; items: FoundFeedItem[] }>(
      zoneId ? `/api/feed?zone_id=${encodeURIComponent(zoneId)}` : "/api/feed"
    ),
  reportFound: (payload: Record<string, unknown>, token?: string | null) =>
    apiFetch<{
      ok: boolean;
      id: string;
      blurred_url: string;
      embedding_status: string;
      embedding_model: string | null;
      duplicate_of_item_id: string | null;
      duplicate_similarity: number | null;
      notified_seekers_count: number;
    }>("/api/found", { method: "POST", body: JSON.stringify(payload) }, token),
  seekMatches: (payload: Record<string, unknown>, token?: string | null) =>
    apiFetch<{
      ok: boolean;
      seeker_query_id: string;
      embedding_model: string;
      modalities: string[];
      high_confidence_alerts: SeekMatchItem[];
      discovery_feed: SeekMatchItem[];
    }>("/api/seek", { method: "POST", body: JSON.stringify(payload) }, token),
  submitClaim: (payload: Record<string, unknown>, token?: string | null) =>
    apiFetch<ClaimResult>("/api/claims", { method: "POST", body: JSON.stringify(payload) }, token),
  unlockClaim: (claimId: string, sessionId: string, token?: string | null) =>
    apiFetch<ClaimResult>(`/api/claims/${claimId}/unlock`, {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId }),
    }, token),
  decideClaim: (claimId: string, decision: "approve" | "reject", sessionId: string, token?: string | null) =>
    apiFetch<{ ok: boolean; status: string }>(`/api/claims/${claimId}/decision`, {
      method: "POST",
      body: JSON.stringify({ session_id: sessionId, decision }),
    }, token),
  getActivity: (sessionId: string, token?: string | null) =>
    apiFetch<{
      ok: boolean;
      reported: Array<{
        id: string;
        zone_name: string;
        found_at: string;
        blurred_url: string;
        status: string;
        embedding_status: string;
        duplicate_of_item_id: string | null;
      }>;
      queries: Array<{
        id: string;
        modalities: string[];
        query_text: string | null;
        created_at: string;
      }>;
      my_claims: Array<{
        id: string;
        item_id: string;
        zone_name: string;
        blurred_url: string | null;
        proof_text: string | null;
        proof_similarity: number | null;
        status: "verified" | "pending_review" | "rejected";
        created_at: string;
      }>;
      incoming_claims: Array<{
        id: string;
        item_id: string;
        proof_modalities: string[];
        proof_text: string | null;
        proof_similarity: number | null;
        status: "verified" | "pending_review" | "rejected";
        created_at: string;
      }>;
      notifications: Array<{
        id: string;
        found_item_id: string;
        zone_name: string;
        blurred_url: string | null;
        similarity: number;
        confidence_tier: string;
        email_sent: boolean;
        created_at: string;
      }>;
    }>(`/api/activity?session_id=${encodeURIComponent(sessionId)}`, {}, token),
  retryEmbeddings: () => apiFetch<{ ok: boolean; processed: number }>("/api/retry-embeddings", { method: "POST" }),
};
