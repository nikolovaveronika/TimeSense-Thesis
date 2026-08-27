import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "qwen/qwen3.6-27b";

function getUserIdFromJwt(jwt: string): string | null {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part));
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

function getApiKey(envVar: string): string {
  const raw = Deno.env.get(envVar) ?? "{}";
  try {
    const parsed = JSON.parse(raw);
    const first = Object.values(parsed)[0];
    if (typeof first === "string") return first;
  } catch {
    // not JSON — use as-is
    if (raw !== "{}") return raw;
  }
  return "";
}

async function generateReminder(
  apiKey: string,
  event: { title: string; description: string | null; starts_at: string; location: string | null; event_type: string },
  minsUntil: number,
): Promise<string> {
  try {
    const resp = await fetch(GROQ_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: "system", content: "You craft short, warm event reminders under 120 characters. Add helpful tips when context suggests them." },
          { role: "user", content: `Event: "${event.title}", starts in ${minsUntil} minutes, location: ${event.location ?? "not specified"}, type: ${event.event_type}. Write the reminder.` },
        ],
        temperature: 0.7,
        max_tokens: 80,
      }),
    });
    if (!resp.ok) return `${event.title} starts in ${minsUntil} min`;
    const data = await resp.json();
    return data.choices?.[0]?.message?.content?.trim() ?? `${event.title} starts in ${minsUntil} min`;
  } catch {
    return `${event.title} starts in ${minsUntil} min`;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const geminiKey = Deno.env.get("LOVABLE_API_KEY") ?? "";

    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace("Bearer ", "");
    const userId = getUserIdFromJwt(jwt);

    if (!userId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Try new-format secret key first, fall back to legacy
    const secretKey =
      getApiKey("SUPABASE_SECRET_KEYS") ||
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ||
      "";

    // Publishable (anon) key for user-scoped queries
    const anonKey =
      getApiKey("SUPABASE_PUBLISHABLE_KEYS") ||
      Deno.env.get("SUPABASE_ANON_KEY") ||
      "";

    // User-scoped client (reads only this user's data via RLS)
    const userClient = createClient(supabaseUrl, anonKey || secretKey, {
      auth: { persistSession: false },
      global: { headers: { Authorization: authHeader } },
    });

    // Admin client for writing notifications (bypasses RLS)
    const adminClient = createClient(supabaseUrl, secretKey || anonKey, {
      auth: { persistSession: false },
    });

    const now = new Date();
    const windowStart = new Date(now.getTime() + 10 * 60_000);
    const windowEnd = new Date(now.getTime() + 90 * 60_000);

    const { data: events, error: eventsError } = await userClient
      .from("events")
      .select("id, title, description, starts_at, ends_at, location, event_type")
      .gte("starts_at", windowStart.toISOString())
      .lte("starts_at", windowEnd.toISOString());

    if (eventsError) throw new Error(`Events query failed: ${eventsError.message}`);
    if (!events || events.length === 0) {
      return new Response(JSON.stringify({ ok: true, generated: [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const generated: { event_id: string; message: string }[] = [];

    for (const event of events) {
      const { data: existing } = await userClient
        .from("notifications")
        .select("id")
        .eq("event_id", event.id)
        .limit(1);

      if (existing && existing.length > 0) continue;

      const minsUntil = Math.round(
        (new Date(event.starts_at).getTime() - now.getTime()) / 60_000,
      );

      const message = await generateReminder(geminiKey, event, minsUntil);

      await adminClient.from("notifications").insert({
        user_id: userId,
        event_id: event.id,
        message,
        scheduled_for: event.starts_at,
        channel: "push",
        delivered_at: new Date().toISOString(),
      });

      generated.push({ event_id: event.id, message });
    }

    return new Response(JSON.stringify({ ok: true, generated }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("notification-generator error:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
