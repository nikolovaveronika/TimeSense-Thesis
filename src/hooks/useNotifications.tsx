import { useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export const useNotifications = () => {
  const { user } = useAuth();
  const pollingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const requestPushPermission = async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    if (!import.meta.env.VITE_VAPID_PUBLIC_KEY) return;

    try {
      const reg = await navigator.serviceWorker.register("/sw.js");
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return;

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(import.meta.env.VITE_VAPID_PUBLIC_KEY),
      });

      const json = sub.toJSON();
      if (!json.keys) return;

      await supabase.from("push_subscriptions" as never).upsert(
        {
          user_id: user?.id,
          endpoint: json.endpoint,
          p256dh: json.keys.p256dh,
          auth_key: json.keys.auth,
        },
        { onConflict: "endpoint" },
      );
    } catch (err) {
      console.warn("Push subscription failed:", err);
    }
  };

  const checkNotifications = async () => {
    if (!user) return;
    try {
      await supabase.functions.invoke("notification-generator");
    } catch {
      // silent — notifications are best-effort
    }
  };

  useEffect(() => {
    if (!user) return;

    requestPushPermission();
    checkNotifications();

    // Poll every 5 minutes
    pollingRef.current = setInterval(checkNotifications, 5 * 60 * 1000);
    return () => {
      if (pollingRef.current) clearInterval(pollingRef.current);
    };
  }, [user]);
};
