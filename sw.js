self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  event.respondWith(fetch(event.request));
});

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;
  if (msg.type === "CLEAR_ALL_NOTIFICATIONS") {
    event.waitUntil(
      self.registration.getNotifications().then((list) => {
        if (!Array.isArray(list)) return;
        list.forEach((n) => {
          try { n.close(); } catch {}
        });
      }).catch(() => {})
    );
    return;
  }
  if (msg.type !== "SCHEDULE_TEST_PUSH") return;
  const delayMs = Math.max(1000, Number(msg.delayMs || 30000));
  const relay = msg.relay;
  const bodyStr = JSON.stringify({
    subscription: msg.subscription,
    urgency: "high",
    payload: msg.payload
  });
  event.waitUntil(
    new Promise((resolve) => setTimeout(resolve, delayMs))
      .then(() => fetch(relay, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr
      }))
      .catch(() => {})
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "IWC 시계", body: "알람시간입니다." };
  }

  const title = data.title || "IWC 시계";
  const body = data.body || "알람시간입니다.";
  const isVi = (data.role === "vi") || (typeof data.icon === "string" && data.icon.includes("icon_vi"));
  const icon = data.icon || (isVi ? "./icon_vi.png" : "./icon_ko.png");
  const badge = data.badge || (isVi ? "./badge_vi.png" : "./badge_ko.png");
  const kind = data.kind || "msg";
  const useVibrate = data.vibrate !== false;

  const options = {
    body,
    icon,
    badge,
    tag: kind === "call" ? "wt-call" : "wt-msg",
    renotify: true,
    requireInteraction: kind === "call",
    silent: !useVibrate,
    data: { url: data.url || "./", kind }
  };

  if (useVibrate) {
    options.vibrate = kind === "call"
      ? [500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500]
      : [200, 100, 200];
  }

  const sentAt = Number(data.sentAt || 0);
  const maxAgeMs = kind === "call" ? 60000 : 120000;

  event.waitUntil((async () => {
    if (sentAt > 0 && (Date.now() - sentAt) > maxAgeMs) {
      return;
    }
    const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const hasVisibleClient = clientList.some((c) => c.visibilityState === "visible" || c.focused);
    if (hasVisibleClient) {
      return;
    }
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) return client.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
