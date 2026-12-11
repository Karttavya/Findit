import { useState } from "react";
import { motion } from "framer-motion";
import { CheckCircle2, Loader2, Mail, X } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";

interface AuthModalProps {
  supabase: SupabaseClient | null;
  onClose: () => void;
}

export function AuthModal({ supabase, onClose }: AuthModalProps) {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"email" | "otp" | "done">("email");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase || !email.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { error: err } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: {
          emailRedirectTo: window.location.origin,
        },
      });
      if (err) throw err;
      setStep("otp");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send login code");
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!supabase || !otp.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const { error: err } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: otp.trim(),
        type: "email",
      });
      if (err) throw err;
      setStep("done");
      setTimeout(onClose, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <motion.div
        className="modal-card"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 18 }}>
            <Mail size={19} color="var(--blue)" />
            Campus Email Login
          </div>
          <button type="button" className="back-btn" style={{ padding: "6px 10px" }} onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <p style={{ margin: "0 0 18px", fontSize: 13.5, color: "var(--text-muted)", lineHeight: 1.55 }}>
          Sign in with your college email to receive instant match alerts and sync your claims across devices.
        </p>

        {step === "email" && (
          <form onSubmit={sendOtp} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <input
              type="email"
              className="text-input"
              placeholder="student@college.edu"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            {error && <div className="alert-banner error">{error}</div>}
            <button type="submit" className="primary-btn" disabled={loading}>
              {loading && <Loader2 size={16} className="spin" />}
              Send Magic Link / Code
            </button>
          </form>
        )}

        {step === "otp" && (
          <form onSubmit={verifyOtp} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="alert-banner info">
              We sent a login link &amp; 6-digit code to <strong>{email}</strong>. Click the link or enter the code below.
            </div>
            <input
              type="text"
              className="text-input"
              placeholder="Enter 6-digit code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              required
            />
            {error && <div className="alert-banner error">{error}</div>}
            <button type="submit" className="primary-btn" disabled={loading}>
              {loading && <Loader2 size={16} className="spin" />}
              Verify Code
            </button>
          </form>
        )}

        {step === "done" && (
          <div className="alert-banner success">
            <CheckCircle2 size={18} />
            Signed in! Syncing your campus activity...
          </div>
        )}
      </motion.div>
    </div>
  );
}
