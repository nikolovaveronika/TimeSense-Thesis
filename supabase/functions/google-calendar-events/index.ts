import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID")!;
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET")!;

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

async function getValidAccessToken(userJwt: string): Promise<string | null> {
  const publishableKey = getPublishableKey();
  const client = createClient(SUPABASE_URL, publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${userJwt}` } },
  });

  const { data, error } = await client
    .from("google_calendar_tokens" as never)
    .select("access_token, refresh_token, expires_at")
    .maybeSingle();

  if (error || !data) return null;

  const { access_token, refresh_token, expires_at } = data as {
    access_token: string;
    refresh_token: string | null;
    expires_at: string;
  };

  if (new Date(expires_at) > new Date(Date.now() + 60_000)) return access_token;

  if (!refresh_token) return null;

  const refreshResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
    }),
  });

  const refreshed = await refreshResp.json();
  if (refreshed.error) return null;

  const newExpiry = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();
  await client.from("google_calendar_tokens" as never).update({
    access_token: refreshed.access_token,
    expires_at: newExpiry,
  });

  return refreshed.access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace("Bearer ", "");
    const userId = getUserIdFromJwt(jwt);

    if (!userId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let timeMin: string;
    let timeMax: string;
    try {
      const body = await req.json();
      timeMin = body.timeMin ?? new Date().toISOString();
      timeMax = body.timeMax ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    } catch {
      timeMin = new Date().toISOString();
      timeMax = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    }

    const accessToken = await getValidAccessToken(jwt);
    if (!accessToken) {
      return new Response(JSON.stringify({ events: [], connected: false }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Fetch all user calendars first
    const calListResp = await fetch(
      "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=20",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const calList = calListResp.ok ? await calListResp.json() : { items: [] };
    const calendarIds: string[] = (calList.items ?? []).map((c: { id: string }) => c.id);
    if (!calendarIds.length) calendarIds.push("primary");
    console.log("Calendars found:", calendarIds);

    // Fetch events from all calendars in parallel
    const allItems: Array<{
      id: string; summary?: string; description?: string; location?: string;
      start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
      htmlLink?: string;
    }> = [];

    await Promise.all(calendarIds.map(async (calId) => {
      const resp = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=50`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!resp.ok) return;
      const data = await resp.json();
      allItems.push(...(data.items ?? []));
    }));

    console.log("Total events across all calendars:", allItems.length);

    const events = allItems.map((item) => ({
      id: `gcal_${item.id}`,
      title: item.summary ?? "(No title)",
      description: item.description ?? null,
      location: item.location ?? null,
      starts_at: item.start?.dateTime ?? item.start?.date ?? "",
      ends_at: item.end?.dateTime ?? item.end?.date ?? "",
      source: "google",
      html_link: item.htmlLink,
    }));

    console.log(`Returning ${events.length} Google Calendar events`);
    if (events.length > 0) console.log("First event:", JSON.stringify(events[0]));

    return new Response(JSON.stringify({ events, connected: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("google-calendar-events error:", msg);
    return new Response(JSON.stringify({ error: msg, events: [] }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
