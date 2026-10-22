self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || "You have a new order update." };
  }

  event.waitUntil(
    self.registration.showNotification(payload.title || "Shaik's Royal Sea Foods", {
      body: payload.body || "You have a new order update.",
      icon: "/images/logo.png",
      badge: "/favicon.svg",
      tag: payload.notificationId ? `order-alert-${payload.notificationId}` : undefined,
      data: { url: payload.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url === targetUrl);
      if (existing) return existing.focus();
      return self.clients.openWindow(targetUrl);
    }),
  );
});
