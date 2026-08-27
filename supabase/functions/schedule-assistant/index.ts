const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";

interface EventRow {
  title?: string;
  event_type?: string;
  starts_at: string;
  ends_at: string;
  participants?: string[];
  created_at?: string;
}

interface Intent {
  title: string;
  duration_minutes: number;
  preferred_window: "morning" | "afternoon" | "evening" | "any";
  earliest_iso: string | null;
  latest_iso: string | null;
  reasoning: string;
}

type SlotSuggestion = {
  start: string;
  end: string;
  reason: string;
  recommended: boolean;
  source: "past behavior" | "available" | "google calendar";
};

// ─── JWT helpers ─────────────────────────────────────────────────────────────

function getUserIdFromJwt(jwt: string): string | null {
  try {
    const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(part));
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

// ─── Google Calendar helpers ──────────────────────────────────────────────────

async function getGoogleAccessToken(userId: string): Promise<string | null> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");

  const resp = await fetch(
    `${supabaseUrl}/rest/v1/google_calendar_tokens?user_id=eq.${userId}&select=access_token,refresh_token,expires_at`,
    { headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey } },
  );
  const rows = await resp.json();
  if (!rows.length) return null;

  const { access_token, refresh_token, expires_at } = rows[0];

  if (new Date(expires_at) > new Date(Date.now() + 60_000)) return access_token;

  // Token expired — refresh it
  if (!refresh_token || !clientId || !clientSecret) return null;

  const refreshResp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  const refreshed = await refreshResp.json();
  if (refreshed.error) return null;

  const newExpiry = new Date(Date.now() + refreshed.expires_in * 1000).toISOString();
  await fetch(
    `${supabaseUrl}/rest/v1/google_calendar_tokens?user_id=eq.${userId}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ access_token: refreshed.access_token, expires_at: newExpiry }),
    },
  );
  return refreshed.access_token;
}

async function fetchGoogleBusySlots(
  accessToken: string,
  timeMin: string,
  timeMax: string,
): Promise<Array<{ s: number; e: number }>> {
  const resp = await fetch("https://www.googleapis.com/calendar/v3/freeBusy", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ timeMin, timeMax, items: [{ id: "primary" }] }),
  });
  const data = await resp.json();
  const busy: Array<{ start: string; end: string }> = data.calendars?.primary?.busy ?? [];
  return busy.map((b) => ({ s: new Date(b.start).getTime(), e: new Date(b.end).getTime() }));
}

// ─── Vector RAG helpers ───────────────────────────────────────────────────────

// Vector search disabled — Groq doesn't support embeddings; RAG uses keyword fallback
async function vectorSearch(_query: string, _userId: string): Promise<EventRow[]> {
  return [];
}

// ─── Keyword RAG (fallback when no embeddings exist) ─────────────────────────

function normalizeText(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim();
}

function extractParticipantsFromText(text: string | null | undefined) {
  if (!text) return [];
  const match = text.match(/with\s+([a-zA-Z0-9 ,&]+)/i);
  if (!match) return [];
  return match[1]
    .split(/,|&|\sand\s/i)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((n) => n.replace(/\s+/g, " ").trim());
}

function parseQueryParticipants(query: string) {
  const extracted = extractParticipantsFromText(query);
  if (extracted.length) return extracted;
  const tokens = Array.from(query.matchAll(/\b[A-Z][a-z]+\b/g)).map((m) => m[0]);
  return tokens.filter(
    (t) =>
      !["Morning", "Afternoon", "Evening", "Tomorrow", "Friday", "Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Sunday"].includes(t),
  );
}

function eventMatchesParticipants(event: EventRow, queryParticipants: string[]) {
  if (!queryParticipants.length) return false;
  const ep = event.participants?.length ? event.participants : extractParticipantsFromText(event.title);
  if (!ep.length) return false;
  return queryParticipants.some((qp) =>
    ep.some((ep2) => {
      const q = normalizeText(qp);
      const e = normalizeText(ep2);
      return q === e || q.includes(e) || e.includes(q);
    }),
  );
}

function eventTypeMatchesQuery(eventType: string | undefined, query: string) {
  if (!eventType) return false;
  const n = normalizeText(query);
  if (eventType === "meeting") return /\b(meet|sync|call|chat|review)\b/.test(n);
  if (eventType === "focus") return /\b(study|focus|work|project|deep)\b/.test(n);
  if (eventType === "break") return /\b(break|rest|pause|lunch|walk|stretch)\b/.test(n);
  if (eventType === "personal") return /\b(personal|gym|exercise|meditation|self|health|wellness)\b/.test(n);
  return false;
}

function retrieveRelevantEvents(query: string, events: EventRow[]) {
  const queryParticipants = parseQueryParticipants(query);
  const normalizedQuery = normalizeText(query);
  return events
    .map((event) => {
      let score = 0;
      if (eventMatchesParticipants(event, queryParticipants)) score += 6;
      if (eventTypeMatchesQuery(event.event_type, query)) score += 4;
      if (event.title && normalizeText(event.title).includes(normalizedQuery)) score += 3;
      if (event.created_at && Date.now() - new Date(event.created_at).getTime() < 30 * 24 * 60 * 60 * 1000) score += 1;
      return { event, score };
    })
    .filter(({ score }) => score >= 3)
    .sort((a, b) => b.score - a.score || new Date(b.event.starts_at).getTime() - new Date(a.event.starts_at).getTime())
    .map(({ event }) => event);
}

// ─── Pattern extraction ───────────────────────────────────────────────────────

function timeOfDayBucket(hour: number): "morning" | "afternoon" | "evening" {
  if (hour >= 6 && hour < 12) return "morning";
  if (hour >= 12 && hour < 17) return "afternoon";
  return "evening";
}

function dayNameForDate(date: Date) {
  return date.toLocaleDateString("en-US", { weekday: "long" });
}

function extractPatterns(events: EventRow[]) {
  const counts = { morning: 0, afternoon: 0, evening: 0 };
  const typeCounts: Record<string, number> = {};
  const participantCounts: Record<string, number> = {};
  const durations: number[] = [];
  const dayCounts: Record<string, number> = {};

  for (const event of events) {
    const start = new Date(event.starts_at);
    if (Number.isNaN(start.getTime())) continue;
    const bucket = timeOfDayBucket(start.getHours());
    counts[bucket]++;
    dayCounts[dayNameForDate(start)] = (dayCounts[dayNameForDate(start)] ?? 0) + 1;
    if (event.event_type) typeCounts[event.event_type] = (typeCounts[event.event_type] ?? 0) + 1;
    const parts = event.participants?.length ? event.participants : extractParticipantsFromText(event.title);
    for (const p of parts) {
      const n = normalizeText(p);
      if (n) participantCounts[n] = (participantCounts[n] ?? 0) + 1;
    }
    const end = new Date(event.ends_at);
    const dur = end.getTime() - start.getTime();
    if (dur > 0) durations.push(dur);
  }

  const mostCommonTimeOfDay = (Object.entries(counts) as Array<["morning" | "afternoon" | "evening", number]>).reduce<"morning" | "afternoon" | "evening">(
    (best, [key, value]) => (value > counts[best] ? key : best),
    "morning",
  );

  return {
    timeOfDay: events.length ? mostCommonTimeOfDay : ("any" as const),
    averageDuration: durations.length
      ? Math.round(durations.reduce((s, ms) => s + ms, 0) / durations.length / 60000)
      : 30,
    frequentDays: Object.entries(dayCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([d]) => d),
    frequentTypes: Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t),
    recurringParticipants: Object.entries(participantCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p]) => p),
  };
}

// ─── Slot generation ──────────────────────────────────────────────────────────

function windowHours(w: Intent["preferred_window"]): [number, number] {
  switch (w) {
    case "morning": return [9, 12];
    case "afternoon": return [13, 17];
    case "evening": return [17, 20];
    default: return [9, 18];
  }
}

function slotPriorityScore(slot: Date, intent: Intent, patterns: ReturnType<typeof extractPatterns>) {
  let score = 0;
  const bucket = timeOfDayBucket(slot.getHours());
  if (patterns.timeOfDay !== "any" && bucket === patterns.timeOfDay) score += 4;
  if (intent.preferred_window !== "any" && bucket === intent.preferred_window) score += 3;
  if (patterns.frequentDays.includes(dayNameForDate(slot))) score += 2;
  if (slot.getHours() >= 9 && slot.getHours() < 11) score += 1;
  if (slot.getHours() >= 14 && slot.getHours() < 16) score += 1;
  return score;
}

function generateSlots(
  intent: Intent,
  events: EventRow[],
  googleBusy: Array<{ s: number; e: number }>,
  patterns: ReturnType<typeof extractPatterns>,
  now: Date,
): SlotSuggestion[] {
  const earliest = intent.earliest_iso ? new Date(intent.earliest_iso) : now;
  const latest = intent.latest_iso
    ? new Date(intent.latest_iso)
    : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const effectiveWindow = intent.preferred_window === "any" ? patterns.timeOfDay : intent.preferred_window;
  const [startH, endH] = windowHours(effectiveWindow === "any" ? "any" : effectiveWindow);
  const durationMs = intent.duration_minutes * 60_000;

  const conflicts = [
    ...events.map((e) => ({ s: new Date(e.starts_at).getTime(), e: new Date(e.ends_at).getTime() })),
    ...googleBusy,
  ];

  const candidateSlots: Array<{ start: string; end: string; score: number }> = [];

  for (let day = 0; day < 7; day++) {
    const dayStart = new Date(earliest);
    dayStart.setDate(earliest.getDate() + day);
    dayStart.setHours(startH, 0, 0, 0);
    if (dayStart < now) dayStart.setTime(Math.max(dayStart.getTime(), now.getTime()));
    if (dayStart > latest) break;

    for (let h = dayStart.getHours(); h < endH; h++) {
      for (const m of [0, 30]) {
        const s = new Date(dayStart);
        s.setHours(h, m, 0, 0);
        if (s < now || s > latest) continue;
        const e = new Date(s.getTime() + durationMs);
        if (e.getTime() > latest.getTime()) continue;
        if (e.getHours() > endH || (e.getHours() === endH && e.getMinutes() > 0)) continue;

        const lunchStart = new Date(s); lunchStart.setHours(12, 0, 0, 0);
        const lunchEnd = new Date(s); lunchEnd.setHours(13, 0, 0, 0);
        if (s < lunchEnd && e > lunchStart) continue;

        if (conflicts.some((c) => s.getTime() < c.e && e.getTime() > c.s)) continue;

        candidateSlots.push({ start: s.toISOString(), end: e.toISOString(), score: slotPriorityScore(s, intent, patterns) });
      }
    }
  }

  candidateSlots.sort((a, b) => b.score - a.score || a.start.localeCompare(b.start));
  const topSlots = candidateSlots.slice(0, 6);
  const recommendedSet = new Set(topSlots.slice(0, 3).map((s) => s.start));
  const reason = googleBusy.length > 0
    ? "Slot confirmed free in both your TimeSense calendar and Google Calendar."
    : "Recommended based on your scheduling patterns and available time.";

  return topSlots.map((slot) => ({
    start: slot.start,
    end: slot.end,
    reason,
    recommended: recommendedSet.has(slot.start),
    source: googleBusy.length > 0 ? "google calendar" : "past behavior",
  }));
}

function reasonFromPatterns(patterns: ReturnType<typeof extractPatterns>, relevantCount: number) {
  if (relevantCount === 0) return "Recommended based on available free time and healthy productivity windows.";
  const timePhrase = patterns.timeOfDay === "any" ? "throughout the day" : `in the ${patterns.timeOfDay}`;
  const dayPhrase = patterns.frequentDays.length ? `most often on ${patterns.frequentDays.join(", ")}` : "on your common days";
  return `Based on ${relevantCount} similar past events, usually scheduled ${timePhrase}; ${dayPhrase}.`;
}

// ─── Intent extraction ────────────────────────────────────────────────────────

async function extractIntent(message: string, nowIso: string, apiKey: string): Promise<Intent> {
  const resp = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        {
          role: "system",
          content: `You are a scheduling intent extractor. Current time: ${nowIso}. Extract structured scheduling info. Return ONLY valid JSON with keys: title, duration_minutes, preferred_window (morning/afternoon/evening/any), earliest_iso (ISO or null), latest_iso (ISO or null), reasoning.`,
        },
        { role: "user", content: message },
      ],
      temperature: 0.1,
      max_tokens: 300,
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text();
    throw new Error(`Groq error ${resp.status}: ${errBody}`);
  }
  const data = await resp.json();
  const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
  console.log("Intent raw response:", raw.slice(0, 500));

  // Search for JSON in full response (including inside think tags)
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");

  if (start === -1 || end === -1) {
    console.warn("No JSON in intent response, using fallback");
    const eventKeywords = ["workout", "gym", "run", "yoga", "exercise", "meeting", "call", "sync", "lunch", "dinner", "coffee", "interview", "appointment", "doctor", "dentist", "focus", "study", "break"];
    const lower = message.toLowerCase();
    const matched = eventKeywords.find((k) => lower.includes(k));
    const title = matched ? matched.charAt(0).toUpperCase() + matched.slice(1) : "Event";
    const preferredWindow = lower.includes("morning") ? "morning" : lower.includes("afternoon") ? "afternoon" : lower.includes("evening") ? "evening" : "any";
    return {
      title,
      duration_minutes: 30,
      preferred_window: preferredWindow as Intent["preferred_window"],
      earliest_iso: null,
      latest_iso: null,
      reasoning: "Scheduling your request for the next available slot.",
    };
  }
  const parsed = JSON.parse(raw.slice(start, end + 1));

  return {
    title: parsed.title ?? message,
    duration_minutes: parsed.duration_minutes ?? 30,
    preferred_window: parsed.preferred_window ?? "any",
    earliest_iso: parsed.earliest_iso ?? null,
    latest_iso: parsed.latest_iso ?? null,
    reasoning: parsed.reasoning ?? "",
  };
}

// ─── RAG-augmented scheduling ─────────────────────────────────────────────────

async function generateRagSchedule(
  query: string,
  intent: Intent,
  retrievedEvents: EventRow[],
  patterns: ReturnType<typeof extractPatterns>,
  candidateSlots: SlotSuggestion[],
  apiKey: string,
): Promise<{ explanation: string; selectedStartTimes: string[]; recommendationReason: string }> {
  const prompt = `User request: ${query}
Extracted intent: title="${intent.title}", duration=${intent.duration_minutes}min, window=${intent.preferred_window}

Retrieved past events (RAG context):
${JSON.stringify(retrievedEvents.slice(0, 5), null, 2)}

User patterns: ${JSON.stringify(patterns)}

Candidate slots:
${JSON.stringify(candidateSlots, null, 2)}

Pick the best 3 slots and return ONLY valid JSON:
{
  "explanation": "one sentence summary",
  "selected_start_times": ["ISO", "ISO", "ISO"],
  "recommendation_reason": "why these slots fit the user"
}`;

  const resp = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [
        { role: "system", content: "You are a scheduling assistant. Pick the best time slots based on context. Return ONLY valid JSON." },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
      max_tokens: 400,
    }),
  });

  if (!resp.ok) throw new Error(`Groq RAG error ${resp.status}`);
  const data = await resp.json();
  const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/```[a-z]*\n?/g, "").trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("No JSON in RAG response");
  const parsed = JSON.parse(cleaned.slice(start, end + 1));

  return {
    explanation: parsed.explanation ?? reasonFromPatterns(patterns, retrievedEvents.length),
    selectedStartTimes: Array.isArray(parsed.selected_start_times) ? parsed.selected_start_times : [],
    recommendationReason: parsed.recommendation_reason ?? reasonFromPatterns(patterns, retrievedEvents.length),
  };
}

// ─── Main handler ─────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { message, events } = await req.json();
    if (!message || typeof message !== "string") {
      return new Response(JSON.stringify({ error: "message is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const apiKey = Deno.env.get("LOVABLE_API_KEY");
    if (!apiKey) throw new Error("LOVABLE_API_KEY missing");

    const now = new Date();
    const safeEvents: EventRow[] = Array.isArray(events) ? events : [];

    // Extract user_id from JWT (automatically sent by supabase.functions.invoke)
    const authHeader = req.headers.get("Authorization");
    const jwt = authHeader?.replace("Bearer ", "");
    const userId = jwt ? getUserIdFromJwt(jwt) : null;

    // Google Calendar free/busy (runs in parallel with intent extraction)
    const googleBusyPromise: Promise<Array<{ s: number; e: number }>> = userId
      ? getGoogleAccessToken(userId).then((token) =>
          token
            ? fetchGoogleBusySlots(
                token,
                now.toISOString(),
                new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString(),
              )
            : [],
        ).catch(() => [])
      : Promise.resolve([]);

    // Vector similarity RAG (runs in parallel)
    const vectorPromise: Promise<EventRow[]> = userId
      ? vectorSearch(message, userId).catch(() => [])
      : Promise.resolve([]);

    // Intent extraction
    const [intent, googleBusy, vectorResults] = await Promise.all([
      extractIntent(message, now.toISOString(), apiKey),
      googleBusyPromise,
      vectorPromise,
    ]);

    // Use vector results for RAG if available, else keyword fallback
    const retrievedEvents = vectorResults.length > 0
      ? vectorResults
      : retrieveRelevantEvents(message, safeEvents);

    const patterns = extractPatterns(retrievedEvents.length > 0 ? retrievedEvents : safeEvents);
    const candidateSlots = generateSlots(intent, safeEvents, googleBusy, patterns, now);

    let rag = {
      explanation: reasonFromPatterns(patterns, retrievedEvents.length),
      selectedStartTimes: [] as string[],
      recommendationReason: "",
    };

    try {
      rag = await generateRagSchedule(message, intent, retrievedEvents, patterns, candidateSlots, apiKey);
    } catch (err) {
      console.warn("RAG step failed, using local fallback:", err);
    }

    const selectedStarts = new Set(rag.selectedStartTimes);
    const suggestions = candidateSlots.map((slot) => ({
      ...slot,
      recommended: slot.recommended || selectedStarts.has(slot.start),
      reason: selectedStarts.has(slot.start) ? (rag.recommendationReason || slot.reason) : slot.reason,
    }));

    return new Response(
      JSON.stringify({
        intent,
        explanation: rag.explanation,
        suggestions,
        google_calendar_connected: googleBusy.length > 0,
        rag_source: vectorResults.length > 0 ? "vector" : "keyword",
        debug: {
          retrieved_events: retrievedEvents.slice(0, 5).map((e) => ({
            title: e.title,
            event_type: e.event_type,
            starts_at: e.starts_at,
            ends_at: e.ends_at,
          })),
          patterns,
          google_busy_blocks: googleBusy.length,
        },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("schedule-assistant error:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
