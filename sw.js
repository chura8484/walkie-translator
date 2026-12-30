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
  const ttl = Number(msg.ttl || 86400);
  const bodyStr = JSON.stringify({
    subscription: msg.subscription,
    urgency: "high",
    ttl,
    payload: msg.payload
  });
  event.waitUntil(
    new Promise((resolve) => setTimeout(resolve, delayMs))
      .then(() => fetch(relay, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr
      }))
      .then(async (res) => {
        let info = {};
        try { info = await res.json(); } catch {}
        const resultMsg = {
          type: "TEST_PUSH_RESULT",
          ok: Boolean(res && res.ok),
          status: Number(info.upstreamStatus || info.status || (res ? res.status : 0)),
          detail: String(info.detail || info.error || "")
        };
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        clients.forEach((c) => {
          try { c.postMessage(resultMsg); } catch {}
        });
      })
      .catch(async (err) => {
        const resultMsg = {
          type: "TEST_PUSH_RESULT",
          ok: false,
          status: 0,
          detail: String((err && err.message) || "network_error")
        };
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        clients.forEach((c) => {
          try { c.postMessage(resultMsg); } catch {}
        });
      })
  );
});

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "IWC 시계", body: "알람시간입니다." };
  }

  let title = data.title || "IWC 시계";
  let body = data.body || "알람시간입니다.";
  const isVi = (data.role === "vi") || (typeof data.icon === "string" && data.icon.includes("icon_vi"));
  const icon = data.icon || (isVi ? "./icon_vi.png" : "./icon_ko.png");
  const badge = data.badge || (isVi ? "./badge_vi.png" : "./badge_ko.png");
  const kind = data.kind || "msg";
  const useVibrate = data.vibrate !== false;
  const sentAt = Number(data.sentAt || 0);
  const isExpiredCall = (kind === "call" && sentAt > 0 && (Date.now() - sentAt) > 65000);

  if (isExpiredCall) {
    body = isVi ? "📞 Cuộc gọi video nhỡ" : "부재중 알림이 있습니다.";
  }

  // 일반 메시지는 고유 tag를 써서 이전 알림이 남아 있어도 안드로이드/삼성에서 소리·팝업이 씹히지 않도록 보장
  const notifTag = (kind === "call" && !isExpiredCall)
    ? "wt-call"
    : `wt-${kind}-${sentAt || Date.now()}`;

  event.waitUntil((async () => {
    const clientList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // 안드로이드 화면 꺼짐 시 visibilityState/focused 중 하나만 남는 오판 방지: 둘 다 true일 때만 보고 있는 중으로 판단
    const hasFocusedVisibleClient = clientList.some((c) => c.visibilityState === "visible" && c.focused);

    const options = {
      body,
      icon,
      badge,
      tag: notifTag,
      renotify: true,
      requireInteraction: (kind === "call" && !isExpiredCall),
      silent: hasFocusedVisibleClient ? true : !useVibrate,
      data: { url: data.url || "./", kind, sentAt }
    };

    if (!options.silent && useVibrate) {
      options.vibrate = (kind === "call" && !isExpiredCall)
        ? [500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500, 250, 500]
        : [200, 100, 200];
    }

    // iOS 3-Strike 구독 강제 해지 및 Chrome 무표시 푸시 페널티 방지: 모든 push에서 showNotification()을 반드시 1회 호출
    await self.registration.showNotification(title, options);

    // 이미 화면을 보고 있는 상태에서 도착한 일반 알림만 즉시 정리
    if (hasFocusedVisibleClient && kind !== "call") {
      await new Promise((resolve) => setTimeout(resolve, 250));
      try {
        const list = await self.registration.getNotifications({ tag: notifTag });
        if (Array.isArray(list)) {
          list.forEach((n) => {
            try { n.close(); } catch {}
          });
        }
      } catch {}
    }
  })());
});

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    try {
      const appServerKey = event.oldSubscription && event.oldSubscription.options
        ? event.oldSubscription.options.applicationServerKey
        : null;
      const newSub = event.newSubscription || (
        appServerKey
          ? await self.registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: appServerKey
            })
          : null
      );
      if (!newSub) return;
      const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      clients.forEach((c) => {
        try { c.postMessage({ type: "PUSH_SUBSCRIPTION_CHANGED", subscription: newSub.toJSON() }); } catch {}
      });
    } catch {}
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
