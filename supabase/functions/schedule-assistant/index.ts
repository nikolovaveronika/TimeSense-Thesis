// Edge function: parse a natural-language scheduling request via Lovable AI
// and return suggested time slots that don't conflict with the user's events.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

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

const LOVABLE_AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";

function normalizeText(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim();
}

function extractParticipantsFromText(text: string | null | undefined) {
  if (!text) return [];
  const match = text.match(/with\s+([a-zA-Z0-9 ,&]+)/i);
  if (!match) return [];
  return match[1]
    .split(/,|&|\sand\s/i)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((name) => name.replace(/\s+/g, " ").trim());
}

function parseQueryParticipants(query: string) {
  const extracted = extractParticipantsFromText(query);
  if (extracted.length) return extracted;
  const tokens = Array.from(query.matchAll(/\b[A-Z][a-z]+\b/g)).map((match) => match[0]);
  return tokens.filter((token) => !["Morning", "Afternoon", "Evening", "Tomorrow", "Friday", "Monday", "Tuesday", "Wednesday", "Thursday", "Saturday", "Sunday"].includes(token));
}

function eventMatchesParticipants(event: EventRow, queryParticipants: string[]) {
  if (!queryParticipants.length) return false;
  const eventParticipants = event.participants?.length
    ? event.participants
    : extractParticipantsFromText(event.title);
  if (!eventParticipants.length) return false;
  return queryParticipants.some((queryParticipant) =>
    eventParticipants.some((eventParticipant) => {
      const queryNormalized = normalizeText(queryParticipant);
      const eventNormalized = normalizeText(eventParticipant);
      return (
        queryNormalized === eventNormalized ||
        queryNormalized.includes(eventNormalized) ||
        eventNormalized.includes(queryNormalized)
      );
    }),
  );
}

function eventTypeMatchesQuery(eventType: string | undefined, query: string) {
  if (!eventType) return false;
  const normalized = normalizeText(query);
  if (eventType === "meeting") return /\b(meet|sync|call|chat|review)\b/.test(normalized);
  if (eventType === "focus") return /\b(study|focus|work|project|deep)\b/.test(normalized);
  if (eventType === "break") return /\b(break|rest|pause|lunch|walk|stretch)\b/.test(normalized);
  if (eventType === "personal") return /\b(personal|gym|exercise|meditation|self|health|wellness)\b/.test(normalized);
  return false;
}

function timeOfDayBucket(hour: number) {
  if (hour >= 6 && hour < 12) return "morning" as const;
  if (hour >= 12 && hour < 17) return "afternoon" as const;
  return "evening" as const;
}

function dayNameForDate(date: Date) {
  return date.toLocaleDateString("en-US", { weekday: "long" });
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
      if (event.title && queryParticipants.length === 0 && /with\s+/i.test(query)) {
        score += 1;
      }
      if (event.created_at) {
        const created = new Date(event.created_at).getTime();
        if (Date.now() - created < 30 * 24 * 60 * 60 * 1000) score += 1;
      }
      return { event, score };
    })
    .filter(({ score }) => score >= 3)
    .sort((a, b) => b.score - a.score || (new Date(b.event.starts_at).getTime() - new Date(a.event.starts_at).getTime()))
    .map(({ event }) => event);
}

function extractPatterns(events: EventRow[]) {
  const counts = { morning: 0, afternoon: 0, evening: 0 };
  const durations: number[] = [];
  const dayCounts: Record<string, number> = {};

  for (const event of events) {
    const start = new Date(event.starts_at);
    if (Number.isNaN(start.getTime())) continue;
    counts[timeOfDayBucket(start.getHours())]++;
    dayCounts[dayNameForDate(start)] = (dayCounts[dayNameForDate(start)] ?? 0) + 1;
    const end = new Date(event.ends_at);
    const duration = end.getTime() - start.getTime();
    if (duration > 0) durations.push(duration);
  }

  const mostCommonTimeOfDay = Object.entries(counts).reduce<"morning" | "afternoon" | "evening">(
    (best, [key, value]) => (value > counts[best] ? (key as any) : best),
    "morning",
  );

  const averageDuration = durations.length
    ? Math.round(durations.reduce((sum, ms) => sum + ms, 0) / durations.length / 60000)
    : 30;

  const frequentDays = Object.entries(dayCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([day]) => day);

  return {
    timeOfDay: events.length ? mostCommonTimeOfDay : "any",
    averageDuration,
    frequentDays,
  };
}

function slotPriorityScore(slot: Date, intent: Intent, patterns: ReturnType<typeof extractPatterns>) {
  let score = 0;
  const bucket = timeOfDayBucket(slot.getHours());
  if (patterns.timeOfDay !== "any" && bucket === patterns.timeOfDay) score += 4;
  if (intent.preferred_window !== "any" && bucket === intent.preferred_window) score += 3;
  const dayName = dayNameForDate(slot);
  if (patterns.frequentDays.includes(dayName)) score += 2;
  if (slot.getHours() >= 9 && slot.getHours() < 11) score += 1;
  if (slot.getHours() >= 14 && slot.getHours() < 16) score += 1;
  return score;
}

function reasonFromPatterns(patterns: ReturnType<typeof extractPatterns>, relevantCount: number) {
  if (relevantCount === 0) {
    return "Recommended based on available free time and healthy productivity windows.";
  }
  const timePhrase = patterns.timeOfDay === "any" ? "throughout the day" : `in the ${patterns.timeOfDay}`;
  const dayPhrase = patterns.frequentDays.length ? `most often on ${patterns.frequentDays.join(", ")}` : "on your common days";
  return `Suggested based on ${relevantCount} past events similar to your request, usually scheduled ${timePhrase} ${dayPhrase}.`;
}

function windowHours(w: Intent["preferred_window"]): [number, number] {
  switch (w) {
    case "morning":
      return [9, 12];
    case "afternoon":
      return [13, 17];
    case "evening":
      return [17, 20];
    default:
      return [9, 18];
  }
}

function generateSlots(
  intent: Intent,
  events: EventRow[],
  query: string,
  now: Date,
): {
  start: string;
  end: string;
  reason: string;
  recommended: boolean;
  source: "past behavior" | "available";
}[] {
  const earliest = intent.earliest_iso ? new Date(intent.earliest_iso) : now;
  const latest = intent.latest_iso
    ? new Date(intent.latest_iso)
    : new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const retrieval = retrieveRelevantEvents(query, events);
  const patterns = extractPatterns(retrieval);

  const effectiveWindow = intent.preferred_window === "any" ? patterns.timeOfDay : intent.preferred_window;
  const [startH, endH] = windowHours(effectiveWindow);
  const durationMs = intent.duration_minutes * 60_000;
  const conflicts = events.map((e) => ({ s: new Date(e.starts_at).getTime(), e: new Date(e.ends_at).getTime() }));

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
        if (s < now) continue;
        if (s > latest) break;
        const e = new Date(s.getTime() + durationMs);
        if (e.getTime() > latest.getTime()) continue;
        if (e.getHours() > endH || (e.getHours() === endH && e.getMinutes() > 0)) continue;

        const lunchStart = new Date(s);
        lunchStart.setHours(12, 0, 0, 0);
        const lunchEnd = new Date(s);
        lunchEnd.setHours(13, 0, 0, 0);
        if (s < lunchEnd && e > lunchStart) continue;

        const conflict = conflicts.some((c) => s.getTime() < c.e && e.getTime() > c.s);
        if (conflict) continue;

        candidateSlots.push({ start: s.toISOString(), end: e.toISOString(), score: slotPriorityScore(s, intent, patterns) });
      }
    }
  }

  candidateSlots.sort((a, b) => b.score - a.score || a.start.localeCompare(b.start));
  const topSlots = candidateSlots.slice(0, 6);
  const recommendationSet = new Set(topSlots.slice(0, 3).map((slot) => slot.start));
  const explanation = reasonFromPatterns(patterns, retrieval.length);

  return topSlots.map((slot) => ({
    start: slot.start,
    end: slot.end,
    reason: explanation,
    recommended: recommendationSet.has(slot.start),
    source: recommendationSet.has(slot.start) ? "past behavior" : "available",
  }));
}

async function extractIntent(message: string, nowIso: string): Promise<Intent> {
  const apiKey = Deno.env.get("LOVABLE_API_KEY");
  if (!apiKey) throw new Error("LOVABLE_API_KEY missing");

  const body = {
    model: "google/gemini-3-flash-preview",
    messages: [
      {
        role: "system",
        content: `You are a scheduling intent extractor. Current time is ${nowIso}.
Extract structured scheduling info from the user's message. If something isn't specified,
make sensible defaults (default duration 30 minutes, preferred_window "any", search the next 7 days).
Always return data via the tool call.`,
      },
      { role: "user", content: message },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "extract_scheduling_intent",
          description: "Extract structured scheduling intent from natural language",
          parameters: {
            type: "object",
            properties: {
              title: { type: "string", description: "Short event title, e.g. 'Meeting with Alex'" },
              duration_minutes: { type: "number" },
              preferred_window: {
                type: "string",
                enum: ["morning", "afternoon", "evening", "any"],
              },
              earliest_iso: {
                type: "string",
                description: "Earliest start date-time ISO; null if unspecified",
              },
              latest_iso: {
                type: "string",
                description: "Latest start date-time ISO; null if unspecified",
              },
              reasoning: { type: "string", description: "Brief friendly explanation to the user" },
            },
            required: ["title", "duration_minutes", "preferred_window", "reasoning"],
            additionalProperties: false,
          },
        },
      },
    ],
    tool_choice: { type: "function", function: { name: "extract_scheduling_intent" } },
  };

  const resp = await fetch(LOVABLE_AI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const t = await resp.text();
    throw new Error(`AI gateway error ${resp.status}: ${t}`);
  }

  const data = await resp.json();
  const call = data.choices?.[0]?.message?.tool_calls?.[0];
  if (!call) throw new Error("No tool call in AI response");
  const args = JSON.parse(call.function.arguments);
  return {
    title: args.title,
    duration_minutes: args.duration_minutes ?? 30,
    preferred_window: args.preferred_window ?? "any",
    earliest_iso: args.earliest_iso ?? null,
    latest_iso: args.latest_iso ?? null,
    reasoning: args.reasoning ?? "",
  };
}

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

    const now = new Date();
    const intent = await extractIntent(message, now.toISOString());
    const safeEvents: EventRow[] = Array.isArray(events) ? events : [];
    const retrievedEvents = retrieveRelevantEvents(message, safeEvents);
    const patterns = extractPatterns(retrievedEvents);
    const suggestions = generateSlots(intent, safeEvents, message, now);

    return new Response(
      JSON.stringify({
        intent,
        explanation: reasonFromPatterns(patterns, retrievedEvents.length),
        suggestions,
        debug: {
          retrieved_events: retrievedEvents.map((event) => ({
            title: event.title,
            event_type: event.event_type,
            starts_at: event.starts_at,
            ends_at: event.ends_at,
            participants: event.participants,
          })),
          patterns,
        },
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("schedule-assistant error", msg);
    const status = msg.includes("429") ? 429 : msg.includes("402") ? 402 : 500;
    return new Response(JSON.stringify({ error: msg }), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
