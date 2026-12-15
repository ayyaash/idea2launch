// Shared helpers for the MCP server (api/mcp.js) and its sign-in (api/oauth.js).
// Files starting with "_" are not deployed as their own Vercel functions.
import crypto from "node:crypto";

export const SUPABASE_URL = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
export const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || "";
export const LOGIN_DOMAIN = "idea2launch.local";

export function origin(req) {
  const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
  return `${proto}://${req.headers["x-forwarded-host"] || req.headers.host}`;
}

// Sealed blobs (client ids, auth codes, refresh tokens) are AES-256-GCM with a key from MCP_SECRET,
// so the server keeps no state and needs no database table.
function key() {
  const s = process.env.MCP_SECRET;
  if (!s || s.length < 32) throw new Error("MCP_SECRET is not set (needs 32+ characters)");
  return crypto.createHash("sha256").update(s).digest();
}
export function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}
export function unseal(str) {
  try {
    const buf = Buffer.from(String(str), "base64url");
    const d = crypto.createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

/** Supabase Auth token call (password or refresh_token grant). */
export async function authToken(grant, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  return r.ok ? data : null;
}

/** The signed-in user for a Supabase access token, or null. */
export async function authUser(jwt) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${jwt}` } });
  return r.ok ? r.json() : null;
}

/** PostgREST call as the signed-in user, so the app's row-level security applies. */
export async function rest(jwt, path, method = "GET", body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${jwt}`,
      Prefer: method === "GET" ? "count=exact" : "return=representation",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) {
    const msg = data?.message || `Database error ${r.status}`;
    throw new Error(/row-level security/.test(msg) ? `You aren't allowed to do that in Idea2Launch (${msg}).` : msg);
  }
  const total = Number((r.headers.get("content-range") || "").split("/")[1]);
  return { rows: data, total: Number.isFinite(total) ? total : undefined };
}

export function readBody(req) {
  if (req.body !== undefined && req.body !== null && typeof req.body !== "string") return req.body;
  const raw = typeof req.body === "string" ? req.body : "";
  const type = String(req.headers["content-type"] || "");
  if (type.includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(raw));
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
