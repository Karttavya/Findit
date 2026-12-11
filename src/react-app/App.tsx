import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Camera,
  CheckCircle2,
  Clock,
  Compass,
  Home,
  LayoutGrid,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Upload,
  User,
} from "lucide-react";
import { api, type CampusZone, type FoundFeedItem, type SeekMatchItem } from "./lib/api";
import { prepareFoundImages, prepareReferenceImage, type ProcessedFoundImage } from "./lib/media";
import { getOrCreateSessionId, getSupabaseClient } from "./lib/supabase";
import { VoiceRecorder } from "./components/VoiceRecorder";
import { VerificationModal } from "./components/VerificationModal";
import { AuthModal } from "./components/AuthModal";

type ViewMode = "home" | "seeker" | "reporter" | "feed" | "activity";

const DEFAULT_ZONES: CampusZone[] = [
  { id: "library", name: "Central Library", adjacent_zones: ["academic", "admin"], pickup_hint: "Library Ground Security Desk", sort_order: 1 },
  { id: "academic", name: "Academic Block", adjacent_zones: ["library", "lab", "admin"], pickup_hint: "Academic Block Reception", sort_order: 2 },
  { id: "canteen", name: "Campus Canteen", adjacent_zones: ["hostel", "sports"], pickup_hint: "Student Affairs / Canteen Counter", sort_order: 3 },
  { id: "lab", name: "Engineering Labs", adjacent_zones: ["academic", "parking"], pickup_hint: "Lab Block Supervisor Desk", sort_order: 4 },
  { id: "hostel", name: "Hostel Wing", adjacent_zones: ["canteen", "sports"], pickup_hint: "Hostel Warden Office", sort_order: 5 },
  { id: "sports", name: "Sports Complex", adjacent_zones: ["canteen", "hostel"], pickup_hint: "Sports Room Desk", sort_order: 6 },
  { id: "parking", name: "Parking & Gate", adjacent_zones: ["lab", "admin"], pickup_hint: "Main Gate Security Cabin", sort_order: 7 },
  { id: "admin", name: "Admin & Auditorium", adjacent_zones: ["library", "academic", "parking"], pickup_hint: "Main Admin Helpdesk", sort_order: 8 },
];

function computeLostAfterIso(windowKey: string): string | null {
  const now = Date.now();
  if (windowKey === "2h") return new Date(now - 2 * 3600 * 1000).toISOString();
  if (windowKey === "today") return new Date(now - 14 * 3600 * 1000).toISOString();
  if (windowKey === "3d") return new Date(now - 72 * 3600 * 1000).toISOString();
  return null;
}

function formatRelative(iso: string): string {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

export default function App() {
  const [view, setView] = useState<ViewMode>("home");
  const [zones, setZones] = useState<CampusZone[]>(DEFAULT_ZONES);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const sessionId = useMemo(() => getOrCreateSessionId(), []);
  const [showAuth, setShowAuth] = useState(false);

  // Reporter state
  const [foundImages, setFoundImages] = useState<ProcessedFoundImage | null>(null);
  const [foundZone, setFoundZone] = useState<string>("library");
  const [custodyDesk, setCustodyDesk] = useState<string>("Library Ground Security Desk");
  const [reporterContact, setReporterContact] = useState<string>("");
  const [secretCue, setSecretCue] = useState<string>("");
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportSuccess, setReportSuccess] = useState<{
    id: string;
    blurred_url: string;
    embedding_status: string;
    duplicate_of_item_id: string | null;
    notified_seekers_count: number;
  } | null>(null);

  // Seeker state
  const [seekText, setSeekText] = useState("");
  const [seekAudio, setSeekAudio] = useState<string | null>(null);
  const [seekImage, setSeekImage] = useState<string | null>(null);
  const [seekZone, setSeekZone] = useState<string>("");
  const [seekWindow, setSeekWindow] = useState<string>("today");
  const [seekEmail, setSeekEmail] = useState("");
  const [seeking, setSeeking] = useState(false);
  const [seekError, setSeekError] = useState<string | null>(null);
  const [seekResult, setSeekResult] = useState<{
    seeker_query_id: string;
    high_confidence_alerts: SeekMatchItem[];
    discovery_feed: SeekMatchItem[];
  } | null>(null);

  // Feed state
  const [feedItems, setFeedItems] = useState<FoundFeedItem[]>([]);
  const [feedZone, setFeedZone] = useState<string>("");
  const [feedLoading, setFeedLoading] = useState(false);

  // Activity state
  const [activity, setActivity] = useState<Awaited<ReturnType<typeof api.getActivity>> | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);
  const [unlockedClaim, setUnlockedClaim] = useState<{
    claimId: string;
    signedUrl: string | null;
    desk: string;
    contact: string | null;
  } | null>(null);

  // Ownership verification modal target
  const [verifyTarget, setVerifyTarget] = useState<{
    id: string;
    blurred_url: string;
    zone_name: string;
    found_at: string;
    has_secret_cue?: boolean;
    seekerQueryId?: string | null;
  } | null>(null);

  useEffect(() => {
    let sub: { unsubscribe: () => void } | null = null;
    api
      .getConfig()
      .then((cfg) => {
        if (cfg.zones?.length) setZones(cfg.zones);
        const client = getSupabaseClient(cfg.supabaseUrl, cfg.supabasePublishableKey);
        setSupabase(client);
        client.auth.getSession().then(({ data }) => {
          setSession(data.session ?? null);
          if (data.session?.user?.email) {
            setSeekEmail((prev) => prev || data.session!.user!.email!);
          }
        });
        const { data: listener } = client.auth.onAuthStateChange((_ev, s) => {
          setSession(s);
          if (s?.user?.email) {
            setSeekEmail((prev) => prev || s.user!.email!);
          }
        });
        sub = listener.subscription;
      })
      .catch(() => undefined);

    return () => {
      sub?.unsubscribe();
    };
  }, []);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const res = await api.getActivity(sessionId, session?.access_token);
      setActivity(res);
    } catch {
      // ignore
    } finally {
      setActivityLoading(false);
    }
  }, [sessionId, session?.access_token]);

  useEffect(() => {
    if (view === "feed") {
      loadFeed(feedZone);
    } else if (view === "activity") {
      loadActivity();
    }
  }, [view, feedZone, loadActivity]);

  async function loadFeed(zoneFilter?: string) {
    setFeedLoading(true);
    try {
      const res = await api.getFeed(zoneFilter || undefined);
      setFeedItems(res.items ?? []);
    } catch {
      // handled silently in feed
    } finally {
      setFeedLoading(false);
    }
  }

  function handleSelectFoundZone(zoneId: string) {
    setFoundZone(zoneId);
    const z = zones.find((item) => item.id === zoneId);
    if (z) setCustodyDesk(z.pickup_hint);
  }

  async function handleFoundPhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setReportError(null);
    setReportSuccess(null);
    try {
      const processed = await prepareFoundImages(file);
      setFoundImages(processed);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Could not process image");
    }
  }

  async function handleSubmitFound(e: React.FormEvent) {
    e.preventDefault();
    if (!foundImages) {
      setReportError("Please take or upload a photo of the item first.");
      return;
    }
    setReporting(true);
    setReportError(null);
    try {
      const res = await api.reportFound(
        {
          zone_id: foundZone,
          found_at: new Date().toISOString(),
          image_data_url: foundImages.originalDataUrl,
          blurred_data_url: foundImages.blurredDataUrl,
          custody_desk: custodyDesk.trim() || undefined,
          reporter_contact: reporterContact.trim() || undefined,
          secret_cue: secretCue.trim() || undefined,
          session_id: sessionId,
        },
        session?.access_token
      );
      setReportSuccess(res);
      setFoundImages(null);
      setSecretCue("");
    } catch (err) {
      setReportError(err instanceof Error ? err.message : "Could not post found item");
    } finally {
      setReporting(false);
    }
  }

  async function handleSeekPhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareReferenceImage(file);
      setSeekImage(prepared);
    } catch (err) {
      setSeekError(err instanceof Error ? err.message : "Could not load photo");
    }
  }

  async function handleSubmitSeek(e: React.FormEvent) {
    e.preventDefault();
    setSeekError(null);
    if (!seekText.trim() && !seekAudio && !seekImage) {
      setSeekError("Record a voice note, attach a photo, or type a few words.");
      return;
    }

    setSeeking(true);
    try {
      const res = await api.seekMatches(
        {
          zone_id: seekZone || null,
          lost_after: computeLostAfterIso(seekWindow),
          text: seekText.trim() || undefined,
          audio_data_url: seekAudio ?? undefined,
          image_data_url: seekImage ?? undefined,
          seeker_email: seekEmail.trim() || undefined,
          session_id: sessionId,
        },
        session?.access_token
      );
      setSeekResult(res);
    } catch (err) {
      setSeekError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setSeeking(false);
    }
  }

  async function handleDecision(claimId: string, decision: "approve" | "reject") {
    await api.decideClaim(claimId, decision, sessionId, session?.access_token);
    loadActivity();
  }

  async function handleOpenUnlockedClaim(claimId: string) {
    const res = await api.unlockClaim(claimId, sessionId, session?.access_token);
    if (res.custody) {
      setUnlockedClaim({
        claimId,
        signedUrl: res.signed_original_url,
        desk: res.custody.custody_desk,
        contact: res.custody.reporter_contact,
      });
    }
  }

  const unreadAlertsCount = activity?.notifications?.length ?? 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand-btn" onClick={() => setView("home")}>
            <span className="brand-mark">
              <Compass size={17} />
            </span>
            <span>FINDit</span>
          </button>

          <nav className="nav-pills" aria-label="Primary navigation">
            <button
              type="button"
              className={`nav-pill nav-desktop-only ${view === "home" ? "active" : ""}`}
              onClick={() => setView("home")}
            >
              Home
            </button>
            <button
              type="button"
              className={`nav-pill nav-desktop-only ${view === "feed" ? "active" : ""}`}
              onClick={() => setView("feed")}
            >
              Campus Finds
            </button>
            <button
              type="button"
              className={`nav-pill nav-desktop-only ${view === "activity" ? "active" : ""}`}
              onClick={() => setView("activity")}
            >
              <Bell size={14} />
              Activity
              {unreadAlertsCount > 0 && <span className="dot-badge" />}
            </button>

            {session ? (
              <button
                type="button"
                className="nav-pill"
                onClick={() => supabase?.auth.signOut()}
                title={session.user.email ?? "Signed in"}
              >
                <User size={14} />
                {session.user.email?.split("@")[0] ?? "Account"}
                <LogOut size={13} />
              </button>
            ) : (
              <button type="button" className="nav-pill nav-pill-auth" onClick={() => setShowAuth(true)}>
                Sign In
              </button>
            )}
          </nav>
        </div>
      </header>

      <main className="main-container">
        <AnimatePresence mode="wait">
          {view === "home" && (
            <motion.section
              key="home"
              className="hero-center"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.28 }}
            >
              <h1 className="hero-title">Are you a Seeker or a Reporter?</h1>
              <p className="hero-subtitle">
                Lost something or found an item on campus? Share a quick photo, voice note, or a few words.
              </p>

              <div className="role-grid">
                <motion.button
                  type="button"
                  className="role-card"
                  whileHover={{ y: -4 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={() => setView("seeker")}
                >
                  <div className="role-icon seeker">
                    <Search size={23} />
                  </div>
                  <h2>I am a Seeker</h2>
                  <p>
                    I lost something on campus. Search using a voice note, a photo, or a few words.
                  </p>
                  <span className="role-cta">
                    Start searching <ArrowRight size={15} />
                  </span>
                </motion.button>

                <motion.button
                  type="button"
                  className="role-card"
                  whileHover={{ y: -4 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={() => setView("reporter")}
                >
                  <div className="role-icon reporter">
                    <Camera size={23} />
                  </div>
                  <h2>I am a Reporter</h2>
                  <p>
                    I found an item. Snap one photo, choose the campus area, and submit in seconds.
                  </p>
                  <span className="role-cta" style={{ color: "var(--green)" }}>
                    Report found item <ArrowRight size={15} />
                  </span>
                </motion.button>
              </div>
            </motion.section>
          )}

          {view === "reporter" && (
            <motion.section
              key="reporter"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              style={{ maxWidth: 700, margin: "0 auto" }}
            >
              <div className="panel-card">
                <div className="panel-header">
                  <div>
                    <h1 className="panel-title">Report a Found Item</h1>
                    <p className="panel-desc">
                      Photos stay blurred publicly until the rightful owner confirms a detail.
                    </p>
                  </div>
                  <button type="button" className="back-btn" onClick={() => setView("home")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                </div>

                {reportSuccess && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.98 }}
                    animate={{ opacity: 1, scale: 1 }}
                    style={{ marginBottom: 22, display: "flex", flexDirection: "column", gap: 12 }}
                  >
                    <div className="alert-banner success">
                      <CheckCircle2 size={19} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <strong>Item posted!</strong> Matching is active
                        {reportSuccess.notified_seekers_count > 0
                          ? ` and ${reportSuccess.notified_seekers_count} matching owner(s) were notified.`
                          : " — owners searching for it will be notified automatically."}
                      </div>
                    </div>
                    {reportSuccess.duplicate_of_item_id && (
                      <div className="alert-banner warn">
                        <Sparkles size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          A similar item was already reported nearby recently — we linked them together automatically.
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}

                <form onSubmit={handleSubmitFound} style={{ display: "flex", flexDirection: "column", gap: 20 }}>
                  <label className={`dropzone ${foundImages ? "has-file" : ""}`}>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      hidden
                      onChange={handleFoundPhotoChange}
                    />
                    {foundImages ? (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 16, flexWrap: "wrap" }}>
                        <img
                          src={foundImages.blurredDataUrl}
                          alt="Blurred preview"
                          style={{ width: 136, height: 102, objectFit: "cover", borderRadius: 12, border: "1px solid var(--border)" }}
                        />
                        <div style={{ textAlign: "left", maxWidth: 250 }}>
                          <div style={{ fontWeight: 500, fontSize: 14, color: "var(--green)", display: "flex", alignItems: "center", gap: 6 }}>
                            <Lock size={14} /> Photo ready
                          </div>
                          <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.5 }}>
                            Shown blurred publicly until verified. Tap to replace photo.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                        <Camera size={28} color="var(--blue)" />
                        <div style={{ fontWeight: 500, fontSize: 15 }}>Tap to take or upload a photo</div>
                        <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                          No description needed
                        </div>
                      </div>
                    )}
                  </label>

                  <div>
                    <span className="field-label">Where did you find it?</span>
                    <div className="zone-grid">
                      {zones.map((z) => (
                        <button
                          key={z.id}
                          type="button"
                          className={`chip-btn ${foundZone === z.id ? "selected" : ""}`}
                          onClick={() => handleSelectFoundZone(z.id)}
                        >
                          <MapPin size={13} />
                          {z.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14 }}>
                    <div>
                      <label className="field-label">Pickup desk</label>
                      <input
                        type="text"
                        className="text-input"
                        value={custodyDesk}
                        onChange={(e) => setCustodyDesk(e.target.value)}
                        placeholder="e.g. Library Ground Security Desk"
                      />
                    </div>
                    <div>
                      <label className="field-label">Your contact (optional, hidden until verified)</label>
                      <input
                        type="text"
                        className="text-input"
                        value={reporterContact}
                        onChange={(e) => setReporterContact(e.target.value)}
                        placeholder="Phone / email / room"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="field-label">Secret detail check (optional)</label>
                    <input
                      type="text"
                      className="text-input"
                      value={secretCue}
                      onChange={(e) => setSecretCue(e.target.value)}
                      placeholder="Optional detail only the owner knows (e.g. 'cat sticker')"
                    />
                  </div>

                  {reportError && <div className="alert-banner error">{reportError}</div>}

                  <button type="submit" className="primary-btn" disabled={reporting}>
                    {reporting ? <Loader2 size={17} className="spin" /> : <Upload size={17} />}
                    {reporting ? "Submitting..." : "Submit Found Item"}
                  </button>
                </form>
              </div>
            </motion.section>
          )}

          {view === "seeker" && (
            <motion.section
              key="seeker"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              style={{ maxWidth: 860, margin: "0 auto", display: "flex", flexDirection: "column", gap: 22 }}
            >
              <div className="panel-card">
                <div className="panel-header">
                  <div>
                    <h1 className="panel-title">Find Your Lost Item</h1>
                    <p className="panel-desc">
                      Use a voice note, a reference photo, or a few words — or combine them.
                    </p>
                  </div>
                  <button type="button" className="back-btn" onClick={() => setView("home")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                </div>

                <form onSubmit={handleSubmitSeek} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                  <VoiceRecorder audioDataUrl={seekAudio} onChange={setSeekAudio} />

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
                    <div>
                      <label className="field-label">Short clue (optional)</label>
                      <input
                        type="text"
                        className="text-input"
                        value={seekText}
                        onChange={(e) => setSeekText(e.target.value)}
                        placeholder="e.g. black earbuds red keychain"
                      />
                    </div>

                    <div>
                      <label className="field-label">Reference photo (optional)</label>
                      <label className="secondary-btn" style={{ width: "100%", height: 46, justifyContent: "center", cursor: "pointer" }}>
                        <Upload size={15} />
                        {seekImage ? "Photo attached" : "Upload a photo"}
                        <input type="file" accept="image/*" hidden onChange={handleSeekPhotoChange} />
                      </label>
                    </div>
                  </div>

                  {seekImage && (
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <img src={seekImage} alt="Reference" style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 10 }} />
                      <button type="button" className="secondary-btn" onClick={() => setSeekImage(null)}>
                        Remove photo
                      </button>
                    </div>
                  )}

                  <div>
                    <span className="field-label">Campus area (optional)</span>
                    <div className="zone-grid">
                      <button
                        type="button"
                        className={`chip-btn ${seekZone === "" ? "selected" : ""}`}
                        onClick={() => setSeekZone("")}
                      >
                        All Areas
                      </button>
                      {zones.map((z) => (
                        <button
                          key={z.id}
                          type="button"
                          className={`chip-btn ${seekZone === z.id ? "selected" : ""}`}
                          onClick={() => setSeekZone(z.id)}
                        >
                          {z.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
                    <div>
                      <span className="field-label">When did you lose it?</span>
                      <div className="zone-grid">
                        {[
                          { id: "2h", label: "Last 2 hrs" },
                          { id: "today", label: "Today" },
                          { id: "3d", label: "Last 3 days" },
                          { id: "any", label: "Anytime" },
                        ].map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            className={`chip-btn ${seekWindow === w.id ? "selected" : ""}`}
                            onClick={() => setSeekWindow(w.id)}
                          >
                            <Clock size={13} />
                            {w.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="field-label">Alert email (optional)</label>
                      <input
                        type="email"
                        className="text-input"
                        value={seekEmail}
                        onChange={(e) => setSeekEmail(e.target.value)}
                        placeholder="Notify me if found later"
                      />
                    </div>
                  </div>

                  {seekError && <div className="alert-banner error">{seekError}</div>}

                  <button type="submit" className="primary-btn" disabled={seeking}>
                    {seeking ? <Loader2 size={17} className="spin" /> : <Search size={17} />}
                    {seeking ? "Searching campus items..." : "Find Matches"}
                  </button>
                </form>
              </div>

              {seekResult && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  style={{ display: "flex", flexDirection: "column", gap: 20 }}
                >
                  {seekResult.high_confidence_alerts.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      <div className="alert-banner success">
                        <Sparkles size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          <strong>Strong match found!</strong> Confirm one detail below to unlock the pickup desk.
                        </div>
                      </div>
                      <div className="cards-grid">
                        {seekResult.high_confidence_alerts.map((m) => (
                          <MatchCard
                            key={m.item_id}
                            item={m}
                            onVerify={() =>
                              setVerifyTarget({
                                id: m.item_id,
                                blurred_url: m.blurred_url,
                                zone_name: m.zone_name,
                                found_at: m.found_at,
                                has_secret_cue: m.has_secret_cue,
                                seekerQueryId: seekResult.seeker_query_id,
                              })
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <h2 style={{ margin: "0 0 12px", fontSize: 18, fontWeight: 600 }}>
                      Possible Matches ({seekResult.discovery_feed.length})
                    </h2>
                    {seekResult.discovery_feed.length === 0 && seekResult.high_confidence_alerts.length === 0 ? (
                      <div className="panel-card" style={{ textAlign: "center", color: "var(--text-muted)" }}>
                        No matching items found yet. Your search is saved and we will notify you if something matching turns up.
                      </div>
                    ) : (
                      <div className="cards-grid">
                        {seekResult.discovery_feed.map((m) => (
                          <MatchCard
                            key={m.item_id}
                            item={m}
                            onVerify={() =>
                              setVerifyTarget({
                                id: m.item_id,
                                blurred_url: m.blurred_url,
                                zone_name: m.zone_name,
                                found_at: m.found_at,
                                has_secret_cue: m.has_secret_cue,
                                seekerQueryId: seekResult.seeker_query_id,
                              })
                            }
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </motion.section>
          )}

          {view === "feed" && (
            <motion.section
              key="feed"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              style={{ display: "flex", flexDirection: "column", gap: 18 }}
            >
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <h1 className="panel-title">Campus Finds</h1>
                  <p className="panel-desc">Photos remain blurred until ownership is confirmed.</p>
                </div>
                <button type="button" className="secondary-btn" onClick={() => loadFeed(feedZone)}>
                  <RefreshCw size={14} className={feedLoading ? "spin" : ""} />
                  Refresh
                </button>
              </div>

              <div className="zone-grid">
                <button
                  type="button"
                  className={`chip-btn ${feedZone === "" ? "selected" : ""}`}
                  onClick={() => setFeedZone("")}
                >
                  All Areas
                </button>
                {zones.map((z) => (
                  <button
                    key={z.id}
                    type="button"
                    className={`chip-btn ${feedZone === z.id ? "selected" : ""}`}
                    onClick={() => setFeedZone(z.id)}
                  >
                    {z.name}
                  </button>
                ))}
              </div>

              {feedLoading ? (
                <div style={{ padding: 48, textAlign: "center", color: "var(--text-muted)" }}>
                  <Loader2 size={24} className="spin" style={{ margin: "0 auto 10px" }} />
                  Loading items...
                </div>
              ) : feedItems.length === 0 ? (
                <div className="panel-card" style={{ textAlign: "center", color: "var(--text-muted)" }}>
                  No unclaimed items reported in this area right now.
                </div>
              ) : (
                <div className="cards-grid">
                  {feedItems.map((item) => (
                    <motion.div
                      key={item.id}
                      className="item-card"
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                    >
                      <div className="item-thumb-wrap">
                        <img src={item.blurred_url} alt="Found item preview" className="item-thumb-blurred" />
                        <div className="lock-pill">
                          <Lock size={12} /> Protected photo
                        </div>
                      </div>
                      <div className="item-body">
                        <div style={{ fontWeight: 600, fontSize: 15 }}>{item.zone_name}</div>
                        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
                          Found {formatRelative(item.found_at)}
                        </div>
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ marginTop: "auto", width: "100%" }}
                          onClick={() =>
                            setVerifyTarget({
                              id: item.id,
                              blurred_url: item.blurred_url,
                              zone_name: item.zone_name,
                              found_at: item.found_at,
                              has_secret_cue: item.has_secret_cue,
                            })
                          }
                        >
                          <ShieldCheck size={15} />
                          Verify &amp; Claim
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </div>
              )}
            </motion.section>
          )}

          {view === "activity" && (
            <motion.section
              key="activity"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.25 }}
              style={{ display: "flex", flexDirection: "column", gap: 18 }}
            >
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <h1 className="panel-title">Your Activity</h1>
                  <p className="panel-desc">Track match alerts, claims, and items you reported.</p>
                </div>
                <button type="button" className="secondary-btn" onClick={loadActivity}>
                  <RefreshCw size={14} className={activityLoading ? "spin" : ""} />
                  Refresh
                </button>
              </div>

              {unlockedClaim && (
                <div className="panel-card" style={{ borderColor: "var(--green)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                    <strong style={{ color: "var(--green)" }}>Pickup Details</strong>
                    <button type="button" className="back-btn" onClick={() => setUnlockedClaim(null)}>
                      Close
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
                    {unlockedClaim.signedUrl && (
                      <img
                        src={unlockedClaim.signedUrl}
                        alt="Unlocked item"
                        style={{ width: 140, height: 105, objectFit: "cover", borderRadius: 12 }}
                      />
                    )}
                    <div style={{ fontSize: 14 }}>
                      <div><strong>Pickup Desk:</strong> {unlockedClaim.desk}</div>
                      {unlockedClaim.contact && (
                        <div style={{ marginTop: 6 }}><strong>Contact:</strong> {unlockedClaim.contact}</div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {activity && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
                  <div className="panel-card">
                    <h2 style={{ margin: "0 0 14px", fontSize: 17, fontWeight: 600 }}>
                      Match Alerts ({activity.notifications.length})
                    </h2>
                    {activity.notifications.length === 0 ? (
                      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-muted)" }}>No match alerts yet.</p>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        {activity.notifications.map((n) => (
                          <div key={n.id} style={{ display: "flex", gap: 12, alignItems: "center", padding: 10, borderRadius: 14, background: "var(--surface-subtle)" }}>
                            {n.blurred_url && (
                              <img src={n.blurred_url} alt="" style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 10, filter: "blur(4px)" }} />
                            )}
                            <div style={{ flex: 1, fontSize: 13 }}>
                              <div style={{ fontWeight: 600 }}>{n.zone_name}</div>
                              <div style={{ color: "var(--text-muted)" }}>
                                Possible match · {formatRelative(n.created_at)}
                              </div>
                            </div>
                            {n.blurred_url && (
                              <button
                                type="button"
                                className="secondary-btn"
                                style={{ padding: "6px 12px", fontSize: 12 }}
                                onClick={() =>
                                  setVerifyTarget({
                                    id: n.found_item_id,
                                    blurred_url: n.blurred_url!,
                                    zone_name: n.zone_name,
                                    found_at: n.created_at,
                                  })
                                }
                              >
                                Verify
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="panel-card">
                    <h2 style={{ margin: "0 0 14px", fontSize: 17, fontWeight: 600 }}>
                      My Claims ({activity.my_claims.length})
                    </h2>
                    {activity.my_claims.length === 0 ? (
                      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-muted)" }}>No claims submitted yet.</p>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        {activity.my_claims.map((c) => (
                          <div key={c.id} style={{ padding: 12, borderRadius: 14, background: "var(--surface-subtle)", fontSize: 13 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <strong>{c.zone_name}</strong>
                              <span
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  padding: "3px 9px",
                                  borderRadius: 999,
                                  background:
                                    c.status === "verified"
                                      ? "var(--green-soft)"
                                      : c.status === "rejected"
                                        ? "var(--red-soft)"
                                        : "var(--amber-soft)",
                                  color:
                                    c.status === "verified"
                                      ? "var(--green)"
                                      : c.status === "rejected"
                                        ? "var(--red)"
                                        : "var(--amber)",
                                }}
                              >
                                {c.status === "verified" ? "Approved" : c.status === "rejected" ? "Declined" : "Under review"}
                              </span>
                            </div>
                            {c.proof_text && <div style={{ color: "var(--text-muted)", marginTop: 4 }}>{c.proof_text}</div>}
                            {c.status === "verified" && (
                              <button
                                type="button"
                                className="secondary-btn"
                                style={{ marginTop: 8, padding: "6px 12px", fontSize: 12 }}
                                onClick={() => handleOpenUnlockedClaim(c.id)}
                              >
                                View Pickup Desk
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="panel-card">
                    <h2 style={{ margin: "0 0 14px", fontSize: 17, fontWeight: 600 }}>
                      Claims to Review ({activity.incoming_claims.length})
                    </h2>
                    {activity.incoming_claims.length === 0 ? (
                      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-muted)" }}>No pending claims to review.</p>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        {activity.incoming_claims.map((ic) => (
                          <div key={ic.id} style={{ padding: 12, borderRadius: 14, background: "var(--surface-subtle)", fontSize: 13 }}>
                            <div style={{ fontWeight: 500 }}>
                              Detail shared: {ic.proof_text || "Voice or photo provided"}
                            </div>
                            <div style={{ color: "var(--text-muted)", marginTop: 4 }}>
                              Status: {ic.status === "verified" ? "Approved" : ic.status === "rejected" ? "Declined" : "Needs confirmation"}
                            </div>
                            {ic.status === "pending_review" && (
                              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                                <button
                                  type="button"
                                  className="primary-btn"
                                  style={{ padding: "6px 14px", minHeight: 36, fontSize: 12.5 }}
                                  onClick={() => handleDecision(ic.id, "approve")}
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{ padding: "6px 14px", minHeight: 36, fontSize: 12.5 }}
                                  onClick={() => handleDecision(ic.id, "reject")}
                                >
                                  Decline
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </motion.section>
          )}
        </AnimatePresence>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        <button
          type="button"
          className={`mobile-tab-btn ${view === "home" ? "active" : ""}`}
          onClick={() => setView("home")}
        >
          <Home size={19} />
          <span>Home</span>
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${view === "seeker" ? "active" : ""}`}
          onClick={() => setView("seeker")}
        >
          <Search size={19} />
          <span>Search</span>
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${view === "feed" ? "active" : ""}`}
          onClick={() => setView("feed")}
        >
          <LayoutGrid size={19} />
          <span>Finds</span>
        </button>
        <button
          type="button"
          className={`mobile-tab-btn ${view === "activity" ? "active" : ""}`}
          onClick={() => setView("activity")}
        >
          <Bell size={19} />
          <span>Activity</span>
          {unreadAlertsCount > 0 && (
            <span className="dot-badge" style={{ position: "absolute", top: 6, right: "28%" }} />
          )}
        </button>
      </nav>

      <AnimatePresence>
        {verifyTarget && (
          <VerificationModal
            item={verifyTarget}
            seekerQueryId={verifyTarget.seekerQueryId}
            sessionId={sessionId}
            userEmail={session?.user?.email}
            accessToken={session?.access_token}
            onClose={() => setVerifyTarget(null)}
          />
        )}
        {showAuth && <AuthModal supabase={supabase} onClose={() => setShowAuth(false)} />}
      </AnimatePresence>
    </div>
  );
}

function MatchCard({ item, onVerify }: { item: SeekMatchItem; onVerify: () => void }) {
  return (
    <motion.div className="item-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <div className="item-thumb-wrap">
        <img src={item.blurred_url} alt="Matched item preview" className="item-thumb-blurred" />
        <span className={`score-pill ${item.confidence_tier}`}>
          {item.display_confidence_pct}% match
        </span>
        <div className="lock-pill">
          <Lock size={12} /> Protected photo
        </div>
      </div>
      <div className="item-body">
        <div style={{ fontWeight: 600, fontSize: 15 }}>{item.zone_name}</div>
        <div style={{ fontSize: 12.5, color: "var(--text-muted)" }}>
          Found {formatRelative(item.found_at)} ·{" "}
          {item.zone_proximity === "exact"
            ? "Same area"
            : item.zone_proximity === "adjacent"
              ? "Nearby area"
              : "Campus-wide"}
        </div>
        <button
          type="button"
          className="primary-btn"
          style={{ marginTop: "auto", padding: "10px 16px", minHeight: 42, fontSize: 13.5 }}
          onClick={onVerify}
        >
          <ShieldCheck size={15} />
          Verify &amp; Claim
        </button>
      </div>
    </motion.div>
  );
}
