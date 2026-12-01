// Service worker do Jurandir (site): só recebe as notificações do navegador
// (aviso "cozinha finalizando") e abre o cardápio ao tocar. Não faz cache.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_) {
    data = { title: "Jurandir", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "Jurandir";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/qr-jurandir.png",
      badge: "/qr-jurandir.png",
      tag: data.tag || "jurandir",
      renotify: true,
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if (c.url.startsWith(url) && "focus" in c) return c.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
