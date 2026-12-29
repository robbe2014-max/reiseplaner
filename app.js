/* ==========================================================================
   Reiseplaner – App-Logik
   Alle Daten liegen ausschließlich im localStorage dieses Browsers.

   Diese Datei erfüllt zwei Aufgaben:
   1. Als Service Worker (ohne window) hält sie die App offline verfügbar.
   2. Auf der Seite ist sie die eigentliche App.
   ========================================================================== */
'use strict';

if (typeof window === 'undefined') {
  /* ------------------------------------------------------------------------
     Teil 1: Service Worker. Lädt immer zuerst die neueste Version aus dem
     Netz und greift nur ohne (oder bei sehr langsamem) Netz auf den
     Zwischenspeicher zurück. Reisedaten werden hier nie berührt.
     ------------------------------------------------------------------------ */
  const CACHE = 'reiseplaner-v16';
  const PICTURES = 'rp-bilder';
  const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json'];

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches.open(CACHE)
        .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
        .then(() => self.skipWaiting())
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys
          .filter((k) => k.startsWith('reiseplaner-') && k !== CACHE)
          .map((k) => caches.delete(k))))
        .then(() => self.clients.claim())
    );
  });

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    /* Bilder der Sehenswürdigkeiten: einmal geladen, sind sie auch ohne Netz da (höchstens 150) */
    if (req.method === 'GET' && /^https:\/\/(thumb|upload)\.wikimedia\.org\//.test(req.url)) {
      event.respondWith((async () => {
        const cache = await caches.open(PICTURES);
        const hit = await cache.match(req.url);
        if (hit) return hit;
        const res = await fetch(req.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil((async () => {
            const keys = await cache.keys();
            await Promise.all(keys.slice(0, Math.max(0, keys.length - 149)).map((k) => cache.delete(k)));
            await cache.put(req.url, copy);
          })().catch(() => {}));
        }
        return res;
      })().catch(() => Response.error()));
      return;
    }
    if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;

    const fromNetwork = fetch(req.url, { cache: 'no-cache' }).then(async (res) => {
      if (res.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(req.url, res.clone());
      }
      return res;
    });
    const fromCache = () => caches.match(req.url, { ignoreSearch: true, cacheName: CACHE });
    const slow = new Promise((resolve) => setTimeout(resolve, 4000)).then(fromCache);

    event.waitUntil(fromNetwork.catch(() => {}));
    event.respondWith(
      Promise.race([fromNetwork, slow.then((hit) => hit || fromNetwork)])
        .catch(async () => (await fromCache()) || Response.error())
    );
  });
} else {
  /* ------------------------------------------------------------------------
     Teil 2: Die App
     ------------------------------------------------------------------------ */
  (() => {
    const STORE_KEY = 'reiseplaner.data';
    const THEME_KEY = 'reiseplaner.theme';
    const DATA_VERSION = 6;
    const WEATHER_KEY = 'reiseplaner.wetter';
    const PHOTO_KEY = 'reiseplaner.fotos-weg';
    const TOUR_KEY = 'reiseplaner.touren';
    const SAFETY_PREFIX = 'reiseplaner.data.vor-v';
    const BACKUP_KEY = 'reiseplaner.sicherung';
    const MAX_DAYS = 366;

    /* Lucide Icons (https://lucide.dev), ISC-Lizenz, Copyright (c) Lucide Contributors */
    const ICONS = {
      'chevron-down': '<path d="m6 9 6 6 6-6"/>',
      'plane': '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2"/>',
      'bed-double': '<path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/>',
      'train-front': '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
      'car': '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
      'ticket': '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
      'map-pin': '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
      'calendar-days': '<path d="M8 2v3"/><path d="M16 2v3"/><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M8 13h.01"/><path d="M12 13h.01"/><path d="M16 13h.01"/><path d="M8 17h.01"/><path d="M12 17h.01"/><path d="M16 17h.01"/>',
      'luggage': '<path d="M6 20a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2"/><path d="M8 18V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v14"/><path d="M10 20h4"/><circle cx="16" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
      'wallet': '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
      'compass': '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/>',
      'sun': '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
      'moon': '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
      'plus': '<path d="M5 12h14"/><path d="M12 5v14"/>',
      'trash-2': '<path d="M10 11v6"/><path d="M14 11v6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
      'pencil': '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
      'share-2': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
      'download': '<path d="M12 15V3"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/>',
      'upload': '<path d="M12 3v12"/><path d="m17 8-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
      'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
      'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
      'chevron-right': '<path d="m9 18 6-6-6-6"/>',
      'copy': '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
      'check': '<path d="M20 6 9 17l-5-5"/>',
      'archive': '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
      'life-buoy': '<circle cx="12" cy="12" r="10"/><path d="m4.93 4.93 4.24 4.24"/><path d="m14.83 9.17 4.24-4.24"/><path d="m14.83 14.83 4.24 4.24"/><path d="m9.17 14.83-4.24 4.24"/><circle cx="12" cy="12" r="4"/>',
      'phone': '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>',
      'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
      'circle-alert': '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
      'star': '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z"/>',
      'sparkles': '<path d="M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z"/><path d="M20 2v4"/><path d="M22 4h-4"/><circle cx="4" cy="20" r="2"/>',
      'calendar-plus': '<path d="M16 18h6"/><path d="M16 2v3"/><path d="M19 15v6"/><path d="M21 11.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8.3"/><path d="M3 9h18"/><path d="M8 2v3"/>',
      'utensils': '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2zm0 0v7"/>',
      'coffee': '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
      'landmark': '<path d="M10 18v-7"/><path d="M11.119 2.205a2 2 0 0 1 1.762 0l7.84 3.846A.5.5 0 0 1 20.5 7h-17a.5.5 0 0 1-.22-.949z"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M3 22h18"/><path d="M6 18v-7"/>',
      'mountain': '<path d="M9.895 2.553a1 1 0 0 0-1.777-.021l-.061.135-6 17A1 1 0 0 0 3 21h18a1 1 0 0 0 .942-1.336l-5-14a1 1 0 0 0-1.717-.296l-1.208 1.993a1 1 0 0 1-1.752-.067z"/>',
      'umbrella': '<path d="M12 13v7a2 2 0 0 0 4 0"/><path d="M12 2v2"/><path d="M20.992 13a1 1 0 0 0 .97-1.274 10.284 10.284 0 0 0-19.923 0A1 1 0 0 0 3 13z"/>',
      'martini': '<path d="M12 12 4.207 4.207A.707.707 0 0 1 4.707 3h14.586a.707.707 0 0 1 .5 1.207z"/><path d="M12 12v10"/><path d="M7 22h10"/>',
      'shopping-cart': '<path d="m2.05 2.05 1.099-.028a1 1 0 0 1 1.008.815l2.69 14.347A1 1 0 0 0 7.83 18H18"/><path d="M4.563 5h16.435a1 1 0 0 1 .981 1.204l-1.026 6.226A2 2 0 0 1 18.962 14H6.25"/><circle cx="18" cy="20" r="2"/><circle cx="8" cy="20" r="2"/>',
      'cloud-sun': '<path d="M12 2v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="M20 12h2"/><path d="m19.07 4.93-1.41 1.41"/><path d="M15.947 12.65a4 4 0 0 0-5.925-4.128"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6"/>',
      'cloud': '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9"/>',
      'cloud-fog': '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 17H7"/><path d="M17 21H9"/>',
      'cloud-drizzle': '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M8 19v1"/><path d="M8 14v1"/><path d="M16 19v1"/><path d="M16 14v1"/><path d="M12 21v1"/><path d="M12 16v1"/>',
      'cloud-rain': '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M16 14v6"/><path d="M8 14v6"/><path d="M12 16v6"/>',
      'cloud-snow': '<path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242"/><path d="M8 15h.01"/><path d="M8 19h.01"/><path d="M12 17h.01"/><path d="M12 21h.01"/><path d="M16 15h.01"/><path d="M16 19h.01"/>',
      'cloud-lightning': '<path d="M6 16.326A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.973"/><path d="m13 12-3 5h4l-3 5"/>',
      'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><path d="M16 3.128a4 4 0 0 1 0 7.744"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/>',
      'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
      'route': '<path d="M9 5h8.5a1 1 0 0 1 0 7h-11a1 1 0 0 0 0 7H15"/><circle cx="18" cy="19" r="3"/><circle cx="6" cy="5" r="3"/>',
      'volume-2': '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
      'camera': '<path d="M13.997 4a2 2 0 0 1 1.76 1.05l.486.9A2 2 0 0 0 18.003 7H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h1.997a2 2 0 0 0 1.759-1.048l.489-.904A2 2 0 0 1 10.004 4z"/><circle cx="12" cy="13" r="3"/>',
      'book-open': '<path d="M12 5v16"/><path d="M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z"/>',
      'printer': '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
      'languages': '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
      'footprints': '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0"/><path d="M16 17h4"/><path d="M4 13h4"/>',
      'pill': '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7"/><path d="m8.5 8.5 7 7"/>'
    };

    const COLORS = { petrol: 'Petrol', koralle: 'Koralle', indigo: 'Indigo', moos: 'Moosgrün', pflaume: 'Pflaume', ocker: 'Ocker' };

    const TABS = [
      { id: 'uebersicht', label: 'Übersicht', icon: 'compass' },
      { id: 'tagesplan', label: 'Tagesplan', icon: 'calendar-days' },
      { id: 'touren', label: 'Touren', icon: 'route' },
      { id: 'packliste', label: 'Packliste', icon: 'luggage' },
      { id: 'budget', label: 'Budget', icon: 'wallet' },
      { id: 'anreise', label: 'Anreise & Notfall', icon: 'life-buoy' },
      { id: 'entdecken', label: 'Entdecken', more: ' & Highlights', icon: 'star' }
    ];

    const BOOKING_TYPES = {
      flight: { label: 'Flug', icon: 'plane', route: true, start: 'Abflug (Ortszeit)', end: 'Ankunft (Ortszeit)', address: 'Abflughafen / Terminal', hint: 'z. B. LH 716' },
      stay: { label: 'Unterkunft', icon: 'bed-double', route: false, start: 'Check-in', end: 'Check-out', address: 'Adresse', hint: 'z. B. Hotel am Park' },
      train: { label: 'Zug / Bus', icon: 'train-front', route: true, start: 'Abfahrt', end: 'Ankunft', address: 'Abfahrtsort', hint: 'z. B. ICE 123' },
      car: { label: 'Mietwagen', icon: 'car', route: false, start: 'Abholung', end: 'Rückgabe', address: 'Abholstation', hint: 'z. B. Kleinwagen' },
      other: { label: 'Sonstiges', icon: 'ticket', route: false, start: 'Beginn', end: 'Ende', address: 'Adresse', hint: 'z. B. Museumsticket' }
    };

    const EXPENSE_CATS = ['Unterkunft', 'Transport', 'Essen & Trinken', 'Aktivitäten', 'Einkäufe', 'Sonstiges'];

    /* Kategorien der Merkliste. "match" ordnet abweichende Bezeichnungen aus importierten Tipps zu
       (der erste Treffer gilt, daher stehen die eindeutigeren Begriffe vorn). */
    const TIP_CATS = {
      view: { label: 'Aussicht & Strand', icon: 'mountain', match: /aussicht|strand|beach|view|natur|park|wander/i },
      bar: { label: 'Bar & Nightlife', icon: 'martini', match: /\bbars?\b|rooftop|nightlife|nachtleben|club|kneipe|pub\b/i },
      cafe: { label: 'Café & Frühstück', icon: 'coffee', match: /caf[eé]|kaffee|coffee|frühstück|breakfast|brunch|bäckerei|bakery/i },
      food: { label: 'Restaurant', icon: 'utensils', match: /restaurant|essen|food|street ?food|imbiss|lokal/i },
      sight: { label: 'Sehenswürdigkeit', icon: 'landmark', match: /sehensw|sight|attraktion|attraction|museum|tempel|temple|kultur|culture|aktivit|activit/i },
      shop: { label: 'Einkaufen', icon: 'shopping-cart', match: /einkauf|shop|markt|market|apothek|pharma/i },
      other: { label: 'Sonstiges', icon: 'map-pin', match: /^$/ }
    };
    const TIP_ORDER = ['sight', 'view', 'food', 'cafe', 'bar', 'shop', 'other'];
    const PRICES = ['€', '€€', '€€€'];

    /* „Sofort entdecken“: Beschriftung, Icon, Suchbegriff für Google Maps */
    const QUICK_SEARCHES = [
      ['Top-Restaurants', 'utensils', 'Top Restaurants'],
      ['Cafés & Frühstück', 'coffee', 'Café Frühstück'],
      ['Sehenswürdigkeiten', 'landmark', 'Sehenswürdigkeiten'],
      ['Aussichtspunkte', 'mountain', 'Aussichtspunkte'],
      ['Strände', 'umbrella', 'Strände'],
      ['Bars & Nightlife', 'martini', 'Bars und Nachtleben'],
      ['Supermärkte', 'shopping-cart', 'Supermärkte'],
      ['Apotheken', 'pill', 'Apotheken']
    ];

    const CURRENCIES = ['EUR', 'CHF', 'USD', 'GBP', 'AED', 'ARS', 'AUD', 'BGN', 'BRL', 'CAD', 'CLP', 'CNY', 'COP', 'CRC', 'CZK', 'DKK', 'EGP', 'GEL', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK', 'JPY', 'KES', 'KRW', 'LKR', 'MAD', 'MXN', 'MYR', 'NAD', 'NOK', 'NPR', 'NZD', 'PEN', 'PHP', 'PLN', 'RON', 'RSD', 'SEK', 'SGD', 'THB', 'TND', 'TRY', 'TWD', 'TZS', 'VND', 'ZAR'];

    /* Vorschläge für Zeitzone und Währung, sobald ein Reiseziel eingetippt wird */
    const PLACES = [
      [/japan|tokio|tokyo|kyoto|osaka/, 'Asia/Tokyo', 'JPY'],
      [/thailand|bangkok|phuket|chiang mai/, 'Asia/Bangkok', 'THB'],
      [/vietnam|hanoi|saigon/, 'Asia/Ho_Chi_Minh', 'VND'],
      [/\bbali\b|lombok/, 'Asia/Makassar', 'IDR'],
      [/indonesien|jakarta/, 'Asia/Jakarta', 'IDR'],
      [/singapur|singapore/, 'Asia/Singapore', 'SGD'],
      [/malaysia|kuala lumpur/, 'Asia/Kuala_Lumpur', 'MYR'],
      [/s(ü|ue)dkorea|seoul/, 'Asia/Seoul', 'KRW'],
      [/hongkong|hong kong/, 'Asia/Hong_Kong', 'HKD'],
      [/china|peking|shanghai/, 'Asia/Shanghai', 'CNY'],
      [/indien|delhi|mumbai|\bgoa\b/, 'Asia/Kolkata', 'INR'],
      [/sri lanka|colombo/, 'Asia/Colombo', 'LKR'],
      [/dubai|abu dhabi|emirate/, 'Asia/Dubai', 'AED'],
      [/t(ü|ue)rkei|istanbul|antalya/, 'Europe/Istanbul', 'TRY'],
      [/(ä|ae)gypten|kairo|hurghada/, 'Africa/Cairo', 'EGP'],
      [/marokko|marrakesch/, 'Africa/Casablanca', 'MAD'],
      [/s(ü|ue)dafrika|kapstadt/, 'Africa/Johannesburg', 'ZAR'],
      [/new york|florida|miami|boston|washington/, 'America/New_York', 'USD'],
      [/kalifornien|los angeles|san francisco|las vegas|seattle/, 'America/Los_Angeles', 'USD'],
      [/chicago|texas|new orleans/, 'America/Chicago', 'USD'],
      [/hawaii|honolulu/, 'Pacific/Honolulu', 'USD'],
      [/toronto|montreal/, 'America/Toronto', 'CAD'],
      [/vancouver/, 'America/Vancouver', 'CAD'],
      [/canc(ú|u)n|tulum/, 'America/Cancun', 'MXN'],
      [/mexiko/, 'America/Mexico_City', 'MXN'],
      [/costa rica/, 'America/Costa_Rica', 'CRC'],
      [/rio de janeiro|s(ã|a)o paulo/, 'America/Sao_Paulo', 'BRL'],
      [/argentinien|buenos aires/, 'America/Argentina/Buenos_Aires', 'ARS'],
      [/\bperu\b|\blima\b|cusco/, 'America/Lima', 'PEN'],
      [/sydney|melbourne/, 'Australia/Sydney', 'AUD'],
      [/neuseeland|auckland/, 'Pacific/Auckland', 'NZD'],
      [/england|london|schottland|edinburgh/, 'Europe/London', 'GBP'],
      [/irland|dublin/, 'Europe/Dublin', 'EUR'],
      [/island|reykjav/, 'Atlantic/Reykjavik', 'ISK'],
      [/teneriffa|gran canaria|fuerteventura|lanzarote|kanaren|la palma/, 'Atlantic/Canary', 'EUR'],
      [/madeira|funchal/, 'Atlantic/Madeira', 'EUR'],
      [/azoren/, 'Atlantic/Azores', 'EUR'],
      [/portugal|lissabon|\bporto\b|algarve/, 'Europe/Lisbon', 'EUR'],
      [/spanien|barcelona|madrid|mallorca|ibiza|andalusien|sevilla/, 'Europe/Madrid', 'EUR'],
      [/frankreich|paris|provence|nizza/, 'Europe/Paris', 'EUR'],
      [/italien|\brom\b|venedig|florenz|toskana|sizilien|sardinien|mailand/, 'Europe/Rome', 'EUR'],
      [/griechenland|athen|kreta|rhodos|korfu|santorin/, 'Europe/Athens', 'EUR'],
      [/kroatien|dubrovnik|istrien/, 'Europe/Zagreb', 'EUR'],
      [/niederlande|holland|amsterdam/, 'Europe/Amsterdam', 'EUR'],
      [/(ö|oe)sterreich|wien|salzburg|tirol/, 'Europe/Vienna', 'EUR'],
      [/schweiz|z(ü|ue)rich|\bgenf\b/, 'Europe/Zurich', 'CHF'],
      [/d(ä|ae)nemark|kopenhagen/, 'Europe/Copenhagen', 'DKK'],
      [/schweden|stockholm/, 'Europe/Stockholm', 'SEK'],
      [/norwegen|\boslo\b|lofoten/, 'Europe/Oslo', 'NOK'],
      [/finnland|helsinki|lappland/, 'Europe/Helsinki', 'EUR'],
      [/tschechien|\bprag\b/, 'Europe/Prague', 'CZK'],
      [/polen|warschau|krakau|danzig/, 'Europe/Warsaw', 'PLN'],
      [/ungarn|budapest/, 'Europe/Budapest', 'HUF'],
      [/deutschland|berlin|hamburg|m(ü|ue)nchen|k(ö|oe)ln/, 'Europe/Berlin', 'EUR']
    ];

    const PACKING_TEMPLATE = [
      ['Dokumente', ['Reisepass / Personalausweis', 'Kreditkarte', 'Krankenversicherungskarte', 'Buchungsbestätigungen']],
      ['Kleidung', ['T-Shirts', 'Hosen', 'Unterwäsche', 'Socken', 'Jacke', 'Bequeme Schuhe']],
      ['Hygiene', ['Zahnbürste', 'Zahnpasta', 'Deo', 'Shampoo', 'Medikamente']],
      ['Technik', ['Handy-Ladekabel', 'Powerbank', 'Reiseadapter', 'Kopfhörer']]
    ];

    const CHECKLIST_TEMPLATE = ['Reisepass / Ausweis noch gültig?', 'Visum und Einreiseregeln prüfen', 'eSIM / Roaming einrichten', 'Reiseadapter einpacken', 'Online-Check-in erledigen', 'Tickets und PDFs offline speichern', 'Offline-Karte in Google Maps laden', 'Kreditkarte und etwas Bargeld bereitlegen'];

    /* --- Sprachhilfe ------------------------------------------------------------
       Fest eingebaut, damit sie auch ohne Internet da ist. Reihenfolge wie PHRASES_DE,
       Aussprache in Klammern nur bei anderen Schriften ([Text, Aussprache]). */
    const PHRASES_DE = ['Hallo', 'Danke', 'Bitte', 'Ja', 'Nein', 'Entschuldigung', 'Sprechen Sie Englisch?', 'Ich verstehe nicht.', 'Wo ist die Toilette?', 'Wie viel kostet das?', 'Die Rechnung, bitte.', 'Ein Wasser, bitte.', 'Ich esse kein Fleisch.', 'Ich habe eine Allergie.', 'Hilfe!', 'Ich brauche einen Arzt.', 'Rufen Sie bitte die Polizei!'];
    const LANGUAGES = {
      en: ['Englisch', 'en-GB', ['Hello', 'Thank you', 'Please', 'Yes', 'No', 'Excuse me', 'Do you speak English?', 'I don’t understand.', 'Where is the toilet?', 'How much is this?', 'The bill, please.', 'A water, please.', 'I don’t eat meat.', 'I have an allergy.', 'Help!', 'I need a doctor.', 'Please call the police!']],
      es: ['Spanisch', 'es-ES', ['Hola', 'Gracias', 'Por favor', 'Sí', 'No', 'Perdón', '¿Habla inglés?', 'No entiendo.', '¿Dónde está el baño?', '¿Cuánto cuesta?', 'La cuenta, por favor.', 'Un agua, por favor.', 'No como carne.', 'Tengo una alergia.', '¡Socorro!', 'Necesito un médico.', '¡Llame a la policía, por favor!']],
      fr: ['Französisch', 'fr-FR', ['Bonjour', 'Merci', 'S’il vous plaît', 'Oui', 'Non', 'Excusez-moi', 'Parlez-vous anglais ?', 'Je ne comprends pas.', 'Où sont les toilettes ?', 'Combien ça coûte ?', 'L’addition, s’il vous plaît.', 'Une eau, s’il vous plaît.', 'Je ne mange pas de viande.', 'J’ai une allergie.', 'Au secours !', 'J’ai besoin d’un médecin.', 'Appelez la police, s’il vous plaît !']],
      it: ['Italienisch', 'it-IT', ['Buongiorno', 'Grazie', 'Per favore', 'Sì', 'No', 'Mi scusi', 'Parla inglese?', 'Non capisco.', 'Dov’è il bagno?', 'Quanto costa?', 'Il conto, per favore.', 'Un’acqua, per favore.', 'Non mangio carne.', 'Ho un’allergia.', 'Aiuto!', 'Ho bisogno di un medico.', 'Chiami la polizia, per favore!']],
      pt: ['Portugiesisch', 'pt-PT', ['Olá', ['Obrigado / Obrigada', 'Obrigado sagt ein Mann, Obrigada eine Frau'], 'Por favor', 'Sim', 'Não', 'Com licença', 'Fala inglês?', 'Não entendo.', 'Onde fica a casa de banho?', 'Quanto custa?', 'A conta, por favor.', 'Uma água, por favor.', 'Não como carne.', 'Tenho uma alergia.', 'Socorro!', 'Preciso de um médico.', 'Chame a polícia, por favor!']],
      br: ['Portugiesisch (Brasilien)', 'pt-BR', ['Olá', ['Obrigado / Obrigada', 'Obrigado sagt ein Mann, Obrigada eine Frau'], 'Por favor', 'Sim', 'Não', 'Com licença', 'Você fala inglês?', 'Não entendo.', 'Onde fica o banheiro?', 'Quanto custa?', 'A conta, por favor.', 'Uma água, por favor.', 'Não como carne.', 'Tenho uma alergia.', 'Socorro!', 'Preciso de um médico.', 'Chame a polícia, por favor!']],
      nl: ['Niederländisch', 'nl-NL', ['Hallo', 'Dank u wel', 'Alstublieft', 'Ja', 'Nee', 'Pardon', 'Spreekt u Engels?', 'Ik begrijp het niet.', 'Waar is het toilet?', 'Hoeveel kost dit?', 'De rekening, alstublieft.', 'Een water, alstublieft.', 'Ik eet geen vlees.', 'Ik heb een allergie.', 'Help!', 'Ik heb een dokter nodig.', 'Bel de politie, alstublieft!']],
      da: ['Dänisch', 'da-DK', ['Hej', 'Tak', 'Vær så venlig', 'Ja', 'Nej', 'Undskyld', 'Taler du engelsk?', 'Jeg forstår det ikke.', 'Hvor er toilettet?', 'Hvad koster det?', 'Regningen, tak.', 'Et glas vand, tak.', 'Jeg spiser ikke kød.', 'Jeg har en allergi.', 'Hjælp!', 'Jeg har brug for en læge.', 'Ring til politiet!']],
      sv: ['Schwedisch', 'sv-SE', ['Hej', 'Tack', 'Snälla', 'Ja', 'Nej', 'Ursäkta', 'Talar du engelska?', 'Jag förstår inte.', 'Var är toaletten?', 'Vad kostar det?', 'Notan, tack.', 'Ett vatten, tack.', 'Jag äter inte kött.', 'Jag har en allergi.', 'Hjälp!', 'Jag behöver en läkare.', 'Ring polisen!']],
      no: ['Norwegisch', 'nb-NO', ['Hei', 'Takk', 'Vær så snill', 'Ja', 'Nei', 'Unnskyld', 'Snakker du engelsk?', 'Jeg forstår ikke.', 'Hvor er toalettet?', 'Hva koster det?', 'Regningen, takk.', 'Et glass vann, takk.', 'Jeg spiser ikke kjøtt.', 'Jeg har en allergi.', 'Hjelp!', 'Jeg trenger en lege.', 'Ring politiet!']],
      pl: ['Polnisch', 'pl-PL', ['Dzień dobry', 'Dziękuję', 'Proszę', 'Tak', 'Nie', 'Przepraszam', 'Czy mówi pan / pani po angielsku?', 'Nie rozumiem.', 'Gdzie jest toaleta?', 'Ile to kosztuje?', 'Poproszę rachunek.', 'Poproszę wodę.', 'Nie jem mięsa.', 'Mam alergię.', 'Pomocy!', 'Potrzebuję lekarza.', 'Proszę wezwać policję!']],
      cs: ['Tschechisch', 'cs-CZ', ['Dobrý den', 'Děkuji', 'Prosím', 'Ano', 'Ne', 'Promiňte', 'Mluvíte anglicky?', 'Nerozumím.', 'Kde je toaleta?', 'Kolik to stojí?', 'Účet, prosím.', 'Vodu, prosím.', 'Nejím maso.', 'Mám alergii.', 'Pomoc!', 'Potřebuji lékaře.', 'Zavolejte prosím policii!']],
      hu: ['Ungarisch', 'hu-HU', ['Jó napot', 'Köszönöm', 'Kérem', 'Igen', 'Nem', 'Elnézést', 'Beszél angolul?', 'Nem értem.', 'Hol van a vécé?', 'Mennyibe kerül?', 'A számlát, kérem.', 'Egy vizet kérek.', 'Nem eszem húst.', 'Allergiás vagyok.', 'Segítség!', 'Orvosra van szükségem.', 'Kérem, hívja a rendőrséget!']],
      hr: ['Kroatisch', 'hr-HR', ['Dobar dan', 'Hvala', 'Molim', 'Da', 'Ne', 'Oprostite', 'Govorite li engleski?', 'Ne razumijem.', 'Gdje je WC?', 'Koliko to košta?', 'Račun, molim.', 'Vodu, molim.', 'Ne jedem meso.', 'Imam alergiju.', 'Upomoć!', 'Trebam liječnika.', 'Molim vas, zovite policiju!']],
      tr: ['Türkisch', 'tr-TR', ['Merhaba', 'Teşekkür ederim', 'Lütfen', 'Evet', 'Hayır', 'Pardon', 'İngilizce biliyor musunuz?', 'Anlamıyorum.', 'Tuvalet nerede?', 'Bu ne kadar?', 'Hesap, lütfen.', 'Bir su, lütfen.', 'Et yemiyorum.', 'Alerjim var.', 'İmdat!', 'Doktora ihtiyacım var.', 'Lütfen polisi arayın!']],
      el: ['Griechisch', 'el-GR', [['Γεια σας', 'ja sas'], ['Ευχαριστώ', 'efcharistó'], ['Παρακαλώ', 'parakaló'], ['Ναι', 'nä (heißt Ja!)'], ['Όχι', 'óchi'], ['Συγγνώμη', 'signómi'], ['Μιλάτε αγγλικά;', 'miláte angliká?'], ['Δεν καταλαβαίνω.', 'den katalavéno'], ['Πού είναι η τουαλέτα;', 'pu íne i tualéta?'], ['Πόσο κοστίζει;', 'póso kostísi?'], ['Τον λογαριασμό, παρακαλώ.', 'ton logariasmó, parakaló'], ['Ένα νερό, παρακαλώ.', 'éna neró, parakaló'], ['Δεν τρώω κρέας.', 'den tróo kréas'], ['Έχω αλλεργία.', 'écho allergía'], ['Βοήθεια!', 'voíthia!'], ['Χρειάζομαι γιατρό.', 'chriásome jatró'], ['Καλέστε την αστυνομία, παρακαλώ!', 'kaléste tin astinomía, parakaló!']]],
      th: ['Thailändisch', 'th-TH', [['สวัสดี', 'sawat-dii'], ['ขอบคุณ', 'khop khun'], ['กรุณา', 'karuna'], ['ใช่', 'tschai'], ['ไม่ใช่', 'mai tschai'], ['ขอโทษ', 'kho thot'], ['คุณพูดภาษาอังกฤษได้ไหม', 'khun phuut phaasaa angkrit dai mai?'], ['ฉันไม่เข้าใจ', 'tschan mai khao tschai'], ['ห้องน้ำอยู่ที่ไหน', 'hong naam juu thii nai?'], ['ราคาเท่าไหร่', 'raakhaa thao rai?'], ['เช็คบิลด้วย', 'tschek bin duai'], ['ขอน้ำเปล่า', 'kho naam plao'], ['ฉันไม่กินเนื้อสัตว์', 'tschan mai kin nüa sat'], ['ฉันเป็นภูมิแพ้', 'tschan pen phuum phää'], ['ช่วยด้วย!', 'tschuai duai!'], ['ฉันต้องการหมอ', 'tschan tong kaan moo'], ['กรุณาเรียกตำรวจ!', 'karuna riak tamruat!']]],
      vi: ['Vietnamesisch', 'vi-VN', ['Xin chào', 'Cảm ơn', 'Làm ơn', 'Vâng', 'Không', 'Xin lỗi', 'Bạn có nói tiếng Anh không?', 'Tôi không hiểu.', 'Nhà vệ sinh ở đâu?', 'Cái này bao nhiêu tiền?', 'Làm ơn tính tiền.', 'Cho tôi một chai nước.', 'Tôi không ăn thịt.', 'Tôi bị dị ứng.', 'Cứu tôi với!', 'Tôi cần bác sĩ.', 'Làm ơn gọi cảnh sát!']],
      id: ['Indonesisch', 'id-ID', ['Halo', 'Terima kasih', 'Tolong', 'Ya', 'Tidak', 'Permisi', 'Apakah Anda bisa berbahasa Inggris?', 'Saya tidak mengerti.', 'Di mana toilet?', 'Berapa harganya?', 'Minta bon, terima kasih.', 'Minta air putih.', 'Saya tidak makan daging.', 'Saya punya alergi.', 'Tolong!', 'Saya butuh dokter.', 'Tolong panggil polisi!']],
      ms: ['Malaiisch', 'ms-MY', ['Helo', 'Terima kasih', 'Tolong', 'Ya', 'Tidak', 'Maafkan saya', 'Bolehkah anda bercakap bahasa Inggeris?', 'Saya tidak faham.', 'Di mana tandas?', 'Berapa harganya?', 'Minta bil.', 'Minta air kosong.', 'Saya tidak makan daging.', 'Saya ada alahan.', 'Tolong!', 'Saya perlukan doktor.', 'Tolong panggil polis!']],
      ja: ['Japanisch', 'ja-JP', [['こんにちは', 'konnichiwa'], ['ありがとうございます', 'arigatō gozaimasu'], ['お願いします', 'onegai shimasu'], ['はい', 'hai'], ['いいえ', 'iie'], ['すみません', 'sumimasen'], ['英語を話せますか？', 'eigo o hanasemasu ka?'], ['わかりません。', 'wakarimasen'], ['トイレはどこですか？', 'toire wa doko desu ka?'], ['いくらですか？', 'ikura desu ka?'], ['お会計をお願いします。', 'okaikei o onegai shimasu'], ['お水をください。', 'omizu o kudasai'], ['肉は食べません。', 'niku wa tabemasen'], ['アレルギーがあります。', 'arerugī ga arimasu'], ['助けて！', 'tasukete!'], ['医者が必要です。', 'isha ga hitsuyō desu'], ['警察を呼んでください！', 'keisatsu o yonde kudasai!']]],
      zh: ['Chinesisch', 'zh-CN', [['你好', 'nǐ hǎo'], ['谢谢', 'xièxie'], ['请', 'qǐng'], ['是', 'shì'], ['不是', 'bú shì'], ['不好意思', 'bù hǎoyìsi'], ['您会说英语吗？', 'nín huì shuō yīngyǔ ma?'], ['我听不懂。', 'wǒ tīng bu dǒng'], ['洗手间在哪里？', 'xǐshǒujiān zài nǎlǐ?'], ['这个多少钱？', 'zhège duōshao qián?'], ['请买单。', 'qǐng mǎidān'], ['请给我一杯水。', 'qǐng gěi wǒ yì bēi shuǐ'], ['我不吃肉。', 'wǒ bù chī ròu'], ['我过敏。', 'wǒ guòmǐn'], ['救命！', 'jiùmìng!'], ['我需要医生。', 'wǒ xūyào yīshēng'], ['请叫警察！', 'qǐng jiào jǐngchá!']]],
      ko: ['Koreanisch', 'ko-KR', [['안녕하세요', 'annyeonghaseyo'], ['감사합니다', 'gamsahamnida'], ['부탁합니다', 'butakhamnida'], ['네', 'ne'], ['아니요', 'aniyo'], ['실례합니다', 'sillyehamnida'], ['영어 하세요?', 'yeongeo haseyo?'], ['이해하지 못했어요.', 'ihaehaji mothaesseoyo'], ['화장실이 어디예요?', 'hwajangsiri eodiyeyo?'], ['얼마예요?', 'eolmayeyo?'], ['계산서 주세요.', 'gyesanseo juseyo'], ['물 주세요.', 'mul juseyo'], ['저는 고기를 안 먹어요.', 'jeoneun gogireul an meogeoyo'], ['알레르기가 있어요.', 'allereugiga isseoyo'], ['도와주세요!', 'dowajuseyo!'], ['의사가 필요해요.', 'uisaga piryohaeyo'], ['경찰을 불러 주세요!', 'gyeongchareul bulleo juseyo!']]],
      ar: ['Arabisch', 'ar', [['مرحبا', 'marhaban'], ['شكرا', 'schukran'], ['من فضلك', 'min fadlak'], ['نعم', 'naam'], ['لا', 'la'], ['عفوا', 'afwan'], ['هل تتكلم الإنجليزية؟', 'hal tatakallam al-indschlisija?'], ['لا أفهم.', 'la afham'], ['أين الحمام؟', 'ayna l-hammam?'], ['بكم هذا؟', 'bikam hatha?'], ['الحساب من فضلك.', 'al-hisab min fadlak'], ['ماء من فضلك.', 'maa min fadlak'], ['لا آكل اللحم.', 'la akul al-lahm'], ['عندي حساسية.', 'indi hassasija'], ['النجدة!', 'an-nadschda!'], ['أحتاج إلى طبيب.', 'ahtadsch ila tabib'], ['اتصل بالشرطة من فضلك!', 'ittasil bisch-schurta min fadlak!']]]
    };
    /* Vorauswahl nach der Zeitzone am Zielort */
    const LANGUAGE_BY_ZONE = [
      [/Tokyo/, 'ja'], [/Bangkok/, 'th'], [/Ho_Chi_Minh|Saigon/, 'vi'], [/Jakarta|Makassar|Pontianak|Jayapura/, 'id'], [/Kuala_Lumpur|Kuching/, 'ms'], [/Seoul/, 'ko'], [/Shanghai|Urumqi|Taipei/, 'zh'],
      [/Dubai|Cairo|Casablanca|Tunis|Amman|Muscat|Qatar|Riyadh/, 'ar'], [/Istanbul/, 'tr'], [/Athens|Nicosia/, 'el'], [/Zagreb|Sarajevo|Belgrade/, 'hr'], [/Prague/, 'cs'], [/Warsaw/, 'pl'], [/Budapest/, 'hu'],
      [/Rome|Vatican|San_Marino/, 'it'], [/Paris|Monaco/, 'fr'], [/Lisbon|Madeira|Azores/, 'pt'], [/Sao_Paulo|Bahia|Fortaleza|Recife|Manaus/, 'br'], [/Amsterdam/, 'nl'], [/Copenhagen/, 'da'], [/Stockholm/, 'sv'], [/Oslo/, 'no'],
      [/Madrid|Canary|Ceuta|Argentina|Buenos_Aires|Lima|Bogota|Santiago|Mexico_City|Cancun|Tijuana|Costa_Rica|Havana|Santo_Domingo|Panama|Montevideo|Guayaquil|La_Paz|Guatemala|Asuncion|Caracas/, 'es']
    ];

    /* --- HTML sicher zusammensetzen ----------------------------------------
       Werte in html`…` werden immer maskiert. So kann auch eine importierte
       Datei von Freunden keinen Code einschleusen. */
    class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
    const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const part = (v) => {
      if (v === null || v === undefined || v === false) return '';
      if (Array.isArray(v)) return v.map(part).join('');
      return v instanceof Safe ? v.s : esc(v);
    };
    const html = (strings, ...vals) => new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? part(vals[i]) : ''), ''));
    const icon = (name) => new Safe(`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`);

    /* --- Kleine Helfer ----------------------------------------------------- */
    const $ = (sel, root = document) => root.querySelector(sel);
    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
    const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
    const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

    /* Datumswerte sind reine Kalendertage ("2026-07-14"), gerechnet wird in UTC,
       damit Sommerzeit und Gerätezeitzone nichts verschieben. */
    const toUTC = (d) => new Date(d + 'T00:00:00Z');
    const addDays = (d, n) => new Date(toUTC(d).getTime() + n * 864e5).toISOString().slice(0, 10);
    const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
    const today = () => {
      const n = new Date();
      return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
    };
    const isDate = (s) => {
      if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
      const d = toUTC(s);
      return !isNaN(d) && d.toISOString().slice(0, 10) === s;
    };
    const isDateTime = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(s) && isDate(s.slice(0, 10));
    const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
    const fmt = (d, opts) => new Intl.DateTimeFormat('de-DE', { timeZone: 'UTC', ...opts }).format(toUTC(d));
    const fmtDate = (d) => fmt(d, { day: 'numeric', month: 'short', year: 'numeric' });
    const fmtRange = (a, b) => {
      if (a === b) return fmtDate(a);
      const sameYear = a.slice(0, 4) === b.slice(0, 4);
      return `${fmt(a, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} – ${fmtDate(b)}`;
    };
    const fmtDateTime = (s) => `${fmt(s.slice(0, 10), { weekday: 'short', day: 'numeric', month: 'short' })}, ${s.slice(11)} Uhr`;

    const validTz = (tz) => {
      try { new Intl.DateTimeFormat('de-DE', { timeZone: tz }); return typeof tz === 'string' && tz !== ''; } catch { return false; }
    };
    const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';

    const money = (n, cur) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: cur }).format(n);
    const plainNum = (n) => new Intl.NumberFormat('de-DE', { useGrouping: false, maximumFractionDigits: 6 }).format(n);
    const curName = (c) => {
      try { return new Intl.DisplayNames('de', { type: 'currency' }).of(c); } catch { return c; }
    };

    /* Liest "12,50", "1.234,50", "1234.5". Bei Kursen ist ein einzelner Punkt immer ein Komma. */
    const parseNum = (raw, isRate = false) => {
      let s = String(raw || '').replace(/[\s'’]/g, '');
      if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return NaN;
      const comma = s.lastIndexOf(',');
      const dot = s.lastIndexOf('.');
      if (comma > -1 && dot > -1) {
        s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
      } else if (comma > -1) {
        s = s.replace(',', '.');
      } else if (!isRate && /^\d{1,3}(\.\d{3})+$/.test(s)) {
        s = s.replace(/\./g, '');
      }
      return /^\d*\.?\d*$/.test(s) ? Number(s) : NaN;
    };

    /* --- Daten prüfen und laden -------------------------------------------- */
    const text = (v, max = 200) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
    const number = (v) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : 0);
    const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    const safeId = (v) => (typeof v === 'string' && /^[a-z0-9-]{4,40}$/i.test(v) ? v : uid());
    const currency = (v, fallback) => (typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? v : fallback);

    const obj = (v) => (v && typeof v === 'object' ? v : {});
    /* Nur http(s)-Adressen zulassen, "drive.google.com/…" wird ergänzt. Sonst ''. */
    const webUrl = (v) => {
      const s = text(v, 2000);
      if (!s) return '';
      try {
        const u = new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) ? s : 'https://' + s);
        return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : '';
      } catch { return ''; }
    };
    const checkItems = (v) => list(v).filter((i) => text(i.name)).map((i) => ({ id: safeId(i.id), name: text(i.name), done: i.done === true }));

    /* Felder im Tab „Anreise & Notfall“, die beim Tippen gespeichert werden: Höchstlängen */
    const BOUND = {
      transfer: { airport: 100, terminal: 60, time: 16, provider: 200, code: 60, note: 3000 },
      hotel: { name: 200, address: 300, localAddress: 300, phone: 60 },
      emergency: { number: 60, insuranceHotline: 60, policy: 100, abroadHotline: 60 }
    };
    const boundGroup = (group, v) => Object.fromEntries(Object.entries(BOUND[group]).map(([k, max]) => [k, text(obj(v)[k], max)]));

    /* Bringt jede Reise (auch aus fremden Dateien) in genau das Format der App.
       Gibt null zurück, wenn die Pflichtangaben fehlen. */
    function normalizeTrip(t) {
      if (!t || typeof t !== 'object' || !text(t.destination) || !isDate(t.start)) return null;
      let end = isDate(t.end) && t.end >= t.start ? t.end : t.start;
      if (diffDays(t.start, end) >= MAX_DAYS) end = addDays(t.start, MAX_DAYS - 1);
      const people = list(t.people).filter((x) => text(x.name, 60)).slice(0, 30).map((x) => ({ id: safeId(x.id), name: text(x.name, 60) }));
      const person = (id) => (people.some((x) => x.id === id) ? id : '');
      return {
        id: safeId(t.id),
        demo: t.demo === true,
        title: text(t.title),
        destination: text(t.destination),
        start: t.start,
        end,
        timezone: validTz(t.timezone) ? t.timezone : deviceTz(),
        color: Object.hasOwn(COLORS, t.color) ? t.color : 'petrol',
        notes: text(t.notes, 5000),
        homeCurrency: currency(t.homeCurrency, 'EUR'),
        currency: currency(t.currency, 'EUR'),
        rate: number(t.rate) || 1,
        budget: number(t.budget),
        bookings: list(t.bookings).map((b) => ({
          id: safeId(b.id),
          type: Object.hasOwn(BOOKING_TYPES, b.type) ? b.type : 'other',
          title: text(b.title) || 'Buchung',
          from: text(b.from),
          to: text(b.to),
          start: isDateTime(b.start) ? b.start : '',
          end: isDateTime(b.end) ? b.end : '',
          code: text(b.code, 60),
          address: text(b.address, 300),
          note: text(b.note, 1000),
          /* Zeitzonen von Abfahrt und Ankunft, im Kalender-Export gewählt */
          fromTz: validTz(b.fromTz) ? b.fromTz : '',
          toTz: validTz(b.toTz) ? b.toTz : ''
        })),
        activities: list(t.activities).filter((a) => isDate(a.date) && text(a.title)).map((a) => ({
          id: safeId(a.id),
          date: a.date,
          time: isTime(a.time) ? a.time : '',
          title: text(a.title),
          place: text(a.place, 300),
          note: text(a.note, 1000),
          done: a.done === true,
          /* Nur bei Einträgen aus der Merkliste: Maps-Link und zugehöriger Tipp */
          url: webUrl(a.url),
          tip: text(a.tip, 40)
        })),
        tips: list(t.tips).filter((x) => text(x.name)).map((x) => ({
          id: safeId(x.id),
          name: text(x.name),
          category: Object.hasOwn(TIP_CATS, x.category) ? x.category : 'other',
          place: text(x.place, 300),
          note: text(x.note, 1000),
          price: PRICES.includes(x.price) ? x.price : '',
          url: webUrl(x.url),
          visited: x.visited === true
        })),
        packing: list(t.packing).map((c) => ({
          id: safeId(c.id),
          name: text(c.name) || 'Kategorie',
          items: checkItems(c.items)
        })),
        expenses: list(t.expenses).map((e) => ({
          id: safeId(e.id),
          date: isDate(e.date) ? e.date : t.start,
          title: text(e.title) || 'Ausgabe',
          category: EXPENSE_CATS.includes(e.category) ? e.category : 'Sonstiges',
          amount: number(e.amount),
          local: e.local === true,
          /* Ausgaben aus älteren Versionen haben keinen Zahler. Leere Liste bei split = alle zahlen mit. */
          paidBy: person(e.paidBy),
          split: [...new Set(Array.isArray(e.split) ? e.split.filter(person) : [])]
        })),
        people,
        /* Bereits beglichene Schulden, Betrag in Heimatwährung */
        payments: list(t.payments).filter((x) => person(x.from) && person(x.to) && x.from !== x.to && number(x.amount)).map((x) => ({
          id: safeId(x.id), from: x.from, to: x.to, amount: number(x.amount), date: isDate(x.date) ? x.date : t.start
        })),
        /* Abweichender Ort für die Vorhersage, sonst gilt das Reiseziel */
        weatherPlace: text(t.weatherPlace),
        /* Sprache der Sprachhilfe, leer = nach Zeitzone */
        language: Object.hasOwn(LANGUAGES, t.language) ? t.language : '',
        diary: list(t.diary).filter((x, i, all) => isDate(x.date) && text(x.text, 5000) && all.findIndex((y) => y.date === x.date) === i).map((x) => ({ date: x.date, text: text(x.text, 5000) })),
        transfer: { ...boundGroup('transfer', t.transfer), time: isDateTime(obj(t.transfer).time) ? t.transfer.time : '' },
        /* Bis Version 4 gab es genau ein Hotel (t.hotel), es wird zum ersten Eintrag der Liste.
           booking verweist auf die Unterkunft, aus der die Karte übernommen wurde. */
        hotels: (Array.isArray(t.hotels) ? list(t.hotels) : [obj(t.hotel)]).map((h) => ({ id: safeId(h.id), ...boundGroup('hotel', h), booking: text(h.booking, 40) }))
          .filter((h) => h.name || h.address || h.localAddress || h.phone),
        emergency: boundGroup('emergency', t.emergency),
        docs: list(t.docs).filter((d) => webUrl(d.url)).map((d) => ({ id: safeId(d.id), title: text(d.title) || 'Dokument', url: webUrl(d.url) })),
        /* Reisen aus der ersten Version kennen die Checkliste noch nicht und bekommen die Vorlage */
        checklist: checkItems(Array.isArray(t.checklist) ? t.checklist : CHECKLIST_TEMPLATE.map((name) => ({ name })))
      };
    }

    let state = { version: DATA_VERSION, trips: [] };
    let storageProblem = '';
    /* true, wenn die Daten aus einer neueren App-Version stammen: dann nichts überschreiben */
    let readOnly = false;

    function load() {
      let raw;
      try {
        raw = localStorage.getItem(STORE_KEY);
      } catch {
        storageProblem = 'Dein Browser blockiert den lokalen Speicher. Eingaben gehen beim Schließen verloren.';
        state.trips = [demoTrip()];
        return;
      }
      if (raw === null) {
        state.trips = [demoTrip()];
        save();
        return;
      }
      try {
        const data = JSON.parse(raw);
        state.trips = list(data.trips).map(normalizeTrip).filter(Boolean);
        readOnly = data.version > DATA_VERSION;
        if (readOnly) storageProblem = 'Hier läuft noch eine ältere Version der App. Bitte lade die Seite neu. Bis dahin wird nichts gespeichert, damit keine Daten verloren gehen.';
        else keepSafetyCopy(raw, data.version);
      } catch {
        /* Beschädigte Daten nie stillschweigend überschreiben */
        try { localStorage.setItem(STORE_KEY + '.beschaedigt', raw); } catch { /* kein Platz */ }
        state.trips = [];
        storageProblem = 'Die gespeicherten Daten waren nicht lesbar. Spiele dein letztes Backup ein.';
      }
    }

    /* Vor jeder Umstellung des Datenformats den alten Stand unverändert aufheben (60 Tage) */
    function keepSafetyCopy(raw, version) {
      try {
        const key = SAFETY_PREFIX + DATA_VERSION;
        if (!(version >= DATA_VERSION) && localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ at: Date.now(), raw }));
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith(SAFETY_PREFIX) && Date.now() - JSON.parse(localStorage.getItem(k)).at > 60 * 864e5) localStorage.removeItem(k);
        }
      } catch { /* kein Platz: die Reisen selbst bleiben unberührt */ }
    }

    function save() {
      if (readOnly) { toast('Nicht gespeichert. Bitte lade die App neu.'); return false; }
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(state));
        return true;
      } catch {
        toast('Speichern fehlgeschlagen. Der Speicher ist voll oder gesperrt. Bitte ein Backup exportieren.');
        return false;
      }
    }

    function commit() { const ok = save(); render(); return ok; }

    /* Löschen mit Rückgängig-Option */
    function removeWithUndo(message, change) {
      const before = JSON.stringify(state.trips);
      change();
      if (commit()) toast(message, () => { state.trips = JSON.parse(before); commit(); });
    }

    /* --- Demo-Reise --------------------------------------------------------- */
    function demoTrip() {
      const start = addDays(today(), 24);
      const d = (n) => addDays(start, n);
      const [ich, mia] = [uid(), uid()];
      const packed = ['Reisepass / Personalausweis', 'Kreditkarte', 'Reiseadapter', 'Powerbank', 'Bequeme Schuhe'];
      return normalizeTrip({
        demo: true,
        title: 'Japan-Rundreise',
        destination: 'Tokio & Kyoto, Japan',
        start, end: d(8),
        timezone: 'Asia/Tokyo',
        color: 'koralle',
        notes: 'Das ist eine Beispielreise mit erfundenen Buchungen. Probiere alles aus und lösche sie, wenn du startklar bist.',
        homeCurrency: 'EUR', currency: 'JPY', rate: 160, budget: 2800,
        bookings: [
          { type: 'flight', title: 'Flug XY 716', from: 'Frankfurt (FRA)', to: 'Tokio (HND)', start: d(0) + 'T13:20', end: d(1) + 'T09:55', code: 'DEMO42', address: 'Flughafen Frankfurt Terminal 1' },
          { type: 'stay', title: 'Beispielhotel Asakusa', start: d(1) + 'T15:00', end: d(5) + 'T11:00', code: 'HTL-1234', address: 'Asakusa, Taito, Tokio' },
          { type: 'train', title: 'Shinkansen', from: 'Tokio', to: 'Kyoto', start: d(5) + 'T12:00', end: d(5) + 'T14:15', address: 'Tokyo Station' },
          { type: 'stay', title: 'Beispiel-Ryokan Gion', start: d(5) + 'T16:00', end: d(8) + 'T10:00', code: 'RYO-5678', address: 'Gion, Kyoto' }
        ],
        activities: [
          { date: d(1), time: '16:30', title: 'Senso-ji Tempel', place: 'Senso-ji, Asakusa, Tokio' },
          { date: d(1), time: '19:00', title: 'Ramen essen', note: 'Früh ins Bett wegen Jetlag' },
          { date: d(2), time: '09:30', title: 'Meiji-Schrein', place: 'Meiji Jingu, Tokio' },
          { date: d(2), time: '17:00', title: 'Shibuya Crossing', place: 'Shibuya Crossing, Tokio' },
          { date: d(6), time: '08:00', title: 'Fushimi Inari', place: 'Fushimi Inari Taisha, Kyoto', note: 'Morgens ist es noch leer' }
        ],
        packing: PACKING_TEMPLATE.map(([name, items]) => ({ name, items: items.map((n) => ({ name: n, done: packed.includes(n) })) })),
        expenses: [
          { date: today(), title: 'Hin- und Rückflug', category: 'Transport', amount: 890, local: false, paidBy: ich },
          { date: today(), title: 'Anzahlung Hotel', category: 'Unterkunft', amount: 48000, local: true, paidBy: mia },
          { date: today(), title: 'Shinkansen-Tickets', category: 'Transport', amount: 14000, local: true, paidBy: mia }
        ],
        people: [{ id: ich, name: 'Alex' }, { id: mia, name: 'Mia' }],
        transfer: { airport: 'HND', terminal: 'Terminal 3', time: d(1) + 'T09:55', provider: 'Flughafenbus (Beispiel)', code: 'BUS-DEMO', note: 'Treffpunkt: Ankunftshalle, Bussteig 6. Tickets am Schalter gegenüber vom Ausgang.' },
        hotels: [
          { name: 'Beispielhotel Asakusa', address: 'Asakusa, Taito, Tokio', localAddress: '東京都台東区浅草' },
          { name: 'Beispiel-Ryokan Gion', address: 'Gion, Kyoto', localAddress: '京都府京都市東山区祇園町' }
        ],
        emergency: { number: '110 / 119', policy: 'DEMO-000000' },
        tips: [
          { name: 'Tokyo Metropolitan Government Building', category: 'view', place: 'Shinjuku, Tokio', note: 'Aussichtsplattform mit Blick über die Stadt' },
          { name: 'Nishiki-Markt', category: 'food', place: 'Nakagyo, Kyoto', note: 'Zum Probieren an vielen kleinen Ständen', price: '€€' }
        ]
      });
    }

    /* --- Berechnungen ------------------------------------------------------- */
    const tripName = (t) => t.title || t.destination;
    const tripDays = (t) => Array.from({ length: diffDays(t.start, t.end) + 1 }, (_, i) => addDays(t.start, i));
    const inHome = (t, e) => (e.local && t.currency !== t.homeCurrency ? e.amount / t.rate : e.amount);
    const spentOf = (t) => t.expenses.reduce((sum, e) => sum + inHome(t, e), 0);
    const packOf = (t) => {
      const items = t.packing.flatMap((c) => c.items);
      const done = items.filter((i) => i.done).length;
      return { done, all: items.length, pct: items.length ? Math.round((done / items.length) * 100) : 0 };
    };
    const phase = (t) => (today() < t.start ? 'before' : today() > t.end ? 'past' : 'now');
    function countdown(t) {
      const p = phase(t);
      if (p === 'past') return 'Vorbei';
      if (p === 'now') return `Läuft: Tag ${diffDays(t.start, today()) + 1} von ${diffDays(t.start, t.end) + 1}`;
      const n = diffDays(today(), t.start);
      return n === 1 ? 'Morgen geht’s los' : `Noch ${n} Tage`;
    }
    /* Nächster anstehender Termin aus Buchungen und Tagesplan. Verglichen wird mit der früheren
       der beiden Uhrzeiten (hier und am Zielort), damit ein Abflug nicht zu früh verschwindet. */
    function nextUp(t) {
      const at = (timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date()).replace(' ', 'T');
      const now = [at(t.timezone), at(deviceTz())].sort()[0];
      return [
        ...t.bookings.filter((b) => b.start).map((b) => ({ when: b.start, title: b.title, icon: BOOKING_TYPES[b.type].icon, address: b.address || b.from })),
        ...t.activities.filter((a) => !a.done).map((a) => ({ when: a.time ? `${a.date}T${a.time}` : a.date, title: a.title, icon: 'calendar-days', address: a.place }))
      ].filter((x) => x.when >= now.slice(0, x.when.length)).sort((a, b) => a.when.localeCompare(b.when))[0] || null;
    }
    const mapsUrl = (q) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);

    const routeUrl = (from, to, mode) => `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(to)}&travelmode=${mode}`;
    const rome2rioUrl = (from, to) => 'https://www.rome2rio.com/s/' + [from, to].map((p) => encodeURIComponent(p.trim().replace(/[/\\\s,]+/g, '-'))).join('/');
    /* „BKK“ oder „Frankfurt“ allein wäre mehrdeutig, daher „BKK Airport“ */
    const airportQuery = (a) => (/airport|flughafen|a[eé]ro/i.test(a) ? a : `${a} Airport`);
    /* Wählbare Nummer aus freiem Text: "+49 (0)89 123-45 (24h)" wird zu "+498912345" */
    const dial = (v) => {
      const s = v.replace(/\([^)]*[a-zäöü][^)]*\)/gi, '').replace(/(\+[\d\s]*)\(0\)/, '$1');
      const m = s.match(/[+(]?\d[\d\s()/.-]*/);
      return m ? m[0].replace(/[^\d+]/g, '') : '';
    };
    /* Im Notruffeld dürfen mehrere kurze Nummern stehen, z. B. "110 / 119" */
    const emergencyNumbers = (v) => {
      const parts = v.match(/\d+/g) || [];
      return !v.includes('+') && parts.length > 1 && parts.every((x) => /^([1-9]\d{1,3}|000)$/.test(x)) ? parts : [dial(v)].filter(Boolean);
    };

    /* Unterkunft aus den Buchungen, die zu einer Taxi-Karte gehört */
    const stayOf = (t, h) => {
      const stays = t.bookings.filter((b) => b.type === 'stay');
      return stays.find((b) => b.id === h.booking) || stays.find((b) => b.address && b.address === h.address) || null;
    };
    /* Alle Karten: eigene Einträge und gebuchte Unterkünfte mit Adresse, die noch keinen eigenen haben.
       fromBooking: nur abgeleitet, wird erst beim Bearbeiten als Eintrag gespeichert. */
    const hotelCards = (t) => {
      const linked = new Set(t.hotels.map((h) => stayOf(t, h)?.id));
      return [...t.hotels, ...t.bookings.filter((b) => b.type === 'stay' && b.address && !linked.has(b.id))
        .map((b) => ({ id: b.id, name: b.title, address: b.address, localAddress: '', phone: '', booking: b.id, fromBooking: true }))];
    };
    const sortedHotels = (t) => hotelCards(t).map((h) => [h, stayOf(t, h)?.start || '9']).sort((a, b) => a[1].localeCompare(b[1])).map(([h]) => h);
    const isStayOn = (b, d) => !!b && b.start !== '' && b.start.slice(0, 10) <= d && d <= (b.end || b.start).slice(0, 10);
    const hasTaxi = (h) => !!(h.localAddress || h.address);

    /* Tagesroute: morgens am Hotel los, dann alle Aktivitäten mit Ort. Google Maps erlaubt auf dem Handy
       nur drei Zwischenstopps, längere Tage werden deshalb in aneinander anschließende Routen geteilt. */
    function dayRoutes(t, d) {
      const hotel = t.bookings.filter((b) => b.type === 'stay' && b.address && isStayOn(b, d) && b.start.slice(0, 10) < d).sort((a, b) => a.start.localeCompare(b.start))[0];
      const places = t.activities.filter((a) => a.date === d && a.place).sort((a, b) => (a.time || '99').localeCompare(b.time || '99')).map((a) => a.place);
      if (!places.length) return [];
      return stopRoutes([hotel?.address, ...places]);
    }
    function stopRoutes(places) {
      const stops = places.filter((p, i, all) => p && p !== all[i - 1]);
      const max = window.matchMedia('(pointer: coarse)').matches ? 5 : 11;
      const url = (part) => 'https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(part[0]) + '&destination=' + encodeURIComponent(part.at(-1)) +
        (part.length > 2 ? '&waypoints=' + encodeURIComponent(part.slice(1, -1).map((p) => p.replace(/\|/g, ' ')).join('|')) : '');
      const urls = [];
      for (let i = 0; i < stops.length - 1;) {
        let n = 2;
        while (n < max && i + n < stops.length && url(stops.slice(i, i + n + 1)).length <= 2000) n++;
        urls.push(url(stops.slice(i, i + n)));
        i += n - 1;
      }
      return urls;
    }

    /* Höhenlinien wie auf einer Wanderkarte, für jede Reise ein eigenes Muster */
    function contours(t) {
      let h = 2166136261;
      for (const c of t.id + t.destination) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
      const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507) + 1 | 0; return ((h >>> 8) & 0xffff) / 0xffff; };
      const cx = 230 + rnd() * 130;
      const cy = 30 + rnd() * 70;
      const waves = [2, 3, 5].map((f) => ({ f, a: (0.05 + rnd() * 0.13) / (f / 2), p: rnd() * 6.28 }));
      let paths = '';
      for (let r = 14; r < 420; r += 21) {
        const pts = [];
        for (let i = 0; i < 48; i++) {
          const a = (i / 48) * Math.PI * 2;
          const k = 1 + waves.reduce((s, w) => s + w.a * Math.sin(w.f * a + w.p + r / 130), 0);
          pts.push(`${(cx + Math.cos(a) * r * k * 1.25).toFixed(1)} ${(cy + Math.sin(a) * r * k).toFixed(1)}`);
        }
        paths += `<path d="M${pts.join('L')}Z"/>`;
      }
      return new Safe(`<svg class="contours" viewBox="0 0 400 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${paths}</svg>`);
    }

    const bar = (pct, label, over = false) => html`<div class="bar${over ? ' over' : ''}" role="progressbar" aria-label="${label}" aria-valuenow="${clamp(Math.round(pct), 0, 100)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${clamp(pct, 0, 100)}%"></i></div>`;

    /* --- Kosten teilen ------------------------------------------------------- */
    const personName = (t, id) => (t.people.find((x) => x.id === id) || { name: '' }).name;
    const sharing = (t) => t.people.length > 1;
    const sharedByAll = (t) => t.expenses.some((e) => e.paidBy && !e.split.length);
    const openExpenses = (t) => t.expenses.filter((e) => !e.paidBy);

    /* Rechnet in der kleinsten Einheit (Cent), damit keine Rundungsreste entstehen */
    function settle(t) {
      const digits = new Intl.NumberFormat('de-DE', { style: 'currency', currency: t.homeCurrency }).resolvedOptions().maximumFractionDigits;
      const unit = 10 ** digits;
      const rows = new Map(t.people.map((x) => [x.id, { ...x, paid: 0, share: 0, balance: 0 }]));
      for (const e of t.expenses) {
        if (!e.paidBy) continue;
        const cents = Math.round(inHome(t, e) * unit);
        const among = e.split.length ? t.people.filter((x) => e.split.includes(x.id)) : t.people;
        const base = Math.floor(cents / among.length);
        const rest = cents - base * among.length;
        rows.get(e.paidBy).paid += cents;
        /* Übrige Cent reihum verteilen, nicht immer auf dieselbe Person */
        among.forEach((x, i) => { rows.get(x.id).share += base + ((i + cents) % among.length < rest ? 1 : 0); });
      }
      for (const r of rows.values()) r.balance = r.paid - r.share;
      for (const p of t.payments) {
        const cents = Math.round(p.amount * unit);
        rows.get(p.from).balance += cents;
        rows.get(p.to).balance -= cents;
      }
      const open = [...rows.values()].map((r) => ({ id: r.id, left: r.balance }));
      const debts = [];
      for (;;) {
        const to = open.reduce((a, b) => (b.left > a.left ? b : a));
        const from = open.reduce((a, b) => (b.left < a.left ? b : a));
        const cents = Math.min(to.left, -from.left);
        if (cents <= 0) break;
        to.left -= cents;
        from.left += cents;
        debts.push({ from: from.id, to: to.id, amount: cents / unit });
      }
      return { people: [...rows.values()].map((r) => ({ ...r, paid: r.paid / unit, share: r.share / unit, balance: r.balance / unit })), debts };
    }

    /* --- Wetter (Open-Meteo, ohne Schlüssel und Anmeldung) -------------------
       Vorhersagen liegen getrennt von den Reisen in einem eigenen Speicherplatz
       und dürfen jederzeit verloren gehen. */
    const FORECAST_DAYS = 16;
    const HOUR = 36e5;
    const placeKey = (name) => name.trim().toLowerCase();
    const weather = (() => {
      const empty = { places: {}, forecasts: {} };
      try {
        const saved = obj(JSON.parse(localStorage.getItem(WEATHER_KEY)));
        return { places: { ...obj(saved.places) }, forecasts: { ...obj(saved.forecasts) } };
      } catch { return empty; }
    })();
    const weatherBusy = new Set();
    const weatherFailed = {};

    /* [WMO-Codes, Icon, Beschreibung] */
    const WEATHER_CODES = [
      [[0], 'sun', 'Klar'], [[1], 'sun', 'Überwiegend klar'], [[2], 'cloud-sun', 'Teils bewölkt'], [[3], 'cloud', 'Bedeckt'],
      [[45, 48], 'cloud-fog', 'Nebel'], [[51, 53, 55], 'cloud-drizzle', 'Nieselregen'], [[56, 57, 66, 67], 'cloud-rain', 'Gefrierender Regen'],
      [[61], 'cloud-rain', 'Leichter Regen'], [[63], 'cloud-rain', 'Regen'], [[65], 'cloud-rain', 'Starker Regen'],
      [[71], 'cloud-snow', 'Leichter Schneefall'], [[73, 77], 'cloud-snow', 'Schneefall'], [[75], 'cloud-snow', 'Starker Schneefall'],
      [[80, 81], 'cloud-rain', 'Regenschauer'], [[82], 'cloud-rain', 'Heftige Regenschauer'], [[85, 86], 'cloud-snow', 'Schneeschauer'],
      [[95, 96, 97, 99], 'cloud-lightning', 'Gewitter']
    ];
    const weatherLook = (code) => WEATHER_CODES.find(([codes]) => codes.includes(code)) || [[], 'cloud', 'Wechselhaft'];

    function saveWeather() {
      for (const [k, f] of Object.entries(weather.forecasts)) if (!(Date.now() - f.at < 20 * 24 * HOUR)) delete weather.forecasts[k];
      try { localStorage.setItem(WEATHER_KEY, JSON.stringify(weather)); } catch { /* gilt dann nur bis zum Schließen */ }
    }

    async function getJson(url, referrerPolicy = 'no-referrer') {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 12000);
      try {
        const res = await fetch(url, { signal: stop.signal, credentials: 'omit', referrerPolicy });
        if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
        return await res.json();
      } finally { clearTimeout(timer); }
    }

    /* Sucht „Lissabon, Portugal“. Klappt das mit Zusatz nicht, wird nur nach „Lissabon“
       gesucht und der Treffer genommen, dessen Land oder Region zum Zusatz passt. Bei gleichnamigen
       Orten hilft die Zeitzone der Reise („Bali“ gibt es auch in Indien). */
    async function findPlace(name, timezone) {
      const search = async (q) => list(obj(await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=de&format=json`)).results)
        .filter((x) => typeof x.latitude === 'number' && typeof x.longitude === 'number');
      let hits = await search(name);
      const [first, ...extra] = name.split(',').map((x) => x.trim()).filter(Boolean);
      if (!hits.length && extra.length && first) {
        hits = await search(first);
        const wanted = extra.map((x) => x.toLowerCase());
        const fits = hits.filter((x) => [x.country, x.country_code, x.admin1, x.admin2].some((v) => wanted.includes(text(v).toLowerCase())));
        if (fits.length) hits = fits;
      }
      const hit = (timezone !== deviceTz() && hits.find((x) => x.timezone === timezone)) || hits[0];
      if (!hit) return { none: true, timezone, at: Date.now() };
      const label = [...new Set([hit.name, hit.country].map((v) => text(v)).filter(Boolean))].join(', ');
      return { lat: hit.latitude, lon: hit.longitude, label, wide: /^PCL/.test(text(hit.feature_code)), timezone, at: Date.now() };
    }

    async function loadForecast(name, timezone) {
      const key = placeKey(name);
      if (weatherBusy.has(key) || Date.now() - (weatherFailed[key] || 0) < 6e4) return;
      let place = weather.places[key];
      const placeOk = place && place.timezone === timezone && Date.now() - place.at < (place.none ? 24 : 180 * 24) * HOUR;
      if (placeOk && (place.none || Date.now() - (weather.forecasts[key]?.at || 0) < 3 * HOUR)) return;
      weatherBusy.add(key);
      try {
        if (!placeOk) place = weather.places[key] = await findPlace(name, timezone);
        if (!place.none) {
          const daily = obj(obj(await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${place.lat.toFixed(2)}&longitude=${place.lon.toFixed(2)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=${FORECAST_DAYS}`)).daily);
          const days = {};
          (Array.isArray(daily.time) ? daily.time : []).forEach((d, i) => {
            const [code, max, min, rain] = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max'].map((k) => obj(daily[k])[i]);
            if (isDate(d) && typeof max === 'number' && typeof min === 'number') days[d] = { code, max: Math.round(max), min: Math.round(min), rain: typeof rain === 'number' ? Math.round(rain) : null };
          });
          if (!Object.keys(days).length) throw new Error('leer');
          weather.forecasts[key] = { at: Date.now(), days };
        }
        delete weatherFailed[key];
        saveWeather();
      } catch {
        weatherFailed[key] = Date.now();
      }
      weatherBusy.delete(key);
      paintWeather();
    }

    const weatherPlaces = (t) => searchPlaces(t.weatherPlace || t.destination).slice(0, 6);
    const dayWeather = (name, d) => { const f = weather.forecasts[placeKey(name)]; return f && f.days[d] ? { name, ...f.days[d] } : null; };
    /* Kommt eine Stadt in einem Text vor? Für bekannte Städte zählen auch Flughafen-Kürzel. */
    const inCity = (city, where) => {
      const own = MUST_SEES.find((x) => x.match.test(city));
      return own ? own.match.test(where) : where.toLowerCase().includes(placeKey(city.split(',')[0]));
    };
    /* Flüge, Züge und Busse in eine der Städte, nach Ankunft sortiert */
    const movesTo = (t, places) => t.bookings.filter((b) => BOOKING_TYPES[b.type].route && (b.end || b.start)).flatMap((b) => {
      const city = places.find((p) => inCity(p, b.to || b.title));
      return city ? [{ city, from: places.find((p) => inCity(p, b.from)), leave: (b.start || b.end).slice(0, 10), arrive: (b.end || b.start).slice(0, 10) }] : [];
    }).sort((a, b) => a.arrive.localeCompare(b.arrive));
    /* Städte eines Tages laut Flügen und Zügen. Am Reisetag gelten Start und Ziel. Leer, wenn nichts bekannt ist. */
    function citiesByMove(t, places, d) {
      const moves = movesTo(t, places);
      const i = moves.findLastIndex((m) => m.arrive <= d);
      const last = moves[i];
      const next = moves[i + 1];
      const before = (m, k) => m.from || moves[k - 1]?.city;
      if (last) return [...new Set([last.leave <= d && last.arrive === d ? before(last, i) : null, last.city].filter(Boolean))];
      return next ? [before(next, i + 1) || next.city] : [];
    }
    /* Bei mehreren Städten entscheidet die Unterkunft des Tages, sonst Flüge und Züge. Ist beides unklar, gelten alle. */
    function placesOn(t, d) {
      const places = weatherPlaces(t);
      if (places.length < 2) return places;
      const stay = t.bookings.filter((b) => b.type === 'stay' && isStayOn(b, d))
        .sort((a, b) => b.start.localeCompare(a.start))[0];
      const where = stay ? `${stay.address} ${stay.title}`.toLowerCase() : '';
      const hits = places.filter((p) => where.includes(placeKey(p.split(',')[0])));
      if (hits.length) return hits;
      const moved = citiesByMove(t, places, d);
      return moved.length ? moved : places;
    }
    const requestWeather = (t) => { if (phase(t) !== 'past') weatherPlaces(t).forEach((name) => loadForecast(name, t.timezone)); };

    function weatherTile(w, d) {
      const [, name, label] = weatherLook(w.code);
      return html`<li title="${label}">
        <span class="muted">${d === today() ? 'Heute' : fmt(d, { weekday: 'short' })}</span><span class="small num">${fmt(d, { day: 'numeric', month: 'numeric' })}</span>
        ${icon(name)}<span class="sr">${label},</span>
        <span class="num"><span class="sr">höchstens </span><b>${w.max}°</b> <span class="muted"><span class="sr">mindestens </span>${w.min}°</span></span>
        <span class="muted small num rain">${w.rain === null ? '' : html`<span class="sr">Regenrisiko </span>${icon('umbrella')}${w.rain} %`}</span></li>`;
    }

    const weatherCredit = html`<p class="muted small credit">Wetterdaten: <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo.com</a> (<a href="https://creativecommons.org/licenses/by/4.0/deed.de" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>), Orte: GeoNames</p>`;

    function weatherSection(t) {
      const places = weatherPlaces(t);
      const tripIn = tripDays(t).filter((d) => d >= today());
      /* Der letzte Tag der Vorhersage ist oft noch leer */
      const soon = t.start <= addDays(today(), FORECAST_DAYS - 2);
      const blocks = places.map((name) => {
        const key = placeKey(name);
        const place = weather.places[key];
        const forecast = weather.forecasts[key];
        const head = html`<h3>${place?.label || name}</h3>`;
        if (place?.none) return html`${head}<p class="muted">Diesen Ort kennt der Wetterdienst nicht. Gib über „Ort ändern“ eine Stadt in der Nähe an.</p>`;
        const known = forecast ? Object.keys(forecast.days).filter((d) => d >= today()).sort() : [];
        const inTrip = known.filter((d) => tripIn.includes(d) && placesOn(t, d).includes(name));
        if (!known.length) {
          return html`${head}<p class="muted">${weatherBusy.has(key) ? 'Vorhersage wird geladen …' : navigator.onLine ? 'Der Wetterdienst ist gerade nicht erreichbar. Versuche es später noch einmal.' : 'Die Vorhersage braucht Internet. Sobald du online bist, erscheint sie hier.'}</p>`;
        }
        if (soon && !inTrip.length && places.length > 1) return html`${head}<p class="muted">Für deine Tage hier gibt es noch keine Vorhersage.</p>`;
        const show = inTrip.length ? inTrip : known.slice(0, 5);
        const old = Date.now() - forecast.at > 6 * HOUR;
        return html`${head}
          ${inTrip.length ? '' : html`<p class="muted small">Zurzeit vor Ort</p>`}
          <ul class="weather" tabindex="0" aria-label="Wetter ${place?.label || name}">${show.map((d) => weatherTile(forecast.days[d], d))}</ul>
          ${old ? html`<p class="muted small">Stand: ${new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(forecast.at)} Uhr</p>` : ''}
          ${place?.wide ? html`<p class="muted small">Für ein ganzes Land ist das ungenau. Gib über „Ort ändern“ besser eine Stadt an.</p>` : ''}`;
      });
      return html`
        ${soon ? '' : html`<p class="muted">Die Vorhersage für deine Reisetage erscheint ab dem ${fmtDate(addDays(t.start, 2 - FORECAST_DAYS))}.</p>`}
        ${blocks.map((b) => html`<div class="weather-place">${b}</div>`)}
        ${weatherCredit}
        <p class="muted small">Dafür wird nur der Ort abgefragt, deine Reisedaten bleiben auf dem Gerät.</p>`;
    }

    function weatherLine(t, d) {
      if (d < today()) return '';
      const several = weatherPlaces(t).length > 1;
      return html`${placesOn(t, d).map((name) => dayWeather(name, d)).filter(Boolean).map((w) => {
        const [, symbol, label] = weatherLook(w.code);
        return html`<p class="day-weather num" title="${label}">${icon(symbol)}<span><span class="sr">${label}, </span>${several ? `${w.name.split(',')[0]} ` : ''}<b>${w.max}°</b> / ${w.min}°${w.rain === null ? '' : ` · Regen ${w.rain} %`}</span></p>`;
      })}`;
    }

    /* Füllt nur die Wetterflächen, damit nachgeladene Daten keine Eingabe stören */
    function paintWeather() {
      const { trip } = route();
      if (!trip) return;
      const box = $('#weather');
      if (box) box.innerHTML = weatherSection(trip);
      document.querySelectorAll('[data-weather-day]').forEach((el) => { el.innerHTML = weatherLine(trip, el.dataset.weatherDay); });
      const credit = $('#weather-credit');
      if (credit) credit.innerHTML = $('.day-weather') ? weatherCredit : '';
    }

    /* --- Navigation über die Adresse (#/reise/<id>/<tab>) ------------------- */
    function route() {
      const [, kind, id, tab] = location.hash.split('/');
      const trip = kind === 'reise' ? state.trips.find((t) => t.id === id) : null;
      return { trip, tab: TABS.some((x) => x.id === tab) ? tab : 'uebersicht' };
    }

    /* --- Ansichten ---------------------------------------------------------- */
    let lastView = null;

    function render() {
      const { trip, tab } = route();
      const viewKey = trip ? trip.id + tab : 'home';
      const focusId = document.activeElement && document.activeElement.id;

      const dark = document.documentElement.dataset.theme === 'dark';
      $('meta[name="theme-color"]').content = dark ? '#141b21' : '#ffffff';
      $('#topbar').innerHTML = html`
        ${trip ? html`<a class="icon-btn" href="#/" aria-label="Zurück zu allen Reisen">${icon('arrow-left')}</a>` : ''}
        <div class="brand">${trip ? '' : html`<i class="mark">${icon('compass')}</i>`}<span>${trip ? tripName(trip) : 'Reiseplaner'}</span>${trip ? html`<small>${fmtRange(trip.start, trip.end)}</small>` : ''}</div>
        <button class="icon-btn" id="btn-backup" data-action="backup" aria-label="Backup und Import" title="Backup und Import">${icon('archive')}</button>
        <button class="icon-btn" id="btn-theme" data-action="theme" aria-label="${dark ? 'Zum hellen Design wechseln' : 'Zum dunklen Design wechseln'}" title="${dark ? 'Helles Design' : 'Dunkles Design'}">${icon(dark ? 'sun' : 'moon')}</button>`;

      $('#shell').classList.toggle('has-tabs', !!trip);
      $('#tabs').hidden = !trip;
      $('#tabs').innerHTML = trip ? html`${TABS.map((x) => html`<a href="#/reise/${trip.id}/${x.id}"${x.id === tab ? new Safe(' aria-current="page"') : ''}>${icon(x.icon)}<span>${x.label}${x.more ? html`<span class="tab-more">${x.more}</span>` : ''}</span></a>`)}` : '';

      const views = { uebersicht: viewOverview, tagesplan: viewPlan, packliste: viewPacking, budget: viewBudget, anreise: viewArrival, entdecken: viewDiscover, touren: viewTours };
      $('#main').innerHTML = html`
        ${storageProblem ? html`<div class="notice" role="alert">${icon('circle-alert')}<p>${storageProblem}</p></div>` : ''}
        ${trip ? views[tab](trip) : viewHome()}`;
      document.title = trip ? `${tripName(trip)} · Reiseplaner` : 'Reiseplaner';

      if (viewKey !== lastView) {
        window.scrollTo({ top: 0, behavior: 'instant' });
        if (lastView !== null) $('#main').focus({ preventScroll: true });
        lastView = viewKey;
        const now = trip && tab === 'tagesplan' && document.getElementById('tag-' + today());
        if (now) now.scrollIntoView({ behavior: 'instant' });
      } else if (focusId) {
        const el = document.getElementById(focusId);
        if (el && el !== document.activeElement) el.focus({ preventScroll: true });
      }
      tick();
      if (trip && (tab === 'uebersicht' || tab === 'tagesplan')) {
        requestWeather(trip);
        paintWeather();
      }
      if (trip && tab === 'tagesplan') paintPhotos();
      if (trip && tab === 'touren') hideBrokenPictures();
    }

    function viewHome() {
      const order = { now: 0, before: 1, past: 2 };
      const trips = [...state.trips].sort((a, b) => order[phase(a)] - order[phase(b)] ||
        (phase(a) === 'past' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
      const active = trips.filter((t) => phase(t) !== 'past');
      const past = trips.filter((t) => phase(t) === 'past');
      return html`
        <div class="page-head">
          <div><h1>Meine Reisen</h1>${trips.length ? html`<p class="muted">${[active.length ? `${active.length} geplant` : '', past.length ? `${past.length} abgeschlossen` : ''].filter(Boolean).join(' · ')}</p>` : ''}</div>
          <button class="btn primary" id="btn-new" data-action="trip-new">${icon('plus')} Neue Reise</button>
        </div>
        ${backupDue() ? html`<div class="notice calm">${icon('archive')}<div><p>${backupInfo().at ? 'Deine letzte Sicherung ist über 30 Tage her.' : 'Deine Reisen sind noch nicht gesichert.'} Sie liegen nur in diesem Browser.</p>
          <div class="row"><button class="btn" id="backup-now" data-action="backup">Jetzt sichern</button><button class="btn" data-action="backup-later">Später</button></div></div></div>` : ''}
        ${trips.length === 0 ? html`
          <div class="empty">
            <h2>Wohin geht’s als Nächstes?</h2>
            <p>Lege deine erste Reise an oder importiere eine Datei von Freunden.</p>
            <div class="row">
              <button class="btn" data-action="import">${icon('upload')} Importieren</button>
              <button class="btn" data-action="demo">Demo-Reise laden</button>
            </div>
          </div>` : ''}
        ${active.length ? tripCard(active[0], true) : ''}
        ${active.length > 1 ? html`<section class="section"><div class="section-head"><h2>Weitere Reisen</h2></div><div class="trips">${active.slice(1).map((t) => tripCard(t))}</div></section>` : ''}
        ${past.length ? html`<section class="section"><div class="section-head"><h2>Vergangene Reisen</h2></div><div class="trips past">${past.map((t) => tripCard(t))}</div></section>` : ''}`;
    }

    /* featured: die nächste Reise groß und mit dem nächsten Termin */
    function tripCard(t, featured = false) {
      const next = featured ? nextUp(t) : null;
      const pack = packOf(t);
      const spent = spentOf(t);
      return html`
        <article class="trip${featured ? ' featured' : ''} c-${t.color}">
          <div class="trip-cover">
            ${contours(t)}
            ${t.demo ? html`<span class="badge">Demo-Reise</span>` : ''}
            <h2><a href="#/reise/${t.id}/uebersicht">${tripName(t)}</a></h2>
            ${t.title ? html`<p class="wrap-any">${t.destination}</p>` : ''}
            <p>${fmtRange(t.start, t.end)}</p>
          </div>
          <div class="trip-stub">
            <div class="stub-top">
              <span class="count num">${countdown(t)}</span>
              <button class="icon-btn" data-action="trip-delete" data-id="${t.id}" aria-label="${tripName(t)} löschen" title="Reise löschen">${icon('trash-2')}</button>
            </div>
            <div class="meters">
              <div>
                <div class="meter-label"><span class="muted">Gepackt</span><b class="num">${pack.all ? `${pack.done} von ${pack.all}` : 'Keine Liste'}</b></div>
                ${bar(pack.pct, 'Packliste')}
              </div>
              <div>
                <div class="meter-label"><span class="muted">${t.budget ? `Budget ${money(t.budget, t.homeCurrency)}` : 'Ausgaben'}</span><b class="num${t.budget && spent > t.budget ? ' over-text' : ''}">${money(spent, t.homeCurrency)}</b></div>
                ${t.budget ? bar((spent / t.budget) * 100, 'Budget verbraucht', spent > t.budget) : ''}
              </div>
            </div>
            ${next ? html`<div class="next">${icon(next.icon)}<div><span class="muted">Als Nächstes</span><b>${next.title}</b><span class="num">${next.when.length > 10 ? fmtDateTime(next.when) : fmt(next.when, { weekday: 'short', day: 'numeric', month: 'short' })}</span></div></div>` : ''}
          </div>
        </article>`;
    }

    /* --- „Heute“ während der Reise --------------------------------------------- */
    function todayPanel(t) {
      const d = today();
      const items = [...bookingEvents(t, d), ...t.activities.filter((a) => a.date === d)].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
      const next = nextUp(t);
      const place = next && (next.address || '');
      const urls = dayRoutes(t, d);
      const cards = hotelCards(t).filter(hasTaxi);
      const taxi = cards.filter((h) => isStayOn(stayOf(t, h), d)).at(-1) || (cards.length === 1 ? cards[0] : null);
      return html`
        <section class="today panel" aria-label="Heute">
          <div class="section-head"><h2>Heute, ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><p class="muted num">Tag ${diffDays(t.start, d) + 1} von ${diffDays(t.start, t.end) + 1}</p></div>
          <div data-weather-day="${d}"></div>
          ${next ? html`<div class="today-next">${icon(next.icon)}<div><span class="muted">Als Nächstes</span><b>${next.title}</b><span class="num">${next.when.slice(0, 10) === d ? (next.when.length > 10 ? `heute um ${next.when.slice(11)} Uhr` : 'heute, ohne Uhrzeit') : next.when.length > 10 ? fmtDateTime(next.when) : fmtDate(next.when)}</span></div>
            ${place ? html`<a class="btn" href="${mapsUrl(place)}" target="_blank" rel="noopener noreferrer" aria-label="${next.title} in Google Maps">${icon('map-pin')} Maps</a>` : ''}</div>` : ''}
          ${items.length ? html`<ul class="list">${items.map((a) => (a.b ? bookingRow(a) : activityRow(a)))}</ul>` : html`<p class="muted">Für heute ist noch nichts geplant.</p>`}
          <div class="row">
            ${taxi ? html`<button class="btn primary" id="today-taxi" data-action="taxi-show" data-id="${taxi.id}">${icon('car')} Taxi zum Hotel</button>` : ''}
            ${urls.map((url, i) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon('route')} ${urls.length > 1 ? `Tagesroute, Teil ${i + 1}` : 'Tagesroute'}</a>`)}
            <button class="btn" id="add-${d}" data-action="activity-new" data-date="${d}">${icon('plus')} Aktivität</button>
            <button class="btn" id="diary-${d}" data-action="diary" data-date="${d}">${icon('book-open')} Tagebuch</button>
            <a class="btn" href="#/reise/${t.id}/tagesplan">${icon('calendar-days')} Ganzer Plan</a>
          </div>
        </section>`;
    }

    function viewOverview(t) {
      const days = diffDays(t.start, t.end) + 1;
      const pack = packOf(t);
      const spent = spentOf(t);
      const sorted = [...t.bookings].sort((a, b) => (a.start || '9').localeCompare(b.start || '9'));
      const stays = sorted.filter((b) => b.type === 'stay');
      const moves = sorted.filter((b) => b.type !== 'stay');
      const group = (title, items, type, label, hint) => html`
        <section class="section">
          <div class="section-head"><h2>${title}</h2><button class="btn" data-action="booking-new" data-type="${type}" id="add-${type}">${icon('plus')} ${label}</button></div>
          ${items.length ? html`<div class="bookings">${items.map(bookingCard)}</div>` : html`<p class="empty">${hint}</p>`}
        </section>`;
      return html`
        ${phase(t) === 'now' ? todayPanel(t) : ''}
        <section class="hero c-${t.color}">
          ${contours(t)}
          <div class="hero-main">
            <h1>${tripName(t)}</h1>
            <p class="hero-meta wrap-any">${t.title ? html`${t.destination}<br>` : ''}${fmtRange(t.start, t.end)}</p>
          </div>
          <p class="count num">${countdown(t)}</p>
          <div class="row">
            <button class="btn" id="trip-edit" data-action="trip-edit">${icon('pencil')} Bearbeiten</button>
            <button class="btn" id="trip-share" data-action="trip-share">${icon('share-2')} Teilen</button>
            <button class="btn only-icon" data-action="trip-delete" data-id="${t.id}" aria-label="Reise löschen" title="Reise löschen">${icon('trash-2')}</button>
          </div>
        </section>
        <section class="panel stats" aria-label="Eckdaten">
          <div class="stat">
            <h2>Uhrzeit am Zielort</h2>
            <p class="stat-value num" data-clock="${t.timezone}"></p>
            <p class="muted small" data-clock-info="${t.timezone}"></p>
          </div>
          <div class="stat">
            <h2>Dauer</h2>
            <p class="stat-value num">${plural(days, 'Tag', 'Tage')}</p>
            <p class="muted small">${plural(days - 1, 'Nacht', 'Nächte')}</p>
          </div>
          <a class="stat" href="#/reise/${t.id}/packliste">
            <h2>Gepackt ${icon('chevron-right')}</h2>
            <p class="stat-value num">${pack.done} <small>von ${pack.all}</small></p>
            ${bar(pack.pct, 'Packfortschritt')}
          </a>
          <a class="stat" href="#/reise/${t.id}/budget">
            <h2>Ausgegeben ${icon('chevron-right')}</h2>
            <p class="stat-value num${t.budget && spent > t.budget ? ' over-text' : ''}">${money(spent, t.homeCurrency)}</p>
            ${t.budget ? html`${bar((spent / t.budget) * 100, 'Budget verbraucht', spent > t.budget)}<p class="muted small num">von ${money(t.budget, t.homeCurrency)}</p>` : html`<p class="muted small">Kein Budget festgelegt</p>`}
          </a>
          <div class="stat-foot">
            ${t.notes ? html`<p class="trip-notes">${t.notes}</p>` : ''}
            <p class="muted small">Zeitzone ${t.timezone.replace(/_/g, ' ')} · Währung ${curName(t.currency)}</p>
          </div>
        </section>
        ${phase(t) === 'past' ? '' : html`<section class="section panel">
          <div class="section-head"><h2>Wetter</h2><button class="btn" id="weather-place" data-action="weather-place">${icon('map-pin')} Ort ändern</button></div>
          <div id="weather"></div>
        </section>`}
        ${group('Flüge & Transport', moves, 'flight', 'Buchung', 'Noch keine Flüge, Züge oder Mietwagen eingetragen.')}
        ${group('Unterkünfte', stays, 'stay', 'Unterkunft', 'Noch keine Unterkunft eingetragen.')}`;
    }

    function bookingCard(b) {
      const type = BOOKING_TYPES[b.type];
      const point = (label, at, place) => (at || place ? html`
        <div class="point">
          <span class="muted">${label.replace(' (Ortszeit)', '')}</span>
          ${at ? html`<b class="num">${at.slice(11)}<span class="sr"> Uhr</span></b><span class="num">${fmt(at.slice(0, 10), { weekday: 'short', day: 'numeric', month: 'short' })}</span>` : ''}
          ${place ? html`<span class="point-place">${place}</span>` : ''}
        </div>` : '');
      const from = point(type.start, b.start, b.from);
      const to = point(type.end, b.end, b.to);
      return html`
        <article class="booking">
          <header>
            <span class="booking-icon">${icon(type.icon)}</span>
            <div class="booking-title"><h3>${b.title}</h3><p class="muted small">${type.label}</p></div>
            <button class="icon-btn" id="b-${b.id}" data-action="booking-edit" data-id="${b.id}" aria-label="${b.title} bearbeiten">${icon('pencil')}</button>
          </header>
          ${from || to ? html`<div class="leg${from && to ? '' : ' single'}">${from}${from && to ? html`<span class="leg-line" aria-hidden="true"></span>` : ''}${to}</div>` : ''}
          ${b.address || b.note ? html`<div class="booking-info">
            ${b.address ? html`<p>${b.address}</p>` : ''}
            ${b.note ? html`<p class="muted">${b.note}</p>` : ''}
          </div>` : ''}
          ${b.code || b.address ? html`<div class="booking-actions">
            ${b.code ? html`<button class="btn" data-action="copy" data-text="${b.code}" aria-label="Buchungscode ${b.code} kopieren">${icon('copy')} <span class="code">${b.code}</span></button>` : ''}
            ${b.address ? html`<a class="btn" href="${mapsUrl(b.address)}" target="_blank" rel="noopener noreferrer">${icon('map-pin')} Google Maps</a>` : ''}
          </div>` : ''}
        </article>`;
    }

    /* Abflug, Ankunft, Check-in und Check-out eines Tages, abgeleitet aus den Buchungen */
    function bookingEvents(t, d) {
      return t.bookings.flatMap((b) => {
        const type = BOOKING_TYPES[b.type];
        const sameDay = b.start && b.end && b.start.slice(0, 10) === b.end.slice(0, 10);
        const way = type.route ? [b.from, b.to].filter(Boolean).join(' → ') : b.address;
        const event = (at, label, until) => (at && at.slice(0, 10) === d ? [{ time: at.slice(11), label: label.replace(' (Ortszeit)', '') + (until ? ` bis ${until} Uhr` : ''), b, way }] : []);
        return sameDay && b.type !== 'car' ? event(b.start, type.start, b.end.slice(11)) : [...event(b.start, type.start), ...event(b.end, type.end)];
      });
    }
    const bookingRow = ({ time, label, b, way }) => html`
      <li class="from-booking">
        <span class="booking-mark">${icon(BOOKING_TYPES[b.type].icon)}</span>
        <span class="act-time">${time}</span>
        <div class="list-body"><h3>${b.title}</h3><p>${label}${way ? ` · ${way}` : ''}</p></div>
        <button class="icon-btn" data-action="booking-edit" data-id="${b.id}" aria-label="Buchung ${b.title} bearbeiten">${icon('pencil')}</button>
      </li>`;

    function viewPlan(t) {
      const days = tripDays(t);
      const byTime = (a, b) => (a.time || '99').localeCompare(b.time || '99');
      const outside = t.activities.filter((a) => a.date < t.start || a.date > t.end).sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b));
      const done = t.activities.filter((a) => a.done).length;
      return html`
        <div class="page-head">
          <h1>Tagesplan</h1>
          <div class="row head-side"><p class="muted">${t.activities.length ? `${done} von ${t.activities.length} erledigt` : plural(days.length, 'Tag', 'Tage')}</p>
            <button class="btn" id="calendar" data-action="calendar">${icon('calendar-plus')} In Kalender</button>
            <button class="btn" id="pdf" data-action="pdf">${icon('printer')} PDF</button></div>
        </div>
        <div class="day-strip" role="group" aria-label="Zu einem Tag springen">
          ${days.map((d) => html`<button class="day-chip${d === today() ? ' today' : ''}" data-action="day-jump" data-date="${d}" aria-label="${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}"><span>${fmt(d, { weekday: 'short' })}</span><b class="num">${Number(d.slice(8))}</b></button>`)}
        </div>
        ${outside.length ? html`
          <section class="day">
            <div class="day-head"><div><h2>Außerhalb des Zeitraums</h2><p>Die Reisedaten wurden geändert. Tippe auf den Stift, um einen neuen Tag zu wählen.</p></div></div>
            <ul class="list">${outside.map((a) => activityRow(a, true))}</ul>
          </section>` : ''}
        ${days.map((d, i) => {
          const items = [...bookingEvents(t, d), ...t.activities.filter((a) => a.date === d)].sort(byTime);
          return html`
            <section class="day" id="tag-${d}">
              <div class="day-head">
                <div><h2>${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h2><p>Tag ${i + 1}${d === today() ? ' · Heute' : ''}</p><div data-weather-day="${d}"></div></div>
                <button class="btn" id="add-${d}" data-action="activity-new" data-date="${d}" aria-label="Aktivität am ${fmt(d, { day: 'numeric', month: 'long' })} hinzufügen">${icon('plus')} Aktivität</button>
              </div>
              ${items.length ? html`<ul class="list">${items.map((a) => (a.b ? bookingRow(a) : activityRow(a)))}</ul>` : html`<p class="day-empty">Noch nichts geplant</p>`}
              ${dayRoute(t, d)}
            </section>`;
        })}
        <div id="weather-credit"></div>`;
    }

    function dayRoute(t, d) {
      const urls = dayRoutes(t, d);
      return html`<div class="day-more">${diaryPreview(t, d)}<div class="row day-route">${urls.map((url, i) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon('route')} ${urls.length > 1 ? `Tagesroute, Teil ${i + 1}` : 'Tagesroute'}</a>`)}
        <button class="btn" id="diary-${d}" data-action="diary" data-date="${d}" aria-label="Tagebuch vom ${fmt(d, { day: 'numeric', month: 'long' })}">${icon('book-open')} Tagebuch</button></div></div>`;
    }

    const checkbox = (id, checked, action, label) => html`<span class="check"><input type="checkbox" id="${id}" data-change="${action}"${checked ? new Safe(' checked') : ''}${label ? html` aria-label="${label}"` : ''}>${icon('check')}</span>`;

    function activityRow(a, withDate = false) {
      return html`
        <li class="${a.done ? 'done' : ''}">
          <label>${checkbox('a-' + a.id, a.done, 'activity-toggle', `${a.title} erledigt`)}</label>
          ${a.time ? html`<span class="act-time">${a.time}</span>` : ''}
          <div class="list-body">
            <h3>${a.title}</h3>
            ${withDate ? html`<p>${fmtDate(a.date)}</p>` : ''}
            ${a.place ? html`<p><a href="${a.url || mapsUrl(a.place)}" target="_blank" rel="noopener noreferrer">${a.place}</a></p>` : ''}
            ${a.note ? html`<p>${a.note}</p>` : ''}
          </div>
          <button class="icon-btn" id="ae-${a.id}" data-action="activity-edit" data-id="${a.id}" aria-label="${a.title} bearbeiten">${icon('pencil')}</button>
        </li>`;
    }

    function viewPacking(t) {
      const p = packOf(t);
      return html`
        <div class="page-head">
          <h1>Packliste</h1>
          <button class="btn" id="cat-new" data-action="cat-new">${icon('plus')} Kategorie</button>
        </div>
        <section class="panel">
          <div class="total-row"><b class="num">${p.done} von ${p.all} eingepackt</b><b class="num">${p.pct} %</b></div>
          ${bar(p.pct, 'Packfortschritt')}
        </section>
        ${t.packing.length ? '' : html`<p class="empty section">Lege eine Kategorie an, zum Beispiel „Kleidung“, und füge deine Sachen hinzu.</p>`}
        <div class="pack-grid">
          ${t.packing.map((c) => html`
            <section class="pack-cat">
              <div class="pack-head">
                <h2>${c.name}</h2>
                <span class="muted small num">${c.items.filter((i) => i.done).length}/${c.items.length}</span>
                <button class="icon-btn" id="ce-${c.id}" data-action="cat-edit" data-id="${c.id}" aria-label="Kategorie ${c.name} bearbeiten">${icon('pencil')}</button>
              </div>
              <ul>${c.items.map((i) => html`
                <li class="pack-item${i.done ? ' done' : ''}">
                  <label>${checkbox('p-' + i.id, i.done, 'pack-toggle')}<span class="item-name">${i.name}</span></label>
                  <button class="icon-btn" data-action="pack-delete" data-id="${i.id}" aria-label="${i.name} entfernen">${icon('x')}</button>
                </li>`)}</ul>
              <form class="pack-add" data-submit="pack-add" data-id="${c.id}">
                <input id="pn-${c.id}" name="name" maxlength="200" placeholder="Eintrag hinzufügen" aria-label="Neuer Eintrag in ${c.name}" autocomplete="off" enterkeyhint="done">
                <button class="icon-btn" aria-label="Eintrag in ${c.name} hinzufügen">${icon('plus')}</button>
              </form>
            </section>`)}
        </div>`;
    }

    function viewBudget(t) {
      const spent = spentOf(t);
      const over = t.budget > 0 && spent > t.budget;
      const foreign = t.currency !== t.homeCurrency;
      const sums = EXPENSE_CATS.map((c) => [c, t.expenses.filter((e) => e.category === c).reduce((s, e) => s + inHome(t, e), 0)])
        .filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      const items = t.expenses.map((e, i) => [e, i]).sort((a, b) => b[0].date.localeCompare(a[0].date) || b[1] - a[1]).map(([e]) => e);
      return html`
        <div class="page-head">
          <h1>Budget</h1>
          <button class="btn primary" id="expense-new" data-action="expense-new">${icon('plus')} Ausgabe</button>
        </div>
        <div class="budget-grid">
          <section class="panel">
            <h2>Gesamtausgaben</h2>
            <p class="total num">${money(spent, t.homeCurrency)}</p>
            ${foreign ? html`<p class="muted num">≈ ${money(spent * t.rate, t.currency)}</p>` : ''}
            <div class="total-row">
              ${t.budget ? html`<span class="muted num">Budget: ${money(t.budget, t.homeCurrency)}</span><b class="num${over ? ' over-text' : ''}">${over ? `${money(spent - t.budget, t.homeCurrency)} drüber` : `${money(t.budget - spent, t.homeCurrency)} übrig`}</b>` : html`<span class="muted">Noch kein Budget festgelegt</span>`}
            </div>
            ${t.budget ? bar((spent / t.budget) * 100, 'Budget verbraucht', over) : ''}
            ${sums.length ? html`
              <h3 class="sums-head">Nach Kategorie</h3>
              <ul class="cat-sums">${sums.map(([c, v]) => html`<li><span>${c}</span><b class="num">${money(v, t.homeCurrency)}</b><div class="bar" aria-hidden="true"><i style="width:${(v / spent) * 100}%"></i></div></li>`)}</ul>` : ''}
          </section>
          <section class="panel">
            <h2>Währung & Kurs</h2>
            ${foreign ? html`
              <form class="rate-form" data-submit="rate">
                <label for="rate-input">1 ${t.homeCurrency} =</label>
                <input id="rate-input" name="rate" inputmode="decimal" value="${plainNum(t.rate)}" autocomplete="off">
                <span>${t.currency}</span>
                <button class="btn">Übernehmen</button>
              </form>
              <p class="muted small">Der Kurs gilt für alle Ausgaben in ${t.currency}. Trage den aktuellen Kurs selbst ein.</p>` : html`<p class="muted">Du rechnest überall in ${curName(t.homeCurrency)}. Ein Umrechnungskurs ist nicht nötig.</p>`}
            <button class="btn" id="budget-edit" data-action="budget-edit">${icon('pencil')} Budget & Währung ändern</button>
          </section>
        </div>
        <section class="section"><div class="section-head"><h2>Ausgaben</h2></div>
          ${items.length ? html`<ul class="list expenses">${items.map((e) => html`
            <li>
              <div class="list-body"><h3>${e.title}</h3><p>${e.category} · ${fmtDate(e.date)}</p>${sharing(t) ? html`<p>${payerInfo(t, e)}</p>` : ''}</div>
              <div class="amount">${money(inHome(t, e), t.homeCurrency)}${e.local && foreign ? html`<span>${money(e.amount, t.currency)}</span>` : ''}</div>
              <button class="icon-btn" id="e-${e.id}" data-action="expense-edit" data-id="${e.id}" aria-label="${e.title} bearbeiten">${icon('pencil')}</button>
            </li>`)}</ul>` : html`<p class="empty">Noch keine Ausgaben erfasst.</p>`}
        </section>
        ${splitSection(t)}`;
    }

    const payerInfo = (t, e) => (e.paidBy
      ? `Bezahlt von ${personName(t, e.paidBy)}, ${e.split.length ? `für ${e.split.map((id) => personName(t, id)).join(', ')}` : 'für alle'}`
      : 'Zahler noch offen');

    function splitSection(t) {
      const { people, debts } = sharing(t) ? settle(t) : { people: t.people, debts: [] };
      const open = openExpenses(t).length;
      const home = (n) => money(n, t.homeCurrency);
      return html`
        <section class="section panel split">
          <h2>Kosten teilen</h2>
          ${sharing(t) ? '' : html`<p class="muted">Reist du mit anderen? Trage alle Mitreisenden ein, auch dich selbst. Dann rechnet die App aus, wer wem wie viel schuldet.</p>`}
          ${sharing(t) ? html`
            ${debts.length ? html`<ul class="debts">${debts.map((d) => html`
              <li><p><b>${personName(t, d.from)}</b> ${icon('arrow-right')}<span class="sr">zahlt an</span> <b>${personName(t, d.to)}</b></p><b class="num debt-sum">${home(d.amount)}</b>
                <button class="btn" data-action="debt-paid" data-from="${d.from}" data-to="${d.to}" data-amount="${d.amount}" aria-label="${personName(t, d.from)} an ${personName(t, d.to)}, ${home(d.amount)}: als beglichen eintragen">${icon('check')} Beglichen</button></li>`)}</ul>`
              : html`<p class="muted">${t.expenses.some((e) => e.paidBy) ? 'Alles ausgeglichen, niemand schuldet etwas.' : 'Gib bei deinen Ausgaben an, wer bezahlt hat. Dann erscheint hier die Abrechnung.'}</p>`}
            ${open ? html`<div class="payer-open"><p class="muted">${open === 1 ? 'Bei 1 Ausgabe fehlt' : `Bei ${open} Ausgaben fehlt`} noch, wer bezahlt hat. ${open === 1 ? 'Sie zählt' : 'Sie zählen'} hier nicht mit.</p><button class="btn" id="payer-fill" data-action="payer-fill">Zahler nachtragen</button></div>` : ''}` : ''}
          <h3>Mitreisende</h3>
          <ul class="people">${people.map((x) => html`
            <li><div><b>${x.name}</b>${sharing(t) ? html`<p class="muted small num">Bezahlt ${home(x.paid)} · Anteil ${home(x.share)}</p>` : ''}</div>
              ${sharing(t) ? html`<span class="num${x.balance < 0 ? ' over-text' : ''}">${x.balance > 0 ? '+' : ''}${home(x.balance)}</span>` : ''}
              <button class="icon-btn" id="pe-${x.id}" data-action="person-edit" data-id="${x.id}" aria-label="${x.name} bearbeiten">${icon('pencil')}</button></li>`)}</ul>
          <form class="pack-add" data-submit="person-add">
            <input id="person-new" name="name" maxlength="60" placeholder="Name hinzufügen" aria-label="Name der mitreisenden Person" autocomplete="off" enterkeyhint="done">
            <button class="icon-btn" aria-label="Person hinzufügen">${icon('plus')}</button>
          </form>
          ${t.payments.length ? html`<h3>Beglichen</h3><ul class="people">${t.payments.map((x) => html`
            <li><div>${personName(t, x.from)} an ${personName(t, x.to)}<p class="muted small">${fmtDate(x.date)}</p></div><span class="num">${home(x.amount)}</span>
              <button class="icon-btn" data-action="payment-delete" data-id="${x.id}" aria-label="Zahlung von ${personName(t, x.from)} an ${personName(t, x.to)} entfernen">${icon('x')}</button></li>`)}</ul>` : ''}
        </section>`;
    }

    /* --- Tab „Anreise & Notfall“ --------------------------------------------- */
    /* Eingabefeld, das jede Änderung sofort speichert (siehe input-Ereignis) */
    const bound = (t, path, label, { half, hint, multiline, ...attrs } = {}) => {
      const [group, key] = path.split('.');
      const all = Object.entries({ id: 'f-' + path.replace('.', '-'), 'data-bind': path, maxlength: BOUND[group][key], autocomplete: 'off', ...attrs }).map(([k, v]) => html` ${k}="${v}"`);
      return html`<label class="field${half ? ' half' : ''}"><span>${label}</span>
        ${multiline ? html`<textarea${all}>${t[group][key]}</textarea>` : html`<input value="${t[group][key]}"${all}>`}
        ${hint ? html`<small>${hint}</small>` : ''}</label>`;
    };

    function routeLinks(t) {
      const { airport } = t.transfer;
      const h = sortedHotels(t)[0] || { name: '', address: '', localAddress: '' };
      const to = (h.address || h.localAddress || (h.name && `${h.name}, ${t.destination}`)).trim();
      if (!airport.trim() || !to) return html`<p class="muted small">Trage den Ankunftsflughafen und ein Hotel mit Adresse ein, dann erscheinen hier die Routen-Links.</p>`;
      const from = airportQuery(airport.trim());
      const link = (url, name, label) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon(name)} ${label}</a>`;
      return html`
        <p class="wrap-any small muted">${airport} → ${h.name || to}</p>
        <div class="row">
          ${link(routeUrl(from, to, 'transit'), 'train-front', 'Bus & Bahn')}
          ${link(routeUrl(from, to, 'driving'), 'car', 'Auto / Taxi')}
          ${link(rome2rioUrl(from, to), 'compass', 'Rome2rio')}
        </div>`;
    }

    function callButtons(t) {
      const e = t.emergency;
      const calls = [
        ...emergencyNumbers(e.number).map((n) => ['Notruf ' + n, n, true]),
        ['Krankenversicherung', dial(e.insuranceHotline)],
        ['Auslands-Hotline', dial(e.abroadHotline)],
        ...sortedHotels(t).map((h) => [h.name || 'Hotel', dial(h.phone)])
      ].filter(([, n]) => n);
      return calls.length ? html`<div class="row calls">${calls.map(([label, n, sos]) => html`<a class="btn${sos ? ' danger solid' : ''}" href="tel:${n}">${icon('phone')} ${label}</a>`)}</div>` : '';
    }

    function viewArrival(t) {
      const cards = sortedHotels(t);
      const flight = t.transfer.airport ? null : t.bookings.filter((b) => b.type === 'flight' && b.to).sort((a, b) => (a.start || '9').localeCompare(b.start || '9'))[0];
      const done = t.checklist.filter((i) => i.done).length;
      return html`
        <div class="page-head">
          <h1>Anreise & Notfall</h1>
          <div class="row"><button class="btn primary" id="taxi-open" data-action="taxi">${icon('car')} Taxi-Karte anzeigen</button>
            <button class="btn" id="phrases-open" data-action="phrases">${icon('languages')} Sprachhilfe</button></div>
        </div>
        <div id="calls">${callButtons(t)}</div>
        <p class="muted small autosave">Eingaben werden sofort gespeichert und sind auch ohne Internet da.</p>
        <div class="arrival-grid">
          <section class="panel">
            <h2>Transfer vom Flughafen</h2>
            ${flight ? html`<div class="row take"><button class="btn" data-action="take-flight" data-id="${flight.id}">${icon('plane')} Aus „${flight.title}“ übernehmen</button></div>` : ''}
            <div class="fields">
              ${bound(t, 'transfer.airport', 'Ankunftsflughafen', { half: true, placeholder: 'z. B. BKK, FRA' })}
              ${bound(t, 'transfer.terminal', 'Terminal', { half: true, placeholder: 'z. B. 1' })}
              ${bound(t, 'transfer.time', 'Ankunftszeit (Ortszeit)', { type: 'datetime-local' })}
              ${bound(t, 'transfer.provider', 'Transfer-Anbieter', { placeholder: 'z. B. Airport Rail Link, Shuttle' })}
              ${bound(t, 'transfer.code', 'Buchungscode', { autocapitalize: 'characters', spellcheck: 'false' })}
              ${bound(t, 'transfer.note', 'Notizen', { multiline: true, placeholder: 'z. B. Bussteig, Treffpunkt, Name des Fahrers' })}
            </div>
            <h3>Route zur Unterkunft</h3>
            <div id="route-links">${routeLinks(t)}</div>
          </section>
          <section class="panel">
            <div class="section-head"><h2>Hotels & Taxi-Karten</h2><button class="btn" id="hotel-new" data-action="hotel-new">${icon('plus')} Hotel</button></div>
            ${cards.length ? html`<ul class="hotels">${cards.map((h) => {
              const stay = stayOf(t, h);
              return html`<li>
                <div><h3>${h.name || 'Hotel'}</h3>
                  ${stay?.start ? html`<p class="muted small">${stay.end ? fmtRange(stay.start.slice(0, 10), stay.end.slice(0, 10)) : fmtDate(stay.start.slice(0, 10))}</p>` : ''}
                  ${h.address ? html`<p>${h.address}</p>` : ''}${h.localAddress ? html`<p>${h.localAddress}</p>` : html`<p class="muted small">Tipp: Ergänze über den Stift die Adresse in Landessprache.</p>`}</div>
                <button class="icon-btn" id="h-${h.id}" data-action="hotel-edit" data-id="${h.id}" aria-label="${h.name || 'Hotel'} bearbeiten">${icon('pencil')}</button>
                ${hasTaxi(h) ? html`<div class="row"><button class="btn" id="taxi-${h.id}" data-action="taxi-show" data-id="${h.id}" aria-label="Taxi-Karte für ${h.name || 'Hotel'}">${icon('car')} Taxi-Karte</button>
                  <button class="btn" data-action="explore" data-id="${h.id}" aria-label="Umgebung von ${h.name || 'Hotel'} entdecken">${icon('star')} Umgebung</button></div>` : ''}</li>`;
            })}</ul>` : html`<p class="muted">Unterkünfte mit Adresse aus der Übersicht erscheinen hier von selbst. Jede bekommt eine Taxi-Karte, die du dem Fahrer zeigen kannst.</p>`}
          </section>
          <section class="panel">
            <h2>Notfall-Nummern</h2>
            <div class="fields">
              ${bound(t, 'emergency.number', 'Notrufnummer vor Ort', { placeholder: 'in der EU 112', hint: 'Mehrere Nummern mit Schrägstrich trennen, z. B. 110 / 119.' })}
              ${bound(t, 'emergency.insuranceHotline', 'Reisekrankenversicherung: Hotline', { type: 'tel', placeholder: '+49 …' })}
              ${bound(t, 'emergency.policy', 'Reisekrankenversicherung: Policennummer', { spellcheck: 'false' })}
              ${bound(t, 'emergency.abroadHotline', 'Auslands-Hotline', { type: 'tel', placeholder: '+49 …', hint: 'Zum Beispiel Botschaft, Bank oder Kartensperrung.' })}
            </div>
          </section>
          <section class="panel">
            <div class="section-head"><h2>Dokumente & Tickets</h2><button class="btn" id="doc-new" data-action="doc-new">${icon('plus')} Link</button></div>
            ${t.docs.length ? html`<ul class="docs">${t.docs.map((d) => html`
              <li>
                <a href="${d.url}" target="_blank" rel="noopener noreferrer">${icon('file-text')}<span>${d.title}</span></a>
                <button class="icon-btn" id="d-${d.id}" data-action="doc-edit" data-id="${d.id}" aria-label="${d.title} bearbeiten">${icon('pencil')}</button>
              </li>`)}</ul>` : html`<p class="muted">Noch keine Links. Füge zum Beispiel PDFs aus Google Drive hinzu.</p>`}
            <p class="muted small doc-hint">Hier wird nur der Link gespeichert. Markiere wichtige PDFs in der Drive-App als „Offline verfügbar“.</p>
          </section>
          <section class="panel checklist">
            <div class="section-head"><h2>Vor der Reise</h2><span class="muted num">${done} von ${t.checklist.length} erledigt</span></div>
            <ul>${t.checklist.map((i) => html`
              <li class="pack-item${i.done ? ' done' : ''}">
                <label>${checkbox('c-' + i.id, i.done, 'check-toggle')}<span class="item-name">${i.name}</span></label>
                <button class="icon-btn" data-action="check-delete" data-id="${i.id}" aria-label="${i.name} entfernen">${icon('x')}</button>
              </li>`)}</ul>
            <form class="pack-add" data-submit="check-add">
              <input id="check-new" name="name" maxlength="200" placeholder="Punkt hinzufügen" aria-label="Neuer Punkt für die Checkliste" autocomplete="off" enterkeyhint="done">
              <button class="icon-btn" aria-label="Punkt hinzufügen">${icon('plus')}</button>
            </form>
          </section>
        </div>`;
    }

    /* --- Tab „Entdecken & Highlights“ ---------------------------------------- */
    /* „Tokio & Kyoto, Japan“ wird zu „Tokio, Japan“ und „Kyoto, Japan“, denn
       Google Maps findet mit zwei Städten in einer Suche nichts Brauchbares. */
    function searchPlaces(destination) {
      const parts = destination.split(/\s*[&/+|]\s*|\s+und\s+/i).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) return [destination];
      const country = (parts.at(-1).match(/,\s*([^,]+)$/) || [])[1];
      return [...new Set(parts.map((p) => (country && !p.includes(',') ? `${p}, ${country}` : p)))];
    }
    /* Zuletzt gewählter Ort je Reise und der noch nicht importierte Text, beides nur bis zum Schließen */
    const chosenPlace = {};
    const jsonDraft = {};

    /* Ohne Ortsangabe wird im Reiseziel gesucht, bei mehreren Städten nur im gemeinsamen Land */
    const tipSpot = (t, tip) => {
      const area = searchPlaces(t.destination).length > 1 ? (t.destination.match(/,\s*([^,]+)$/) || [])[1] : t.destination;
      return [tip.name, tip.place || area].filter(Boolean).join(', ');
    };
    /* Orte für die Suche: eigene Unterkünfte (Hotels und Buchungen mit Adresse), danach die Städte */
    function searchSpots(t) {
      const homes = sortedHotels(t).filter(hasTaxi).map((h) => {
        const address = h.address || h.localAddress;
        return { key: 'h-' + h.id, label: h.name || address, address, stay: stayOf(t, h), inPlace: `in der Nähe von ${address}` };
      });
      return [...homes, ...searchPlaces(t.destination).map((p) => ({ key: 'o-' + p, label: p.split(',')[0], place: p, inPlace: `in ${p}` }))];
    }
    /* Ohne eigene Wahl: die heutige Unterkunft, sonst die erste, sonst die Stadt. Am Umzugstag gilt die neue. */
    const currentSpot = (t) => {
      const spots = searchSpots(t);
      return spots.find((x) => x.key === chosenPlace[t.id]) || spots.filter((x) => isStayOn(x.stay, today())).at(-1) || spots[0];
    };
    /* Stadt für neue Einträge der Merkliste, wenn die Reise mehrere hat */
    const currentPlace = (t) => {
      const spot = currentSpot(t);
      return spot.place || searchPlaces(t.destination).find((p) => spot.address.toLowerCase().includes(p.split(',')[0].toLowerCase())) || '';
    };
    const isGoogleLink = (url) => /(^|\.)google\.[a-z.]+$|(^|\.)goo\.gl$/.test(new URL(url).hostname);

    const spotPicker = (t, label) => {
      const spots = searchSpots(t);
      const spot = currentSpot(t);
      return spots.length > 1 ? html`<div class="row places" role="group" aria-label="${label}">${spots.map((x, i) => html`<button class="btn" id="place-${i}" data-action="place" data-place="${x.key}" aria-pressed="${x.key === spot.key}">${icon(x.address ? 'bed-double' : 'map-pin')} ${x.label}</button>`)}</div>` : '';
    };

    /* --- Tab „Touren“ ---------------------------------------------------------- */
    function viewTours(t) {
      const spot = currentSpot(t);
      const tourCity = (spot.place || currentPlace(t) || searchPlaces(t.destination)[0]).split(',')[0];
      return html`
        <div class="page-head"><h1>Touren</h1></div>
        <div id="city-pick">${cityPicker(t)}</div>
        <section id="themes">${themesView(t)}</section>
        <section class="section">
          <h2>Must-sees für deine Reisetage</h2>
          <div id="must">${mustView(t)}</div>
        </section>
        <section class="section">
          <h2>Eigene Touren ab ${spot.address ? spot.label : spot.place.split(',')[0]}</h2>
          <p class="muted">Rundwege zu bekannten Sehenswürdigkeiten, ausgewählt danach, wie oft Wikipedia sie erwähnt. Das sind keine Bewertungen.</p>
          ${spotPicker(t, 'Startpunkt der Touren')}
          ${searchSpots(t).some((x) => x.address) ? '' : html`<p class="muted small">Trage unter „Anreise & Notfall“ eine Unterkunft mit Adresse ein, dann starten die Touren direkt dort.</p>`}
          <div id="tours">${toursView(t)}</div>
        </section>
        <section class="section">
          <h2>Gut bewertete Tagestouren</h2>
          <p class="muted wrap-any">Geführte Touren ab ${tourCity} mit echten Bewertungen von Reisenden. Achte auch darauf, wie viele Bewertungen eine Tour hat.</p>
          <div class="row rated">
            ${[['Viator: beste zuerst', `https://www.viator.com/de-DE/searchResults/all?text=${encodeURIComponent('Tagestour ' + tourCity)}&sortType=average_review_rating_descending`, 'star'],
              ['Tripadvisor', `https://www.tripadvisor.de/Search?q=${encodeURIComponent('Tagestour ' + tourCity)}`, 'compass'],
              ['Google Maps', mapsUrl(`Tagestouren ${spot.inPlace}`), 'map-pin']].map(([label, url, name]) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon(name)} ${label}</a>`)}
          </div>
        </section>`;
    }

    function viewDiscover(t) {
      const spots = searchSpots(t);
      const spot = currentSpot(t);
      const visited = t.tips.filter((x) => x.visited).length;
      return html`
        <div class="page-head">
          <h1>Entdecken & Highlights</h1>
          ${t.tips.length ? html`<p class="muted num">${visited} von ${t.tips.length} besucht</p>` : ''}
        </div>
        <section>
          <h2>Sofort entdecken</h2>
          <p class="muted wrap-any">Öffnet die passende Suche in Google Maps ${spot.address ? html`rund um <b>${spot.label}</b> (${spot.address})` : `für ${spot.place}`}.</p>
          ${spotPicker(t, 'Ort für die Suche')}
          ${spots.some((x) => x.address) ? '' : html`<p class="muted small">Trage eine Unterkunft mit Adresse ein, dann kannst du auch direkt in ihrer Umgebung suchen.</p>`}
          <div class="quick">${QUICK_SEARCHES.map(([label, name, query]) => html`<a href="${mapsUrl(`${query} ${spot.inPlace}`)}" target="_blank" rel="noopener noreferrer">${icon(name)}<span>${label}</span></a>`)}</div>
        </section>
        <section class="section">
          <div class="section-head"><h2>Merkliste</h2><button class="btn primary" id="tip-new" data-action="tip-new">${icon('plus')} Eintrag</button></div>
          ${t.tips.length ? TIP_ORDER.map((cat) => {
            const tips = t.tips.filter((x) => x.category === cat);
            return tips.length ? html`<h3 class="tip-cat">${icon(TIP_CATS[cat].icon)} ${TIP_CATS[cat].label}</h3><ul class="list">${tips.map((x) => tipRow(t, x))}</ul>` : '';
          }) : html`<p class="empty">Noch nichts gemerkt. Trage deine Geheimtipps ein oder hol dir unten Empfehlungen von Claude.</p>`}
        </section>
        <section class="section panel ai">
          <h2>Tipps von Claude holen</h2>
          <p class="muted wrap-any">Kopiere den Prompt, schicke ihn an Claude und füge die Antwort hier ein.${spot.address ? html` Er fragt nach Tipps rund um <b>${spot.label}</b> und enthält dessen Adresse. Oben kannst du den Ort wechseln.` : ''}</p>
          <button class="btn" id="prompt-copy" data-action="prompt-copy">${icon('sparkles')} Prompt für Empfehlungen kopieren</button>
          <form data-submit="tips-import">
            <label class="field"><span>Tipps als JSON importieren</span>
              <textarea id="tips-json" name="json" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Antwort von Claude hier einfügen">${jsonDraft[t.id] || ''}</textarea></label>
            <p class="form-error" id="tips-error" role="alert" hidden></p>
            <button class="btn" id="tips-import">${icon('download')} In Merkliste eintragen</button>
          </form>
        </section>`;
    }

    /* --- Touren ab der Unterkunft --------------------------------------------------
       Lage der Unterkunft: Nominatim (OpenStreetMap), nur auf Knopfdruck und höchstens eine Anfrage je
       Sekunde, das Ergebnis wird aufgehoben (https://operations.osmfoundation.org/policies/nominatim/).
       Sehenswürdigkeiten: Wikipedia-Artikel in der Nähe, die am häufigsten verlinkten zuerst. */
    const tourStore = (() => { try { return { ...obj(JSON.parse(localStorage.getItem(TOUR_KEY))) }; } catch { return {}; } })();
    let tourBusy = '';
    const tourError = {};
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const spotKey = (spot) => placeKey(spot.address || spot.place);

    const SIGHT_KINDS = [
      { id: 'museum', minutes: 90, match: /muse|galerie|gallery|aquarium|\bzoo\b|tierpark/i },
      { id: 'nature', minutes: 60, match: /\bpark\b|park in |gärten|garten|gardens?\b|strand|beach|bucht|\bbay\b|wasserfall|waterfall|aussichts(?!turm)|viewpoint|nationalpark|national park|hügel|\bhill\b/i },
      { id: 'castle', minutes: 75, match: /schloss|festung|\bburg\b|zitadelle|palast|palace|castle|fortress|\bfort\b/i },
      { id: 'sacred', minutes: 40, match: /tempel|temple|schrein|shrine|kirche|church|kathedrale|cathedral|basilika|basilica|\bdom\b|moschee|mosque|synagoge|synagogue|kloster|abtei|monastery|abbey|pagode|pagoda/i },
      { id: 'sight', minutes: 40, match: /turm\b|tower\b|denkmal|monument|memorial|statue|\bplatz\b|square|\bmarkt\b|markthalle|market|altstadt|old town|sehenswürdigkeit|wahrzeichen|landmark|tourist|historisches (gebäude|bauwerk|viertel)|welterbe|world heritage/i }
    ];
    const NO_SIGHT = /bahnhof|station\b|haltestelle|ministeri|universit|hochschule|schule\b|school|unternehmen|company|verband|federation|organisation|organization|behörde|agency|kraftwerk|power plant|gericht|court\b|flughafen|flugplatz|airport|botschaft|embassy|verlag|krankenhaus|hospital|stadion|stadium|gefängnis|prison|zeitung|newspaper|nicht erhalten|abgerissen|zerstört|demolished|defunct|geplant|proposed|einkaufszentrum|shopping|wolkenkratzer|skyscraper|hochhaus|\bhotel|anschlag|attack|ereignis|friedhof|cemetery|parlament|parliament|institut|straßenbahn|tram\b/i;

    /* Luftlinie in km */
    const distance = (a, b) => {
      const rad = Math.PI / 180;
      const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
      return 12742 * Math.asin(Math.sqrt(h));
    };

    async function locate(t, spot) {
      const cityName = spot.place || currentPlace(t) || searchPlaces(t.destination)[0];
      let city = weather.places[placeKey(cityName)];
      if (!city || !('lat' in city)) city = await findPlace(cityName, t.timezone);
      if (spot.address) {
        const short = cityName.split(',')[0];
        const queries = [spot.address, `${spot.address}, ${cityName}`, `${spot.label}, ${short}`].filter((q, i) => i !== 1 || !spot.address.toLowerCase().includes(short.toLowerCase()));
        for (const [i, q] of queries.entries()) {
          if (i) await pause(1100);
          const hit = list(await getJson(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&limit=1&accept-language=de`, 'strict-origin-when-cross-origin'))[0];
          const at = hit && { lat: Number(hit.lat), lon: Number(hit.lon) };
          /* Ein gleichnamiger Ort am anderen Ende der Welt ist sicher falsch */
          if (at && isFinite(at.lat) && isFinite(at.lon) && (city.none || distance(at, city) < 150)) return at;
        }
      }
      if (city.none) throw new Error('ort');
      return { lat: city.lat, lon: city.lon, approx: !!spot.address };
    }

    async function sightsNear(at) {
      const found = [];
      const read = async (lang, km) => {
        const near = encodeURIComponent(`nearcoord:${km}km,${at.lat.toFixed(4)},${at.lon.toFixed(4)}`);
        const data = await getJson(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&generator=search&gsrsearch=${near}&gsrsort=incoming_links_desc&gsrnamespace=0&gsrlimit=250&prop=coordinates%7Cdescription&colimit=500`);
        for (const x of list(obj(data.query).pages).sort((a, b) => a.index - b.index)) {
          const [pos] = list(x.coordinates);
          const title = text(x.title);
          const about = text(x.description);
          const words = `${title} ${about}`;
          const kind = NO_SIGHT.test(words) ? null : SIGHT_KINDS.find((k) => k.match.test(about)) || SIGHT_KINDS.find((k) => k.match.test(title));
          if (!pos || !kind || !isFinite(pos.lat) || !isFinite(pos.lon)) continue;
          if (found.some((y) => y.name === title || distance(y, pos) < 0.06)) continue;
          found.push({ name: title.replace(/ \([^)]*\)$/, ''), about: lang === 'de' ? about : '', kind: kind.id, lat: pos.lat, lon: pos.lon, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` });
        }
      };
      /* Einzeln nacheinander und nur so viele Anfragen wie nötig */
      await read('de', 8);
      if (found.length < 12) await read('en', 8);
      if (found.length < 8) await read('en', 25);
      return found.slice(0, 60);
    }

    async function loadTours(t, spot) {
      if (tourBusy) return;
      const key = spotKey(spot);
      tourBusy = key;
      delete tourError[key];
      paintTours();
      try {
        const at = await locate(t, spot);
        const sights = await sightsNear(at);
        /* Ohne Bilder ist die Tour genauso brauchbar */
        try { await addPictures(sights); } catch { /* beim nächsten Suchen erneut */ }
        tourStore[key] = { ...at, at: Date.now(), sights };
        const newest = Object.entries(tourStore).sort((a, b) => b[1].at - a[1].at);
        newest.slice(12).forEach(([k]) => delete tourStore[k]);
        try { localStorage.setItem(TOUR_KEY, JSON.stringify(tourStore)); } catch { /* gilt dann nur bis zum Schließen */ }
      } catch (err) {
        tourError[key] = !navigator.onLine ? 'Dafür brauchst du Internet.'
          : err.message === 'ort' ? 'Diese Adresse wurde nicht gefunden. Prüfe sie im Tab „Anreise & Notfall“.'
          : err.status === 429 ? 'Gerade kamen zu viele Anfragen zusammen. Versuche es in ein paar Minuten noch einmal.'
          : 'Die Suche hat nicht geklappt. Versuche es später noch einmal.';
      }
      tourBusy = '';
      paintTours();
    }

    /* Kürzeste Runde ab der Unterkunft. Bei höchstens 6 Stationen lassen sich alle Reihenfolgen prüfen. */
    function bestLoop(home, stops) {
      let best = { km: Infinity, stops };
      const walk = (at, left, path, km) => {
        if (km >= best.km) return;
        if (!left.length) { const all = km + distance(at, home); if (all < best.km) best = { km: all, stops: path }; return; }
        left.forEach((s, i) => walk(s, left.filter((_, k) => k !== i), [...path, s], km + distance(at, s)));
      };
      walk(home, stops, [], 0);
      return best;
    }

    const TOUR_PLANS = [
      { id: 'kurz', title: 'Kurzer Spaziergang', radius: 1.8, maxKm: 3.5, stops: 3, maxMinutes: 200, foot: true },
      { id: 'halb', title: 'Halbtagestour zu Fuß', radius: 3, maxKm: 6, stops: 5, maxMinutes: 330, foot: true },
      { id: 'tag', title: 'Tagestour zu den Highlights', radius: 12, maxKm: 30, stops: 6, maxMinutes: 600 },
      { id: 'kultur', title: 'Museen, Schlösser & Burgen', radius: 12, maxKm: 25, stops: 4, maxMinutes: 480, kinds: ['museum', 'castle'] },
      { id: 'natur', title: 'Parks, Strand & Natur', radius: 25, maxKm: 50, stops: 4, maxMinutes: 480, kinds: ['nature'] },
      { id: 'sakral', title: 'Tempel, Kirchen & Klöster', radius: 12, maxKm: 25, stops: 4, maxMinutes: 420, kinds: ['sacred'] },
      { id: 'mehr', title: 'Noch mehr entdecken', radius: 12, maxKm: 25, stops: 5, maxMinutes: 480 }
    ];
    /* Ankunftszeit je Station in Minuten ab Start und Gesamtdauer. Wege sind länger als die Luftlinie.
       Zu Fuß 4,5 km/h, sonst 15 km/h plus Warten. */
    const legBetween = (a, b, foot, speed = 15) => {
      const km = distance(a, b) * 1.3;
      const walk = !!foot || km <= 1.2;
      return { km, walk, minutes: Math.round(walk ? (km / 4.5) * 60 : (km / speed) * 60 + 10) };
    };
    function schedule(home, plan, stops) {
      let clock = 0;
      let km = 0;
      let last = home;
      const timed = stops.map((s) => {
        const leg = legBetween(last, s, plan.foot);
        clock += leg.minutes;
        km += leg.km;
        const stop = { ...s, after: clock, leg };
        clock += stayMinutes(s);
        last = s;
        return stop;
      });
      const back = legBetween(last, home, plan.foot);
      return { stops: timed, back, km: km + back.km, minutes: clock + back.minutes };
    }
    function buildTours(home) {
      if (!home) return [];
      const used = new Set();
      return TOUR_PLANS.flatMap((plan) => {
        /* Wichtigstes zuerst, aber noch nicht Vorgeschlagenes bevorzugen */
        const pool = home.sights.filter((s) => distance(home, s) <= plan.radius && (!plan.kinds || plan.kinds.includes(s.kind)))
          .map((s, i) => ({ s, rank: i + (used.has(s.name) ? 1000 : 0) })).sort((a, b) => a.rank - b.rank).map((x) => x.s);
        let loop = { km: 0, stops: [] };
        for (const s of pool) {
          if (loop.stops.length >= plan.stops) break;
          /* Höchstens zwei Museen, sonst wird die Tour zu voll */
          if (s.kind === 'museum' && loop.stops.filter((x) => x.kind === 'museum').length >= 2) continue;
          const next = bestLoop(home, [...loop.stops, s]);
          if (next.km <= plan.maxKm && schedule(home, plan, next.stops).minutes <= plan.maxMinutes) loop = next;
        }
        const fresh = loop.stops.filter((s) => !used.has(s.name)).length;
        if (loop.stops.length < 2 || fresh < 2) return [];
        loop.stops.forEach((s) => used.add(s.name));
        return [{ ...plan, ...schedule(home, plan, loop.stops) }];
      });
    }

    const stopPlace = (t, spot, s) => {
      const city = (spot.place || currentPlace(t) || searchPlaces(t.destination)[0]).split(',')[0];
      return s.name.toLowerCase().includes(city.toLowerCase()) ? s.name : `${s.name}, ${city}`;
    };
    /* Google Maps bekommt die genauen Koordinaten der Stationen und fragt nichts nach */
    function tourRoute(home, tour) {
      const pos = (p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
      const max = window.matchMedia('(pointer: coarse)').matches ? 3 : 9;
      const points = tour.stops.map(pos);
      const link = (from, middle, to) => `https://www.google.com/maps/dir/?api=1&origin=${from}&destination=${to}${middle.length ? '&waypoints=' + encodeURIComponent(middle.join('|')) : ''}${tour.foot ? '&travelmode=walking' : ''}`;
      const all = [pos(home), ...points, pos(home)];
      const links = [];
      for (let i = 0; i < all.length - 1; i += max + 1) {
        const part = all.slice(i, i + max + 2);
        links.push(link(part[0], part.slice(1, -1), part.at(-1)));
      }
      return links;
    }

    /* Tour ohne die abgewählten Stationen, Wege und Zeiten neu berechnet */
    const roundFive = (min) => Math.round(min / 5) * 5;
    const tourStopKey = (t, tour, s) => `${t.id}|${tour.id}|${s.name}`;
    const pickedTour = (t, home, tour) => ({ ...tour, ...schedule(home, tour, tour.stops.filter((s) => !skippedStops.has(tourStopKey(t, tour, s)))) });

    function toursView(t) {
      const spot = currentSpot(t);
      const key = spotKey(spot);
      const home = tourStore[key];
      const busy = tourBusy === key;
      const note = html`<p class="muted small">Dafür wird ${spot.address ? 'die Adresse der Unterkunft' : 'der Ort'} einmal bei ${spot.address ? 'OpenStreetMap' : 'Open-Meteo'} nachgeschlagen und bei Wikipedia nach Sehenswürdigkeiten in der Nähe gesucht.</p>`;
      const error = tourError[key] ? html`<p class="form-error" role="alert">${tourError[key]}</p>` : '';
      if (!home) {
        return html`${error}<button class="btn primary" id="tours-load" data-action="tours-load"${busy ? new Safe(' disabled') : ''}>${icon('route')} ${busy ? 'Touren werden gesucht …' : 'Touren vorschlagen'}</button>${note}`;
      }
      const tours = buildTours(home);
      return html`${error}
        ${home.approx ? html`<p class="muted small">Die genaue Adresse wurde nicht gefunden, deshalb starten die Touren in der Ortsmitte.</p>` : ''}
        ${tours.length ? html`<p class="muted small">Uhrzeiten für einen Start um 10 Uhr, beim Übernehmen kannst du ihn ändern. Stationen, die du nicht willst, einfach abwählen.</p><div class="tours">${tours.map((tour) => {
          const now = pickedTour(t, home, tour);
          const links = now.stops.length ? tourRoute(home, now) : [];
          const byName = new Map(now.stops.map((s) => [s.name, s]));
          return html`<article class="panel tour">
            <h3>${tour.title}</h3>
            <p class="muted small num">${now.stops.length ? html`${plural(now.stops.length, 'Station', 'Stationen')} · ${lasting(now.minutes)} · ${plainNum(now.km < 10 ? Math.round(now.km * 2) / 2 : Math.round(now.km))} km ${tour.foot ? 'zu Fuß' : 'zu Fuß, mit Taxi oder Bahn'}` : 'Keine Station ausgewählt'}</p>
            ${sumLine(t, now.stops)}
            ${stopList(t, tour.stops.map((s) => { const at = byName.get(s.name); return { s, key: tourStopKey(t, tour, s), time: at ? clockAt(roundFive(600 + at.after)) : '', leg: at?.leg, href: s.url }; }))}
            ${now.stops.length ? html`<div class="stop-back">${legText(now.back)}<p class="num"><b>${clockAt(roundFive(600 + now.minutes)) || 'nachts'}</b> ${spot.address ? 'zurück am Hotel' : 'zurück am Start'}</p></div>` : ''}
            <div class="row"><button class="btn primary" id="tour-${tour.id}" data-action="tour-plan" data-id="${tour.id}"${now.stops.length ? '' : new Safe(' disabled')}>${icon('calendar-plus')} In Tagesplan</button>
              ${links.map((url, k) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon('route')} Route${links.length > 1 ? `, Teil ${k + 1}` : ''}</a>`)}</div>
          </article>`;
        })}</div>` : html`<p class="empty">In dieser Umgebung hat Wikipedia zu wenige Sehenswürdigkeiten für eine Tour. Weiter unten kannst du stattdessen Claude nach Tipps fragen.</p>`}
        <div class="row tour-foot"><button class="btn" id="tours-load" data-action="tours-load"${busy ? new Safe(' disabled') : ''}>${busy ? 'Wird aktualisiert …' : 'Neu suchen'}</button></div>
        <p class="muted small">Strecke und Dauer sind geschätzt. Öffnungszeiten bitte vorher prüfen. ${tours.some((x) => x.stops.some(priceOf)) ? PRICE_NOTE + ' ' : ''}Quellen: Wikipedia (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.de" target="_blank" rel="noopener noreferrer">CC BY-SA</a>), © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap-Mitwirkende</a></p>${pictureCredits([...new Set(tours.flatMap((x) => x.stops.map((s) => s.name)))].map((n) => home.sights.find((s) => s.name === n)))}`;
    }
    /* Ohne Netz bleibt statt des Bildes ein Symbol stehen */
    function hideBrokenPictures() {
      document.querySelectorAll('.stop-pic img').forEach((img) => {
        const gone = () => img.remove();
        if (img.complete && !img.naturalWidth && img.currentSrc) gone(); else img.addEventListener('error', gone, { once: true });
      });
    }
    function paintTours() {
      const { trip } = route();
      const focusId = document.activeElement?.id;
      const box = $('#tours');
      if (trip && box) box.innerHTML = toursView(trip);
      if (trip && $('#must')) {
        $('#must').innerHTML = mustView(trip);
        $('#themes').innerHTML = themesView(trip);
        $('#city-pick').innerHTML = cityPicker(trip);
      }
      hideBrokenPictures();
      if (focusId && focusId !== document.activeElement?.id) document.getElementById(focusId)?.focus({ preventScroll: true });
    }

    /* --- Bilder von Wikimedia Commons, nur freie Lizenzen, immer mit Nachweis ------ */
    const LICENSE_URL = (name) => {
      const m = name.match(/^CC (BY(?:-SA)?) (\d\.\d)$/i);
      return m ? `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/` : /^CC0/i.test(name) ? 'https://creativecommons.org/publicdomain/zero/1.0/deed.de' : '';
    };
    /* path: „c/c7/Datei.jpg“ */
    function wikiPicture(path, artist, license) {
      const [a, b, file] = path.split('/');
      const name = encodeURIComponent(file);
      return { src: `https://thumb.wikimedia.org/wikipedia/commons/thumb/${a}/${b}/${name}/330px-${name}`, file: file.replace(/_/g, ' '), artist, license };
    }
    /* Ergänzt gefundene Sehenswürdigkeiten um ihr Wikipedia-Bild. Zwei Anfragen je Sprache. */
    async function addPictures(sights) {
      const plain = (v) => new DOMParser().parseFromString(text(v, 3000), 'text/html').body.textContent.replace(/\s+/g, ' ').trim().slice(0, 120);
      for (const lang of ['de', 'en']) {
        const mine = sights.filter((x) => x.url.startsWith(`https://${lang}.`)).slice(0, 45);
        if (!mine.length) continue;
        const ask = (params) => getJson(`https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&${new URLSearchParams(params)}`);
        const titleOf = (x) => decodeURIComponent(x.url.split('/wiki/')[1]).replace(/_/g, ' ');
        const pages = list(obj((await ask({ titles: mine.map(titleOf).join('|'), prop: 'pageimages', piprop: 'name', pilicense: 'free', pilimit: '50' })).query).pages);
        const files = new Map(pages.filter((x) => /\.jpe?g$/i.test(text(x.pageimage)) && !/(?:^|[_\W])(maps?|karte|plan|logo)(?:[_\W]|\d|$)/i.test(x.pageimage)).map((x) => [x.title, x.pageimage.replace(/_/g, ' ')]));
        if (!files.size) continue;
        const info = list(obj((await ask({ titles: [...new Set(files.values())].map((f) => 'File:' + f).join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'Artist|LicenseShortName' })).query).pages);
        for (const x of mine) {
          const file = files.get(titleOf(x));
          const hit = file && list(info.find((i) => text(i.title).replace(/^[^:]+:/, '') === file)?.imageinfo)[0];
          const src = text(hit?.thumburl, 900).split('?')[0];
          const license = plain(hit?.extmetadata?.LicenseShortName?.value);
          if (/^https:\/\/(thumb|upload)\.wikimedia\.org\/wikipedia\/commons\//.test(src) && license) x.pic = { src, file, artist: plain(hit.extmetadata.Artist?.value) || 'unbekannt', license: license === 'Public domain' ? 'gemeinfrei' : license };
        }
      }
    }
    function pictureCredits(sights) {
      const shown = sights.filter((x) => x.pic);
      if (!shown.length) return '';
      return html`<details class="credits"><summary>Bildnachweise</summary><ul>${shown.map(({ name, pic }) => {
        const url = LICENSE_URL(pic.license);
        return html`<li>${name}: <a href="https://commons.wikimedia.org/wiki/File:${encodeURIComponent(pic.file.replace(/ /g, '_'))}" target="_blank" rel="noopener noreferrer">${pic.artist}</a>, ${url ? html`<a href="${url}" target="_blank" rel="noopener noreferrer">${pic.license}</a>` : pic.license}, Wikimedia Commons, Ausschnitt</li>`;
      })}</ul></details>`;
    }

    /* --- Tagesablauf mit Stationen, gemeinsam für Must-sees und Touren ------------- */
    /* --- Preise: Erwachsene aus dem Ausland, pro Person, in Baht, recherchiert im Dezember 2026 ---- */
    const BAHT_PER_EURO = 37;
    /* Preis einer Station als [von, bis]. Gefundene Wikipedia-Orte bekommen ihn aus der festen Liste, null = unbekannt. */
    function priceOf(s) {
      let hit = s;
      if (s.price === undefined) {
        const name = s.name.toLowerCase();
        hit = MUST_SEES.flatMap((x) => [...x.sights, ...x.extra]).find((x) => !x.far && distance(x, s) < 2 && (x.name.toLowerCase() === name || (x.also || []).some((a) => name.includes(a))));
      }
      if (!hit || hit.price === undefined) return null;
      const [low, high = low] = [hit.price].flat();
      return { low, high, note: hit.priceNote || '' };
    }
    const range = (a, b, show) => (show(a) === show(b) ? show(a) : `${show(a)} bis ${show(b)}`);
    /* Eigener Kurs der Reise, wenn er zu Baht passt, sonst ein fester ungefährer Kurs für Euro */
    function bahtText(t, low, high) {
      const whole = (n) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 }).format(n);
      const rate = t.currency === 'THB' && t.homeCurrency !== 'THB' && t.rate > 5 ? t.rate : t.homeCurrency === 'EUR' ? BAHT_PER_EURO : 0;
      const home = rate ? ` (ca.\u00a0${range(low / rate, high / rate, whole)}\u00a0${t.homeCurrency === 'EUR' ? '€' : t.homeCurrency})` : '';
      return `${range(low, high, whole)}\u00a0Baht${home}`;
    }
    const pricePlain = (t, s) => {
      const p = priceOf(s);
      return !p ? '' : !p.high ? 'Kein Eintritt' : `Etwa ${bahtText(t, p.low, p.high)}${p.note ? `, ${p.note}` : ''}`;
    };
    const priceLine = (t, s) => html`<p class="stop-price">${icon('wallet')}<span>${pricePlain(t, s) || html`Preis unbekannt, <a href="https://www.google.com/search?q=${encodeURIComponent(s.name + ' Eintritt Preis')}" target="_blank" rel="noopener noreferrer">nachsehen</a>`}</span></p>`;
    /* Summe der gewählten Stationen. Fehlt ein Preis, ist sie als unvollständig zu erkennen. */
    function priceSum(t, sights) {
      if (!sights.length) return '';
      const known = sights.map(priceOf).filter(Boolean);
      const missing = sights.length - known.length;
      const low = known.reduce((n, p) => n + p.low, 0);
      const high = known.reduce((n, p) => n + p.high, 0);
      const gap = missing ? `, dazu ${missing === 1 ? 'eine Station' : `${missing} Stationen`} mit unbekanntem Preis` : '';
      if (!known.length) return 'Eintrittspreise nicht bekannt';
      if (!high) return missing ? `Bekannte Stationen kosten keinen Eintritt${gap}` : 'Kein Eintritt';
      return `${missing ? 'Mindestens' : 'Etwa'} ${bahtText(t, low, high)} pro Person${gap}`;
    }
    const sumLine = (t, sights) => (sights.length ? html`<p class="price-sum">${icon('wallet')}<span>${priceSum(t, sights)}</span></p>` : '');
    const PRICE_NOTE = 'Preise für Erwachsene aus dem Ausland, Stand Dezember 2026, ohne Fahrten und Essen. Euro sind grob umgerechnet.';

    /* Abgewählte Stationen, nur bis zum Schließen der App */
    const skippedStops = new Set();
    const clockAt = (min) => (min < 1440 ? `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}` : '');
    const toMinutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const stayMinutes = (s) => s.minutes || SIGHT_KINDS.find((k) => k.id === s.kind)?.minutes || 60;
    const lasting = (min) => (min < 90 ? `${Math.max(5, Math.round(min / 5) * 5)} Min.` : `${plainNum(Math.round(min / 30) / 2)} Std.`);
    const legText = (leg) => html`<p class="stop-leg">${icon(leg.walk ? 'footprints' : 'car')}<span>etwa ${lasting(leg.minutes)} ${leg.walk ? 'zu Fuß' : leg.by || 'mit Taxi oder Bahn'} · ${plainNum(Math.max(0.1, Math.round(leg.km * 10) / 10))} km</span></p>`;
    /* stops: [{ s, key, time, leg, href }] */
    const stopList = (t, stops) => html`<ol class="stops">${stops.map(({ s, key, time, leg, href }, i) => {
      const on = !skippedStops.has(key);
      return html`<li class="${on ? '' : 'off'}">
        ${on && leg ? legText(leg) : ''}
        <div class="stop-head"><b class="num">${on ? time : 'Weggelassen'}</b><span class="muted small">${on ? `etwa ${lasting(stayMinutes(s))}` : ''}</span>
          <label class="check"><input type="checkbox" id="stop-${placeKey(key).replace(/[^a-z0-9]+/g, '-')}-${i}" data-change="stop-toggle" data-key="${key}"${on ? new Safe(' checked') : ''} aria-label="${s.name} besuchen">${icon('check')}</label></div>
        <div class="stop-body"><span class="stop-pic">${icon('landmark')}${s.pic ? html`<img src="${s.pic.src}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>
          <div><h4><a href="${href}" target="_blank" rel="noopener noreferrer">${s.name}</a></h4>${on ? priceLine(t, s) : ''}${s.about ? html`<p class="muted small">${s.about}</p>` : ''}</div></div></li>`;
    })}</ol>`;

    /* --- Must-sees für den Reisezeitraum --------------------------------------------
       Für Städte in MUST_SEES gibt es eine von Hand geprüfte Liste (Stand Dezember 2026), überall sonst
       die am häufigsten verlinkten Wikipedia-Sehenswürdigkeiten der Stadt.
       when: m = vormittags, s = Sonnenuntergang, n = nachmittags, e = abends, d = ganzer Tag. days: geöffnete Wochentage (0 = Sonntag). */
    const MUST_SEES = [{
      place: 'Bangkok, Thailand', match: /bangkok|krung thep|suvarnabhumi|don mueang|\b(BKK|DMK)\b/i, near: 3,
      sights: [
        { name: 'Großer Palast & Wat Phra Kaeo', price: 500, minutes: 120, pic: ['c/c7/0005574_-_Wat_Phra_Kaew_006.jpg', 'Preecha.MJ', 'CC BY-SA 4.0'], maps: 'Grand Palace', also: ['grand palace', 'großer palast', 'königspalast', 'wat phra ka'], when: 'm', about: 'Der frühere Königspalast mit dem Tempel des Smaragd-Buddhas. Täglich ab 8:30 Uhr, letzter Einlass 15:30 Uhr. An Tagen mit königlichen Zeremonien geschlossen. Schultern und Knie bedecken.', lat: 13.7500, lon: 100.4914 },
        { name: 'Wat Pho', price: 300, minutes: 75, pic: ['5/53/พระพุทธไสยาสวัดพระเชตุพน.jpg', 'Mastertongapollo', 'CC BY-SA 4.0'], also: ['liegender buddha', 'reclining buddha'], about: 'Tempel des riesigen liegenden Buddhas, zu Fuß vom Großen Palast erreichbar.', lat: 13.7465, lon: 100.4930 },
        { name: 'Wat Arun', price: 200, minutes: 60, pic: ['2/2a/เจดีย์ประธานทรงปรางค์วัดอรุณ2.jpg', 'Mastertongapollo', 'CC BY-SA 4.0'], also: ['tempel der morgenröte', 'temple of dawn'], about: 'Der Tempel der Morgenröte am anderen Flussufer, mit der Fähre ab Tha Tien. Schließt gegen 18 Uhr.', lat: 13.7437, lon: 100.4889 },
        { name: 'Chinatown (Yaowarat)', price: 0, minutes: 120, pic: ['9/9e/(2022)_ตึกแถวริมถนนเยาวราช_เขตสัมพันธวงศ์_กรุงเทพมหานคร_(4).jpg', 'กสิณธร ราชโอรส', 'CC BY-SA 4.0'], maps: 'Yaowarat Road', also: ['chinatown', 'yaowarat'], when: 'e', about: 'Garküchen und Leuchtreklamen, richtig los geht es erst nach Einbruch der Dunkelheit.', lat: 13.7406, lon: 100.5095 },
        { name: 'Chatuchak-Wochenendmarkt', price: 0, minutes: 150, pic: ['3/33/Bangkok_-_Jatujak_Market_02.JPG', 'Azreey', 'CC BY-SA 3.0'], maps: 'Chatuchak Weekend Market', also: ['chatuchak', 'jatujak'], days: [6, 0], when: 'm', about: 'Einer der größten Märkte der Welt. Samstag und Sonntag, etwa 9 bis 18 Uhr.', lat: 13.7999, lon: 100.5500 },
        { name: 'Jim-Thompson-Haus', price: 250, minutes: 75, pic: ['c/c0/Main_House_of_Jim_Thompson_photo_Don_Ramey_Logan.jpg', 'Don Ramey Logan', 'CC BY-SA 3.0'], maps: 'Jim Thompson House Museum', also: ['jim thompson', 'jim-thompson'], when: 'n', about: 'Alte Teakhäuser mit Garten und Kunstsammlung des Seidenhändlers. Täglich 10 bis 17 Uhr.', lat: 13.7493, lon: 100.5283 },
        { name: 'Wat Saket (Goldener Berg)', price: 100, minutes: 60, pic: ['a/a4/วัดสระเกศ-2.jpg', 'BerryJ', 'CC BY-SA 4.0'], maps: 'Wat Saket Golden Mount', also: ['wat saket', 'golden mount', 'goldener berg'], about: 'Tempel auf einem Hügel mit Rundblick über die Altstadt. Täglich 7 bis 19 Uhr.', lat: 13.7538, lon: 100.5067 },
        { name: 'Wat Traimit (Goldener Buddha)', price: [40, 100], priceNote: 'Ausstellung im Obergeschoss extra', minutes: 45, pic: ['7/79/0005387_-_Wat_Traimitr_Withayaram_003.jpg', 'Preecha.MJ', 'CC BY-SA 4.0'], maps: 'Wat Traimit', also: ['wat traimit', 'goldener buddha', 'golden buddha'], about: 'Große Buddha-Statue aus massivem Gold am Rand von Chinatown. Täglich 8 bis 17 Uhr.', lat: 13.7377, lon: 100.5137 },
        { name: 'Asiatique The Riverfront', price: 0, minutes: 120, pic: ['8/8b/Asiatique_(II).jpg', 'Supanut Arunoprayote', 'CC BY 4.0'], also: ['asiatique'], when: 'e', about: 'Abendlicher Markt mit Restaurants am Fluss. Gratis-Boot ab Sathorn Pier, neben der Station Saphan Taksin.', lat: 13.7045, lon: 100.5031 },
        { name: 'Lumphini-Park', price: 0, minutes: 60, pic: ['3/3e/Aerial_view_of_Lumphini_Park.jpg', 'Terence Ong', 'CC BY 2.5'], maps: 'Lumphini Park', also: ['lumphini', 'lumpini'], about: 'Grüne Pause mitten in der Stadt, am See leben große Warane.', lat: 13.7314, lon: 100.5414 },
        { name: 'Erawan-Schrein', price: 0, minutes: 20, pic: ['b/bb/Erawan_statue_restored.jpg', 'Lerdsuwa', 'CC BY-SA 3.0'], maps: 'Erawan Shrine', also: ['erawan shrine', 'erawan-schrein'], about: 'Viel besuchter Hindu-Schrein zwischen den Einkaufszentren.', lat: 13.7443, lon: 100.5405 },
        { name: 'Ayutthaya (Tagesausflug)', price: 300, priceNote: 'Sammelticket für sieben Tempel, An- und Rückfahrt extra', minutes: 480, pic: ['4/40/Buddha_head_in_bodhi_tree,_Wat_Mahathat.jpg', 'Jatoo', 'CC BY-SA 4.0'], maps: 'Ayutthaya Historical Park', also: ['ayutthaya'], when: 'd', far: true, about: 'Ruinen der alten Königsstadt, Welterbe rund 80 km nördlich. Mit Zug oder geführter Tour.', lat: 14.3569, lon: 100.5680 },
        { name: 'Wat Benchamabophit (Marmortempel)', price: [50, 100], minutes: 45, pic: ['3/30/Wat_Benjamabophit1.jpg', 'Kriengsak Jirasirirojanakorn', 'CC BY-SA 4.0'], maps: 'Wat Benchamabophit', also: ['benchamabophit', 'marmortempel', 'marble temple'], about: 'Tempel aus weißem Marmor. Täglich 8 bis 17:30 Uhr.', lat: 13.7666, lon: 100.5141 },
        { name: 'Khao San Road', price: 0, minutes: 90, pic: ['4/4b/2016_Bangkok,_Dystrykt_Phra_Nakhon,_Ulica_Khaosan_(08).jpg', 'Marcin Konsek', 'CC BY-SA 4.0'], also: ['khaosan', 'khao san'], when: 'e', about: 'Laute Ausgehmeile der Backpacker mit Bars, Musik und Snacks.', lat: 13.7590, lon: 100.4975 },
        { name: 'Schwimmender Markt Taling Chan', price: 0, minutes: 120, pic: ['2/2f/Taling_Chan_floating_market.jpg', 'Paolobon140', 'CC0'], maps: 'Taling Chan Floating Market', also: ['taling chan'], days: [6, 0], when: 'm', about: 'Kleiner schwimmender Markt am Stadtrand. Samstag und Sonntag, 8 bis 16:30 Uhr.', lat: 13.7766, lon: 100.4563 },
        { name: 'Nationalmuseum Bangkok', price: [200, 240], minutes: 120, pic: ['e/ec/Siwamok_Phiman_Hall_at_Noon.jpg', 'Supanut Arunoprayote', 'CC BY 4.0'], maps: 'Bangkok National Museum', also: ['nationalmuseum', 'national museum'], days: [3, 4, 5, 6, 0], about: 'Kunst und Geschichte Thailands in einem früheren Palast. Montag und Dienstag geschlossen.', lat: 13.7576, lon: 100.4923 },
        { name: 'Wat Suthat & Riesenschaukel', price: 100, minutes: 45, pic: ['d/d0/(2019)_วัดสุทัศนเทพวรารามราชวรมหาวิหาร_4.jpg', 'PEAK99', 'CC BY-SA 4.0'], maps: 'Wat Suthat', also: ['wat suthat', 'riesenschaukel', 'giant swing'], about: 'Ruhiger Tempel mit großen Wandmalereien, davor die rote Riesenschaukel.', lat: 13.7513, lon: 100.5010 }
      ],
      /* Nur für die Touren, nicht in der Must-see-Liste. at = Suchtext für Google Maps, wenn der Ort außerhalb liegt. */
      extra: [
        { name: 'Loha Prasat (Metallpalast)', price: 20, minutes: 45, pic: ['d/d4/03-วัดราชนัดดาราม.jpg', 'BerryJ', 'CC BY-SA 4.0'], maps: 'Loha Prasat Wat Ratchanatdaram', also: ['loha prasat', 'ratchanatda'], about: 'Tempelturm mit 37 schwarzen Metallspitzen, von oben schaut man auf den Goldenen Berg. Täglich 8 bis 17 Uhr. Schultern und Knie bedecken.', lat: 13.7548, lon: 100.5046 },
        { name: 'Blumenmarkt Pak Khlong Talat', price: 0, minutes: 45, pic: ['c/cd/Marigold_garlands,_Pak_Khlong_Talat_flower_market_Bangkok.jpg', 'Gzzz', 'CC BY-SA 4.0'], maps: 'Pak Khlong Talat Flower Market', also: ['pak khlong', 'blumenmarkt', 'flower market'], about: 'Berge von Orchideen und Blumenketten, rund um die Uhr geöffnet. Am meisten los ist spät abends und frühmorgens.', lat: 13.7422, lon: 100.4966 },
        { name: 'Benjakitti-Waldpark', price: 0, minutes: 60, pic: ['9/94/Benjakitti_Forest_Park_(I).jpg', 'Supanut Arunoprayote', 'CC BY 4.0'], maps: 'Benjakitti Forest Park', also: ['benjakitti'], about: 'Stege über Teiche und Bäume mit der Skyline dahinter. Vom Lumphini-Park führt die Green Bridge direkt hinüber.', lat: 13.7300, lon: 100.5537 },
        { name: 'Mahanakhon SkyWalk', price: 1200, priceNote: 'ab 15:30 Uhr, vorher 1.000 Baht', minutes: 90, maps: 'Mahanakhon SkyWalk', also: ['mahanakhon'], about: 'Aussichtsplattform mit Glasboden auf einem der höchsten Häuser der Stadt. Täglich ab 10 Uhr, vor Sonnenuntergang oben sein.', lat: 13.7236, lon: 100.5283 },
        { name: 'Erawan-Museum', price: 500, minutes: 90, pic: ['c/ce/Erawan_museum-001.jpg', 'Ddalbiez', 'CC BY-SA 3.0'], at: 'Erawan Museum, Samut Prakan, Thailand', also: ['erawan museum', 'erawan-museum'], about: 'Kunstsammlung in einem riesigen dreiköpfigen Elefanten. Täglich 9 bis 18 Uhr. Schultern und Knie bedecken.', lat: 13.6283, lon: 100.5889 },
        { name: 'Ancient City (Muang Boran)', price: 800, priceNote: 'Golfwagen extra', minutes: 240, pic: ['8/83/เมืองโบราณ_สมุทรปราการ_Ancient_City,Samutprakan_(94).jpg', 'กสิณธร ราชโอรส', 'CC BY-SA 4.0'], at: 'Ancient City Muang Boran, Samut Prakan, Thailand', also: ['ancient city', 'muang boran', 'ancient siam'], about: 'Großes Freilichtmuseum mit nachgebauten Tempeln und Palästen aus ganz Thailand. Täglich 9 bis 19 Uhr, letzter Einlass 18 Uhr.', lat: 13.5393, lon: 100.6229 },
        { name: 'Zugmarkt Maeklong & schwimmender Markt Damnoen Saduak', price: [950, 2700], priceNote: 'von der Gruppentour bis zur privaten Tour', minutes: 420, pic: ['8/81/Train_passing_through_Maeklong_Railway_Market_(public_domain).jpg', 'Jason Goh', 'CC0'], at: 'Maeklong Railway Market, Samut Songkhram, Thailand', also: ['maeklong', 'damnoen saduak', 'zugmarkt'], far: true, about: 'Der Zug fährt mitten durch den Markt, danach geht es mit dem Boot durch die Kanäle. Am einfachsten als geführte Tour mit Abholung gegen 7 Uhr. Frag kurz vorher nach, ob der Zug fährt, und ob die Bootsfahrt im Preis enthalten ist.', lat: 13.4076, lon: 99.9996 },
        { name: 'Thailändischer Kochkurs', price: [1500, 2500], minutes: 210, at: 'Thai cooking class, Bangkok, Thailand', also: ['kochkurs', 'cooking class'], far: true, about: 'Etwa vier Gerichte selbst kochen und essen, oft mit Einkauf auf dem Markt. Es gibt Kurse am Vormittag, Nachmittag und Abend, vorher buchen.', lat: 13.7280, lon: 100.5270 }
      ],
      tours: [
        { id: 'koenig', title: 'Königspalast & Tempel am Fluss', start: '08:30', stops: ['Großer Palast & Wat Phra Kaeo', 'Wat Pho', 'Wat Arun'] },
        { id: 'altstadt', title: 'Altstadt-Tempel mit weniger Trubel', start: '09:00', stops: ['Wat Suthat & Riesenschaukel', 'Loha Prasat (Metallpalast)', 'Wat Saket (Goldener Berg)', 'Wat Benchamabophit (Marmortempel)'] },
        { id: 'essen', title: 'Blumen, Gold & Streetfood in Chinatown', start: '15:15', stops: ['Wat Traimit (Goldener Buddha)', 'Blumenmarkt Pak Khlong Talat', ['Chinatown (Yaowarat)', '18:00']] },
        { id: 'skyline', title: 'Parks & Skyline zum Sonnenuntergang', start: '13:00', stops: ['Jim-Thompson-Haus', 'Erawan-Schrein', 'Lumphini-Park', 'Benjakitti-Waldpark', ['Mahanakhon SkyWalk', '17:30']] },
        { id: 'maerkte', title: 'Wochenendmärkte', start: '09:00', stops: ['Schwimmender Markt Taling Chan', 'Chatuchak-Wochenendmarkt'] },
        { id: 'zugmarkt', title: 'Zugmarkt & schwimmender Markt', start: '07:00', search: 'Maeklong Damnoen Saduak Bangkok', stops: ['Zugmarkt Maeklong & schwimmender Markt Damnoen Saduak'] },
        { id: 'ayutthaya', title: 'Tagesausflug in die alte Königsstadt', start: '08:00', search: 'Ayutthaya Tagestour Bangkok', stops: ['Ayutthaya (Tagesausflug)'] },
        { id: 'antik', title: 'Elefanten-Museum & Ancient City', start: '09:00', speed: 25, stops: ['Erawan-Museum', 'Ancient City (Muang Boran)'] },
        { id: 'kochen', title: 'Thailändisch kochen lernen', start: '09:00', search: 'Kochkurs Bangkok', stops: ['Thailändischer Kochkurs'] },
        { id: 'abend', title: 'Abend am Fluss & Khao San Road', start: '17:30', stops: ['Asiatique The Riverfront', ['Khao San Road', '20:30']] }
      ]
    }, {
      place: 'Phuket, Thailand', match: /phuket|\bHKT\b/i, near: 7,
      sights: [
        { name: 'Altstadt von Phuket Town', price: 0, minutes: 120, pic: ['8/87/Soi_Rommanee,_Phuket_Town.jpg', 'Christophe95', 'CC BY-SA 4.0'], maps: 'Phuket Old Town Thalang Road', also: ['phuket old town', 'altstadt von phuket', 'phuket town'], about: 'Bunte Häuser im sino-portugiesischen Stil, Cafés und Streetart rund um die Thalang Road.', lat: 7.8850, lon: 98.3890 },
        { name: 'Big Buddha', price: 0, minutes: 60, pic: ['5/56/The_Big_Buddha,_Phuket.jpg', 'Subhrajyoti07', 'CC BY-SA 4.0'], maps: 'Big Buddha Phuket', also: ['big buddha', 'großer buddha'], about: 'Die 45 Meter hohe weiße Statue mit Blick über die Insel, seit März 2026 wieder geöffnet. Täglich ab 9 Uhr, zeitig vor 18 Uhr da sein. Schultern und Knie bedecken, Affen nicht füttern.', lat: 7.8277, lon: 98.3128 },
        { name: 'Promthep Cape zum Sonnenuntergang', price: 0, minutes: 90, pic: ['5/53/Beautiful_Sunset_on_Promthep_Cape,_Phuket_island,_Thailand.jpg', 'Phuket@photographer.net', 'CC BY 2.0'], maps: 'Promthep Cape', also: ['promthep', 'phromthep'], when: 's', about: 'Der bekannteste Platz für den Sonnenuntergang, ganz im Süden. Mindestens 45 Minuten vorher da sein, es wird voll.', lat: 7.7587, lon: 98.3049 },
        { name: 'Bucht von Phang Nga & James-Bond-Felsen (Tagestour)', price: [1550, 2500], priceNote: 'geführte Tour mit 300 Baht Parkgebühr', minutes: 480, pic: ['e/e3/Isla_Tapu,_Phuket,_Tailandia,_2013-08-20,_DD_36.JPG', 'Diego Delso', 'CC BY-SA 3.0'], maps: 'James Bond Island', also: ['phang nga', 'phang-nga', 'james bond', 'james-bond'], when: 'd', far: true, about: 'Kalkfelsen im grünen Wasser, meist als geführte Bootstour mit Kanufahrt.', lat: 8.2745, lon: 98.5012 },
        { name: 'Sunday Walking Street (Lard Yai)', price: 0, minutes: 120, maps: 'Phuket Sunday Walking Street Thalang Road', also: ['lard yai', 'sunday walking', 'walking street phuket'], days: [0], when: 'e', about: 'Nachtmarkt mitten in der Altstadt, nur am Sonntag ab etwa 16 Uhr.', lat: 7.8850, lon: 98.3895 },
        { name: 'Wat Chalong', price: 0, minutes: 60, pic: ['8/84/Wat_chalong_pagoda.jpg', 'Lerdsuwa', 'CC BY-SA 3.0'], also: ['wat chalong', 'wat chaithararam'], about: 'Der wichtigste Tempel der Insel, täglich 7 bis 17 Uhr. Schultern und Knie bedecken.', lat: 7.8467, lon: 98.3369 },
        { name: 'Phi-Phi-Inseln & Maya Bay (Tagestour)', price: [1800, 2500], priceNote: 'geführte Tour mit 400 Baht Parkgebühr', minutes: 480, pic: ['3/34/Maya_Bay,_Thailand_by_Mike_Clegg_Photography.jpg', 'Mike Clegg', 'CC BY-SA 4.0'], maps: 'Maya Bay', also: ['phi phi', 'phi-phi', 'maya bay'], when: 'd', far: true, months: [1, 2, 3, 4, 5, 6, 7, 10, 11, 12], about: 'Berühmte Strände und Schnorchelplätze, mit dem Schnellboot. Maya Bay ist im August und September geschlossen.', lat: 7.6780, lon: 98.7660 },
        { name: 'Aussichtspunkt Karon', price: 0, minutes: 30, pic: ['6/64/Three_beaches.jpg', 'Frank Overzier', 'CC BY-SA 3.0'], maps: 'Karon Viewpoint', also: ['karon viewpoint', 'aussichtspunkt karon', 'three beaches'], about: 'Blick über die drei Buchten Kata Noi, Kata und Karon.', lat: 7.7977, lon: 98.3020 },
        { name: 'Kata Beach', price: 0, minutes: 120, pic: ['3/33/Kata_beach_morning_2.jpg', 'HutheMeow', 'CC BY-SA 4.0'], also: ['kata beach', 'strand von kata'], about: 'Breiter Badestrand im Südwesten. Bei roten Flaggen nicht ins Wasser.', lat: 7.8206, lon: 98.2976 },
        { name: 'Naka-Wochenendmarkt', price: 0, minutes: 90, maps: 'Naka Weekend Market', also: ['naka weekend', 'naka market', 'naka-wochenend'], days: [6, 0], when: 'e', about: 'Großer Markt mit Essen und Kleidung. Samstag und Sonntag ab 16 Uhr.', lat: 7.8790, lon: 98.3660 },
        { name: 'Bangla Road in Patong', price: 0, minutes: 90, pic: ['2/2c/Bangla_Road_Patong_Thajsko_2018_5.jpg', 'Karelj', 'gemeinfrei'], maps: 'Bangla Road Patong', also: ['bangla'], when: 'e', about: 'Die laute Partymeile der Insel, abends für Autos gesperrt.', lat: 7.8937, lon: 98.2965 },
        { name: 'Similan-Inseln (Tagestour)', price: [2200, 5000], priceNote: 'geführte Tour mit 500 Baht Parkgebühr', minutes: 540, pic: ['f/fb/Similan_Islands_Beach.jpg', 'Electrostatico', 'CC BY-SA 2.0'], maps: 'Similan Islands', also: ['similan'], when: 'd', far: true, months: [11, 12, 1, 2, 3, 4], about: 'Schnorcheln in sehr klarem Wasser. Nur von Mitte Oktober bis Mitte Mai geöffnet, früh buchen.', lat: 8.6550, lon: 97.6410 }
      ],
      extra: [
        { name: 'Nai Harn Beach', price: 0, minutes: 150, pic: ['3/32/Phuket_-_Nai_Harn_Beach_008.jpg', 'ADwarf', 'gemeinfrei'], maps: 'Nai Harn Beach', also: ['nai harn'], about: 'Ruhigere Badebucht im Süden, nah am Promthep Cape. Von Mai bis Oktober gefährliche Strömungen, bei roten Flaggen nicht ins Wasser.', lat: 7.7772, lon: 98.3045 },
        { name: 'Patong Beach', price: 0, minutes: 150, pic: ['8/82/Sunset_at_Patong_beach_Phuket_Thailand.jpg', 'Rene Ehrhardt', 'CC BY 2.0'], maps: 'Patong Beach', also: ['patong beach', 'strand von patong'], about: 'Der lebhafteste Strand der Insel, zum Sonnenuntergang besonders schön.', lat: 7.8965, lon: 98.2955 },
        { name: 'Bang-Pae-Wasserfall', price: [200, 400], priceNote: 'Quellen nennen verschiedene Preise, nur Bargeld', minutes: 90, pic: ['f/fe/Near_Bang_Pae_waterfall_2010_-_panoramio.jpg', 'Roma Neus', 'CC BY 3.0'], maps: 'Bang Pae Waterfall', also: ['bang pae', 'bang-pae'], about: 'Kurzer Weg durch den Regenwald. Von Februar bis April fließt nur wenig Wasser. Das Gibbon-Projekt nebenan geht nur mit Anmeldung.', lat: 8.0412, lon: 98.3942 },
        { name: 'Nai Yang Beach (Sirinat-Nationalpark)', price: 200, priceNote: 'Parkgebühr', minutes: 180, pic: ['a/af/Nai_Yang_Beach,_Phuket_(4448621322).jpg', 'Andy Mitchell', 'CC BY-SA 2.0'], maps: 'Nai Yang Beach', also: ['nai yang', 'sirinat'], about: 'Strand mit schattigen Bäumen und flachem Wasser im Norden, nahe am Flughafen.', lat: 8.0881, lon: 98.2963 },
        { name: 'Thailändischer Kochkurs', price: [1200, 2500], minutes: 240, at: 'Thai cooking class, Phuket, Thailand', also: ['kochkurs', 'cooking class'], far: true, about: 'Mehrere Gerichte selbst kochen und essen, viele Kurse sind in Chalong, Rawai und Kathu. Vorher buchen.', lat: 7.8300, lon: 98.3400 }
      ],
      tours: [
        { id: 'klassiker', title: 'Tempel, Big Buddha & Altstadt', start: '09:00', speed: 30, by: 'mit dem Taxi', stops: ['Wat Chalong', 'Big Buddha', ['Altstadt von Phuket Town', '13:00']] },
        { id: 'sueden', title: 'Strände im Süden & Sonnenuntergang', start: '10:30', speed: 30, by: 'mit dem Taxi', stops: ['Kata Beach', 'Aussichtspunkt Karon', 'Nai Harn Beach', ['Promthep Cape zum Sonnenuntergang', '17:00']] },
        { id: 'phangnga', title: 'Bootstour zum James-Bond-Felsen', start: '08:00', search: 'James Bond Insel Tour Phuket', stops: ['Bucht von Phang Nga & James-Bond-Felsen (Tagestour)'] },
        { id: 'phiphi', title: 'Phi-Phi-Inseln & Maya Bay', start: '08:00', search: 'Phi Phi Maya Bay Tour Phuket', stops: ['Phi-Phi-Inseln & Maya Bay (Tagestour)'] },
        { id: 'similan', title: 'Schnorcheln an den Similan-Inseln', start: '07:00', search: 'Similan Inseln Tour Phuket', stops: ['Similan-Inseln (Tagestour)'] },
        { id: 'natur', title: 'Regenwald & ruhiger Strand im Norden', start: '09:00', speed: 30, by: 'mit dem Taxi', stops: ['Bang-Pae-Wasserfall', 'Nai Yang Beach (Sirinat-Nationalpark)'] },
        { id: 'maerkte', title: 'Märkte am Sonntag', start: '16:00', speed: 30, by: 'mit dem Taxi', stops: ['Naka-Wochenendmarkt', ['Sunday Walking Street (Lard Yai)', '18:00']] },
        { id: 'kochen', title: 'Thailändisch kochen lernen', start: '09:00', search: 'Kochkurs Phuket', stops: ['Thailändischer Kochkurs'] },
        { id: 'abend', title: 'Sonnenuntergang & Nachtleben in Patong', start: '16:30', speed: 30, by: 'mit dem Taxi', stops: ['Patong Beach', ['Bangla Road in Patong', '20:00']] }
      ]
    }];
    MUST_SEES.forEach((x) => ['sights', 'extra'].forEach((k) => { x[k] = x[k].map((y) => ({ ...y, kind: '', url: '', pic: y.pic && wikiPicture(...y.pic) })); }));
    const SLOTS = ['09:00', '13:00', '15:30', '19:00'];
    const mustChoice = {};
    const mustPins = {};
    const mustPinKey = (t, city) => [t.id, city, t.start, t.end].join('|');

    /* Städte aus dem Reiseziel, dazu bekannte Städte aus Buchungen und Hotels. „Thailand“ allein wird dann nicht gebraucht. */
    function mustCities(t) {
      const cities = weatherPlaces(t);
      const texts = [...t.bookings.flatMap((b) => (b.type === 'stay' ? [b.address, b.title] : BOOKING_TYPES[b.type].route ? [b.to, b.from] : [])), ...t.hotels.map((h) => h.address)].filter(Boolean);
      const extra = MUST_SEES.filter((x) => !cities.some((c) => x.match.test(c)) && texts.some((v) => x.match.test(v))).map((x) => x.place);
      const all = [...cities, ...extra];
      return all.filter((c) => c.includes(',') || !all.some((o) => o !== c && o.toLowerCase().endsWith(', ' + c.toLowerCase())));
    }
    /* Alle Städte eines Tages, am Umzugstag beide. Leer, wenn unklar ist, wo man an dem Tag ist. */
    function citiesOn(t, d) {
      const cities = mustCities(t);
      if (cities.length < 2) return cities;
      const stays = hotelCards(t).map((h) => [h, stayOf(t, h)]).filter(([, b]) => isStayOn(b, d)).map(([h, b]) => `${h.address} ${b.address} ${b.title}`);
      const byStay = cities.filter((c) => stays.some((v) => inCity(c, v)));
      const byMove = citiesByMove(t, cities, d);
      return [...new Set([...byMove, ...byStay])];
    }
    /* Ohne eigene Wahl unterwegs die Stadt von heute */
    function mustCity(t) {
      const cities = mustCities(t);
      return cities.find((c) => c === mustChoice[t.id]) || (phase(t) === 'now' && citiesOn(t, today()).at(-1)) || cities[0];
    }
    function mustSights(city) {
      const own = MUST_SEES.find((x) => x.match.test(city));
      if (own) return { own: true, near: own.near, sights: own.sights };
      const found = tourStore[placeKey(city)];
      if (!found) return null;
      let museums = 0;
      return { own: false, near: 3, sights: found.sights.filter((s) => s.kind !== 'museum' || ++museums <= 4).slice(0, 18) };
    }
    const plannedAs = (t, s) => t.activities.find((a) => {
      const title = `${a.title} ${a.place}`.toLowerCase();
      return title.includes(s.name.toLowerCase()) || (s.also || []).some((x) => title.includes(x));
    });

    /* Welche Tageszeiten wegen An- oder Weiterreise wegfallen. Nach der Ankunft bleiben 4 Stunden für
       Flughafen und Hotel, vor dem Abflug 3 Stunden plus der letzte Besuch. Ohne eingetragene Zeiten zählt bei
       kurzen Reisen der Anreisetag ab mittags und der Abreisetag bis mittags, bei längeren bleiben beide frei. */
    function travelTaken(t, d, city) {
      const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
      const trips = t.bookings.filter((b) => BOOKING_TYPES[b.type].route);
      const others = mustCities(t).length > 1;
      const at = (key) => trips.map((b) => b[key]).filter((x) => x && x.slice(0, 10) === d).map((x) => minutes(x.slice(11))).sort((a, b) => a - b);
      const [away, home] = [at('start'), at('end')];
      const short = diffDays(t.start, t.end) < 5;
      const cut = (test) => SLOTS.map((x) => test(minutes(x)));
      if (d === t.start && t.start !== t.end) {
        if (home.length) return cut((x) => x < home.at(-1) + 240);
        if (away.length) return cut(() => true);
        return cut((x) => !short || x < 720);
      }
      if (away.length || home.length) {
        const from = away.length ? away[0] - 330 : -Infinity;
        const to = home.length && d !== t.end ? home.at(-1) + 240 : Infinity;
        if (others && away.length && home.length) {
          /* Weiterreise in eine andere Stadt: vorher nur Ziele am alten Ort, danach nur am neuen */
          const [old, fresh] = [citiesOn(t, d)[0], citiesOn(t, d).at(-1)];
          if (old !== fresh) return cut((x) => (city === fresh ? x < to : x > from));
        }
        return cut((x) => x > from && x < to);
      }
      /* Umzug ohne eingetragene Zeiten: vormittags noch am alten Ort, ab 15 Uhr am neuen */
      const both = citiesOn(t, d);
      if (others && both.length > 1) return cut((x) => (city === both.at(-1) ? x < 900 : x > 720));
      return cut((x) => d === t.end && t.start !== t.end && (!short || x > 720));
    }

    /* Verteilt die Sehenswürdigkeiten auf freie Tageszeiten. Was schon im Tagesplan steht, bleibt unberührt. */
    function mustPlan(t, city) {
      const data = mustSights(city);
      if (!data) return null;
      const several = mustCities(t).length > 1;
      const days = tripDays(t).filter((d) => d >= today() && (!several || citiesOn(t, d).includes(city))).map((date) => {
        const taken = travelTaken(t, date, city);
        const busy = [...t.activities.filter((a) => a.date === date).map((a) => a.time), ...bookingEvents(t, date).map((x) => x.time)];
        busy.filter(Boolean).forEach((time) => { taken[time < '12:00' ? 0 : time < '15:00' ? 1 : time < '18:00' ? 2 : 3] = true; });
        busy.filter((time) => !time).forEach(() => { const i = taken.indexOf(false); if (i >= 0) taken[i] = true; });
        return { date, taken, items: [], weekday: toUTC(date).getUTCDay() };
      });
      const open = data.sights.filter((s) => !plannedAs(t, s));
      const pins = mustPins[mustPinKey(t, city)];
      const left = new Set(open);
      const slotsFor = (s) => (s.when === 'm' ? [0] : s.when === 's' ? [2] : s.when === 'n' ? [1, 2] : s.when === 'e' ? [3] : [0, 1, 2]);
      const slotOn = (day, s) => {
        if (s.days && !s.days.includes(day.weekday)) return -1;
        if (s.months && !s.months.includes(Number(day.date.slice(5, 7)))) return -1;
        if (s.when === 'd') return day.taken.some((x, i) => x && i < 3) ? -1 : 0;
        return slotsFor(s).find((i) => !day.taken[i]) ?? -1;
      };
      const put = (day, s, i) => {
        if (s.when === 'd') day.taken[0] = day.taken[1] = day.taken[2] = true;
        day.taken[i] = true;
        day.items.push({ s, time: s.when === 's' ? '17:00' : SLOTS[i] });
        left.delete(s);
      };
      /* Wurde schon ein Tag übernommen, bleiben die anderen Vorschläge, wie sie waren */
      for (const [name, date] of pins || []) {
        const s = open.find((x) => x.name === name);
        const day = days.find((x) => x.date === date);
        if (s && day && slotOn(day, s) >= 0) put(day, s, slotOn(day, s));
      }
      const byDay = open.filter((s) => s.when !== 'e');
      const perDay = Math.max(2, Math.min(3, Math.ceil(byDay.length / Math.max(1, days.filter((d) => d.taken.includes(false)).length))));
      /* Zuerst, was nur an bestimmten Wochentagen geöffnet ist */
      if (!pins) for (const s of open.filter((x) => x.days && x.days.length < 3)) {
        const day = days.filter((d) => slotOn(d, s) >= 0).sort((a, b) => a.items.length - b.items.length)[0];
        if (day) put(day, s, slotOn(day, s));
      }
      if (!pins) for (const day of days) {
        /* Der Tag beginnt mit dem Wichtigsten, der Rest liegt möglichst in der Nähe */
        while (day.items.filter((x) => x.time !== SLOTS[3]).length < perDay) {
          const seed = day.items[0]?.s;
          const next = [...left].find((s) => s.when !== 'e' && slotOn(day, s) >= 0 && (!seed || distance(seed, s) < data.near));
          if (!next) break;
          put(day, next, slotOn(day, next));
          if (next.when === 'd') break;
        }
        if (!day.taken[3] && !day.items.some((x) => x.s.when === 'd')) {
          const near = day.items[0]?.s;
          const evenings = [...left].filter((s) => s.when === 'e');
          const evening = evenings.find((s) => near && distance(near, s) < data.near) || evenings[0];
          if (evening) put(day, evening, 3);
        }
      }
      /* Was übrig ist, kommt auf den Tag, an dem schon etwas am nächsten liegt */
      if (!pins) for (const s of [...left].filter((x) => x.when !== 'e' && x.when !== 'd')) {
        const near = (day) => Math.min(99, ...day.items.map((x) => distance(x.s, s)));
        const day = days.filter((d) => slotOn(d, s) >= 0 && d.items.filter((x) => x.time !== SLOTS[3]).length < perDay && !d.items.some((x) => x.s.when === 'd')).sort((a, b) => near(a) - near(b))[0];
        if (day) put(day, s, slotOn(day, s));
      }
      days.forEach((day) => day.items.sort((a, b) => a.time.localeCompare(b.time)));
      const unclear = several && !tripDays(t).some((d) => citiesOn(t, d).includes(city));
      return { ...data, several, unclear, days: days.filter((d) => d.items.length), rest: [...left], planned: data.sights.filter((s) => plannedAs(t, s)) };
    }

    const mustStopKey = (t, date, s) => `${t.id}|${date}|${s.name}`;
    const mustPicked = (t, d) => d.items.filter((x) => !skippedStops.has(mustStopKey(t, d.date, x.s)));
    /* Übernimmt die gewählten Stationen eines Tages */
    function mustDay(t, date) {
      const city = mustCity(t);
      const plan = mustPlan(t, city);
      const day = plan.days.find((d) => d.date === date);
      const picked = day ? mustPicked(t, day) : [];
      if (!picked.length) return;
      mustPins[mustPinKey(t, city)] = plan.days.flatMap((d) => (d === day ? picked : d.items).map((x) => [x.s.name, d.date]));
      removeWithUndo(`${fmt(date, { weekday: 'long', day: 'numeric', month: 'long' })} im Tagesplan`, () => { t.activities.push(...picked.map((x) => mustActivity(t, city, x.s, date, x.time))); });
    }

    const mustPlace = (city, s) => (s.at || `${s.maps || s.name}, ${city}`).slice(0, 300);
    const withPrice = (t, s) => [s.about, pricePlain(t, s) && `${pricePlain(t, s)} (Stand Dezember 2026).`].filter(Boolean).join(' ');
    const mustActivity = (t, city, s, date, time) => ({ id: uid(), date, time, title: s.name, place: mustPlace(city, s), note: withPrice(t, s), done: false, url: '', tip: '' });
    const mustWeekdays = (s) => (s.days ? s.days.map((d) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d]).join(', ') : '');

    /* --- Mehrere Touren je Ort zur Auswahl --------------------------------------------
       Zusammengestellt aus den festen Listen. stops: Name oder [Name, frühestens um]. */
    const openTours = new Set();
    const themesOf = (city) => {
      const own = MUST_SEES.find((x) => x.match.test(city));
      if (!own) return [];
      const all = [...own.sights, ...own.extra];
      return own.tours.map((x) => ({ ...x, stops: x.stops.map((y) => { const [name, from] = [y].flat(); return { ...all.find((s) => s.name === name), from }; }) }));
    };
    const themeKey = (t, city, tour, s) => `${t.id}|${city}|${tour.id}|${s.name}`;
    /* Gewählte Stationen mit Uhrzeiten. Was schon im Tagesplan steht, fällt weg. */
    function themeNow(t, city, tour, start = tour.start) {
      const free = tour.stops.filter((s) => !plannedAs(t, s));
      let clock = toMinutes(start);
      let last = null;
      const stops = free.filter((s) => !skippedStops.has(themeKey(t, city, tour, s))).map((s) => {
        const leg = last && !last.far && !s.far ? { ...legBetween(last, s, false, tour.speed), by: tour.by } : null;
        clock = Math.max(roundFive(clock + (leg?.minutes || 0)), s.from ? toMinutes(s.from) : 0);
        const at = clock;
        clock += stayMinutes(s);
        last = s;
        return { s, at, leg };
      });
      return { free, stops, start: stops[0]?.at ?? toMinutes(start), end: clock };
    }
    /* Alle Reisetage mit dem Grund, warum die Tour an einem Tag nicht geht. busy = schon geplante Einträge in dieser Zeit. */
    function themeDays(t, city, now) {
      const several = mustCities(t).length > 1;
      /* Zeitfenster passend zu SLOTS, eine halbe Stunde Überlappung ist in Ordnung */
      const windows = [[0, 780], [780, 930], [930, 1110], [1110, 1440]];
      const hits = (from, to) => from < now.end - 30 && to > now.start + 30;
      return tripDays(t).filter((d) => d >= today()).map((date) => {
        const weekday = toUTC(date).getUTCDay();
        const taken = travelTaken(t, date, city);
        const shut = now.stops.find(({ s }) => (s.days && !s.days.includes(weekday)) || (s.months && !s.months.includes(Number(date.slice(5, 7)))));
        const why = several && !citiesOn(t, date).includes(city) ? `nicht in ${city.split(',')[0]}`
          : shut ? `${shut.s.name} geschlossen`
          : windows.some(([a, b], i) => taken[i] && hits(a, b)) ? 'An- oder Abreise' : '';
        const busy = t.activities.filter((a) => a.date === date && (!a.time || (toMinutes(a.time) >= now.start - 60 && toMinutes(a.time) < now.end))).length;
        return { date, why, shut: !!shut, busy };
      });
    }
    const dayShort = (d) => `${fmt(d, { weekday: 'short' }).replace('.', '')}\u00a0${fmt(d, { day: 'numeric', month: 'numeric' })}`;
    const closedText = (now, days) => {
      if (!days.some((d) => d.shut)) return '';
      const open = [1, 2, 3, 4, 5, 6, 0].filter((d) => now.stops.every(({ s }) => !s.days || s.days.includes(d)));
      return open.length < 7 ? `Geht nur am ${mustWeekdays({ days: open })}, das passt nicht zu deinen freien Tagen` : 'In deiner Reisezeit geschlossen';
    };
    function cityPicker(t) {
      const cities = mustCities(t);
      const city = mustCity(t);
      return cities.length > 1 ? html`<div class="row places" role="group" aria-label="Stadt für Touren und Must-sees">${cities.map((c, i) => html`<button class="btn" id="must-city-${i}" data-action="must-city" data-place="${c}" aria-pressed="${c === city}">${icon('map-pin')} ${c.split(',')[0]}</button>`)}</div>` : '';
    }
    function themesView(t) {
      const city = mustCity(t);
      const name = city.split(',')[0];
      const themes = themesOf(city);
      if (!themes.length) return html`<h2>Touren in ${name}</h2><p class="muted">Für ${name} gibt es noch keine fertig zusammengestellten Touren. Weiter unten schlägt dir die App Rundwege zu verschiedenen Themen vor.</p>`;
      const cards = themes.map((tour) => {
        const now = themeNow(t, city, tour);
        const days = now.stops.length ? themeDays(t, city, now) : [];
        const good = days.filter((d) => !d.why);
        /* Auch dann erledigt, wenn der Rest beim Übernehmen abgewählt war */
        const done = !now.free.length || (now.free.length < tour.stops.length && !now.stops.length);
        return { tour, now, days, good, done, rank: done ? 2 : now.stops.length && !good.length ? 1 : 0 };
      }).sort((a, b) => a.rank - b.rank);
      const span = (now) => (now.end - now.start >= 330 ? 'Ganzer Tag' : now.start >= 1020 ? 'Abend' : now.start >= 900 ? 'Nachmittag bis Abend' : 'Halber Tag');
      const fits = ({ now, days, good, done }) => {
        if (done) return 'Steht schon im Tagesplan';
        if (!now.stops.length) return 'Keine Station ausgewählt';
        const quiet = good.filter((d) => !d.busy);
        if (quiet.length) return `Passt am ${quiet.slice(0, 4).map((d) => dayShort(d.date)).join(', ')}${quiet.length > 4 ? ` und an ${quiet.length - 4} weiteren Tagen` : ''}`;
        if (good.length) return 'An den passenden Tagen hast du schon etwas geplant';
        if (!days.length) return 'Diese Reise ist schon vorbei';
        return days.every((d) => d.why.startsWith('nicht in')) ? `Noch ist nicht klar, wann du in ${name} bist`
          : closedText(now, days) || 'Passt nicht zu deinen Reisezeiten';
      };
      return html`<h2>${themes.length} Touren in ${name} zur Auswahl</h2>
        <p class="muted">Tippe eine Tour an, um den Ablauf zu sehen. Du entscheidest, welche an welchem Tag in den Tagesplan kommt.</p>
        <div class="themes">${cards.map((card) => {
          const { tour, now, good, done } = card;
          const key = `${t.id}|${city}|${tour.id}`;
          const byName = new Map(now.stops.map((x) => [x.s.name, x]));
          const gone = tour.stops.filter((s) => !now.free.includes(s));
          const links = now.stops.length ? stopRoutes(now.stops.map((x) => mustPlace(city, x.s))) : [];
          const pic = tour.stops.find((s) => s.pic)?.pic;
          return html`<details class="panel theme" data-tour="${key}"${openTours.has(key) ? new Safe(' open') : ''}>
            <summary id="theme-${tour.id}"><span class="stop-pic">${icon(tour.id === 'kochen' ? 'utensils' : 'landmark')}${pic ? html`<img src="${pic.src}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>
              <span class="theme-text"><b>${tour.title}</b>
                ${now.stops.length ? html`<span class="muted small num">${span(now)} · etwa ${lasting(now.end - now.start)}</span><span class="small theme-price">${priceSum(t, now.stops.map((x) => x.s))}</span>` : ''}
                <span class="small theme-fit${good.some((d) => !d.busy) && !done ? ' ok' : ''}">${fits(card)}</span></span>${icon('chevron-down')}</summary>
            <div class="tour">
              ${now.free.length ? stopList(t, now.free.map((s) => { const x = byName.get(s.name); return { s, key: themeKey(t, city, tour, s), time: x ? clockAt(x.at) : '', leg: x?.leg, href: mapsUrl(mustPlace(city, s)) }; })) : ''}
              ${gone.length ? html`<p class="muted small">Schon im Tagesplan: ${gone.map((s) => s.name).join(', ')}</p>` : ''}
              <div class="row">${!now.free.length ? '' : html`<button class="btn primary" id="theme-plan-${tour.id}" data-action="theme-plan" data-id="${tour.id}"${now.stops.length && phase(t) !== 'past' ? '' : new Safe(' disabled')}>${icon('calendar-plus')} Tag wählen</button>`}
                ${tour.search ? html`<a class="btn" href="https://www.viator.com/de-DE/searchResults/all?text=${encodeURIComponent(tour.search)}" target="_blank" rel="noopener noreferrer">${icon('star')} Anbieter ansehen</a>` : ''}
                ${tour.stops.length > 1 ? links.map((url, k) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon('route')} Route${links.length > 1 ? `, Teil ${k + 1}` : ''}</a>`) : ''}</div>
            </div></details>`;
        })}</div>
        <p class="muted small">Auswahl von Claude. ${PRICE_NOTE} Zeiten und Wege sind geschätzt, Öffnungszeiten bitte kurz vorher prüfen.</p>
        ${pictureCredits([...new Set(themes.flatMap((x) => x.stops.filter((s) => s.pic).map((s) => s.name)))].map((n) => themes.flatMap((x) => x.stops).find((s) => s.name === n)))}`;
    }
    function themeForm(t, id) {
      const city = mustCity(t);
      const tour = themesOf(city).find((x) => x.id === id);
      const now = tour && themeNow(t, city, tour);
      if (!now?.stops.length) return;
      const days = themeDays(t, city, now);
      const best = days.find((d) => !d.why && !d.busy) || days.find((d) => !d.why) || days.find((d) => !d.shut) || days[0];
      if (!best) return;
      openDialog({
        title: tour.title,
        submit: 'In den Tagesplan',
        body: html`<p>${now.stops.map((x) => x.s.name).join(', ')}</p>
          <div class="fields">
            ${select('Tag', 'date', days.map((d) => option(d.date, `${fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}${d.why ? ` (${d.why})` : d.busy ? ' (schon etwas geplant)' : ''}`, best.date)))}
            ${field('Beginn an der ersten Station', 'time', clockAt(now.start), { type: 'time', hint: 'Die Uhrzeiten der weiteren Stationen werden daraus geschätzt.' })}
          </div>`,
        onSubmit(f) {
          const day = days.find((d) => d.date === f.date);
          if (!day) return ['Bitte wähle einen Tag.', 'date'];
          if (day.shut) return [`An diesem Tag geht es nicht: ${day.why.startsWith('nicht in') ? 'Eine Station ist geschlossen' : day.why}.`, 'date'];
          if (!isTime(f.time)) return ['Bitte gib eine Startzeit ein.', 'time'];
          const { stops } = themeNow(t, city, tour, f.time);
          closeDialog();
          removeWithUndo(`„${tour.title}“ am ${fmt(f.date, { weekday: 'long', day: 'numeric', month: 'long' })} eingetragen`, () => {
            t.activities.push(...stops.map((x) => mustActivity(t, city, x.s, f.date, clockAt(x.at))));
          });
        }
      });
    }

    function mustView(t) {
      const city = mustCity(t);
      const name = city.split(',')[0];
      const plan = mustPlan(t, city);
      const busy = tourBusy === placeKey(city);
      const error = tourError[placeKey(city)] ? html`<p class="form-error" role="alert">Für ${name}: ${tourError[placeKey(city)].replace('Diese Adresse wurde nicht gefunden. Prüfe sie im Tab „Anreise & Notfall“.', 'Dieser Ort wurde nicht gefunden.')}</p>` : '';
      if (!plan) {
        return html`${error}<p class="muted">Sucht die bekanntesten Sehenswürdigkeiten in ${name} und verteilt sie auf deine freien Tage.</p>
          <button class="btn primary" id="must-load" data-action="must-load"${busy ? new Safe(' disabled') : ''}>${icon('sparkles')} ${busy ? 'Wird gesucht …' : `Must-sees für ${name} vorschlagen`}</button>
          <p class="muted small">Dafür wird der Ort einmal bei Open-Meteo und bei Wikipedia nachgeschlagen.</p>`;
      }
      const count = plan.days.reduce((n, d) => n + d.items.length, 0);
      const chosen = plan.days.reduce((n, d) => n + mustPicked(t, d).length, 0);
      const link = (s) => html`<a href="${mapsUrl(mustPlace(city, s))}" target="_blank" rel="noopener noreferrer">${s.name}</a>`;
      const add = (s) => html`<button class="icon-btn" data-action="must-add" data-name="${s.name}" aria-label="${s.name} in den Tagesplan">${icon('calendar-plus')}</button>`;
      return html`${error}
        ${count ? html`<p class="muted">${plural(count, 'Vorschlag', 'Vorschläge')} für deine Reise vom ${fmtRange(t.start, t.end)}, auf freie Tageszeiten verteilt. Flüge und Züge aus der Übersicht sind berücksichtigt. Was du schon geplant hast, bleibt unverändert.</p>
          <button class="btn primary" id="must-all" data-action="must-all"${chosen ? '' : new Safe(' disabled')}>${icon('calendar-plus')} ${chosen === count ? 'Alle' : `${chosen} von ${count}`} in den Tagesplan</button>
          ${plan.own ? html`<p class="muted small">Eintritte und Touren aller gewählten Stationen zusammen: <b>${priceSum(t, plan.days.flatMap((d) => mustPicked(t, d).map((x) => x.s))) || 'nichts ausgewählt'}</b>. ${PRICE_NOTE}</p>` : ''}
          <p class="muted small">Stationen, die du nicht willst, einfach abwählen. Zeiten und Wege sind geschätzt.</p>
          <div class="tours must-days">${plan.days.map((d) => {
            const picked = mustPicked(t, d);
            const hotel = hotelCards(t).filter((h) => h.address && isStayOn(stayOf(t, h), d.date)).at(-1);
            const links = stopRoutes([hotel?.address, ...picked.map((x) => mustPlace(city, x.s))]);
            const legs = new Map(picked.map((x, i) => [x.s, i && !x.s.far && !picked[i - 1].s.far ? legBetween(picked[i - 1].s, x.s) : null]));
            const last = picked.at(-1);
            return html`<article class="panel tour"><h3>${fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
              <p class="muted small num">${last ? `${plural(picked.length, 'Station', 'Stationen')} · ${picked[0].time} bis etwa ${clockAt(roundFive(toMinutes(last.time) + stayMinutes(last.s))) || 'Mitternacht'} Uhr` : 'Keine Station ausgewählt'}</p>
              ${sumLine(t, picked.map((x) => x.s))}
              ${stopList(t, d.items.map(({ s, time }) => ({ s, time, key: mustStopKey(t, d.date, s), leg: legs.get(s), href: mapsUrl(mustPlace(city, s)) })))}
              <div class="row"><button class="btn" id="must-day-${d.date}" data-action="must-day" data-date="${d.date}"${picked.length ? '' : new Safe(' disabled')}>${icon('calendar-plus')} Tag übernehmen</button>
                ${links.map((url, k) => html`<a class="btn" href="${url}" target="_blank" rel="noopener noreferrer">${icon('route')} Route${links.length > 1 ? `, Teil ${k + 1}` : ''}</a>`)}</div></article>`;
          })}</div>`
          : html`<p class="empty">${phase(t) === 'past' ? 'Diese Reise ist schon vorbei.' : plan.unclear ? `Noch ist nicht klar, an welchen Tagen du in ${name} bist. Trage in der Übersicht deine Unterkunft oder den Flug dorthin ein, dann werden die Vorschläge passend verteilt.` : plan.rest.length ? 'In deinem Zeitraum ist keine freie Tageszeit mehr übrig. Unten kannst du trotzdem etwas auswählen.' : plan.planned.length ? 'Alle Must-sees stehen schon in deinem Tagesplan.' : 'Hier wurden keine Sehenswürdigkeiten gefunden.'}</p>`}
        ${plan.rest.length && phase(t) !== 'past' ? html`<details class="must-more"><summary>Wenn noch Zeit ist (${plan.rest.length})</summary><ul class="must">${plan.rest.map((s) => html`<li><div>${link(s)}${priceLine(t, s)}${s.about ? html`<p class="muted small">${s.about}</p>` : ''}</div>${add(s)}</li>`)}</ul></details>` : ''}
        ${plan.planned.length ? html`<p class="muted small">Schon im Tagesplan: ${plan.planned.map((s) => s.name).join(', ')}</p>` : ''}
        ${plan.own ? html`<p class="muted small">Auswahl von Claude, Stand Dezember 2026. Öffnungszeiten und Preise können sich ändern, prüfe sie kurz vorher.${/bangkok/i.test(city) ? html` Für den Großen Palast hilft die <a href="https://www.royalgrandpalace.th/" target="_blank" rel="noopener noreferrer">offizielle Seite</a>.` : ''}</p>`
          : html`<p class="muted small">Ausgewählt danach, wie oft Wikipedia sie erwähnt. Öffnungszeiten sind nicht berücksichtigt. Quelle: Wikipedia (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.de" target="_blank" rel="noopener noreferrer">CC BY-SA</a>)</p>`}
        ${pictureCredits(plan.days.flatMap((d) => d.items.map((x) => x.s)))}`;
    }

    function mustAll(t) {
      const city = mustCity(t);
      const plan = mustPlan(t, city);
      const items = plan.days.flatMap((d) => mustPicked(t, d).map((x) => mustActivity(t, city, x.s, d.date, x.time)));
      if (!items.length) return;
      removeWithUndo(`${plural(items.length, 'Must-see', 'Must-sees')} im Tagesplan`, () => { t.activities.push(...items); });
    }
    function mustAdd(t, name) {
      const city = mustCity(t);
      const plan = mustPlan(t, city);
      const s = plan.sights.find((x) => x.name === name);
      if (!s) return;
      openDialog({
        title: s.name,
        submit: 'In den Tagesplan',
        body: html`${s.days ? html`<p>Geöffnet: ${mustWeekdays(s)}</p>` : ''}<div class="fields">
          ${field('Tag', 'date', phase(t) === 'now' ? today() : t.start, { type: 'date', half: true, min: t.start, max: t.end })}
          ${field('Uhrzeit', 'time', s.when === 'e' ? '19:00' : s.when === 's' ? '17:00' : '10:00', { type: 'time', half: true })}</div>`,
        onSubmit(f) {
          if (!isDate(f.date) || f.date < t.start || f.date > t.end) return [`Bitte wähle einen Tag zwischen ${fmtDate(t.start)} und ${fmtDate(t.end)}.`, 'date'];
          if (s.days && !s.days.includes(toUTC(f.date).getUTCDay())) return [`An diesem Wochentag ist geschlossen. Geöffnet: ${mustWeekdays(s)}.`, 'date'];
          if (s.months && !s.months.includes(Number(f.date.slice(5, 7)))) return ['In diesem Monat ist dort geschlossen.', 'date'];
          closeDialog();
          removeWithUndo(`${s.name} im Tagesplan`, () => { t.activities.push(mustActivity(t, city, s, f.date, isTime(f.time) ? f.time : '')); });
        }
      });
    }

    function tourForm(t, id) {
      const spot = currentSpot(t);
      const home = tourStore[spotKey(spot)];
      const tour = pickedTour(t, home, buildTours(home).find((x) => x.id === id));
      const stay = spot.stay?.start ? addDays(spot.stay.start.slice(0, 10), 1) : '';
      const first = phase(t) === 'now' ? today() : stay >= t.start && stay <= t.end ? stay : t.start;
      openDialog({
        title: tour.title,
        submit: 'In Tagesplan übernehmen',
        body: html`<p>${plural(tour.stops.length, 'Station', 'Stationen')}: ${tour.stops.map((s) => s.name).join(', ')}</p>
          <div class="fields choice">
            ${field('Tag', 'date', first, { type: 'date', half: true, min: t.start, max: t.end })}
            ${field('Start am Hotel', 'time', '10:00', { type: 'time', half: true, hint: 'Die Uhrzeiten der Stationen werden daraus geschätzt.' })}
          </div>`,
        onSubmit(f) {
          if (!isDate(f.date) || f.date < t.start || f.date > t.end) return [`Bitte wähle einen Tag zwischen ${fmtDate(t.start)} und ${fmtDate(t.end)}.`, 'date'];
          if (!isTime(f.time)) return ['Bitte gib eine Startzeit ein.', 'time'];
          const [h, m] = f.time.split(':').map(Number);
          closeDialog();
          removeWithUndo(`Tour am ${fmt(f.date, { weekday: 'long', day: 'numeric', month: 'long' })} eingetragen`, () => {
            for (const s of tour.stops) {
              /* Auf 5 Minuten runden, nach Mitternacht ohne Uhrzeit */
              const time = clockAt(roundFive(h * 60 + m + s.after));
              t.activities.push({ id: uid(), date: f.date, time, title: s.name, place: stopPlace(t, spot, s).slice(0, 300), note: withPrice(t, s), done: false, url: '', tip: '' });
            }
          });
        }
      });
    }

    function tipRow(t, x) {
      const planned = t.activities.filter((a) => a.tip === x.id).sort((a, b) => a.date.localeCompare(b.date));
      return html`
        <li class="${x.visited ? 'done' : ''}">
          <div class="list-body tip">
            <h3>${x.name}</h3>
            ${x.place || x.price ? html`<p>${x.price ? html`<b class="price">${x.price}</b>` : ''}${x.price && x.place ? ' · ' : ''}${x.place}</p>` : ''}
            ${x.note ? html`<p>${x.note}</p>` : ''}
            ${planned.length ? html`<p class="planned">${icon('calendar-days')}<span>Im Tagesplan: ${planned.map((a) => fmt(a.date, { weekday: 'short', day: 'numeric', month: 'short' })).join(', ')}</span></p>` : ''}
            <div class="tip-actions">
              <label class="visited">${checkbox('t-' + x.id, x.visited, 'tip-toggle', `${x.name} besucht`)}<span aria-hidden="true">Besucht</span></label>
              <button class="btn" id="tp-${x.id}" data-action="tip-plan" data-id="${x.id}" aria-label="${x.name} in Tagesplan übernehmen">${icon('calendar-plus')} In Tagesplan übernehmen</button>
              <a class="btn" href="${x.url || mapsUrl(tipSpot(t, x))}" target="_blank" rel="noopener noreferrer">${icon('map-pin')} ${!x.url || isGoogleLink(x.url) ? 'Google Maps' : 'Link öffnen'}</a>
            </div>
          </div>
          <button class="icon-btn" id="te-${x.id}" data-action="tip-edit" data-id="${x.id}" aria-label="${x.name} bearbeiten">${icon('pencil')}</button>
        </li>`;
    }

    function tipsPrompt(t) {
      const month = (d) => fmt(d, { month: 'long', year: 'numeric' });
      const when = month(t.start) === month(t.end) ? month(t.start) : `${month(t.start)} bis ${month(t.end)}`;
      const known = t.tips.slice(0, 60).map((x) => x.name);
      const spot = currentSpot(t);
      const example = { name: 'Name des Ortes', kategorie: 'Restaurant', ort: 'Stadtteil, Stadt', notiz: 'Warum es sich lohnt', preisniveau: '€€' };
      return `Ich plane eine Reise nach ${t.destination} (Reisezeit: ${when}). Empfiehl mir genau 10 Highlights: eine gute Mischung aus bekannten Orten und echten Geheimtipps, verteilt auf verschiedene Kategorien.${spot.address ? `\n\nAlle Orte sollen in der Umgebung meiner Unterkunft liegen: ${spot.address}. Am besten zu Fuß erreichbar, sonst höchstens etwa 20 Minuten mit Bus, Bahn oder Taxi. Schreibe in die Notiz auch, wie weit es ungefähr ist.` : ''}

Antworte ausschließlich mit einem gültigen JSON-Array ohne weiteren Text. Jeder Eintrag hat genau diese Felder:
- "name": Name des Ortes, so wie er in Google Maps zu finden ist
- "kategorie": genau einer dieser Werte: ${TIP_ORDER.map((c) => `"${TIP_CATS[c].label}"`).join(', ')}
- "ort": Stadtteil und Stadt
- "notiz": ein bis zwei kurze Sätze auf Deutsch, warum es sich lohnt, gern mit praktischem Tipp
- "preisniveau": "€", "€€" oder "€€€", bei kostenlosen Orten ""

Nenne nur Orte, bei denen du sicher bist, dass es sie gibt.${known.length ? `\nDiese Orte habe ich schon, bitte nicht noch einmal nennen: ${known.join('; ')}` : ''}

Beispiel für das Format:
${JSON.stringify([example], null, 2)}`;
    }

    /* Liest die Antwort einer KI: auch mit Text drumherum, in einem Codeblock,
       mit typografischen Anführungszeichen oder überzähligen Kommas. */
    function parseTips(raw) {
      const from = raw.search(/\[\s*[{"“„]/);
      const cut = from >= 0 && raw.lastIndexOf(']') > from ? raw.slice(from, raw.lastIndexOf(']') + 1) : raw;
      const repair = (s) => s.replace(/,(\s*[\]}])/g, '$1');
      let data;
      for (const s of [raw, cut, repair(cut), repair(cut.replace(/[“”„]/g, '"'))]) {
        try { data = JSON.parse(s); break; } catch { /* nächste Variante versuchen */ }
      }
      if (data && !Array.isArray(data)) data = Object.values(data).find(Array.isArray) || [data];
      if (!Array.isArray(data)) return null;
      return data.map((entry) => {
        const item = typeof entry === 'string' ? { name: entry } : obj(entry);
        const keys = Object.fromEntries(Object.entries(item).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), v]));
        const pick = (...names) => names.map((n) => text(keys[n], 2000)).find(Boolean) || '';
        const cat = pick('kategorie', 'category', 'typ', 'type');
        const price = pick('preisniveau', 'preis', 'pricelevel', 'price');
        const level = /^[1-4]$/.test(price) ? Number(price) : /\d/.test(price) ? 0 : (price.match(/[€$]+/) || [''])[0].length;
        return {
          name: pick('name', 'titel', 'title'),
          category: TIP_ORDER.find((c) => c === cat || TIP_CATS[c].label.toLowerCase() === cat.toLowerCase()) || Object.keys(TIP_CATS).find((c) => cat && TIP_CATS[c].match.test(cat)) || 'other',
          place: pick('ort', 'place', 'adresse', 'address', 'stadtteil', 'stadt', 'location'),
          note: pick('notiz', 'note', 'beschreibung', 'description', 'tipp'),
          price: level ? PRICES[Math.min(level, 3) - 1] : '',
          url: pick('mapslink', 'googlemapslink', 'googlemaps', 'mapsurl', 'maps', 'link', 'url')
        };
      }).filter((x) => x.name);
    }

    function importTips(t, raw) {
      const fail = (message) => {
        const box = $('#tips-error');
        box.textContent = message;
        box.hidden = false;
        $('#tips-json').focus();
      };
      if (!raw) return fail('Füge zuerst die Antwort von Claude ein.');
      const found = parseTips(raw);
      if (!found) return fail('Das ist kein lesbares JSON. Kopiere die Antwort vollständig, von der ersten [ bis zur letzten ] Klammer.');
      if (!found.length) return fail('Darin stehen keine Tipps. Jeder Eintrag braucht mindestens einen "name".');
      const names = new Set(t.tips.map((x) => x.name.toLowerCase()));
      const fresh = found.filter((x) => {
        const key = text(x.name).toLowerCase();
        return !names.has(key) && names.add(key);
      });
      if (!fresh.length) return fail('Alle diese Tipps stehen schon auf deiner Merkliste.');
      const skipped = found.length - fresh.length;
      jsonDraft[t.id] = '';
      removeWithUndo(`${plural(fresh.length, 'Tipp', 'Tipps')} eingetragen${skipped ? `, ${skipped} doppelt` : ''}`, () => {
        t.tips.push(...normalizeTrip({ ...t, tips: fresh }).tips);
      });
    }

    /* --- Uhr am Zielort ------------------------------------------------------ */
    function offsetMinutes(tz, date) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
        .formatToParts(date).map((x) => [x.type, Number(x.value)]));
      return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(date / 6e4) * 6e4) / 6e4);
    }

    let renderedDay = today();
    function tick() {
      const el = $('[data-clock]');
      if (el) {
        const now = new Date();
        const tz = el.dataset.clock;
        el.textContent = new Intl.DateTimeFormat('de-DE', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(now);
        const diff = offsetMinutes(tz, now) - offsetMinutes(deviceTz(), now);
        const abs = Math.abs(diff);
        const hours = plainNum(Math.round((abs / 60) * 100) / 100);
        const rel = diff === 0 ? 'gleiche Zeit wie bei dir' : `${hours} Std. ${diff > 0 ? 'später' : 'früher'} als bei dir`;
        $('[data-clock-info]').textContent = `${new Intl.DateTimeFormat('de-DE', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(now)}, ${rel}`;
      }
      /* Nach Mitternacht Countdown und „Heute“ auffrischen, aber keine Eingabe stören */
      const busy = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
      if (renderedDay !== today() && !busy && !$('#dialog').open) { renderedDay = today(); render(); }
    }

    /* --- Hinweis am unteren Rand --------------------------------------------- */
    let toastTimer;
    function toast(message, undo) {
      const el = $('#toast');
      el.innerHTML = html`<span>${message}</span>${undo ? html`<button type="button">Rückgängig</button>` : ''}`;
      el.hidden = false;
      if (undo) $('button', el).onclick = () => { el.hidden = true; undo(); };
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 8000 : 4500);
    }

    /* --- Dialoge ------------------------------------------------------------- */
    const dialog = $('#dialog');
    let onDialogSubmit = null;
    let onDialogDelete = null;
    let openerId = '';

    function openDialog({ title, body, submit, danger = false, onSubmit, onDelete, cancel = 'Abbrechen' }) {
      if (!dialog.open) openerId = document.activeElement?.id || '';
      onDialogSubmit = onSubmit || null;
      onDialogDelete = onDelete || null;
      dialog.innerHTML = html`
        <form data-submit="dialog" novalidate>
          <div class="dialog-head"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-btn" data-action="dialog-close" aria-label="Schließen">${icon('x')}</button></div>
          <div class="dialog-body">${body}</div>
          <div class="dialog-foot">
            <p class="form-error" role="alert" hidden></p>
            ${onDelete ? html`<button type="button" class="btn danger" data-action="dialog-delete">${icon('trash-2')} Löschen</button>` : ''}
            <button type="button" class="btn" data-action="dialog-close">${cancel}</button>
            ${submit ? html`<button class="btn ${danger ? 'danger solid' : 'primary'}">${submit}</button>` : ''}
          </div>
        </form>`;
      if (!dialog.open) dialog.showModal();
      dialog.scrollTop = 0;
      const first = $('.dialog-body input:not([type=radio]):not([type=checkbox]):not([type=hidden])', dialog);
      /* Auf Touch-Geräten nicht sofort die Tastatur aufklappen */
      if (first && window.matchMedia('(hover: hover)').matches) first.focus();
    }
    const closeDialog = () => { if (dialog.open) dialog.close(); };
    dialog.addEventListener('close', () => {
      dialog.innerHTML = '';
      onDialogSubmit = onDialogDelete = null;
      if (diaryDay) { diaryDay = ''; render(); }
      if (dialog.classList.contains('taxi')) {
        dialog.classList.remove('taxi');
        wakeLock?.release().catch(() => {});
        wakeLock = null;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      }
      if (openerId) document.getElementById(openerId)?.focus({ preventScroll: true });
    });

    /* Taxi-Karte: füllt den ganzen Bildschirm, immer schwarz auf weiß, Display bleibt an */
    let wakeLock = null;
    async function taxiCard(h) {
      const [main, second] = [h.localAddress, h.address].map((s) => s.trim()).filter(Boolean);
      if (!main) {
        toast('Trage zuerst die Hoteladresse ein.');
        return;
      }
      openerId = document.activeElement?.id || 'taxi-open';
      const size = (s, max) => new Safe(`style="font-size:clamp(1.75rem, ${max - (s.length > 35 ? 2.5 : 0) - (s.length > 80 ? 2 : 0)}vmin, 6rem)"`);
      const phone = dial(h.phone);
      /* Erst Vollbild, dann der Dialog: andersherum läge die Seite darüber. iPhones können kein echtes Vollbild. */
      if (document.documentElement.requestFullscreen) {
        await Promise.race([document.documentElement.requestFullscreen().catch(() => {}), new Promise((done) => setTimeout(done, 800))]);
      }
      if (dialog.open) return;
      dialog.classList.add('taxi');
      dialog.innerHTML = html`
        <button type="button" class="taxi-close" data-action="dialog-close" aria-label="Taxi-Karte schließen">${icon('x')}</button>
        <div class="taxi-body">
          <h2 id="dialog-title">Please take me to this address:</h2>
          ${h.name ? html`<p class="taxi-name">${h.name}</p>` : ''}
          <p class="taxi-main" ${size(main, 12)}>${main}</p>
          ${second ? html`<p class="taxi-second" ${size(second, 8)}>${second}</p>` : ''}
          ${h.phone.trim() ? html`<p class="taxi-phone">${phone ? html`<a href="tel:${phone}">${icon('phone')} ${h.phone}</a>` : h.phone}</p>` : ''}
        </div>`;
      dialog.showModal();
      dialog.scrollTop = 0;
      try {
        const lock = await navigator.wakeLock?.request('screen');
        if (dialog.classList.contains('taxi')) wakeLock = lock; else lock?.release();
      } catch { /* zum Beispiel im Energiesparmodus */ }
    }
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && dialog.classList.contains('taxi')) closeDialog();
    });

    /* Bei mehreren Hotels erst auswählen, das heutige steht oben */
    function taxiPick(t) {
      const hotels = sortedHotels(t).filter(hasTaxi);
      if (!hotels.length) { hotelForm(t); return; }
      if (hotels.length === 1) { taxiCard(hotels[0]); return; }
      const now = new Set(hotels.filter((h) => isStayOn(stayOf(t, h), today())));
      hotels.sort((a, b) => now.has(b) - now.has(a));
      openDialog({
        title: 'Wohin soll das Taxi?',
        body: html`<div class="pick">${hotels.map((h) => html`<button type="button" class="btn" data-action="taxi-show" data-id="${h.id}">${icon('car')}<span>${h.name || h.address || h.localAddress}${now.has(h) ? html`<span class="muted small">Heute</span>` : ''}</span></button>`)}</div>`
      });
    }

    /* Formularbausteine */
    const field = (label, name, value = '', { half, hint, ...attrs } = {}) => html`
      <label class="field${half ? ' half' : ''}"><span>${label}</span>
        <input name="${name}" value="${value}"${Object.entries({ type: 'text', autocomplete: 'off', maxlength: 200, ...attrs }).map(([k, v]) => html` ${k}="${v}"`)}>
        ${hint ? html`<small>${hint}</small>` : ''}</label>`;
    const area = (label, name, value = '', max = 1000) => html`<label class="field"><span>${label}</span><textarea name="${name}" maxlength="${max}">${value}</textarea></label>`;
    const option = (value, label, selected) => html`<option value="${value}"${value === selected ? new Safe(' selected') : ''}>${label}</option>`;
    const select = (label, name, options, { half } = {}) => html`<label class="field${half ? ' half' : ''}"><span>${label}</span><select name="${name}">${options}</select></label>`;
    const curOptions = (selected) => [...new Set([...CURRENCIES, selected])].map((c) => option(c, `${c} – ${curName(c)}`, selected));

    function tzOptions(selected) {
      let zones = [];
      try { zones = Intl.supportedValuesOf('timeZone'); } catch { /* älterer Browser */ }
      zones = [...new Set([...zones, ...PLACES.map((p) => p[1]), selected, deviceTz()])].sort();
      return zones.map((z) => option(z, z.replace(/_/g, ' '), selected));
    }

    function tripForm(t) {
      const isNew = !t;
      const v = t || { title: '', destination: '', start: '', end: '', timezone: deviceTz(), homeCurrency: 'EUR', currency: 'EUR', budget: 0, color: Object.keys(COLORS).find((c) => !state.trips.some((x) => x.color === c)) || Object.keys(COLORS)[state.trips.length % 6], notes: '' };
      openDialog({
        title: isNew ? 'Neue Reise' : 'Reise bearbeiten',
        submit: isNew ? 'Reise anlegen' : 'Speichern',
        body: html`<div class="fields" data-trip-form="${isNew ? 'new' : 'edit'}">
          ${field('Reiseziel', 'destination', v.destination, { placeholder: 'z. B. Lissabon, Portugal' })}
          ${field('Name der Reise (optional)', 'title', v.title, { placeholder: 'z. B. Sommerurlaub' })}
          ${field('Von', 'start', v.start, { type: 'date', half: true })}
          ${field('Bis', 'end', v.end, { type: 'date', half: true })}
          ${select('Zeitzone am Zielort', 'timezone', tzOptions(v.timezone))}
          ${select('Währung am Zielort', 'currency', curOptions(v.currency), { half: true })}
          ${select('Heimatwährung', 'homeCurrency', curOptions(v.homeCurrency), { half: true })}
          ${isNew ? field('Budget in Heimatwährung (optional)', 'budget', '', { inputmode: 'decimal', placeholder: 'z. B. 1500' }) : ''}
          <fieldset class="swatches"><legend>Farbe</legend><div>${Object.entries(COLORS).map(([k, name]) => html`<label class="c-${k}" title="${name}"><input type="radio" name="color" value="${k}" aria-label="${name}"${k === v.color ? new Safe(' checked') : ''}></label>`)}</div></fieldset>
          ${area('Notizen (optional)', 'notes', v.notes, 5000)}
          ${isNew ? html`<label class="tick"><input type="checkbox" name="template" checked><span>Mit Standard-Packliste starten</span></label>` : ''}
        </div>`,
        onSubmit(f) {
          if (!f.destination) return ['Bitte gib ein Reiseziel ein.', 'destination'];
          if (!isDate(f.start)) return ['Bitte wähle ein Startdatum.', 'start'];
          if (!isDate(f.end)) return ['Bitte wähle ein Enddatum.', 'end'];
          if (f.end < f.start) return ['Das Enddatum liegt vor dem Startdatum.', 'end'];
          if (diffDays(f.start, f.end) >= MAX_DAYS) return [`Eine Reise kann höchstens ${MAX_DAYS} Tage dauern.`, 'end'];
          const budget = f.budget ? parseNum(f.budget) : 0;
          if (isNaN(budget)) return ['Bitte gib das Budget als Zahl ein.', 'budget'];
          const base = { title: f.title, destination: f.destination, start: f.start, end: f.end, timezone: f.timezone, currency: f.currency, homeCurrency: f.homeCurrency, color: f.color, notes: f.notes };
          if (isNew) {
            const trip = normalizeTrip({ ...base, budget, packing: f.template ? PACKING_TEMPLATE.map(([name, items]) => ({ name, items: items.map((n) => ({ name: n })) })) : [] });
            state.trips.push(trip);
            closeDialog();
            save();
            location.hash = `#/reise/${trip.id}/uebersicht`;
            return;
          }
          const curChanged = t.currency !== f.currency || t.homeCurrency !== f.homeCurrency;
          Object.assign(t, base);
          if (curChanged) t.rate = 1;
          closeDialog();
          commit();
          if (curChanged && t.currency !== t.homeCurrency) toast('Währung geändert. Bitte trage im Tab „Budget“ den neuen Kurs ein.');
        }
      });
    }

    function bookingForm(t, b, type = 'flight') {
      const v = b || { type, title: '', from: '', to: '', start: '', end: '', code: '', address: '', note: '' };
      openDialog({
        title: b ? 'Buchung bearbeiten' : 'Neue Buchung',
        submit: 'Speichern',
        body: html`<div class="fields" data-booking-form>
          ${select('Art', 'type', Object.entries(BOOKING_TYPES).map(([k, x]) => option(k, x.label, v.type)))}
          ${field('Bezeichnung', 'title', v.title)}
          ${field('Von', 'from', v.from, { half: true })}
          ${field('Nach', 'to', v.to, { half: true })}
          ${field('Beginn', 'start', v.start, { type: 'datetime-local' })}
          ${field('Ende', 'end', v.end, { type: 'datetime-local' })}
          ${field('Buchungscode', 'code', v.code, { maxlength: 60, autocapitalize: 'characters', spellcheck: 'false' })}
          ${field('Adresse', 'address', v.address, { maxlength: 300, hint: 'Daraus wird der Google-Maps-Link erstellt.' })}
          ${area('Notiz', 'note', v.note)}
        </div>`,
        onSubmit(f) {
          if (!f.title) return ['Bitte gib eine Bezeichnung ein.', 'title'];
          /* Flüge über die Datumsgrenze können (in Ortszeit) vor dem Abflug landen */
          if (f.type !== 'flight' && f.start && f.end && f.end < f.start) return ['Das Ende liegt vor dem Beginn.', 'end'];
          if (!BOOKING_TYPES[f.type].route) f.from = f.to = '';
          if (b) {
            /* Taxi-Karte mitziehen, solange dort nichts Eigenes eingetragen wurde */
            const card = t.hotels.find((h) => stayOf(t, h) === b);
            if (card) {
              card.booking = b.id;
              if (card.name === b.title) card.name = f.title;
              if (card.address === b.address && f.address) {
                if (card.address !== f.address) card.localAddress = '';
                card.address = f.address;
              }
            }
            Object.assign(b, f);
          } else t.bookings.push({ id: uid(), ...f });
          closeDialog();
          commit();
        },
        onDelete: b && (() => removeWithUndo('Buchung gelöscht', () => { t.bookings = t.bookings.filter((x) => x !== b); }))
      });
      syncBookingForm();
    }

    function syncBookingForm() {
      const form = $('form', dialog);
      const type = BOOKING_TYPES[form.elements.type.value];
      const label = (name, txt) => { form.elements[name].closest('.field').firstElementChild.textContent = txt; };
      form.elements.from.closest('.field').hidden = form.elements.to.closest('.field').hidden = !type.route;
      label('start', type.start);
      label('end', type.end);
      label('address', type.address);
      form.elements.title.placeholder = type.hint;
    }

    /* preset: Vorgaben aus der Merkliste (title, place, note, url, tip) */
    function activityForm(t, a, date, preset) {
      const v = a || { date, time: '', title: '', place: '', note: '', ...preset };
      openDialog({
        title: a ? 'Aktivität bearbeiten' : preset ? 'In Tagesplan übernehmen' : 'Neue Aktivität',
        submit: preset ? 'Übernehmen' : 'Speichern',
        body: html`<div class="fields">
          ${field('Was hast du vor?', 'title', v.title, { placeholder: 'z. B. Altstadt erkunden' })}
          ${field('Tag', 'date', v.date, { type: 'date', half: true, min: t.start, max: t.end })}
          ${field('Uhrzeit (optional)', 'time', v.time, { type: 'time', half: true })}
          ${field('Ort (optional)', 'place', v.place, { maxlength: 300, hint: 'Wird als Google-Maps-Link angezeigt.' })}
          ${area('Notiz (optional)', 'note', v.note)}
        </div>`,
        onSubmit(f) {
          if (!f.title) return ['Bitte gib der Aktivität einen Namen.', 'title'];
          if (!isDate(f.date) || f.date < t.start || f.date > t.end) return [`Bitte wähle einen Tag zwischen ${fmtDate(t.start)} und ${fmtDate(t.end)}.`, 'date'];
          /* Der gespeicherte Maps-Link gilt nur, solange der Ort derselbe bleibt */
          const url = f.place === v.place ? v.url || '' : '';
          if (a) Object.assign(a, f, { url }); else t.activities.push({ id: uid(), ...f, done: false, url, tip: v.tip || '' });
          closeDialog();
          if (commit() && preset) toast(`Im Tagesplan am ${fmt(f.date, { weekday: 'long', day: 'numeric', month: 'long' })}`);
        },
        onDelete: a && (() => removeWithUndo('Aktivität gelöscht', () => { t.activities = t.activities.filter((x) => x !== a); }))
      });
    }

    function categoryForm(t, c) {
      openDialog({
        title: c ? 'Kategorie bearbeiten' : 'Neue Kategorie',
        submit: 'Speichern',
        body: html`<div class="fields">${field('Name', 'name', c ? c.name : '', { placeholder: 'z. B. Strand' })}</div>`,
        onSubmit(f) {
          if (!f.name) return ['Bitte gib einen Namen ein.', 'name'];
          if (c) c.name = f.name; else t.packing.push({ id: uid(), name: f.name, items: [] });
          closeDialog();
          commit();
        },
        onDelete: c && (() => removeWithUndo('Kategorie gelöscht', () => { t.packing = t.packing.filter((x) => x !== c); }))
      });
    }

    function expenseForm(t, e) {
      const foreign = t.currency !== t.homeCurrency;
      const latest = t.expenses.at(-1);
      const v = e || { paidBy: latest ? latest.paidBy : '', split: [], title: '', amount: '', local: foreign && phase(t) === 'now', category: 'Essen & Trinken', date: today() };
      openDialog({
        title: e ? 'Ausgabe bearbeiten' : 'Neue Ausgabe',
        submit: 'Speichern',
        body: html`<div class="fields">
          ${field('Wofür?', 'title', v.title, { placeholder: 'z. B. Abendessen' })}
          ${field(foreign ? 'Betrag' : `Betrag in ${t.homeCurrency}`, 'amount', v.amount === '' ? '' : plainNum(v.amount), { inputmode: 'decimal', placeholder: '0,00', half: true })}
          ${foreign ? select('Währung', 'cur', [option('home', t.homeCurrency, v.local ? 'local' : 'home'), option('local', t.currency, v.local ? 'local' : 'home')], { half: true }) : ''}
          ${select('Kategorie', 'category', EXPENSE_CATS.map((c) => option(c, c, v.category)), { half: true })}
          ${field('Datum', 'date', v.date, { type: 'date', half: true })}
          ${sharing(t) ? html`
            ${select('Bezahlt von', 'paidBy', [option('', 'Keine Angabe', v.paidBy), ...t.people.map((x) => option(x.id, x.name, v.paidBy))])}
            <fieldset class="split-for"><legend>Aufteilen auf</legend>${t.people.map((x) => html`<label class="tick"><input type="checkbox" name="for-${x.id}"${!v.split.length || v.split.includes(x.id) ? new Safe(' checked') : ''}><span>${x.name}</span></label>`)}</fieldset>` : ''}
        </div>`,
        onSubmit(f) {
          if (!f.title) return ['Bitte gib an, wofür du bezahlt hast.', 'title'];
          const amount = parseNum(f.amount);
          if (!(amount > 0)) return ['Bitte gib einen Betrag größer als 0 ein.', 'amount'];
          if (!isDate(f.date)) return ['Bitte wähle ein Datum.', 'date'];
          const data = { title: f.title, amount, local: foreign ? f.cur === 'local' : (e ? e.local : false), category: f.category, date: f.date };
          if (sharing(t)) {
            const split = t.people.filter((x) => f['for-' + x.id]).map((x) => x.id);
            if (!split.length) return ['Bitte wähle mindestens eine Person zum Aufteilen.', 'for-' + t.people[0].id];
            Object.assign(data, { paidBy: f.paidBy, split: split.length === t.people.length ? [] : split });
          } else if (!e) Object.assign(data, { paidBy: '', split: [] });
          if (e) Object.assign(e, data); else t.expenses.push({ id: uid(), ...data });
          closeDialog();
          commit();
        },
        onDelete: e && (() => removeWithUndo('Ausgabe gelöscht', () => { t.expenses = t.expenses.filter((x) => x !== e); }))
      });
    }

    function personForm(t, x) {
      openDialog({
        title: 'Person bearbeiten',
        submit: 'Speichern',
        body: html`<div class="fields">${field('Name', 'name', x.name, { maxlength: 60 })}</div>`,
        onSubmit(f) {
          if (!f.name) return ['Bitte gib einen Namen ein.', 'name'];
          x.name = f.name;
          closeDialog();
          commit();
        },
        onDelete() {
          /* Wer namentlich in Einträgen steht, darf nicht verschwinden */
          const used = t.expenses.some((e) => e.paidBy === x.id || e.split.includes(x.id)) || t.payments.some((p) => p.from === x.id || p.to === x.id);
          if (used) { toast(`${x.name} steht noch in Ausgaben oder Zahlungen. Ändere zuerst diese Einträge.`); return; }
          removeWithUndo(`${x.name} entfernt${sharedByAll(t) ? '. Ausgaben für alle wurden neu aufgeteilt.' : ''}`, () => { t.people = t.people.filter((y) => y !== x); });
        }
      });
    }

    function payerForm(t) {
      const count = openExpenses(t).length;
      openDialog({
        title: 'Zahler nachtragen',
        submit: 'Eintragen',
        body: html`<p>Gilt für ${count === 1 ? 'die 1 Ausgabe' : `alle ${count} Ausgaben`} ohne Zahler. Einzelne kannst du danach mit dem Stift ändern.</p>
          <div class="fields choice">${select('Bezahlt von', 'paidBy', t.people.map((x) => option(x.id, x.name, '')))}</div>`,
        onSubmit(f) {
          closeDialog();
          removeWithUndo('Zahler eingetragen', () => openExpenses(t).forEach((e) => { e.paidBy = f.paidBy; }));
        }
      });
    }

    function weatherPlaceForm(t) {
      openDialog({
        title: 'Ort für das Wetter',
        submit: 'Speichern',
        body: html`<div class="fields">${field('Stadt', 'place', t.weatherPlace || t.destination, { hint: 'Bei Verwechslung das Land ergänzen, z. B. „Valencia, Spanien“. Mehrere Städte mit & trennen. Leer lassen, um das Reiseziel zu nehmen.' })}</div>`,
        onSubmit(f) {
          t.weatherPlace = f.place === t.destination ? '' : f.place;
          closeDialog();
          commit();
        }
      });
    }

    function budgetForm(t) {
      openDialog({
        title: 'Budget & Währung',
        submit: 'Speichern',
        body: html`<div class="fields">
          ${field('Budget in Heimatwährung', 'budget', t.budget ? plainNum(t.budget) : '', { inputmode: 'decimal', placeholder: 'z. B. 1500' })}
          ${select('Heimatwährung', 'homeCurrency', curOptions(t.homeCurrency), { half: true })}
          ${select('Währung am Zielort', 'currency', curOptions(t.currency), { half: true })}
          ${field('Kurs: So viel Zielwährung bekommst du für 1 Einheit Heimatwährung', 'rate', plainNum(t.rate), { inputmode: 'decimal' })}
        </div>`,
        onSubmit(f) {
          const budget = f.budget ? parseNum(f.budget) : 0;
          if (isNaN(budget)) return ['Bitte gib das Budget als Zahl ein.', 'budget'];
          const rate = f.currency === f.homeCurrency ? 1 : parseNum(f.rate, true);
          if (!(rate > 0)) return ['Bitte gib einen Kurs größer als 0 ein.', 'rate'];
          Object.assign(t, { budget, homeCurrency: f.homeCurrency, currency: f.currency, rate });
          closeDialog();
          commit();
        }
      });
    }

    function hotelForm(t, h) {
      const v = h || { name: '', address: '', localAddress: '', phone: '' };
      const max = BOUND.hotel;
      openDialog({
        title: h ? 'Hotel bearbeiten' : 'Neues Hotel',
        submit: 'Speichern',
        body: html`<div class="fields">
          ${field('Name der Unterkunft', 'name', v.name, { maxlength: max.name })}
          ${area('Adresse', 'address', v.address, max.address)}
          ${area('Adresse in Landessprache', 'localAddress', v.localAddress, max.localAddress)}
          <p class="muted small field">Am besten von der Hotel-Website oder aus der Buchungsbestätigung kopieren, z. B. 東京都台東区浅草.</p>
          ${field('Telefonnummer', 'phone', v.phone, { type: 'tel', maxlength: max.phone, placeholder: 'mit Ländervorwahl, z. B. +66 …' })}
        </div>`,
        onSubmit(f) {
          if (!f.name && !f.address && !f.localAddress) return ['Bitte gib einen Namen oder eine Adresse ein.', 'name'];
          if (h && !h.fromBooking) Object.assign(h, f); else t.hotels.push({ id: uid(), ...f, booking: h ? h.booking : '' });
          closeDialog();
          commit();
        },
        onDelete: h && !h.fromBooking && (() => removeWithUndo(stayOf(t, h) ? 'Angaben gelöscht, die Buchung in der Übersicht bleibt' : 'Hotel gelöscht', () => { t.hotels = t.hotels.filter((x) => x !== h); }))
      });
    }

    function docForm(t, d) {
      openDialog({
        title: d ? 'Link bearbeiten' : 'Neuer Link',
        submit: 'Speichern',
        body: html`<div class="fields">
          ${field('Bezeichnung', 'title', d ? d.title : '', { placeholder: 'z. B. Bordkarte Hinflug' })}
          ${field('Link', 'url', d ? d.url : '', { type: 'url', maxlength: 2000, placeholder: 'https://drive.google.com/…', hint: 'In Google Drive: Datei teilen, dann „Link kopieren“.' })}
        </div>`,
        onSubmit(f) {
          if (!f.title) return ['Bitte gib eine Bezeichnung ein.', 'title'];
          const url = webUrl(f.url);
          if (!url) return ['Bitte füge einen gültigen Link ein, der mit https:// beginnt.', 'url'];
          if (d) Object.assign(d, { title: f.title, url }); else t.docs.push({ id: uid(), title: f.title, url });
          closeDialog();
          commit();
        },
        onDelete: d && (() => removeWithUndo('Link gelöscht', () => { t.docs = t.docs.filter((x) => x !== d); }))
      });
    }

    function tipForm(t, x) {
      const v = x || { name: '', category: 'sight', place: searchPlaces(t.destination).length > 1 ? currentPlace(t) : '', note: '', price: '', url: '' };
      openDialog({
        title: x ? 'Eintrag bearbeiten' : 'Neuer Eintrag',
        submit: 'Speichern',
        body: html`<div class="fields">
          ${field('Name', 'name', v.name, { placeholder: 'z. B. Ramen-Bar am Bahnhof' })}
          ${select('Kategorie', 'category', TIP_ORDER.map((c) => option(c, TIP_CATS[c].label, v.category)), { half: true })}
          ${select('Preisniveau', 'price', [option('', 'Keine Angabe', v.price), ...PRICES.map((p) => option(p, p, v.price))], { half: true })}
          ${area('Notiz (optional)', 'note', v.note)}
          ${field('Ort (optional)', 'place', v.place, { maxlength: 300, placeholder: 'z. B. Stadtteil, Stadt' })}
          ${field('Maps-Link (optional)', 'url', v.url, { type: 'url', maxlength: 2000, placeholder: 'https://maps.app.goo.gl/…', hint: 'Ohne Link sucht die App in Google Maps nach Name und Ort.' })}
        </div>`,
        onSubmit(f) {
          if (!f.name) return ['Bitte gib einen Namen ein.', 'name'];
          const url = webUrl(f.url);
          if (f.url && !url) return ['Bitte füge einen gültigen Link ein, der mit https:// beginnt.', 'url'];
          if (x) Object.assign(x, f, { url }); else t.tips.push({ id: uid(), ...f, url, visited: false });
          closeDialog();
          commit();
        },
        onDelete: x && (() => removeWithUndo('Eintrag gelöscht', () => { t.tips = t.tips.filter((y) => y !== x); }))
      });
    }

    function deleteTrip(t) {
      openDialog({
        title: 'Reise löschen?',
        submit: 'Reise löschen',
        danger: true,
        body: html`<p>„${tripName(t)}“ wird mit Tagesplan, Tagebuch, Merkliste, Packliste, Buchungen und Ausgaben von diesem Gerät gelöscht.</p>`,
        onSubmit() {
          closeDialog();
          removeWithUndo('Reise gelöscht', () => { state.trips = state.trips.filter((x) => x.id !== t.id); });
          if (location.hash.includes(t.id)) location.hash = '#/';
        }
      });
    }

    const phraseLanguage = (t) => t.language || (LANGUAGE_BY_ZONE.find(([re]) => re.test(t.timezone)) || [])[1] || 'en';
    const phraseList = (lang) => LANGUAGES[lang][2].map((x, i) => ({ de: PHRASES_DE[i], text: Array.isArray(x) ? x[0] : x, sound: Array.isArray(x) ? x[1] : '' }));

    function phrasesView(lang) {
      const code = LANGUAGES[lang][1];
      const speak = 'speechSynthesis' in window;
      return html`${phraseList(lang).map((x, i) => html`<li>
        <div><p class="muted small">${x.de}</p><p class="phrase" lang="${code}" dir="auto">${x.text}</p>${x.sound ? html`<p class="small">${x.sound}</p>` : ''}</div>
        ${speak ? html`<button type="button" class="icon-btn" data-action="speak" data-index="${i}" aria-label="„${x.de}“ vorlesen">${icon('volume-2')}</button>` : ''}</li>`)}`;
    }
    function phrasesDialog(t) {
      const lang = phraseLanguage(t);
      openDialog({
        title: 'Sprachhilfe',
        cancel: 'Schließen',
        body: html`<div class="fields">${select('Sprache', 'language', Object.entries(LANGUAGES).sort((a, b) => a[1][0].localeCompare(b[1][0], 'de')).map(([k, x]) => option(k, x[0], lang)))}</div>
          <ul class="phrases" id="phrases">${phrasesView(lang)}</ul>
          <p class="muted small">Die Sätze sind auch ohne Internet da. Das Vorlesen hängt von den Stimmen auf deinem Gerät ab. Von Claude übersetzt und nicht von Muttersprachlern geprüft, nutze bei wichtigen Dingen zusätzlich einen Übersetzer.</p>`
      });
    }
    function speak(t, index) {
      const lang = phraseLanguage(t);
      const say = new SpeechSynthesisUtterance(phraseList(lang)[index].text.split(' / ')[0]);
      const code = LANGUAGES[lang][1];
      const voices = speechSynthesis.getVoices();
      const voice = voices.find((v) => v.lang.replace('_', '-') === code) || voices.find((v) => v.lang.slice(0, 2) === code.slice(0, 2));
      if (voices.length && !voice) { toast(`Auf diesem Gerät fehlt eine Stimme für ${LANGUAGES[lang][0]}. Zeig stattdessen den Text.`); return; }
      say.lang = code;
      if (voice) say.voice = voice;
      say.rate = 0.85;
      speechSynthesis.cancel();
      speechSynthesis.speak(say);
    }

    /* --- Reisetagebuch ------------------------------------------------------------
       Text gehört zur Reise (localStorage). Fotos liegen verkleinert in einer eigenen
       Datenbank (IndexedDB) und können den Reisedaten deshalb keinen Platz wegnehmen. */
    const MAX_PHOTOS = 12;
    const photoUrls = new Map();
    let photoDb = null;
    const asPromise = (req) => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });
    function photoStore(mode = 'readonly') {
      photoDb ||= new Promise((ok, no) => {
        const req = indexedDB.open('reiseplaner-fotos', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('fotos', { keyPath: 'id' }).createIndex('trip', 'trip');
        req.onsuccess = () => { req.result.onclose = () => { photoDb = null; }; ok(req.result); };
        req.onerror = () => no(req.error);
      });
      photoDb.catch(() => { photoDb = null; });
      return photoDb.then((db) => db.transaction('fotos', mode).objectStore('fotos'));
    }
    const photosOf = async (tripId) => (await asPromise((await photoStore()).index('trip').getAll(tripId))).sort((a, b) => a.at - b.at);
    const photoUrl = (x) => {
      if (!photoUrls.has(x.id)) photoUrls.set(x.id, URL.createObjectURL(x.blob));
      return photoUrls.get(x.id);
    };

    /* Verkleinern auf höchstens 1600 Pixel. Dabei verschwinden auch die GPS-Daten aus dem Bild. */
    async function shrink(file) {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
        if (!blob) throw new Error('bild');
        return blob;
      } finally { URL.revokeObjectURL(url); }
    }

    async function addPhotos(tripId, date, files) {
      let unreadable = 0;
      try {
        let room = MAX_PHOTOS - (await photosOf(tripId)).filter((x) => x.date === date).length;
        if (files.length > room) toast(`Pro Tag sind höchstens ${MAX_PHOTOS} Fotos möglich.`);
        for (const file of files) {
          if (room <= 0) break;
          let blob;
          try { blob = await shrink(file); } catch { unreadable++; continue; }
          await asPromise((await photoStore('readwrite')).add({ id: uid(), trip: tripId, date, at: Date.now(), blob }));
          room--;
        }
        if (unreadable) toast(unreadable === 1 ? 'Ein Foto konnte nicht gelesen werden.' : `${unreadable} Fotos konnten nicht gelesen werden.`);
      } catch {
        toast('Das Foto konnte nicht gespeichert werden, wahrscheinlich fehlt Speicherplatz. Deine Reisedaten sind davon nicht betroffen.');
      }
      paintPhotos();
    }

    /* Füllt alle Foto-Flächen der Seite und des Dialogs */
    async function paintPhotos() {
      const { trip } = route();
      const boxes = document.querySelectorAll('[data-photos]');
      if (!trip || !boxes.length) return;
      let photos;
      try { photos = await photosOf(trip.id); } catch { return; }
      if (route().trip?.id !== trip.id) return;
      document.querySelectorAll('[data-photos]').forEach((box) => {
        const mine = photos.filter((x) => x.date === box.dataset.photos);
        box.innerHTML = html`${mine.map((x, i) => html`<button type="button" data-action="photo-open" data-id="${x.id}" data-date="${x.date}" aria-label="Foto ${i + 1} öffnen"><img src="${photoUrl(x)}" alt=""></button>`)}`;
        box.hidden = !mine.length;
        const entry = box.closest('.diary-entry');
        if (entry) entry.hidden = !mine.length && !entry.querySelector('.diary-text');
      });
    }

    const diaryText = (t, d) => (t.diary.find((x) => x.date === d) || { text: '' }).text;
    function setDiary(t, d, value) {
      const entry = t.diary.find((x) => x.date === d);
      if (entry) entry.text = value; else t.diary.push({ date: d, text: value });
      if (!value.trim()) t.diary = t.diary.filter((x) => x.date !== d);
      save();
    }
    const diaryPreview = (t, d) => html`<div class="diary-entry"${diaryText(t, d) ? '' : new Safe(' hidden')}>
      ${diaryText(t, d) ? html`<p class="diary-text">${diaryText(t, d)}</p>` : ''}<div class="photos" data-photos="${d}" hidden></div></div>`;

    let diaryDay = '';
    function diaryDialog(t, d) {
      openDialog({
        title: `Tagebuch: ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}`,
        cancel: 'Fertig',
        body: html`<label class="field"><span>Notizen</span><textarea id="diary-text" maxlength="5000" placeholder="Was war heute schön?">${diaryText(t, d)}</textarea><small>Wird beim Tippen gespeichert.</small></label>
          <div class="photos" data-photos="${d}" hidden></div>
          <label class="btn photo-add">${icon('camera')} Fotos hinzufügen<input type="file" id="photo-input" accept="image/*" multiple></label>
          <p class="muted small">Fotos bleiben nur auf diesem Gerät. Beim Teilen werden sie nicht mitgeschickt. In die Sicherung kommen sie nur, wenn du dort den Haken setzt. Behalte die Originale in deiner Galerie.</p>`
      });
      diaryDay = d;
      paintPhotos();
    }
    async function photoDialog(t, id, d) {
      const photo = (await photosOf(t.id)).find((x) => x.id === id);
      if (!photo) return;
      const name = `${slug(tripName(t))}-${photo.date}.jpg`;
      const reopen = !!diaryDay;
      openDialog({
        title: fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }),
        cancel: 'Schließen',
        body: html`<img class="photo-big" src="${photoUrl(photo)}" alt="Foto vom ${fmtDate(d)}"><a class="btn" href="${photoUrl(photo)}" download="${name}" data-plain>${icon('download')} Foto speichern</a>`,
        async onDelete() {
          try {
            await asPromise((await photoStore('readwrite')).delete(id));
            paintPhotos();
            toast('Foto gelöscht', async () => { try { await asPromise((await photoStore('readwrite')).add(photo)); } catch { /* bleibt gelöscht */ } paintPhotos(); });
          } catch { toast('Das Foto konnte nicht gelöscht werden.'); }
        }
      });
      if (reopen) diaryDay = d;
    }

    /* Fotos gelöschter Reisen erst nach 30 Tagen entfernen. Nie, wenn die Reisedaten nicht lesbar waren. */
    async function cleanPhotos() {
      if (storageProblem || readOnly || !window.indexedDB) return;
      try {
        const keys = await asPromise((await photoStore()).index('trip').getAll());
        const known = new Set(state.trips.map((t) => t.id));
        const gone = obj(JSON.parse(localStorage.getItem(PHOTO_KEY)));
        const next = {};
        for (const id of new Set(keys.map((x) => x.trip))) if (!known.has(id)) next[id] = number(gone[id]) || Date.now();
        for (const x of keys) {
          if (next[x.trip] && Date.now() - next[x.trip] > 30 * 864e5) await asPromise((await photoStore('readwrite')).delete(x.id));
        }
        localStorage.setItem(PHOTO_KEY, JSON.stringify(next));
      } catch { /* beim nächsten Start erneut */ }
    }

    /* --- Reise als PDF (über den Druckdialog des Geräts) ------------------------- */
    function pdfDialog(t) {
      openDialog({
        title: 'Reise als PDF',
        cancel: 'Schließen',
        submit: 'PDF erstellen',
        body: html`<p>Übersicht, Buchungen, Tagesplan, Hotels und Notfall-Nummern sind immer dabei. Was soll noch hinein?</p>
          <div class="choice">
            ${[['codes', 'Buchungscodes und Policennummer', 'Nur für dich selbst, nicht zum Verschicken.'], ['tips', 'Merkliste', ''], ['packing', 'Packliste', ''], ['expenses', 'Ausgaben und Abrechnung', ''], ['diary', 'Tagebuch mit Fotos', '']]
              .map(([k, label, info]) => html`<label class="tick"><input type="checkbox" name="${k}"${k === 'tips' ? new Safe(' checked') : ''}><span>${label}${info ? html`<br><span class="muted small">${info}</span>` : ''}</span></label>`)}
          </div>
          <p class="muted small">Es öffnet sich das Druckfenster deines Geräts. Wähle dort „Als PDF speichern“, auf dem iPhone im Teilen-Menü „In Dateien sichern“. Öffnet sich nichts, starte die App im Browser statt vom Startbildschirm.</p>`,
        onSubmit(f) { closeDialog(); printTrip(t, f); }
      });
    }

    async function printTrip(t, want) {
      let photos = [];
      if (want.diary) { try { photos = await photosOf(t.id); } catch { /* dann ohne Fotos */ } }
      const row = (label, value) => (value ? html`<tr><th>${label}</th><td>${value}</td></tr>` : '');
      const byStart = [...t.bookings].sort((a, b) => (a.start || '9').localeCompare(b.start || '9'));
      const plan = (d) => [...bookingEvents(t, d).map((x) => ({ time: x.time, title: x.b.title, info: [x.label, x.way] })),
        ...t.activities.filter((a) => a.date === d).map((a) => ({ time: a.time, title: a.title, info: [a.place, a.note] }))].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
      const outside = t.activities.filter((a) => a.date < t.start || a.date > t.end);
      const shared = sharing(t) ? settle(t) : null;
      const e = t.emergency;
      const tr = t.transfer;
      let box = $('#print');
      if (!box) { box = document.createElement('div'); box.id = 'print'; document.body.append(box); }
      box.innerHTML = html`
        <header><h1>${tripName(t)}</h1><p>${t.title ? `${t.destination} · ` : ''}${fmtRange(t.start, t.end)}</p>${t.notes ? html`<p class="pre">${t.notes}</p>` : ''}</header>
        ${byStart.length ? html`<section><h2>Buchungen</h2>${byStart.map((b) => {
          const type = BOOKING_TYPES[b.type];
          return html`<div class="p-block"><h3>${b.title} <small>${type.label}</small></h3><table>
            ${row('Strecke', [b.from, b.to].filter(Boolean).join(' – '))}${row(type.start.replace(' (Ortszeit)', ''), b.start && fmtDateTime(b.start))}${row(type.end.replace(' (Ortszeit)', ''), b.end && fmtDateTime(b.end))}
            ${row(type.address, b.address)}${want.codes ? row('Buchungscode', b.code) : ''}${row('Notiz', b.note)}</table></div>`;
        })}</section>` : ''}
        <section><h2>Tagesplan</h2>${tripDays(t).map((d) => {
          const items = plan(d);
          const text = want.diary ? diaryText(t, d) : '';
          const mine = photos.filter((x) => x.date === d);
          return html`<div class="p-day"><h3>${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
            ${items.length ? html`<table>${items.map((x) => html`<tr><th>${x.time}</th><td><b>${x.title}</b>${x.info.filter(Boolean).map((i) => html`<br>${i}`)}</td></tr>`)}</table>` : html`<p class="p-muted">Noch nichts geplant</p>`}
            ${text ? html`<p class="pre p-diary">${text}</p>` : ''}
            ${mine.length ? html`<div class="p-photos">${mine.map((x) => html`<img src="${photoUrl(x)}" alt="">`)}</div>` : ''}</div>`;
        })}${outside.length ? html`<div class="p-day"><h3>Außerhalb des Zeitraums</h3><table>${outside.map((a) => html`<tr><th>${fmtDate(a.date)}</th><td><b>${a.title}</b>${a.place ? html`<br>${a.place}` : ''}</td></tr>`)}</table></div>` : ''}</section>
        ${hotelCards(t).length ? html`<section><h2>Hotels</h2>${sortedHotels(t).map((h) => html`<div class="p-block"><h3>${h.name || 'Hotel'}</h3><table>${row('Adresse', h.address)}${row('Landessprache', h.localAddress)}${row('Telefon', h.phone)}</table></div>`)}</section>` : ''}
        ${Object.values(tr).some(Boolean) ? html`<section class="p-block"><h2>Transfer vom Flughafen</h2><table>${row('Flughafen', [tr.airport, tr.terminal && `Terminal ${tr.terminal.replace(/^terminal\s*/i, '')}`].filter(Boolean).join(', '))}${row('Ankunft', tr.time && fmtDateTime(tr.time))}${row('Anbieter', tr.provider)}${want.codes ? row('Buchungscode', tr.code) : ''}${row('Notizen', tr.note)}</table></section>` : ''}
        ${e.number || e.insuranceHotline || e.abroadHotline || (want.codes && e.policy) ? html`<section class="p-block"><h2>Notfall</h2><table>${row('Notruf vor Ort', e.number)}${row('Krankenversicherung', e.insuranceHotline)}${want.codes ? row('Policennummer', e.policy) : ''}${row('Auslands-Hotline', e.abroadHotline)}</table></section>` : ''}
        ${want.tips && t.tips.length ? html`<section><h2>Merkliste</h2><table>${t.tips.map((x) => html`<tr><th>${TIP_CATS[x.category].label}</th><td><b>${x.name}</b>${[x.place, x.note].filter(Boolean).map((i) => html`<br>${i}`)}</td></tr>`)}</table></section>` : ''}
        ${want.packing && t.packing.length ? html`<section><h2>Packliste</h2>${t.packing.map((c) => html`<div class="p-block"><h3>${c.name}</h3><p>${c.items.map((i) => `${i.done ? '☑' : '☐'}\u00a0${i.name}`).join('   ')}</p></div>`)}</section>` : ''}
        ${want.expenses && t.expenses.length ? html`<section><h2>Ausgaben</h2><table>${[...t.expenses].sort((a, b) => a.date.localeCompare(b.date)).map((x) => html`<tr><th>${fmtDate(x.date)}</th><td>${x.title}${sharing(t) && x.paidBy ? ` (${personName(t, x.paidBy)})` : ''}</td><td class="p-sum">${money(inHome(t, x), t.homeCurrency)}</td></tr>`)}
          <tr><th></th><td><b>Gesamt</b></td><td class="p-sum"><b>${money(spentOf(t), t.homeCurrency)}</b></td></tr></table>
          ${shared && shared.debts.length ? html`<p>${shared.debts.map((d) => html`${personName(t, d.from)} zahlt ${money(d.amount, t.homeCurrency)} an ${personName(t, d.to)}.<br>`)}</p>` : ''}</section>` : ''}`;
      await Promise.all([...box.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
      const title = document.title;
      document.title = `Reise ${tripName(t)}`;
      window.addEventListener('afterprint', () => setTimeout(() => { document.title = title; }, 1500), { once: true });
      window.print();
    }

    /* --- Backup & Teilen ------------------------------------------------------ */
    const slug = (s) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'reise';

    function exportData(trips, kind, extra = {}) {
      const json = JSON.stringify({ app: 'reiseplaner', version: DATA_VERSION, kind, exportedAt: new Date().toISOString(), ...extra, trips }, null, 2);
      const name = kind === 'trip' ? `reise-${slug(tripName(trips[0]))}` : `reiseplaner-backup-${today()}`;
      return { json, name };
    }

    /* Sicherung mit Fotos. Wird in Stücken zusammengesetzt, damit auch viele Fotos in den Speicher passen. */
    const toBase64 = (blob) => new Promise((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result.slice(reader.result.indexOf(',') + 1));
      reader.onerror = () => no(reader.error);
      reader.readAsDataURL(blob);
    });
    async function allPhotos() {
      const known = new Set(state.trips.map((t) => t.id));
      return (await asPromise((await photoStore()).getAll())).filter((x) => known.has(x.trip));
    }
    async function backupFile() {
      const data = exportData(state.trips, 'backup');
      if (!$('form', dialog)?.elements.photos?.checked) return data;
      const parts = [];
      for (const x of await allPhotos()) {
        const { blob, ...rest } = x;
        parts.push((parts.length ? ',\n' : '') + JSON.stringify({ ...rest, data: await toBase64(blob) }));
      }
      const head = data.json.replace(/\s*\}\s*$/, '');
      return { ...data, name: data.name + '-mit-fotos', json: new Blob([head, ',\n  "photos": [\n', ...parts, ']\n}'], { type: 'application/json' }) };
    }
    /* Nur Angaben zeigen, wenn es Fotos gibt */
    async function paintPhotoOption() {
      try {
        const photos = await allPhotos();
        const box = $('#photo-option');
        if (!box || !photos.length) return;
        const mb = photos.reduce((n, x) => n + x.blob.size, 0) * 4 / 3 / 1048576;
        box.innerHTML = html`<label class="tick"><input type="checkbox" name="photos"><span>${plural(photos.length, 'Tagebuch-Foto', 'Tagebuch-Fotos')} mitsichern<br><span class="muted small">Die Datei wird dadurch etwa ${mb < 1 ? 'ein' : plainNum(Math.round(mb))} MB größer.</span></span></label>`;
      } catch { /* dann ohne Fotos */ }
    }
    /* Fotos aus einer Sicherung. Vorhandene bleiben, wie sie sind. */
    function readPhotos(raw) {
      return list(raw).flatMap((x) => {
        try {
          if (!isDate(x.date) || !text(x.id) || !text(x.trip) || typeof x.data !== 'string') return [];
          const bytes = Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0));
          if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return [];
          return [{ id: text(x.id), trip: text(x.trip), date: x.date, at: number(x.at), blob: new Blob([bytes], { type: 'image/jpeg' }) }];
        } catch { return []; }
      });
    }
    async function restorePhotos(photos) {
      let added = 0;
      try {
        const have = new Set(await asPromise((await photoStore()).getAllKeys()));
        for (const x of photos) {
          if (have.has(x.id)) continue;
          await asPromise((await photoStore('readwrite')).add(x));
          added++;
        }
      } catch {
        toast(`Deine Reisen sind importiert, aber nur ${added} von ${photos.length} Fotos. Wahrscheinlich fehlt Speicherplatz.`);
      }
      paintPhotos();
    }

    function download({ json, name, ics }) {
      const url = URL.createObjectURL(new Blob([json], { type: ics ? 'text/calendar;charset=utf-8' : 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      const file = name + (ics ? '.ics' : '.json');
      a.download = file;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      closeDialog();
      toast(`${file} wurde erstellt`);
    }

    /* Manche Handys teilen keine .json-Dateien, dann wird dieselbe Datei als .txt verschickt */
    function shareFile({ json, name, ics }) {
      if (!navigator.canShare) return null;
      const files = ics ? [new File([json], name + '.ics', { type: 'text/calendar' })] : [new File([json], name + '.json', { type: 'application/json' }), new File([json], name + '.txt', { type: 'text/plain' })];
      return files.find((f) => navigator.canShare({ files: [f] })) || null;
    }
    async function share(data) {
      try {
        await navigator.share({ files: [shareFile(data)], title: data.name });
        return true;
      } catch (err) {
        if (err.name === 'AbortError') return false;
        download(data);
        return true;
      }
    }

    const shareButtons = (kind, ics = false) => html`<div class="row">
      ${shareFile({ json: '{}', name: 'test', ics }) ? html`<button type="button" class="btn primary" data-action="${kind}-send">${icon('share-2')} Senden</button>` : ''}
      <button type="button" class="btn" data-action="${kind}-download">${icon('download')} Datei speichern</button></div>`;

    function shareTripDialog(t) {
      openDialog({
        title: 'Reise teilen',
        cancel: 'Schließen',
        body: html`
          <p>Schicke die Datei an Freunde oder auf dein anderes Gerät. Dort öffnet man den Reiseplaner und tippt oben auf das Archiv-Symbol und „Datei auswählen“.</p>
          <div class="choice">
            <label class="tick"><input type="checkbox" name="codes"><span>Buchungscodes mitschicken<br><span class="muted small">Nur für dein eigenes Gerät einschalten. Mit Code und Nachname lassen sich viele Buchungen ändern.</span></span></label>
            <label class="tick"><input type="checkbox" name="expenses" checked><span>Budget, Ausgaben und Mitreisende mitschicken</span></label>
            <label class="tick"><input type="checkbox" name="personal"><span>Policennummer und Dokumenten-Links mitschicken<br><span class="muted small">Nur für dein eigenes Gerät einschalten, wenn darin persönliche Daten stehen.</span></span></label>
            <label class="tick"><input type="checkbox" name="diary"><span>Tagebuch-Texte mitschicken</span></label>
          </div>
          ${shareButtons('trip')}
          <p class="cal-hint"><button type="button" class="btn" data-action="pdf">${icon('printer')} Lieber als PDF</button></p>`
      });
      dialog.dataset.trip = t.id;
    }

    function tripExport() {
      const t = structuredClone(state.trips.find((x) => x.id === dialog.dataset.trip));
      const form = $('form', dialog);
      if (!form.elements.codes.checked) { t.bookings.forEach((b) => { b.code = ''; }); t.transfer.code = ''; }
      if (!form.elements.expenses.checked) { t.expenses = []; t.people = []; t.payments = []; t.budget = 0; }
      if (!form.elements.personal.checked) { t.docs = []; t.emergency.policy = ''; }
      if (!form.elements.diary.checked) t.diary = [];
      const omitted = ['codes', 'expenses', 'personal', 'diary'].filter((k) => !form.elements[k].checked);
      return exportData([t], 'trip', { omitted });
    }

    /* --- Kalender-Export (iCalendar, RFC 5545) --------------------------------- */
    /* Ortszeit "2026-07-14T09:30" in einer Zeitzone als Zeitpunkt (ms) */
    function instant(local, tz) {
      const wall = Date.parse(local + ':00Z');
      const guess = wall - offsetMinutes(tz, new Date(wall)) * 6e4;
      return wall - offsetMinutes(tz, new Date(guess)) * 6e4;
    }
    /* Zeitzonen einer Strecke: eigene Wahl, sonst bekannter Ort, sonst Hinreise = von zu Hause, Rückreise = nach Hause */
    function legZones(t, b) {
      const known = (place) => (PLACES.find(([re]) => re.test(place.toLowerCase())) || [])[1];
      const d = (b.start || b.end).slice(0, 10);
      const out = d <= t.start;
      const back = !out && d >= t.end;
      return [b.fromTz || known(b.from) || (out ? deviceTz() : t.timezone), b.toTz || known(b.to) || (back ? deviceTz() : t.timezone)];
    }
    const calendarBookings = (t) => t.bookings.filter((b) => b.start);
    /* Nur nachfragen, wo Zeitzonen überhaupt eine Rolle spielen */
    const zoneBookings = (t) => calendarBookings(t).filter((b) => BOOKING_TYPES[b.type].route && [...legZones(t, b), t.timezone, deviceTz()].some((z, _, all) => z !== all[0]));

    function calendarFile(t, { remind, codes }) {
      const esc5545 = (v) => String(v).replace(/\\/g, '\\\\').replace(/([;,])/g, '\\$1').replace(/\r?\n|\r/g, '\\n');
      const utc = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
      const plain = (d) => d.replace(/-/g, '');
      const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Reiseplaner//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
      const add = (id, { title, place, note, days, from, to, alarm }) => {
        lines.push('BEGIN:VEVENT', `UID:${t.id}-${id}@reiseplaner`, `DTSTAMP:${utc(Date.now())}`, `SEQUENCE:${Math.floor(Date.now() / 6e4)}`);
        if (days) lines.push(`DTSTART;VALUE=DATE:${plain(days[0])}`, `DTEND;VALUE=DATE:${plain(addDays(days[1], 1))}`, 'TRANSP:TRANSPARENT');
        else lines.push(`DTSTART:${utc(from)}`, `DTEND:${utc(to > from ? to : from + HOUR)}`);
        lines.push('SUMMARY:' + esc5545(title));
        if (place) lines.push('LOCATION:' + esc5545(place));
        const info = note.filter(Boolean).join('\n');
        if (info) lines.push('DESCRIPTION:' + esc5545(info));
        if (remind && alarm && !days) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc5545(title), `TRIGGER:-PT${alarm}H`, 'END:VALARM');
        lines.push('END:VEVENT');
      };
      for (const b of calendarBookings(t)) {
        const type = BOOKING_TYPES[b.type];
        const [startLabel, endLabel] = [type.start, type.end].map((x) => x.replace(' (Ortszeit)', ''));
        const note = [`${startLabel}: ${fmtDateTime(b.start)} Ortszeit`, b.end && `${endLabel}: ${fmtDateTime(b.end)} Ortszeit`, codes && b.code && `Buchungscode: ${b.code}`, b.note];
        const title = type.route && (b.from || b.to) ? `${b.title}: ${[b.from, b.to].filter(Boolean).join(' – ')}` : b.title;
        const [fromTz, toTz] = type.route ? legZones(t, b) : [t.timezone, t.timezone];
        /* Unterkunft und Mietwagen über mehrere Tage als ganztägiger Balken */
        const long = !type.route && b.end && b.end.slice(0, 10) > b.start.slice(0, 10);
        if (long || b.type === 'stay') add(b.id, { title, place: b.address, note, days: [b.start.slice(0, 10), (b.end > b.start ? b.end : b.start).slice(0, 10)] });
        else add(b.id, { title, place: b.address || b.from, note, from: instant(b.start, fromTz), to: b.end ? instant(b.end, toTz) : 0, alarm: b.type === 'flight' ? 3 : 1 });
      }
      for (const a of t.activities) {
        const base = { title: a.title, place: a.place, note: [a.time && `Beginn: ${a.time} Uhr Ortszeit`, a.note] };
        if (a.time) add(a.id, { ...base, from: instant(`${a.date}T${a.time}`, t.timezone), to: 0, alarm: 1 });
        else add(a.id, { ...base, days: [a.date, a.date] });
      }
      lines.push('END:VCALENDAR');
      /* Zeilen dürfen höchstens 75 Byte lang sein, Fortsetzungen beginnen mit einem Leerzeichen */
      const bytes = (c) => new TextEncoder().encode(c).length;
      const fold = (line) => {
        let out = '';
        let size = 0;
        for (const c of line) {
          if (size + bytes(c) > 74) { out += '\r\n '; size = 1; }
          out += c;
          size += bytes(c);
        }
        return out;
      };
      return lines.map(fold).join('\r\n') + '\r\n';
    }

    function calendarDialog(t) {
      const count = calendarBookings(t).length + t.activities.length;
      if (!count) { toast('Trage zuerst Buchungen mit Datum oder Aktivitäten ein.'); return; }
      const zones = zoneBookings(t);
      openDialog({
        title: 'In Kalender übernehmen',
        cancel: 'Schließen',
        body: html`
          <p>${plural(count, 'Termin', 'Termine')} aus „${tripName(t)}“ als Kalenderdatei. Öffne sie auf dem Handy und bestätige das Hinzufügen.</p>
          <div class="choice">
            <label class="tick"><input type="checkbox" name="remind" checked><span>Erinnerungen setzen<br><span class="muted small">3 Stunden vor Flügen, 1 Stunde vor Zügen und Aktivitäten mit Uhrzeit. Manche Kalender nehmen stattdessen ihre eigene Standard-Erinnerung.</span></span></label>
            <label class="tick"><input type="checkbox" name="codes"><span>Buchungscodes in die Termine schreiben</span></label>
          </div>
          ${zones.length ? html`<div class="choice"><h3>Stimmen die Zeitzonen?</h3><p>Damit Abflug und Ankunft im Kalender richtig stehen.</p>
            <div class="fields">${zones.map((b) => {
              const [from, to] = legZones(t, b);
              return html`${select(`${b.title}: ${b.type === 'flight' ? 'Abflug' : 'Abfahrt'}${b.from ? ' ' + b.from : ''}`, 'from-' + b.id, tzOptions(from), { half: true })}${select(`Ankunft${b.to ? ' ' + b.to : ''}`, 'to-' + b.id, tzOptions(to), { half: true })}`;
            })}</div></div>` : ''}
          ${shareButtons('calendar', true)}
          <p class="muted small cal-hint">Google Kalender: Klappt das Öffnen auf dem Handy nicht, importiere die Datei am PC auf calendar.google.com unter „Einstellungen“, „Importieren & Exportieren“. Spätere Änderungen in der App kommen erst mit einem neuen Export in den Kalender.</p>`
      });
    }

    function calendarExport(t) {
      const form = $('form', dialog).elements;
      let changed = false;
      for (const b of zoneBookings(t)) {
        const [from, to] = legZones(t, b);
        const [newFrom, newTo] = [form['from-' + b.id].value, form['to-' + b.id].value];
        if (newFrom !== from) { b.fromTz = newFrom; changed = true; }
        if (newTo !== to) { b.toTz = newTo; changed = true; }
      }
      if (changed) save();
      return { json: calendarFile(t, { remind: form.remind.checked, codes: form.codes.checked }), name: `kalender-${slug(tripName(t))}`, ics: true };
    }

    /* Zeitpunkt der letzten Sicherung. "later" verschiebt nur die Erinnerung. */
    const backupInfo = () => { try { return obj(JSON.parse(localStorage.getItem(BACKUP_KEY))); } catch { return {}; } };
    const setBackupInfo = (change) => { try { localStorage.setItem(BACKUP_KEY, JSON.stringify({ ...backupInfo(), ...change })); } catch { /* nur eine Erinnerung */ } };
    const backupDue = () => {
      const { at = 0, later = 0 } = backupInfo();
      return state.trips.some((t) => !t.demo) && Date.now() - at > 30 * 864e5 && Date.now() > later;
    };

    function backupDialog() {
      openDialog({
        title: 'Backup & Import',
        cancel: 'Schließen',
        body: html`
          <p>Deine Reisen liegen nur in diesem Browser. Werden die Browserdaten gelöscht, sind sie weg. Sichere sie deshalb ab und zu.</p>
          <p class="muted small">Letzte Sicherung: ${backupInfo().at ? new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' }).format(backupInfo().at) : 'noch keine'}</p>
          <div class="choice"><h3>Alles sichern</h3><p>${state.trips.length ? `${plural(state.trips.length, 'Reise', 'Reisen')} in einer Datei, zum Aufbewahren oder für dein anderes Gerät.` : 'Du hast noch keine Reisen.'}</p><div id="photo-option"></div>${state.trips.length ? shareButtons('all') : ''}</div>
          <div class="choice"><h3>Datei importieren</h3><p>Eine einzelne Reise oder ein komplettes Backup.</p>
            <button type="button" class="btn" data-action="import">${icon('upload')} Datei auswählen</button></div>`
      });
      paintPhotoOption();
    }

    /* Was beim Teilen bewusst weggelassen wurde, darf beim Aktualisieren nichts Vorhandenes löschen */
    function keepOmitted(t, old, omitted) {
      if (omitted.includes('codes')) {
        for (const b of t.bookings) b.code = b.code || (byId(old.bookings, b.id)?.code ?? '');
        t.transfer.code = t.transfer.code || old.transfer.code;
      }
      if (omitted.includes('expenses') && !t.expenses.length && !t.people.length) {
        const { expenses, people, payments, budget } = old;
        Object.assign(t, { expenses, people, payments, budget: t.budget || budget });
      }
      if (omitted.includes('personal')) {
        t.docs = [...old.docs, ...t.docs.filter((d) => !byId(old.docs, d.id))];
        t.emergency.policy = t.emergency.policy || old.emergency.policy;
      }
      if (omitted.includes('diary') && !t.diary.length) t.diary = old.diary;
      return t;
    }

    async function importFile(file) {
      let trips;
      let kind;
      let omitted;
      let photos;
      try {
        const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        if (data.app !== 'reiseplaner' || !Array.isArray(data.trips)) throw new Error('format');
        if (data.version > DATA_VERSION) {
          closeDialog();
          toast('Diese Datei stammt aus einer neueren Version. Bitte lade die App neu.');
          return;
        }
        kind = data.kind;
        omitted = Array.isArray(data.omitted) ? data.omitted : [];
        trips = data.trips.map(normalizeTrip).filter(Boolean);
        if (!trips.length) throw new Error('leer');
        photos = kind === 'backup' ? readPhotos(data.photos) : [];
      } catch {
        closeDialog();
        toast('Diese Datei enthält keine lesbaren Reisen.');
        return;
      }
      const known = trips.filter((t) => state.trips.some((x) => x.id === t.id)).length;
      const names = trips.slice(0, 5).map(tripName).join(', ') + (trips.length > 5 ? ' …' : '');
      const canReplaceAll = kind === 'backup' && state.trips.length > 0;
      if (!known && !canReplaceAll) { applyImport(trips, 'update', omitted, photos); return; }

      const radio = (value, title, info, checked) => html`<label class="tick"><input type="radio" name="mode" value="${value}"${checked ? new Safe(' checked') : ''}><span>${title}<br><span class="muted small">${info}</span></span></label>`;
      openDialog({
        title: 'Import',
        submit: 'Importieren',
        body: html`
          <p class="wrap-any">Gefunden: ${names}${photos.length ? ` und ${plural(photos.length, 'Foto', 'Fotos')}` : ''}</p>
          <div class="choice">
            ${known
              ? radio('update', 'Vorhandene Reisen aktualisieren', `${plural(known, 'Reise gibt', 'Reisen geben')} es hier schon. ${known === 1 ? 'Sie wird' : 'Sie werden'} durch den Stand aus der Datei ersetzt.${omitted.length ? ' Was beim Teilen weggelassen wurde, bleibt bei dir erhalten.' : ''}`, true)
              : radio('update', 'Hinzufügen', 'Deine bisherigen Reisen bleiben unverändert.', true)}
            ${known ? radio('copy', 'Als Kopie hinzufügen', 'Deine bisherigen Reisen bleiben unverändert.') : ''}
            ${canReplaceAll ? radio('replace', 'Alles ersetzen', 'Alle Reisen auf diesem Gerät werden entfernt und durch das Backup ersetzt.') : ''}
          </div>`,
        onSubmit(f) { closeDialog(); applyImport(trips, f.mode, omitted, photos); }
      });
    }

    function applyImport(trips, mode, omitted, photos = []) {
      closeDialog();
      const copies = {};
      removeWithUndo(`${plural(trips.length, 'Reise', 'Reisen')} importiert`, () => {
        if (mode === 'replace') { state.trips = trips; return; }
        for (const t of trips) {
          const i = state.trips.findIndex((x) => x.id === t.id);
          if (i < 0) state.trips.push(t);
          else if (mode === 'copy') { copies[t.id] = uid(); state.trips.push({ ...t, id: copies[t.id], title: `${tripName(t)} (Kopie)` }); }
          else state.trips[i] = keepOmitted(t, state.trips[i], omitted);
        }
      });
      if (photos.length) restorePhotos(photos.map((x) => (copies[x.trip] ? { ...x, id: uid(), trip: copies[x.trip] } : x)));
    }

    /* --- Aktionen ------------------------------------------------------------- */
    const byId = (items, id) => items.find((x) => x.id === id);

    const actions = {
      skip: () => $('#main').focus(),
      theme() {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(THEME_KEY, next); } catch { /* gilt dann nur bis zum Schließen */ }
        render();
      },
      backup: backupDialog,
      import: () => $('#import-file').click(),
      demo() { state.trips.push(demoTrip()); commit(); },
      'trip-new': () => tripForm(),
      'trip-edit': (_, t) => tripForm(t),
      'trip-share': (_, t) => shareTripDialog(t),
      'trip-delete': (el) => deleteTrip(byId(state.trips, el.dataset.id)),
      'trip-send': () => share(tripExport()),
      'trip-download': () => download(tripExport()),
      async 'all-send'() {
        try {
          if (await share(await backupFile())) { setBackupInfo({ at: Date.now() }); render(); }
        } catch { toast('Die Fotos konnten nicht gelesen werden. Sichere ohne Fotos.'); }
      },
      async 'all-download'() {
        try {
          download(await backupFile());
          setBackupInfo({ at: Date.now() });
          render();
        } catch { toast('Die Fotos konnten nicht gelesen werden. Sichere ohne Fotos.'); }
      },
      'backup-later'() { setBackupInfo({ later: Date.now() + 14 * 864e5 }); render(); },
      'booking-new': (el, t) => bookingForm(t, null, el.dataset.type),
      'booking-edit': (el, t) => bookingForm(t, byId(t.bookings, el.dataset.id)),
      'activity-new': (el, t) => activityForm(t, null, el.dataset.date),
      'activity-edit': (el, t) => activityForm(t, byId(t.activities, el.dataset.id)),
      'day-jump': (el) => document.getElementById('tag-' + el.dataset.date).scrollIntoView(),
      'cat-new': (_, t) => categoryForm(t),
      'cat-edit': (el, t) => categoryForm(t, byId(t.packing, el.dataset.id)),
      'pack-delete': (el, t) => removeWithUndo('Eintrag entfernt', () => t.packing.forEach((c) => { c.items = c.items.filter((i) => i.id !== el.dataset.id); })),
      'expense-new': (_, t) => expenseForm(t),
      'expense-edit': (el, t) => expenseForm(t, byId(t.expenses, el.dataset.id)),
      'budget-edit': (_, t) => budgetForm(t),
      'person-edit': (el, t) => personForm(t, byId(t.people, el.dataset.id)),
      'payer-fill': (_, t) => payerForm(t),
      'debt-paid': (el, t) => removeWithUndo('Als beglichen eingetragen', () => t.payments.push({ id: uid(), from: el.dataset.from, to: el.dataset.to, amount: Number(el.dataset.amount), date: today() })),
      'payment-delete': (el, t) => removeWithUndo('Zahlung entfernt', () => { t.payments = t.payments.filter((x) => x.id !== el.dataset.id); }),
      'weather-place': (_, t) => weatherPlaceForm(t),
      taxi: (_, t) => taxiPick(t),
      async 'taxi-show'(el, t) {
        const h = byId(hotelCards(t), el.dataset.id);
        if (dialog.open) {
          /* Das Aufräumen des Auswahldialogs abwarten, sonst leert es die Karte */
          const closed = new Promise((done) => dialog.addEventListener('close', done, { once: true }));
          closeDialog();
          await closed;
        }
        taxiCard(h);
      },
      explore(el, t) { chosenPlace[t.id] = 'h-' + el.dataset.id; location.hash = `#/reise/${t.id}/entdecken`; },
      'hotel-new': (_, t) => hotelForm(t),
      'hotel-edit': (el, t) => hotelForm(t, byId(hotelCards(t), el.dataset.id)),
      calendar: (_, t) => calendarDialog(t),
      pdf: (_, t) => pdfDialog(t),
      phrases: (_, t) => phrasesDialog(t),
      speak: (el, t) => speak(t, Number(el.dataset.index)),
      diary: (el, t) => diaryDialog(t, el.dataset.date),
      'photo-open': (el, t) => { photoDialog(t, el.dataset.id, el.dataset.date).catch(() => toast('Das Foto konnte nicht geöffnet werden.')); },
      'calendar-send': (_, t) => { const data = calendarExport(t); if (data) share(data); },
      'calendar-download': (_, t) => { const data = calendarExport(t); if (data) download(data); },
      'take-flight'(el, t) {
        const b = byId(t.bookings, el.dataset.id);
        const code = b.to.match(/\b[A-Z]{3}\b/);
        removeWithUndo('Flug übernommen', () => Object.assign(t.transfer, { airport: (code ? code[0] : b.to).slice(0, BOUND.transfer.airport), time: b.end || t.transfer.time }));
      },
      'doc-new': (_, t) => docForm(t),
      'doc-edit': (el, t) => docForm(t, byId(t.docs, el.dataset.id)),
      'check-delete': (el, t) => removeWithUndo('Punkt entfernt', () => { t.checklist = t.checklist.filter((i) => i.id !== el.dataset.id); }),
      place(el, t) { chosenPlace[t.id] = el.dataset.place; render(); },
      'must-load': (_, t) => { loadTours(t, { place: mustCity(t) }); },
      'must-city': (el, t) => { mustChoice[t.id] = el.dataset.place; paintTours(); $(`#${el.id}`)?.focus(); },
      'must-all': (_, t) => mustAll(t),
      'theme-plan': (el, t) => themeForm(t, el.dataset.id),
      'must-add': (el, t) => mustAdd(t, el.dataset.name),
      'must-day': (el, t) => mustDay(t, el.dataset.date),
      'tours-load': (_, t) => { loadTours(t, currentSpot(t)); },
      'tour-plan': (el, t) => tourForm(t, el.dataset.id),
      'tip-new': (_, t) => tipForm(t),
      'tip-edit': (el, t) => tipForm(t, byId(t.tips, el.dataset.id)),
      'tip-plan'(el, t) {
        const x = byId(t.tips, el.dataset.id);
        activityForm(t, null, phase(t) === 'now' ? today() : t.start, { title: x.name, place: tipSpot(t, x).slice(0, 300), note: x.note, url: x.url, tip: x.id });
      },
      async 'prompt-copy'(_, t) {
        const prompt = tipsPrompt(t);
        try {
          await navigator.clipboard.writeText(prompt);
          toast('Prompt kopiert. Füge ihn jetzt bei Claude ein.');
        } catch {
          openDialog({
            title: 'Prompt kopieren',
            cancel: 'Schließen',
            body: html`<p>Automatisches Kopieren geht hier nicht. Markiere den Text und kopiere ihn von Hand.</p><textarea class="prompt" readonly aria-label="Prompt">${prompt}</textarea>`
          });
          $('.prompt', dialog).select();
        }
      },
      'dialog-close': closeDialog,
      'dialog-delete': () => { const run = onDialogDelete; closeDialog(); run(); },
      async copy(el) {
        try {
          await navigator.clipboard.writeText(el.dataset.text);
          toast('Buchungscode kopiert');
        } catch {
          toast(`Kopieren nicht möglich. Code: ${el.dataset.text}`);
        }
      }
    };

    document.addEventListener('click', (event) => {
      const el = event.target.closest('[data-action]');
      if (!el) return;
      if (el.tagName === 'A') event.preventDefault();
      actions[el.dataset.action](el, route().trip);
    });

    document.addEventListener('submit', (event) => {
      const form = event.target;
      event.preventDefault();
      const data = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
      const t = route().trip;
      if (form.dataset.submit === 'pack-add' && data.name) {
        byId(t.packing, form.dataset.id).items.push({ id: uid(), name: data.name, done: false });
        commit();
        document.getElementById('pn-' + form.dataset.id).focus();
      } else if (form.dataset.submit === 'check-add' && data.name) {
        t.checklist.push({ id: uid(), name: data.name, done: false });
        commit();
        $('#check-new').focus();
      } else if (form.dataset.submit === 'person-add' && data.name) {
        if (t.people.some((x) => x.name.toLowerCase() === data.name.toLowerCase())) { toast(`${data.name} ist schon eingetragen.`); return; }
        if (t.people.length >= 30) { toast('Mehr als 30 Personen sind nicht möglich.'); return; }
        const resplit = sharing(t) && sharedByAll(t);
        t.people.push({ id: uid(), name: data.name });
        if (commit() && resplit) toast(`${data.name} hinzugefügt. Ausgaben für alle wurden neu aufgeteilt.`);
        $('#person-new').focus();
      } else if (form.dataset.submit === 'tips-import') {
        importTips(t, data.json);
      } else if (form.dataset.submit === 'rate') {
        const rate = parseNum(data.rate, true);
        if (!(rate > 0)) { toast('Bitte gib einen Kurs größer als 0 ein.'); return; }
        t.rate = rate;
        if (commit()) toast('Kurs übernommen');
      } else if (form.dataset.submit === 'dialog' && onDialogSubmit) {
        const problem = onDialogSubmit(data);
        if (problem) {
          const box = $('.form-error', form);
          box.textContent = problem[0];
          box.hidden = false;
          const el = form.elements[problem[1]];
          el.setAttribute('aria-invalid', 'true');
          el.addEventListener('input', () => { el.removeAttribute('aria-invalid'); box.hidden = true; }, { once: true });
          el.focus({ preventScroll: true });
          el.scrollIntoView({ block: 'center' });
        }
      }
    });

    /* Felder im Tab „Anreise & Notfall“ beim Tippen speichern, ohne die Seite neu zu zeichnen */
    document.addEventListener('input', (event) => {
      const path = event.target.dataset.bind;
      const t = route().trip;
      if (t && event.target.id === 'diary-text') setDiary(t, diaryDay, event.target.value);
      if (t && event.target.id === 'tips-json') { jsonDraft[t.id] = event.target.value; $('#tips-error').hidden = true; }
      if (!path || !t) return;
      const [group, key] = path.split('.');
      t[group][key] = event.target.value;
      save();
      $('#route-links').innerHTML = routeLinks(t);
      $('#calls').innerHTML = callButtons(t);
    });

    /* Aufgeklappte Touren bleiben beim Neuzeichnen offen */
    document.addEventListener('toggle', (event) => {
      const key = event.target.dataset?.tour;
      if (key) openTours[event.target.open ? 'add' : 'delete'](key);
    }, true);
    document.addEventListener('change', (event) => {
      const el = event.target;
      const t = route().trip;
      if (el.id === 'import-file') {
        if (el.files[0]) importFile(el.files[0]);
        el.value = '';
      } else if (el.id === 'photo-input') {
        addPhotos(t.id, diaryDay, [...el.files]);
        el.value = '';
      } else if (el.name === 'language' && $('#phrases')) {
        t.language = el.value;
        save();
        $('#phrases').innerHTML = phrasesView(el.value);
      } else if (el.dataset.change === 'stop-toggle') {
        if (el.checked) skippedStops.delete(el.dataset.key); else skippedStops.add(el.dataset.key);
        paintTours();
      } else if (el.dataset.change === 'activity-toggle') {
        byId(t.activities, el.id.slice(2)).done = el.checked;
        commit();
      } else if (el.dataset.change === 'pack-toggle') {
        byId(t.packing.flatMap((c) => c.items), el.id.slice(2)).done = el.checked;
        commit();
      } else if (el.dataset.change === 'tip-toggle') {
        byId(t.tips, el.id.slice(2)).visited = el.checked;
        commit();
      } else if (el.dataset.change === 'check-toggle') {
        byId(t.checklist, el.id.slice(2)).done = el.checked;
        commit();
      } else if (el.name === 'type' && el.closest('[data-booking-form]')) {
        syncBookingForm();
      } else if (el.closest('[data-trip-form]')) {
        const f = el.form.elements;
        el.dataset.touched = '1';
        if (el.name === 'start' && el.value && (!f.end.value || f.end.value < el.value)) f.end.value = el.value;
        if (el.name === 'destination' && el.closest('[data-trip-form="new"]')) {
          const hit = PLACES.find(([re]) => re.test(el.value.toLowerCase()));
          if (hit && !f.timezone.dataset.touched) f.timezone.value = hit[1];
          if (hit && !f.currency.dataset.touched) f.currency.value = hit[2];
        }
      }
    });

    window.addEventListener('hashchange', () => { closeDialog(); render(); });
    /* Änderungen aus einem zweiten offenen Tab übernehmen */
    window.addEventListener('storage', (event) => {
      if (event.key !== STORE_KEY || event.newValue === null) return;
      closeDialog();
      load();
      render();
    });
    /* Vorhersage nachladen, sobald das Netz wieder da ist oder die App erneut geöffnet wird */
    const refreshWeather = () => { if (route().trip && $('#weather, [data-weather-day]')) requestWeather(route().trip); };
    window.addEventListener('online', () => { Object.keys(weatherFailed).forEach((k) => delete weatherFailed[k]); refreshWeather(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); refreshWeather(); } });

    load();
    /* Beim Öffnen während einer Reise direkt zum heutigen Tag. Der Pfeil oben links führt zu allen Reisen. */
    const running = state.trips.filter((t) => phase(t) === 'now');
    if (running.length === 1 && /^#?\/?$/.test(location.hash)) history.replaceState(null, '', `#/reise/${running[0].id}/uebersicht`);
    render();
    cleanPhotos();
    setInterval(tick, 1000);

    /* Offline-Betrieb und Schutz vor automatischem Löschen, wo der Browser es anbietet */
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('app.js').catch(() => {});
    }
    navigator.storage?.persist?.().catch(() => {});
  })();
}
