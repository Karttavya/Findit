import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Clock, Loader2, Lock, MapPin, ShieldCheck, Upload, X } from "lucide-react";
import { api, type ClaimResult } from "../lib/api";
import { prepareReferenceImage } from "../lib/media";
import { VoiceRecorder } from "./VoiceRecorder";

interface VerificationModalProps {
  item: {
    id: string;
    blurred_url: string;
    zone_name: string;
    found_at: string;
    has_secret_cue?: boolean;
  };
  seekerQueryId?: string | null;
  sessionId: string;
  userEmail?: string | null;
  accessToken?: string | null;
  onClose: () => void;
}

export function VerificationModal({
  item,
  seekerQueryId,
  sessionId,
  userEmail,
  accessToken,
  onClose,
}: VerificationModalProps) {
  const [proofText, setProofText] = useState("");
  const [proofAudio, setProofAudio] = useState<string | null>(null);
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [claimEmail, setClaimEmail] = useState(userEmail ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ClaimResult | null>(null);

  async function handleImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const prepared = await prepareReferenceImage(file);
      setProofImage(prepared);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load photo");
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!proofText.trim() && !proofAudio && !proofImage) {
      setError("Describe one distinguishing feature (engraving, sticker, wallpaper, scratch) or attach a photo.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitClaim(
        {
          item_id: item.id,
          seeker_query_id: seekerQueryId ?? null,
          proof_text: proofText.trim() || undefined,
          proof_audio_data_url: proofAudio ?? undefined,
          proof_image_data_url: proofImage ?? undefined,
          claimant_email: claimEmail.trim() || undefined,
          session_id: sessionId,
        },
        accessToken
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify details");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        className="modal-card"
        initial={{ opacity: 0, scale: 0.96, y: 14 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.22 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 18 }}>
            <ShieldCheck size={20} color="var(--blue)" />
            Confirm Ownership
          </div>
          <button type="button" className="back-btn" style={{ padding: "6px 10px" }} onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="item-thumb-wrap" style={{ borderRadius: 16, marginBottom: 16 }}>
          {result?.status === "verified" && result.signed_original_url ? (
            <motion.img
              initial={{ filter: "blur(16px)", opacity: 0.6 }}
              animate={{ filter: "blur(0px)", opacity: 1 }}
              transition={{ duration: 0.45 }}
              src={result.signed_original_url}
              alt="Unlocked item"
              className="item-thumb-clear"
            />
          ) : (
            <>
              <img src={item.blurred_url} alt="Protected preview" className="item-thumb-blurred" />
              <div className="lock-pill">
                <Lock size={12} />
                Photo hidden until verified
              </div>
            </>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: 13, color: "var(--text-muted)", marginBottom: 18 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <MapPin size={14} /> {item.zone_name}
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Clock size={14} /> {new Date(item.found_at).toLocaleString()}
          </span>
        </div>

        {!result && (
          <form onSubmit={handleVerify} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-muted)", lineHeight: 1.55 }}>
              Share one specific detail only the owner would know (a sticker, engraving, wallpaper, or keychain) to unlock pickup details.
            </p>

            <div>
              <label className="field-label">Specific detail</label>
              <input
                type="text"
                className="text-input"
                placeholder="e.g. Astronaut sticker on back, scratch near cap"
                value={proofText}
                onChange={(e) => setProofText(e.target.value)}
              />
            </div>

            <VoiceRecorder audioDataUrl={proofAudio} onChange={setProofAudio} label="Or speak a quick proof" />

            <label className="secondary-btn" style={{ justifyContent: "center", cursor: "pointer" }}>
              <Upload size={15} />
              {proofImage ? "Photo attached" : "Attach a photo of your item (optional)"}
              <input type="file" accept="image/*" hidden onChange={handleImagePick} />
            </label>

            {!userEmail && (
              <div>
                <label className="field-label">Your email (for pickup updates)</label>
                <input
                  type="email"
                  className="text-input"
                  placeholder="you@college.edu"
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                />
              </div>
            )}

            {error && <div className="alert-banner error">{error}</div>}

            <button type="submit" className="primary-btn" disabled={submitting}>
              {submitting ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
              {submitting ? "Checking details..." : "Verify & Unlock"}
            </button>
          </form>
        )}

        {result?.status === "verified" && result.custody && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            style={{ display: "flex", flexDirection: "column", gap: 12 }}
          >
            <div className="alert-banner success">
              <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Ownership confirmed!</strong> You can now collect your item from the pickup desk below.
              </div>
            </div>
            <div style={{ background: "var(--surface-subtle)", borderRadius: 14, padding: 16, fontSize: 14 }}>
              <div><strong>Pickup Desk:</strong> {result.custody.custody_desk}</div>
              {result.custody.reporter_contact && (
                <div style={{ marginTop: 6 }}><strong>Contact:</strong> {result.custody.reporter_contact}</div>
              )}
              <div style={{ marginTop: 6, fontSize: 12.5, color: "var(--text-muted)" }}>
                Area: {result.custody.zone_name}
              </div>
            </div>
          </motion.div>
        )}

        {result?.status === "pending_review" && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="alert-banner warn">
            <Clock size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Sent for quick review.</strong> The person who found this item can confirm your claim in Activity.
            </div>
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}
