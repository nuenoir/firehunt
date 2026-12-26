// Runs in the background on the phone so a notification can appear while FireHunt is
// closed. It does nothing else: no caching, so the app is always the latest version.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Show something anyway: browsers require every push to be visible.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "FireHunt", {
      body: message.body || "Open your board to see what's due.",
      icon: "/icon-192.png",
      tag: "firehunt",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window" });
      if (windows.length > 0) return windows[0].focus();
      return self.clients.openWindow("/");
    })(),
  );
});
