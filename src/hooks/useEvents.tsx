import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";

export interface AppEvent {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string;
  event_type: "meeting" | "focus" | "break" | "personal";
  location: string | null;
  participants?: string[];
  created_at: string;
  updated_at: string;
}

export const useEvents = () => {
  const { user } = useAuth();
  const [events, setEvents] = useState<AppEvent[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!user) {
      setEvents([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const { data, error } = await supabase
      .from("events")
      .select("*")
      .order("starts_at", { ascending: true });
    if (!error && data) setEvents(data as AppEvent[]);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`events-changes-${user.id}-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "events", filter: `user_id=eq.${user.id}` },
        () => refresh(),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, refresh]);

  const createEvent = async (e: Omit<AppEvent, "id" | "user_id" | "created_at" | "updated_at">) => {
    if (!user) throw new Error("Not signed in");
    const { data, error } = await supabase
      .from("events")
      .insert({ ...e, user_id: user.id })
      .select()
      .single();
    if (error) throw error;
    const created = data as AppEvent;
    // Fire-and-forget: generate vector embedding for semantic RAG
    supabase.functions
      .invoke("embed-event", {
        body: {
          event_id: created.id,
          title: created.title,
          description: created.description,
          location: created.location,
          event_type: created.event_type,
        },
      })
      .catch(() => {/* embedding is best-effort */});
    return created;
  };

  const updateEvent = async (
    id: string,
    patch: Partial<Omit<AppEvent, "id" | "user_id" | "created_at" | "updated_at">>,
  ) => {
    const { data, error } = await supabase
      .from("events")
      .update(patch)
      .eq("id", id)
      .select()
      .single();
    if (error) throw error;
    return data as AppEvent;
  };

  const deleteEvent = async (id: string) => {
    const { error } = await supabase.from("events").delete().eq("id", id);
    if (error) throw error;
  };

  /** Returns events that overlap [starts_at, ends_at), optionally excluding one id. */
  const findOverlaps = (starts_at: string, ends_at: string, excludeId?: string) => {
    const s = new Date(starts_at).getTime();
    const e = new Date(ends_at).getTime();
    return events.filter((ev) => {
      if (excludeId && ev.id === excludeId) return false;
      const evS = new Date(ev.starts_at).getTime();
      const evE = new Date(ev.ends_at).getTime();
      return evS < e && evE > s;
    });
  };

  return { events, loading, refresh, createEvent, updateEvent, deleteEvent, findOverlaps };
};
