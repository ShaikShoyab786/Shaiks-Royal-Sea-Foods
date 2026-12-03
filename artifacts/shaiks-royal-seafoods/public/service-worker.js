self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "You have a new order update." };
  }

  const urgentTypes = new Set([
    "order_placed",
    "assignment_offer",
    "assignment_accepted",
    "assignment_rejected",
    "trip_started",
  ]);
  const isUrgent = urgentTypes.has(String(payload.type || "").toLowerCase());

  const options = {
    body: payload.body || "You have a new order update.",
    icon: "/brand-logo-circle.png",
    badge: "/brand-favicon-circle.png",
    tag: payload.notificationId ? `order-alert-${payload.notificationId}` : "royal-seafoods-alert",
    renotify: true,
    requireInteraction: isUrgent,
    data: { url: payload.url || "/" },
  };

  if (payload.vibrate !== false) {
    options.vibrate = isUrgent ? [220, 100, 220, 100, 220] : [180, 80, 180];
  }

  event.waitUntil(
    self.registration.showNotification(
      payload.title || "Shaik's Royal Sea Foods",
      options,
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const exactMatch = clients.find((client) => client.url === targetUrl);
      if (exactMatch && "focus" in exactMatch) return exactMatch.focus();

      const sameOriginClient = clients.find((client) => client.url.startsWith(self.location.origin));
      if (sameOriginClient) {
        if ("navigate" in sameOriginClient) {
          return sameOriginClient.navigate(targetUrl).then((navigated) => navigated?.focus?.());
        }
        if ("focus" in sameOriginClient) return sameOriginClient.focus();
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
