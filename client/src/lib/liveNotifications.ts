/**
 * Live notifications: keeps one Server-Sent Events connection open while someone is signed in.
 * Each new notification refreshes the bell straight away and pops up a short toast in the page
 * (phone/browser pushes still arrive separately when the app isn't open).
 */
import { useEffect } from "react";
import { refreshNotifications } from "@/components/NotificationBell";
import { toast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";

type Live = { id: number; kind: string; title: string; body: string | null; urgent: boolean };

export function useLiveNotifications(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream", { withCredentials: true });
    const onNotification = (e: MessageEvent) => {
      refreshNotifications();
      // Something new happened: menu counters may have changed too.
      queryClient.invalidateQueries({ queryKey: ["/api/menu-counts"] });
      let n: Live | null = null;
      try { n = JSON.parse(e.data); } catch { return; }
      if (!n || document.visibilityState !== "visible") return;
      toast({ title: n.title, description: n.body ?? undefined, variant: n.urgent ? "destructive" : undefined });
    };
    source.addEventListener("notification", onNotification as EventListener);
    // The browser reconnects by itself; catch up on anything missed while it was away.
    source.addEventListener("open", refreshNotifications);
    return () => {
      source.removeEventListener("notification", onNotification as EventListener);
      source.close();
    };
  }, [enabled]);
}
