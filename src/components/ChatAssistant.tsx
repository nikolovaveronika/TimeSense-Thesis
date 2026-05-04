import { useState } from "react";
import { Send, Sparkles, Calendar, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useEvents, AppEvent } from "@/hooks/useEvents";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Suggestion {
  start: string;
  end: string;
  reason: string;
  recommended?: boolean;
  source?: "past behavior" | "available";
}
interface Intent {
  title: string;
  duration_minutes: number;
  preferred_window: string;
  reasoning: string;
}

interface DebugInfo {
  retrieved_events: Array<{
    title?: string;
    event_type?: string;
    starts_at: string;
    ends_at: string;
    participants?: string[];
  }>;
  patterns: {
    timeOfDay: string;
    averageDuration: number;
    frequentDays: string[];
  };
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  suggestions?: Suggestion[];
  intent?: Intent;
  explanation?: string;
  debug?: DebugInfo;
}

const initialMessages: Message[] = [
  {
    id: "welcome",
    role: "assistant",
    content:
      "Hi 👋 I'm your scheduling assistant. Try: \"Schedule a 30-minute meeting with Alex tomorrow morning.\"",
  },
];

const quickPrompts = [
  "Schedule a 30-min sync with Alex tomorrow morning",
  "Find 1 hour for deep work this week",
  "Book a workout Friday afternoon",
];

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const extractParticipantsFromText = (text: string | null | undefined) => {
  if (!text) return [];
  const match = text.match(/with\s+([a-zA-Z0-9 ,&]+)/i);
  if (!match) return [];
  return match[1]
    .split(/,|&|\sand\s/i)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((name) => name.replace(/\s+/g, " ").trim());
};

export const ChatAssistant = ({ embedded = false }: { embedded?: boolean }) => {
  const { events, createEvent } = useEvents();
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [confirming, setConfirming] = useState<{
    title: string;
    suggestion: Suggestion;
  } | null>(null);
  const [creating, setCreating] = useState(false);

  const handleSend = async (text?: string) => {
    const content = (text ?? input).trim();
    if (!content || thinking) return;

    setMessages((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: "user", content },
    ]);
    setInput("");
    setThinking(true);

    try {
      const { data, error } = await supabase.functions.invoke("schedule-assistant", {
        body: {
          message: content,
          events: events.map((e) => ({
            title: e.title,
            event_type: e.event_type,
            starts_at: e.starts_at,
            ends_at: e.ends_at,
            participants: extractParticipantsFromText(`${e.title} ${e.description ?? ""}`),
            created_at: e.created_at,
          })),
        },
      });

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      const intent = data.intent as Intent;
      const suggestions = (data.suggestions ?? []) as Suggestion[];
      const explanation = data.explanation as string | undefined;
      const debug = data.debug as DebugInfo | undefined;

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content:
            suggestions.length === 0
              ? `I understood "${intent.title}" but couldn't find open ${intent.duration_minutes}-min slots in your preferred window. Want me to look wider?`
              : `${intent.reasoning} Here are ${suggestions.length} options for "${intent.title}" (${intent.duration_minutes} min):`,
          suggestions,
          intent,
          explanation,
          debug,
        },
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Something went wrong";
      toast.error("Assistant error", { description: msg });
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content:
            msg.includes("429")
              ? "I'm being rate-limited. Try again in a moment."
              : msg.includes("402")
              ? "AI credits exhausted. Please add credits in your workspace."
              : "I hit a snag processing that. Please try again.",
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleConfirm = async () => {
    if (!confirming) return;
    setCreating(true);
    try {
      const ev: Omit<AppEvent, "id" | "user_id" | "created_at" | "updated_at"> = {
        title: confirming.title,
        description: null,
        starts_at: confirming.suggestion.start,
        ends_at: confirming.suggestion.end,
        event_type: "meeting",
        location: null,
      };
      await createEvent(ev);
      toast.success("Event scheduled", {
        description: `${confirming.title} • ${fmt(confirming.suggestion.start)}`,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `✅ Booked "${confirming.title}" for ${fmt(confirming.suggestion.start)}. It's now in your calendar.`,
        },
      ]);
      setConfirming(null);
    } catch (err) {
      toast.error("Could not save event", {
        description: err instanceof Error ? err.message : "",
      });
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <div
        className={cn(
          "rounded-3xl bg-card border border-border shadow-card flex flex-col overflow-hidden",
          embedded ? "h-[calc(100vh-12rem)]" : "h-[640px]",
        )}
      >
        <div className="flex items-center gap-3 p-5 border-b border-border bg-gradient-soft">
          <div className="h-10 w-10 rounded-xl bg-gradient-primary flex items-center justify-center shadow-glow">
            <Sparkles className="h-5 w-5 text-primary-foreground" />
          </div>
          <div>
            <h3 className="font-bold text-sm">TimeSense Assistant</h3>
            <div className="flex items-center gap-1.5">
              <div className="h-1.5 w-1.5 rounded-full bg-success animate-pulse-soft" />
              <p className="text-xs text-muted-foreground">Powered by Lovable AI</p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={cn(
                "flex animate-fade-in",
                msg.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-4 py-2.5 text-sm",
                  msg.role === "user"
                    ? "bg-primary text-primary-foreground rounded-br-sm"
                    : "bg-secondary text-foreground rounded-bl-sm",
                )}
              >
                <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>

                {msg.explanation && (
                  <div className="mt-3 rounded-2xl border border-accent/20 bg-accent/5 p-3 text-[12px] text-muted-foreground">
                    {msg.explanation}
                  </div>
                )}

                {msg.suggestions && msg.suggestions.length > 0 && (
                  <div className="mt-3 space-y-4">
                    {msg.suggestions.filter((s) => s.recommended).length > 0 && (
                      <div>
                        <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-primary">
                          Recommended based on past behavior
                        </div>
                        <div className="space-y-2">
                          {msg.suggestions
                            .filter((s) => s.recommended)
                            .map((s, i) => (
                              <div
                                key={`rec-${i}`}
                                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-primary/20 bg-primary/10"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Calendar className="h-4 w-4 text-primary flex-shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-foreground truncate">
                                      {fmt(s.start)}
                                    </p>
                                    <p className="text-[11px] text-muted-foreground truncate">{s.reason}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="rounded-full bg-primary/20 px-2 py-0.5 text-[10px] font-semibold text-primary">
                                    Recommended
                                  </span>
                                  <Button
                                    size="sm"
                                    onClick={() =>
                                      setConfirming({ title: msg.intent?.title ?? "Meeting", suggestion: s })
                                    }
                                    className="h-7 px-3 text-xs rounded-lg bg-gradient-primary hover:opacity-90 transition-smooth"
                                  >
                                    <Check className="h-3 w-3 mr-1" />
                                    Book
                                  </Button>
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {msg.suggestions.filter((s) => !s.recommended).length > 0 && (
                      <div>
                        <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
                          Other available times
                        </div>
                        <div className="space-y-2">
                          {msg.suggestions
                            .filter((s) => !s.recommended)
                            .map((s, i) => (
                              <div
                                key={`other-${i}`}
                                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-card border border-border"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <Calendar className="h-4 w-4 text-primary flex-shrink-0" />
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-foreground truncate">
                                      {fmt(s.start)}
                                    </p>
                                    <p className="text-[11px] text-muted-foreground truncate">{s.reason}</p>
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    setConfirming({ title: msg.intent?.title ?? "Meeting", suggestion: s })
                                  }
                                  className="h-7 px-3 text-xs rounded-lg bg-gradient-primary hover:opacity-90 transition-smooth"
                                >
                                  <Check className="h-3 w-3 mr-1" />
                                  Book
                                </Button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {msg.debug && (
                  <div className="mt-3 rounded-2xl border border-border/50 bg-secondary/50 p-3 text-[11px] text-muted-foreground">
                    <div className="mb-2 font-semibold text-[12px] text-foreground">Debug: Retrieved patterns</div>
                    <div className="grid gap-1 text-[11px]">
                      <div>Time of day: {msg.debug.patterns.timeOfDay}</div>
                      <div>Average duration: {msg.debug.patterns.averageDuration} min</div>
                      <div>Frequent days: {msg.debug.patterns.frequentDays.join(", ") || "None"}</div>
                    </div>
                    {msg.debug.retrieved_events.length > 0 ? (
                      <div className="mt-3">
                        <div className="mb-1 text-[11px] font-semibold text-foreground">Retrieved events</div>
                        <ul className="space-y-1 text-[11px] text-muted-foreground">
                          {msg.debug.retrieved_events.map((event, i) => (
                            <li key={i}>
                              • {event.title ?? event.event_type ?? "Event"} on {new Date(event.starts_at).toLocaleDateString("en-US")} {event.participants?.length ? `(${event.participants.join(", ")})` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div className="mt-3 text-[11px] text-muted-foreground">No relevant past events were retrieved.</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}

          {thinking && (
            <div className="flex justify-start animate-fade-in">
              <div className="bg-secondary rounded-2xl rounded-bl-sm px-4 py-3 flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-primary animate-pulse-soft" />
                <span
                  className="h-2 w-2 rounded-full bg-primary animate-pulse-soft"
                  style={{ animationDelay: "0.2s" }}
                />
                <span
                  className="h-2 w-2 rounded-full bg-primary animate-pulse-soft"
                  style={{ animationDelay: "0.4s" }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-border space-y-3">
          <div className="flex gap-2 flex-wrap">
            {quickPrompts.map((p) => (
              <button
                key={p}
                onClick={() => handleSend(p)}
                disabled={thinking}
                className="text-xs px-3 py-1.5 rounded-full bg-secondary hover:bg-primary-soft hover:text-primary transition-smooth border border-border disabled:opacity-50"
              >
                {p}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-2"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask me to schedule something..."
              className="rounded-xl bg-secondary border-transparent focus-visible:ring-primary"
              disabled={thinking}
            />
            <Button
              type="submit"
              size="icon"
              disabled={thinking}
              className="rounded-xl bg-gradient-primary hover:opacity-90 transition-smooth shadow-card"
            >
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </div>
      </div>

      <Dialog open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create event?</DialogTitle>
            <DialogDescription>
              {confirming &&
                `Schedule "${confirming.title}" on ${fmt(confirming.suggestion.start)} – ${new Date(
                  confirming.suggestion.end,
                ).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(null)} disabled={creating}>
              Cancel
            </Button>
            <Button onClick={handleConfirm} disabled={creating} className="bg-gradient-primary">
              {creating ? "Saving..." : "Confirm & add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
