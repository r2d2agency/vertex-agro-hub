/* Vertex Agro — Service Worker (offline-capable) */
const VERSION = "v17";
const SHELL = `vertex-shell-${VERSION}`;
const ASSETS = `vertex-assets-${VERSION}`;
const PAGE_TIMEOUT_MS = 5000;

const SHELL_URLS = [
  "/campo", "/auth", "/campo/sangria", "/campo/producao", "/campo/ocorrencia",
  "/campo/avaliacao", "/campo/consultor", "/campo/mais", "/campo/sincronizacao",
  "/campo/chuva", "/campo/abastecimento", "/campo/operacao-maquina", "/campo/checklist",
  "/campo/estimulacao", "/campo/agenda", "/campo/historico", "/campo/insumo",
  "/campo/sangrador", "/campo/operador-pre-cadastro", "/campo/monitor-pre-cadastro",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    const manifestResponse = await fetch("/offline-assets.json", { cache: "no-cache" });
    if (!manifestResponse.ok) {
      throw new Error(`Offline asset manifest request failed: ${manifestResponse.status}`);
    }

    const assetUrls = await manifestResponse.json();
    if (!Array.isArray(assetUrls) || assetUrls.some((url) => typeof url !== "string")) {
      throw new Error("Offline asset manifest has an invalid format");
    }

    const assetCache = await caches.open(ASSETS);
    const failedCriticalAssets = [];
    for (let i = 0; i < assetUrls.length; i += 25) {
      const results = await Promise.allSettled(assetUrls.slice(i, i + 25).map((url) => assetCache.add(url)));
      results.forEach((result, index) => {
        if (result.status === "rejected" && /\.(js|css)(?:$|\?)/.test(assetUrls[i + index])) {
          failedCriticalAssets.push(assetUrls[i + index]);
        }
      });
    }
    if (failedCriticalAssets.length) {
      throw new Error(`Failed to precache critical offline assets: ${failedCriticalAssets.join(", ")}`);
    }

    await Promise.all(["/campo", "/auth", "/campo/agenda", "/campo/sangria"].map(url => cache.add(url)));
    await Promise.allSettled(SHELL_URLS.filter((url) => url !== "/campo" && url !== "/auth").map((url) => cache.add(url)));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Guarda também os arquivos da versão anterior: uma tela aberta antes da
    // atualização ainda pode precisar deles se a rede cair.
    const previous = keys.filter((k) => k.startsWith("vertex-assets-") && k !== ASSETS).pop();
    await Promise.all(keys
      .filter((k) => k.startsWith("vertex-") && k !== SHELL && k !== ASSETS && k !== previous)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/_build/") || url.pathname.match(/\.(js|css|woff2?|png|jpg|jpeg|svg|webp|ico)$/)) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS);
      const cached = await cache.match(req) || await caches.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (e) {
        return Response.error();
      }
    })());
    return;
  }

  if (req.mode === "navigate" || (req.headers.get("accept") || "").includes("text/html")) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      // A raiz do servidor responde com 307. Reproduza o redirecionamento
      // sem guardar a resposta já redirecionada como documento de navegação.
      const path = url.pathname;
      const field = () => Response.redirect(new URL("/campo", url.origin).href, 302);
      if (path === "/") return field();
      const isField = path === "/campo" || path.startsWith("/campo/");
      const isLogin = path === "/auth";
      const cached = await cache.match(path);
      if (cached && !cached.redirected && !url.searchParams.has("_v")) return cached;
      if (self.navigator.onLine) {
        try {
          // Sem limite, um sinal fraco deixaria a tela em branco por minutos.
          const fallback = cached || isField || isLogin;
          const response = await (fallback
            ? Promise.race([fetch(req), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), PAGE_TIMEOUT_MS))])
            : fetch(req));
          if (response.status < 500) return response;
        } catch {
          // Pode haver sinal de rede sem acesso ao servidor.
        }
      }
      if (cached && !cached.redirected) return cached;
      if (!isField && !isLogin) return field();
      if (isField && path !== "/campo") {
        const shell = await cache.match("/campo");
        if (shell) return shell;
      }
      return new Response("<!doctype html><meta charset=utf-8><title>Offline</title><body style=\"font-family:system-ui;padding:2rem;text-align:center\"><h1>Sem conexão</h1><p>Abra o app uma vez conectado para salvar os arquivos offline.</p></body>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    })());
  }
});
