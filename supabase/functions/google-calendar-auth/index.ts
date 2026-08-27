import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID")!;
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET")!;
const APP_URL = Deno.env.get("APP_URL") ?? "http://localhost:8081";
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/google-calendar-auth`;

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
].join(" ");

function getUserIdFromJwt(jwt: string): string | null {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part));
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

function getPublishableKey(): string {
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "";
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const first = Object.values(parsed)[0];
      if (typeof first === "string") return first;
    } catch {
      return raw;
    }
  }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? "";
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const action = url.searchParams.get("action");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    return Response.redirect(`${APP_URL}/settings?google_error=${encodeURIComponent(error)}`, 302);
  }

  // Step 1: redirect to Google OAuth
  if (action === "authorize" && state) {
    const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    googleUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID);
    googleUrl.searchParams.set("redirect_uri", REDIRECT_URI);
    googleUrl.searchParams.set("response_type", "code");
    googleUrl.searchParams.set("scope", SCOPES);
    googleUrl.searchParams.set("access_type", "offline");
    googleUrl.searchParams.set("prompt", "consent");
    googleUrl.searchParams.set("state", state);
    return Response.redirect(googleUrl.toString(), 302);
  }

  // Step 2: Google callback
  if (code && state) {
    try {
      const userId = getUserIdFromJwt(state);
      if (!userId) throw new Error("Invalid session token");

      // Exchange code for tokens
      const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: GOOGLE_CLIENT_ID,
          client_secret: GOOGLE_CLIENT_SECRET,
          redirect_uri: REDIRECT_URI,
          grant_type: "authorization_code",
        }),
      });

      const tokens = await tokenResp.json();
      if (tokens.error) throw new Error(tokens.error_description ?? tokens.error);

      const expiresAt = new Date(Date.now() + tokens.expires_in * 1000).toISOString();

      // Use user's own JWT to authenticate the insert — works with RLS policy
      const publishableKey = getPublishableKey();
      const client = createClient(SUPABASE_URL, publishableKey, {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${state}` } },
      });

      const { error: dbError } = await client.from("google_calendar_tokens" as never).upsert({
        user_id: userId,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token ?? null,
        expires_at: expiresAt,
        scope: tokens.scope ?? SCOPES,
      }, { onConflict: "user_id" });

      if (dbError) throw new Error(`DB error: ${dbError.message}`);

      return Response.redirect(`${APP_URL}/settings?google_connected=1`, 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "OAuth error";
      console.error("google-calendar-auth error:", msg);
      return Response.redirect(`${APP_URL}/settings?google_error=${encodeURIComponent(msg)}`, 302);
    }
  }

  return new Response("Bad request", { status: 400 });
});
