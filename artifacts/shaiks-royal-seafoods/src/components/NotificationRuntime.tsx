import { useEffect, useRef } from "react";
import {
  getGetMyNotificationPreferencesQueryKey,
  getListMyNotificationsQueryKey,
  useListMyNotifications,
  useGetMyNotificationPreferences,
} from "@workspace/api-client-react";
import { useAuthStore } from "@/store/useAuthStore";
import { getMySounds, playConfiguredSound, setSoundEnabledStorage } from "@/lib/sounds";

function eventFor(type: string, role?: string): string | null {
  const t = (type || "").toLowerCase();
  if (role === "admin") {
    return ["order_placed", "assignment_accepted", "assignment_rejected", "trip_started"].includes(t)
      ? "new_order"
      : null;
  }
  if (role === "executive") return t === "assignment_offer" ? "assignment_offer" : null;
  if (role !== "customer") return null;
  if (t === "order_placed") return "order_placed";
  if (["order_confirmed", "order_packed", "order_assigned", "out_for_delivery", "delivered", "cancelled", "customer_cancelled"].includes(t)) {
    return "order_update";
  }
  return null;
}

let alertAudioContext: AudioContext | null = null;

function unlockAlertAudio() {
  if (typeof window === "undefined" || !("AudioContext" in window)) return;
  alertAudioContext ??= new AudioContext();
  if (alertAudioContext.state === "suspended") void alertAudioContext.resume();
}

function playAlertTone() {
  if (typeof window === "undefined" || !("AudioContext" in window)) return;
  alertAudioContext ??= new AudioContext();
  if (alertAudioContext.state === "suspended") void alertAudioContext.resume();
  const oscillator = alertAudioContext.createOscillator();
  const gain = alertAudioContext.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = 880;
  gain.gain.setValueAtTime(0.12, alertAudioContext.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, alertAudioContext.currentTime + 0.22);
  oscillator.connect(gain);
  gain.connect(alertAudioContext.destination);
  oscillator.start();
  oscillator.stop(alertAudioContext.currentTime + 0.23);
}

export function NotificationRuntime() {
  const { user, token } = useAuthStore();
  const lastNotificationId = useRef<number | null>(null);
  const { data: notificationSummary } = useListMyNotifications({
    query: { queryKey: getListMyNotificationsQueryKey(), enabled: Boolean(user), refetchInterval: 12_000 },
  });
  const notifications = notificationSummary?.notifications;
  const { data: preferences } = useGetMyNotificationPreferences({
    query: { queryKey: getGetMyNotificationPreferencesQueryKey(), enabled: Boolean(user) },
  });

  useEffect(() => {
    if (!user) {
      lastNotificationId.current = null;
      return;
    }
    window.addEventListener("pointerdown", unlockAlertAudio, { once: true });
    window.addEventListener("keydown", unlockAlertAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAlertAudio);
      window.removeEventListener("keydown", unlockAlertAudio);
    };
  }, [user]);

  useEffect(() => {
    if (preferences) setSoundEnabledStorage(preferences.soundEnabled);
  }, [preferences]);

  useEffect(() => {
    if (user) void getMySounds(token, user.role, true);
  }, [user, token]);

  useEffect(() => {
    if (!notifications) return;
    const newestId = notifications.reduce((max, item) => Math.max(max, item.id), 0);
    if (lastNotificationId.current === null) {
      lastNotificationId.current = newestId;
      return;
    }
    const newUnread = notifications.filter(
      (item) => item.id > lastNotificationId.current! && !item.readAt,
    );
    lastNotificationId.current = Math.max(lastNotificationId.current, newestId);
    if (!preferences?.notificationsEnabled) return;
    for (const item of newUnread) {
      if (preferences.soundEnabled) {
        const event = eventFor(item.type, user?.role);
        if (event) {
          void playConfiguredSound(event, token, user?.role ?? null).then((ok) => { if (!ok) playAlertTone(); });
        } else {
          playAlertTone();
        }
      }
      if (preferences.vibrationEnabled && "vibrate" in navigator) {
        navigator.vibrate([160, 80, 160]);
      }
    }
  }, [notifications, preferences, user, token]);

  return null;
}
