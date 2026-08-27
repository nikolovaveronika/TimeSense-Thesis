import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import { toast } from "sonner";

export const useGoogleCalendar = () => {
  const { session } = useAuth();
  const [connected, setConnected] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("google_connected") === "1") {
      setConnected(true);
      setChecking(false);
      toast.success("Google Calendar connected!");
      window.history.replaceState({}, "", window.location.pathname);
    }
    if (params.get("google_error")) {
      toast.error("Google Calendar error: " + params.get("google_error"));
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    if (!session) { setChecking(false); return; }
    supabase
      .from("google_calendar_tokens" as never)
      .select("user_id")
      .maybeSingle()
      .then(({ data }) => {
        setConnected(!!data);
      })
      .catch(() => {
        setConnected(false);
      })
      .finally(() => {
        setChecking(false);
      });
  }, [session]);

  const connect = () => {
    if (!session?.access_token) return;
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    window.location.href = `${supabaseUrl}/functions/v1/google-calendar-auth?action=authorize&state=${session.access_token}`;
  };

  const disconnect = async () => {
    await supabase.from("google_calendar_tokens" as never).delete();
    setConnected(false);
    toast.success("Google Calendar disconnected.");
  };

  return { connected, checking, connect, disconnect };
};
