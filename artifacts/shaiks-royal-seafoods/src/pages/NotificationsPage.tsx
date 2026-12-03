import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import {
  getPushConfiguration,
  savePushSubscription,
  deletePushSubscription,
  getListMyNotificationsQueryKey,
  useGetMyNotificationPreferences,
  getGetMyNotificationPreferencesQueryKey,
  useGetPushConfiguration,
  useListMyNotifications,
  useMarkNotificationRead,
  useMarkAllMyNotificationsRead,
  useUpdateMyNotificationPreferences,
  UserRole,
} from "@workspace/api-client-react";
import { useRequireAuth } from "@/hooks/useAuthGuard";
import { Navbar } from "@/components/Navbar";
import { AdminLayout } from "@/components/AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Bell, BellRing, CheckCheck, ChevronRight, Loader2, Settings2, Volume2, Vibrate } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { ExecutivePortalHeader } from "@/components/ExecutivePortalHeader";

function isAppleMobileDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandaloneApp(): boolean {
  if (typeof window === "undefined") return false;
  const displayModeStandalone = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayModeStandalone || iosStandalone;
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes.buffer;
}

export default function NotificationsPage() {
  const { user } = useRequireAuth();
  const queryClient = useQueryClient();
  const { data: preferences } = useGetMyNotificationPreferences({
    query: { queryKey: getGetMyNotificationPreferencesQueryKey() },
  });
  const { data: pushConfiguration } = useGetPushConfiguration();
  const { data: notificationSummary } = useListMyNotifications({
    query: { queryKey: getListMyNotificationsQueryKey(), refetchInterval: 12_000 },
  });
  const notifications = notificationSummary?.notifications;
  const updatePreferences = useUpdateMyNotificationPreferences();
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllMyNotificationsRead();
  const [pushState, setPushState] = useState<"checking" | "active" | "inactive" | "unsupported">("checking");
  const isIosBrowserTab = isAppleMobileDevice() && !isStandaloneApp();
  const isAdmin = user?.role === UserRole.admin;
  const isExecutive = user?.role === UserRole.executive;

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setPushState("unsupported");
      return;
    }
    navigator.serviceWorker.getRegistration().then(async (registration) => {
      const subscription = await registration?.pushManager.getSubscription();
      setPushState(subscription ? "active" : "inactive");
    }).catch(() => setPushState("inactive"));
  }, []);

  const preferencesValue = {
    notificationsEnabled: preferences?.notificationsEnabled ?? true,
    soundEnabled: preferences?.soundEnabled ?? true,
    vibrationEnabled: preferences?.vibrationEnabled ?? true,
  };

  const savePreference = (key: keyof typeof preferencesValue, value: boolean) => {
    updatePreferences.mutate(
      { data: { ...preferencesValue, [key]: value } },
      {
        onSuccess: () => void queryClient.invalidateQueries(),
        onError: () => toast.error("Could not save notification preferences"),
      },
    );
  };

  const enablePush = async () => {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setPushState("unsupported");
        return;
      }
      const config = await getPushConfiguration();
      if (!config.enabled || !config.publicKey) {
        toast.error("Background notifications are not configured on the server yet.");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error("Allow notifications in your browser to receive background alerts.");
        return;
      }
      const serviceWorkerPath = `${import.meta.env.BASE_URL}service-worker.js`;
      await navigator.serviceWorker.register(serviceWorkerPath);
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription()
        ?? await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeBase64Url(config.publicKey),
        });
      const keys = subscription.toJSON().keys;
      if (!keys?.p256dh || !keys.auth) {
        throw new Error("The browser did not provide valid push subscription keys.");
      }
      await savePushSubscription({
        endpoint: subscription.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
      });
      setPushState("active");
      toast.success("Background notifications enabled for this browser.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not enable background notifications.");
    }
  };

  const disablePush = async () => {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await deletePushSubscription({ endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      setPushState("inactive");
      toast.success("Background notifications disabled for this browser.");
    } catch {
      toast.error("Could not disable background notifications.");
    }
  };

  const testAlert = () => {
    if (preferencesValue.soundEnabled && "AudioContext" in window) {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.12, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.22);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.23);
      oscillator.onended = () => void context.close();
    }
    if (preferencesValue.vibrationEnabled && "vibrate" in navigator) navigator.vibrate([160, 80, 160]);
  };

  const unreadCount = notificationSummary?.unreadCount ?? 0;
  const markAllNotificationsRead = () => {
    markAllRead.mutate(undefined, {
      onSuccess: ({ updatedCount }) => {
        const readAt = new Date().toISOString();
        queryClient.setQueryData<NonNullable<typeof notificationSummary>>(
          getListMyNotificationsQueryKey(),
          (current) => current ? {
            ...current,
            unreadCount: 0,
            notifications: current.notifications.map((item) => ({ ...item, readAt: item.readAt ?? readAt })),
          } : current,
        );
        toast.success(updatedCount === 1 ? "1 notification marked as read." : `${updatedCount} notifications marked as read.`);
      },
      onError: () => toast.error("Could not mark notifications as read. Please try again."),
    });
  };
  const content = (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-8">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Alerts</p>
        <h1 className="mt-1 font-serif text-3xl font-bold">Notifications</h1>
        <p className="mt-2 text-sm text-muted-foreground">Review order updates and control how this account receives alerts.</p>
      </div>

      <Card className="border-border/60">
        <CardHeader className="border-b border-border/50">
          <CardTitle className="flex items-center gap-2 font-serif text-lg">
            <Settings2 className="h-5 w-5 text-primary" /> Alert preferences
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 p-5">
          <PreferenceRow
            icon={<Bell className="h-4 w-4" />}
            title="Notifications"
            description="Receive order and delivery alerts for this account."
            checked={preferencesValue.notificationsEnabled}
            onCheckedChange={(value) => savePreference("notificationsEnabled", value)}
          />
          <PreferenceRow
            icon={<Volume2 className="h-4 w-4" />}
            title="Sound"
            description="Play a short sound for new alerts while this portal is open."
            checked={preferencesValue.soundEnabled}
            onCheckedChange={(value) => savePreference("soundEnabled", value)}
          />
          <PreferenceRow
            icon={<Vibrate className="h-4 w-4" />}
            title="Vibration"
            description="Vibrate on supported devices while this portal is open."
            checked={preferencesValue.vibrationEnabled}
            onCheckedChange={(value) => savePreference("vibrationEnabled", value)}
          />
          <div className="flex flex-col gap-3 border-t border-border/50 pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">Background notifications</p>
              <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                Browser push can alert this account when the portal is in the background or closed. The device controls sound and vibration in that state.
              </p>
            </div>
            {pushState === "unsupported" ? (
              <Badge variant="outline">
                {isIosBrowserTab ? "Install to Home Screen first" : "Not supported by this browser"}
              </Badge>
            ) : pushState === "active" ? (
              <Button variant="outline" onClick={disablePush}>Disable on this browser</Button>
            ) : (
              <Button onClick={enablePush} disabled={pushState === "checking" || !preferencesValue.notificationsEnabled || !pushConfiguration?.enabled}>
                <BellRing className="mr-2 h-4 w-4" /> Enable on this browser
              </Button>
            )}
          </div>
          {pushState === "unsupported" && isIosBrowserTab && (
            <p className="text-xs text-muted-foreground">
              On iPhone or iPad, open this site in Safari, tap Share → Add to Home Screen, then open the installed app to enable background notifications.
            </p>
          )}
          {!pushConfiguration?.enabled && pushState !== "unsupported" && (
            <p className="text-xs text-muted-foreground">
              Background notifications are waiting for the server's secure push configuration.
            </p>
          )}
          {!preferencesValue.notificationsEnabled && (
            <p className="text-xs text-muted-foreground">Turn Notifications back on to enable background alerts.</p>
          )}
          <Button variant="secondary" size="sm" onClick={testAlert}>Test sound and vibration</Button>
        </CardContent>
      </Card>

      <Card className="border-border/60">
        <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 border-b border-border/50">
          <CardTitle className="flex items-center gap-2 font-serif text-lg">
            <Bell className="h-5 w-5 text-primary" /> Recent alerts
          </CardTitle>
          <div className="flex items-center gap-2">
            <Badge variant="secondary">{unreadCount} unread</Badge>
            {(isAdmin || isExecutive) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={markAllNotificationsRead}
                disabled={unreadCount === 0 || markAllRead.isPending}
                data-testid="button-mark-all-notifications-read"
              >
                {markAllRead.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCheck className="mr-2 h-4 w-4" />}
                Mark all as read
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {!notifications?.length ? (
            <div className="p-8 text-center text-sm text-muted-foreground">No notifications yet.</div>
          ) : (
            <div className="divide-y divide-border/50">
              {notifications.map((item) => (
                <Link
                  key={item.id}
                  href={item.url}
                  onClick={() => {
                    if (!item.readAt) {
                      const readAt = new Date().toISOString();
                      queryClient.setQueryData<NonNullable<typeof notificationSummary>>(
                        getListMyNotificationsQueryKey(),
                        (current) => current ? {
                          ...current,
                          unreadCount: Math.max(0, current.unreadCount - 1),
                          notifications: current.notifications.map((notification) => (
                            notification.id === item.id ? { ...notification, readAt } : notification
                          )),
                        } : current,
                      );
                      markRead.mutate({ id: item.id }, {
                        onError: () => {
                          void queryClient.invalidateQueries({ queryKey: getListMyNotificationsQueryKey() });
                          toast.error("Could not mark this notification as read.");
                        },
                      });
                    }
                  }}
                  className="flex items-start gap-3 p-4 transition-colors hover:bg-secondary/20"
                >
                  <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${item.readAt ? "bg-border" : "bg-primary"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {item.title}
                      {!item.readAt && <Badge className="h-5 px-1.5 text-[10px]">New</Badge>}
                    </span>
                    <span className="mt-1 block text-sm text-muted-foreground">{item.body}</span>
                    <span className="mt-2 block text-xs text-muted-foreground">
                      {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                    </span>
                  </span>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
      {!isAdmin && (
        <div className="text-right">
          <Link href="/orders" className="text-sm text-primary hover:underline">View my orders</Link>
        </div>
      )}
    </div>
  );

  if (isAdmin) return <AdminLayout>{content}</AdminLayout>;
  if (isExecutive) {
    return (
      <div className="min-h-screen bg-background">
        <ExecutivePortalHeader active="notifications" unreadCount={unreadCount} name={user?.name} />
        {content}
      </div>
    );
  }
  return <div className="min-h-screen bg-background"><Navbar />{content}</div>;
}

function PreferenceRow({
  icon,
  title,
  description,
  checked,
  onCheckedChange,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 text-primary">{icon}</span>
        <div>
          <p className="font-medium">{title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} aria-label={title} />
    </div>
  );
}
