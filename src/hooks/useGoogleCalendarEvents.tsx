import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";

export interface GoogleCalendarEvent {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  source: "google";
  html_link?: string;
}

export const useGoogleCalendarEvents = (timeMin: string, timeMax: string) => {
  const { user } = useAuth();
  const [googleEvents, setGoogleEvents] = useState<GoogleCalendarEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  const refetch = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data } = await supabase.functions.invoke("google-calendar-events", {
        body: { timeMin, timeMax },
      });
      if (data) {
        setGoogleEvents(data.events ?? []);
        setConnected(data.connected ?? false);
      }
    } catch {
      // silent — Google Calendar is optional
    } finally {
      setLoading(false);
    }
  }, [user, timeMin, timeMax]);

  useEffect(() => {
    refetch();
  }, [refetch]);

  return { googleEvents, connected, loading, refetch };
};
