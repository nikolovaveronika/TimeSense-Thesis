const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { event_id, title, description, location, event_type } = await req.json();
    const apiKey = Deno.env.get("LOVABLE_API_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    if (!apiKey) throw new Error("LOVABLE_API_KEY missing");

    const text = [title, description, location, event_type].filter(Boolean).join(". ");

    const embResp = await fetch(`${GEMINI_API_URL}?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "models/text-embedding-004",
        content: { parts: [{ text }] },
        taskType: "SEMANTIC_SIMILARITY",
      }),
    });

    if (!embResp.ok) {
      const errText = await embResp.text();
      throw new Error(`Embedding API error ${embResp.status}: ${errText}`);
    }

    const embData = await embResp.json();
    const rawEmbedding: number[] = embData.embedding?.values;
    if (!Array.isArray(rawEmbedding)) throw new Error("No embedding returned");

    // Gemini text-embedding-004 returns 768 dims — pad to 1536 for pgvector compatibility
    const embedding = rawEmbedding.length === 1536
      ? rawEmbedding
      : [...rawEmbedding, ...new Array(1536 - rawEmbedding.length).fill(0)];

    const updateResp = await fetch(`${supabaseUrl}/rest/v1/events?id=eq.${event_id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ embedding: `[${embedding.join(",")}]` }),
    });

    if (!updateResp.ok) throw new Error(`DB update failed: ${updateResp.status}`);

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    console.error("embed-event error:", msg);
    return new Response(JSON.stringify({ error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
