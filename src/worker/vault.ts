function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

let cachedPrivKey: CryptoKey | null = null;
let cachedPrivRaw: string | null = null;

async function getPrivateKey(jwkJson: string): Promise<CryptoKey> {
  if (cachedPrivKey && cachedPrivRaw === jwkJson) return cachedPrivKey;
  const jwk = JSON.parse(jwkJson) as JsonWebKey;
  cachedPrivKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  cachedPrivRaw = jwkJson;
  return cachedPrivKey;
}

export async function callVaultGateway<T = Record<string, unknown>>(
  env: { SUPABASE_URL: string; WORKER_PRIVATE_KEY: string },
  payload: Record<string, unknown>
): Promise<T> {
  if (!env.WORKER_PRIVATE_KEY) {
    throw new Error("Missing WORKER_PRIVATE_KEY secret");
  }
  const rawBody = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000).toString();
  const key = await getPrivateKey(env.WORKER_PRIVATE_KEY);
  const msgBytes = new TextEncoder().encode(`${ts}.${rawBody}`);
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    msgBytes
  );
  const sig = bytesToBase64Url(new Uint8Array(sigBuf));

  const url = `${env.SUPABASE_URL}/functions/v1/vault-gateway`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-vault-ts": ts,
      "x-vault-sig": sig,
    },
    body: rawBody,
  });

  const text = await res.text();
  let parsed: T & { error?: string };
  try {
    parsed = JSON.parse(text) as T & { error?: string };
  } catch {
    throw new Error(`Vault Gateway non-JSON (${res.status}): ${text.slice(0, 200)}`);
  }

  if (!res.ok) {
    throw new Error(parsed.error || `Vault Gateway error ${res.status}`);
  }
  return parsed;
}
