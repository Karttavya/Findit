export interface MatchEmailPayload {
  to: string;
  subject: string;
  zoneName: string;
  similarityPct: number;
  appOrigin: string;
  heading: string;
  bodyText: string;
  ctaLabel: string;
}

export async function sendMatchEmail(
  env: { RESEND_API_KEY?: string; RESEND_FROM_EMAIL?: string },
  payload: MatchEmailPayload
): Promise<{ sent: boolean; error?: string }> {
  if (!env.RESEND_API_KEY || !payload.to) {
    return { sent: false, error: "Email not configured or missing recipient" };
  }

  const from = env.RESEND_FROM_EMAIL || "FINDit Campus <onboarding@resend.dev>";
  const html = `
    <div style="font-family:'Poppins',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:28px;color:#202124;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;">
      <div style="font-size:18px;font-weight:600;color:#1a73e8;margin-bottom:14px;">FINDit Campus</div>
      <h2 style="font-size:20px;font-weight:600;margin:0 0 10px 0;color:#202124;">${payload.heading}</h2>
      <p style="font-size:14px;line-height:1.6;color:#475569;margin:0 0 18px 0;">${payload.bodyText}</p>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:20px;font-size:13px;color:#334155;">
        <div><strong>Campus Zone:</strong> ${payload.zoneName}</div>
        <div style="margin-top:4px;"><strong>Vector Confidence:</strong> ${payload.similarityPct}%</div>
      </div>
      <a href="${payload.appOrigin}" style="display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-weight:500;font-size:14px;padding:11px 22px;border-radius:999px;">
        ${payload.ctaLabel}
      </a>
      <p style="font-size:12px;color:#94a3b8;margin-top:20px;">
        Photos stay blurred and custody desk details stay locked until blind ownership verification succeeds.
      </p>
    </div>
  `;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [payload.to],
        subject: payload.subject,
        html,
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      return { sent: false, error: `Resend ${res.status}: ${errText.slice(0, 200)}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : String(err) };
  }
}
