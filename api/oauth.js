// OAuth 2.1 for the MCP server, so Claude can connect with a person's own Idea2Launch login.
// Stateless: client ids, codes and refresh tokens are sealed with MCP_SECRET (see _lib.js).
// Routes (vercel.json rewrites): /.well-known/oauth-protected-resource, /.well-known/oauth-authorization-server,
// /oauth/register, /oauth/authorize, /oauth/token.
import crypto from "node:crypto";
import { LOGIN_DOMAIN, authToken, origin, readBody, seal, unseal } from "./_lib.js";

const CODE_TTL_MS = 5 * 60 * 1000;

/** Only Claude's own callbacks and local apps may receive a sign-in code. */
export function allowedRedirect(uri) {
  try {
    const u = new URL(uri);
    if (u.protocol === "https:" && /(^|\.)claude\.(ai|com)$/.test(u.hostname)) return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(res, fields, appName, error) {
  const hidden = Object.entries(fields)
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`)
    .join("");
  res.statusCode = error ? 401 : 200;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to Idea2Launch</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f3ef;font:15px/1.5 system-ui,-apple-system,Segoe UI,sans-serif;color:#1f1b16}
form{background:#fff;padding:28px;border-radius:12px;width:min(360px,90vw);box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:20px;font-weight:600;margin:0 0 4px}p{margin:0 0 18px;color:#6b6259}label{display:block;font-weight:600;margin:12px 0 4px}
input[type=text],input[type=password]{width:100%;box-sizing:border-box;padding:10px;border:1px solid #d9d2ca;border-radius:8px;font:inherit}
button{margin-top:18px;width:100%;padding:11px;border:0;border-radius:8px;background:#ff6900;color:#fff;font:inherit;font-weight:600;cursor:pointer}
.err{color:#b42318;margin:12px 0 0}.note{font-size:13px;margin:14px 0 0}</style></head><body>
<form method="post" action="/oauth/authorize">${hidden}
<h1>Connect to Idea2Launch</h1><p>${esc(appName || "Claude")} wants to use your Idea2Launch data. It can read, add and edit only what you can in the app, and cannot delete anything.</p>
<label for="u">Username</label><input id="u" type="text" name="username" autocomplete="username" autocapitalize="none" required autofocus>
<label for="p">Password</label><input id="p" type="password" name="password" autocomplete="current-password" required>
${error ? `<p class="err">${esc(error)}</p>` : ""}<button type="submit">Sign in and allow</button>
<p class="note">Sign-in code goes to ${esc(new URL(fields.redirect_uri).host)}.</p></form></body></html>`);
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("base64url");

async function tokenResponse(res, session) {
  if (!session?.access_token) return json(res, 400, { error: "invalid_grant", error_description: "Sign in again." });
  json(res, 200, {
    access_token: session.access_token,
    token_type: "Bearer",
    expires_in: session.expires_in || 3600,
    refresh_token: seal({ rt: session.refresh_token }),
  });
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version");
  if (req.method === "OPTIONS") return res.end();
  const base = origin(req);
  const url = new URL(req.url, base);
  const step =
    req.query?.step ||
    url.searchParams.get("step") ||
    (url.pathname.includes("oauth-protected-resource") ? "prm" : url.pathname.includes("oauth-authorization-server") ? "meta" : url.pathname.split("/").pop());

  if (step === "prm")
    return json(res, 200, { resource: `${base}/api/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"] });

  if (step === "meta")
    return json(res, 200, {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });

  if (step === "register") {
    if (req.method !== "POST") return json(res, 405, { error: "invalid_request" });
    const body = readBody(req);
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
    if (!uris.length || !uris.every(allowedRedirect))
      return json(res, 400, { error: "invalid_redirect_uri", error_description: "Only Claude and localhost callbacks are allowed." });
    const name = String(body.client_name || "Claude").slice(0, 80);
    return json(res, 201, {
      client_id: seal({ r: uris, n: name }),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  }

  if (step === "authorize") {
    const q = req.method === "POST" ? readBody(req) : { ...Object.fromEntries(url.searchParams), ...(req.query || {}) };
    const client = unseal(q.client_id);
    const fields = {
      client_id: q.client_id || "",
      redirect_uri: q.redirect_uri || "",
      state: q.state || "",
      code_challenge: q.code_challenge || "",
      code_challenge_method: q.code_challenge_method || "",
      resource: q.resource || "",
    };
    if (!client || !client.r.includes(fields.redirect_uri)) {
      res.statusCode = 400;
      return res.end("Unknown app or callback. Remove the connector in Claude and add it again.");
    }
    const back = (params) => {
      const u = new URL(fields.redirect_uri);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      if (fields.state) u.searchParams.set("state", fields.state);
      res.statusCode = 302;
      res.setHeader("Location", u.toString());
      res.end();
    };
    if (q.response_type && q.response_type !== "code") return back({ error: "unsupported_response_type" });
    if (!fields.code_challenge || fields.code_challenge_method !== "S256")
      return back({ error: "invalid_request", error_description: "PKCE S256 required" });
    if (req.method !== "POST") return page(res, fields, client.n);

    const username = String(q.username || "").trim().toLowerCase().replace(/@.*$/, "");
    const session = username && (await authToken("password", { email: `${username}@${LOGIN_DOMAIN}`, password: String(q.password || "") }));
    if (!session) return page(res, fields, client.n, "Wrong username or password.");
    return back({
      code: seal({ s: session, cc: fields.code_challenge, ru: fields.redirect_uri, exp: Date.now() + CODE_TTL_MS }),
    });
  }

  if (step === "token") {
    if (req.method !== "POST") return json(res, 405, { error: "invalid_request" });
    const body = readBody(req);
    if (body.grant_type === "authorization_code") {
      const code = unseal(body.code);
      if (!code || code.exp < Date.now()) return json(res, 400, { error: "invalid_grant", error_description: "Code expired." });
      if (body.redirect_uri && body.redirect_uri !== code.ru) return json(res, 400, { error: "invalid_grant" });
      if (!body.code_verifier || sha256(String(body.code_verifier)) !== code.cc)
        return json(res, 400, { error: "invalid_grant", error_description: "PKCE check failed." });
      return tokenResponse(res, code.s);
    }
    if (body.grant_type === "refresh_token") {
      const sealed = unseal(body.refresh_token);
      if (!sealed?.rt) return json(res, 400, { error: "invalid_grant" });
      return tokenResponse(res, await authToken("refresh_token", { refresh_token: sealed.rt }));
    }
    return json(res, 400, { error: "unsupported_grant_type" });
  }

  json(res, 404, { error: "not_found" });
}
