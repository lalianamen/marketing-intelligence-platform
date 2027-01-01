// Service worker of the installed app. It keeps nothing private: business data is never cached.
// Its only job is a friendly "you are offline" page instead of the browser's error when there is no internet.
const CACHE = "mip-offline-v1";
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add(OFFLINE_URL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return; // everything else goes straight to the network
  event.respondWith(
    fetch(event.request).catch(() => caches.open(CACHE).then((cache) => cache.match(OFFLINE_URL))),
  );
});

// Notifications (results of the week). A tap opens the page named by our own server, never another site.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { /* an unreadable message still shows the name */ }
  event.waitUntil(
    self.registration.showNotification(d.title || "Marketing Intelligence", {
      body: d.body || "",
      icon: "/icons/icon-192.png",
      tag: d.tag,
      data: { url: d.url || "/app/weekly" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/app/weekly", self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
      const app = open.find((c) => new URL(c.url).pathname.startsWith("/app"));
      if (app) {
        try { await app.focus(); await app.navigate(target.href); return; } catch { /* not controlled by us: open a new window */ }
      }
      await self.clients.openWindow(target.href);
    }),
  );
});
