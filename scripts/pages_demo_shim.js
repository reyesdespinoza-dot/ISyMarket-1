// Browser-only demo backend shim for GitHub Pages (https://dannybaanks.github.io/ISyMarket/).
// Intercepts /v1/* REST calls in-memory + localStorage so all 5 ISyMarket surfaces work live
// with zero external server. Never loaded by the production Bun server.
(function () {
  const BASE = new URL("./", document.baseURI).pathname.replace(/\/+$/, "");
  const u = (rel) => (BASE ? BASE + "/" + rel.replace(/^\/+/, "") : "./" + rel.replace(/^\/+/, ""));
  const KEY = "ism.pages_demo.v1";
  const nowIso = () => new Date().toISOString();
  const rnd = (p) => p + "_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);

  function qrSvgDataUri(text) {
    // Deterministic crisp QR-like SVG matrix (clearly labeled demo CoDi payload)
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    const n = 25;
    const cells = [];
    const finder = (ox, oy) => {
      for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
        const edge = x === 0 || y === 0 || x === 6 || y === 6;
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (edge || inner) cells.push(`<rect x="${ox + x}" y="${oy + y}" width="1" height="1"/>`);
      }
    };
    finder(1, 1); finder(n - 8, 1); finder(1, n - 8);
    for (let y = 1; y < n - 1; y++) {
      for (let x = 1; x < n - 1; x++) {
        const inF = (x < 9 && y < 9) || (x >= n - 9 && y < 9) || (x < 9 && y >= n - 9);
        if (inF) continue;
        h = Math.imul(h ^ (x * 31 + y * 17), 16777619);
        if ((h >>> 29) & 1) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="240" height="240" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#ffffff"/><g fill="#0c1411">${cells.join("")}</g></svg>`;
    return "data:image/svg+xml;base64," + btoa(svg);
  }

  function initialState() {
    const lupeId = "usr_demolupe00000000000001";
    const buyerId = "usr_demoluna00000000000002";
    const provId = "prv_demolupe00000000000001";
    const siteId = "sit_demolupe00000000000001";
    const verId = "ver_demolupe00000000000001";
    const taskId = "tsk_demoluna00000000000001";
    const bidId = "bid_demolupe00000000000001";
    const ctrId = "ctr_demoluna00000000000001";
    const th = "sha256:demo9cd80c3a4f1b2e078c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f";
    const state = {
      users: {
        lupe_tacos: { id: lupeId, handle: "lupe_tacos", token: "ism_demo_lupe_tacos" },
        cafeteria_luna: { id: buyerId, handle: "cafeteria_luna", token: "ism_demo_cafeteria_luna" },
      },
      providers: [
        { id: provId, user_id: lupeId, kind: "HUMAN", display_name: "Tacos Doña Lupe", bio: "Taquería familiar con pedidos directos por CoDi", capabilities: ["tacos", "banquetes", "entrega local"], created_at: nowIso() },
      ],
      services: [
        { id: "srv_demolupe00000000000001", provider_id: provId, provider_name: "Tacos Doña Lupe", provider_kind: "HUMAN", title: "Taquiza a domicilio (30 personas)", description: "Pastor, suadero, salsas artesanales y aguas frescas.", price_cents: 185000, delivery_days: 2, validation_mode: "HUMAN", created_at: nowIso() },
      ],
      tasks: [
        { id: taskId, buyer_id: buyerId, buyer_handle: "cafeteria_luna", title: "Jingle para Cafetería Luna", description: "30 s, tono cálido para radio y redes locales.", budget_cents: 50000, deadline: "2026-12-20", allowed_kinds: ["HUMAN", "COMPUTE", "AGENT"], deliverables: ["letra", "audio WAV"], acceptance: { mode: "HUMAN", criteria: ["menciona Cafetería Luna", "duración <= 30s"] }, status: "OPEN", created_at: nowIso() },
      ],
      bids: {
        [taskId]: [
          { id: bidId, task_id: taskId, provider_id: provId, provider_name: "Tacos Doña Lupe", provider_kind: "HUMAN", amount_cents: 45000, eta_days: 3, message: "Incluye 2 versiones y entrega masterizada.", status: "PENDING", created_at: nowIso() },
        ],
      },
      contracts: [
        {
          id: ctrId, task_id: taskId, task_title: "Jingle para Cafetería Luna",
          buyer_id: buyerId, provider_id: provId, provider_user_id: lupeId,
          status: "ACTIVE", work_status: "SUBMITTED", active_version: 1, latest_version: 1,
          amount_cents: 45000, currency: "MXN",
          versions: [{ version: 1, terms_hash: th, amount_cents: 45000, eta_days: 3, deliverables: ["letra", "audio WAV"], signed_by: [buyerId, lupeId], created_at: nowIso() }],
          deliveries: [{ id: "del_demo000000000000000001", version: 1, terms_hash: th, content: "Luna, tu café de la mañana, recién molido en el corazón de la colonia.", status: "ACCEPTED", created_at: nowIso() }],
          payments: [],
          events: [{ type: "CONTRACT_SIGNED", at: nowIso() }, { type: "DELIVERY_ACCEPTED", at: nowIso() }],
        },
      ],
      sites: [
        {
          id: siteId, owner_id: lupeId, provider_id: provId, slug: "tacos-lupe",
          status: "PUBLISHED", current_version_id: verId, live_version: 1,
          url: u("s/tacos-lupe/"), order_url: u("tienda.html?slug=tacos-lupe"),
          spec: {
            name: "Tacos Doña Lupe",
            tagline: "Pastor, suadero y campechanos recién salidos",
            about: "Desde 1990 en la colonia. Haz tu pedido en línea y paga directo con CoDi.",
            theme: "clean-commerce", accent: "#e85d04",
            contact: { whatsapp: "5512345678", address: "Calle 5 #12, Col. Centro" },
            faq: [{ q: "¿Hacen envíos?", a: "Sí, en toda la colonia en menos de 30 minutos." }],
          },
          products: [
            { sku: "PASTOR", name: "Taco al pastor", price_cents: 2500, category: "Tacos", description: "Con piña y salsa verde", active: true },
            { sku: "SUADERO", name: "Taco de suadero", price_cents: 2500, category: "Tacos", description: "Bien dorado en comal", active: true },
            { sku: "AGUA", name: "Agua de horchata", price_cents: 3500, category: "Bebidas", description: "Medio litro con canela", active: true },
          ],
          versions: [{ id: verId, version: 1, n: 1, live: true, status: "PUBLISHED", build_sha256: "9cd80c3demo0001", preview_url: u("s/tacos-lupe/"), created_at: nowIso() }],
          orders: [],
          created_at: nowIso(), updated_at: nowIso(), n: 1, published_version: 1, published_version_id: verId,
        },
      ],
      orders: {},
      customers: {},
      sessions: {},
    };
    const demo = state.sites[0];
    demo.published_catalog = { spec: demo.spec, products: demo.products };
    return state;
  }

  function publishedStore(state, slug) {
    const site = state.sites.find((s) => s.slug === slug && s.status === "PUBLISHED");
    if (!site) return null;
    let catalog = site.published_catalog;
    // Older browser data did not keep published snapshots. Only the original demo is reconstructible.
    if (!catalog) {
      const demo = initialState().sites[0];
      if (site.id !== demo.id || site.live_version !== 1) return null;
      catalog = demo.published_catalog;
    }
    return { id: site.id, slug, spec: catalog.spec, products: catalog.products, url: publicStoreUrl(slug), published_version: site.published_version || site.live_version || 1, site_version_id: site.published_version_id || site.current_version_id || null };
  }

  function publicStoreUrl(slug) {
    return slug === "tacos-lupe" ? u("s/tacos-lupe/") : u("tienda.html?slug=" + encodeURIComponent(slug));
  }

  window.isymarketDemoStoreUrl = publicStoreUrl;
  // «Atrás» de la tienda en la demo estática vuelve SIEMPRE a la lista «Comprar» de la
  // portada (./#comprar): nunca a la vitrina precompilada de la muestra ni a un bucle
  // «Volver al pedido» con la página del pedido de esa pestaña.
  window.isymarketDemoBackUrl = () => u("") + "#comprar";

  // Privacidad de la demo estática: la única información bancaria que existe aquí es
  // esta cuenta ficticia fija, identificada y sin valor real. Nada que escriba el
  // visitante (CLABE, titular, ID de cuenta Pey) se guarda ni se refleja. Los cuatro
  // dígitos corresponden a la CLABE sintética de src/web/facil_logic.js (FIXTURE_PAYOUT).
  const DEMO_PAYOUT = Object.freeze({
    holder_name: "Cuenta de prueba ISyMarket",
    clabe_last4: "9016",
    pey_bank_account_id: "fxba_demo_prueba_cuenta_01",
  });

  function demoPayoutEntry(pid, updatedAt) {
    return {
      configured: true,
      provider_id: pid,
      pey_bank_account_id: DEMO_PAYOUT.pey_bank_account_id,
      holder_name: DEMO_PAYOUT.holder_name,
      clabe_last4: DEMO_PAYOUT.clabe_last4,
      codi_status: "ACTIVE",
      owner_verified: true,
      live: false,
      demo_fixture: true,
      updated_at: updatedAt || nowIso(),
    };
  }

  function withoutSellerRef({ seller_sku, ...product }) { return product; }

  function migrate(s) {
    // Las referencias del vendedor nunca viajan con las fichas ni sus versiones.
    for (const site of s.sites || []) {
      for (const product of site.products || []) {
        if (product.seller_sku) {
          ((s.sellerRefs ||= {})[site.id] ||= {})[product.sku] = product.seller_sku;
          delete product.seller_sku;
        }
      }
    }
    s.customers ||= {};
    s.orders ||= {};
    s.sites ||= [];
    for (const site of s.sites) {
      site.updated_at ||= site.created_at || nowIso();
      site.published_version ||= site.live_version || 0;
      site.published_version_id ||= site.current_version_id || site.versions?.find((v) => v.status === "PUBLISHED")?.id || null;
      site.versions ||= [];
      site.versions.forEach((version, index) => {
        version.n ||= version.version || site.versions.length - index;
        version.live = version.id === site.published_version_id || (version.live === true && !site.published_version_id);
      });
      site.n ||= Math.max(site.published_version || 0, ...site.versions.map((v) => v.n), 1);
      site.orders ||= [];
    }
    for (const order of Object.values(s.orders)) {
      order.channel ||= order.customer_id ? "POS" : (order.store ? "ONLINE" : "POS");
      order.paid_cents ??= order.status === "PAID" ? order.total_cents : 0;
      order.balance_cents = order.status === "OPEN" ? order.total_cents - order.paid_cents : 0;
      order.payments ||= order.payment ? [order.payment] : [];
      // JSON storage splits shared references. Keep the current charge and history in sync.
      if (order.payment) {
        const index = order.payments.findIndex((pay) => pay.id === order.payment.id);
        if (index >= 0) order.payments[index] = order.payment;
        else order.payments.unshift(order.payment);
      }
    }
    // Privacidad: no arrastra payout_accounts legados de esta demo al recargar o guardar.
    // Si un visitante llegó a teclear datos bancarios reales antes de este candado, aquí
    // se descartan; la cuenta queda configurada solo con la ficticia fija (o se omite si
    // nunca se configuró). Usuarios, cuentas, tiendas, pedidos y clientela pasan intactos.
    if (s.payout_accounts && typeof s.payout_accounts === "object") {
      for (const pid of Object.keys(s.payout_accounts)) {
        const acct = s.payout_accounts[pid];
        const canonical = demoPayoutEntry(pid, nowIso());
        const identical = acct && typeof acct === "object"
          && acct.configured === canonical.configured
          && acct.holder_name === canonical.holder_name
          && acct.clabe_last4 === canonical.clabe_last4
          && acct.pey_bank_account_id === canonical.pey_bank_account_id
          && acct.codi_status === canonical.codi_status
          && acct.live === canonical.live
          && Object.keys(acct).every((k) => k in canonical);
        if (!identical) {
          s.payout_accounts[pid] = canonical;
          s.__payout_scrubbed = true;
        }
      }
    }
    return s;
  }

  // Espejo demo del contrato público de commerce/sites.ts (publishedMediaUrl): sólo
  // pasan /media/, https y, porque la demo entrega sus imágenes como data:image/, las
  // data:image. Todo lo demás llega como null, igual que en el servidor real.
  function publishedMediaUrl(v) {
    if (typeof v !== "string" || !v) return null;
    if (v.startsWith("/media/") || v.startsWith("https://") || v.startsWith("data:image/")) return v;
    return null;
  }

  // Espejo demo de publishedStoreFacets (commerce/sites.ts): tipos (PRODUCT/SERVICE) y
  // categorías distintas por tipo, sólo de lo publicado. kind "SERVICE" explícito;
  // lo demás es PRODUCT (igual que ProductRow del snapshot).
  function storeFacets(products) {
    const types = [];
    const categories = { PRODUCT: [], SERVICE: [] };
    for (const p of Array.isArray(products) ? products : []) {
      if (!p || typeof p !== "object") continue;
      const kind = p.kind === "SERVICE" ? "SERVICE" : "PRODUCT";
      if (!types.includes(kind)) types.push(kind);
      const name = typeof p.category === "string" ? p.category.trim() : "";
      if (name && !categories[kind].includes(name)) categories[kind].push(name);
    }
    return { types, categories };
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = migrate(JSON.parse(raw));
        // El migrate puede haber descartado datos bancarios ajenos: reescribe ya
        // el estado limpio (mismo contenido en cuentas, tiendas y pedidos) para que
        // no queden metadatos previos de payout arrastrándose en localStorage.
        if (s.__payout_scrubbed) { delete s.__payout_scrubbed; save(s); }
        return s;
      }
    } catch {}
    const s = initialState();
    save(s);
    return s;
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }

  // Pre-seed accounts so judges can click around immediately
  try {
    const acc = JSON.parse(localStorage.getItem("ism.accounts") || "{}");
    if (!Object.keys(acc).length) {
      localStorage.setItem("ism.accounts", JSON.stringify({
        lupe_tacos: { token: "ism_demo_lupe_tacos", id: "usr_demolupe00000000000001" },
        cafeteria_luna: { token: "ism_demo_cafeteria_luna", id: "usr_demoluna00000000000002" },
      }));
    }
  } catch {}

  function authUser(state, headers) {
    const h = headers?.get ? (headers.get("authorization") || "") : (headers?.authorization || headers?.Authorization || "");
    const tok = h.replace(/^Bearer\s+/i, "").trim();
    const list = Object.values(state.users);
    return tok ? list.find((x) => x.token === tok) : list[0];
  }

  function jsonRes(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  function orderView(order) {
    order.paid_cents ??= order.status === "PAID" ? order.total_cents : 0;
    order.balance_cents = order.status === "OPEN" ? Math.max(0, order.total_cents - order.paid_cents) : 0;
    order.channel ||= order.customer_id ? "POS" : (order.store ? "ONLINE" : "POS");
    order.payments ||= order.payment ? [order.payment] : [];
    return order;
  }

  // Guardar únicamente referencias pequeñas en el catálogo. Los archivos de
  // prueba viven en este navegador. Los blob: se reconstruyen al volver a entrar.
  const mediaUrls = new Map();
  window.isymarketDemoMediaUrl = path => mediaUrls.get(path) || path;
  async function catalogFile(siteId, path, file) {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open(KEY + ".catalog." + BASE, 1);
      open.onupgradeneeded = () => open.result.createObjectStore("files");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const blob = await new Promise((resolve, reject) => {
        const tx = db.transaction("files", file ? "readwrite" : "readonly");
        const files = tx.objectStore("files");
        const req = file ? files.put(file, [siteId, path]) : files.get([siteId, path]);
        tx.oncomplete = () => resolve(file || req.result);
        tx.onabort = () => reject(tx.error);
      });
      if (blob && !mediaUrls.has(path)) mediaUrls.set(path, URL.createObjectURL(blob));
    } finally { db.close(); }
  }
  async function loadCatalogFiles(site) {
    // Toda foto de la galería (image_urls) además de portada y video: la ficha del
    // comprador necesita todos los archivos del catálogo en este navegador.
    const paths = new Set((site.products || []).flatMap(x => [x.image_url, ...(Array.isArray(x.image_urls) ? x.image_urls : []), x.video_url]));
    for (const path of paths) {
      if (!/^\/media\/med_[a-zA-Z0-9_-]{8,40}\.(jpg|png|webp|mp4|webm)$/.test(path) || mediaUrls.has(path)) continue;
      // Un archivo borrado por el navegador no impide abrir los demás productos.
      await catalogFile(site.id, path).catch(() => {});
    }
  }
  async function uploadCatalogFile(siteId, role, file) {
    const video = role === "product_video";
    const types = video ? { "video/mp4": "mp4", "video/webm": "webm" }
      : { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    const ext = Object.hasOwn(types, file?.type) && types[file.type];
    if (!ext || !file.size || file.size > (video ? 7 : 5) * 1024 * 1024)
      return jsonRes({ error: { message: "Revisa el tipo y el tamaño del archivo." } }, 400);
    const id = rnd("med");
    const url = "/media/" + id + "." + ext;
    try {
      await catalogFile(siteId, url, file);
      return jsonRes({ id, url }, 201);
    } catch {
      return jsonRes({ error: { message: "No se pudo guardar el archivo en este navegador. Revisa el espacio disponible." } }, 507);
    }
  }

  // Catálogo congelado al construir una versión (igual que site_versions.products del
  // servidor real): la copia de la vista previa/publicación conserva sus fotos aunque el
  // borrador cambie después. Antes se guardaba la referencia viva y se mutaban las publicadas.
  const snapshotCatalog = (s) => ({ spec: JSON.parse(JSON.stringify(s.spec || {})), products: JSON.parse(JSON.stringify(s.products || [])) });

  const origFetch = window.fetch.bind(window);

  // ---- Zona por código postal: catálogo Sepomex congelado, igual que la API ----
  // Misma correspondencia que src/market/cp.ts + src/data/cp_catalog.txt: primera
  // fila por CP, ceros iniciales como texto, estado resuelto con zonas_mx.js.
  // Catálogo.no disponible => 503 (el recorrido ofrece estado/municipio); CP ausente
  // => 404 honesto. Nunca demo:true ni lugares inventados.
  let cpCatalog = null; // { rows: Map<cp, {cp,municipio,estado,c_estado}>, zonas }
  async function ensureCpCatalog() {
    if (cpCatalog) return cpCatalog;
    const res = await origFetch(u("cp_catalog.txt"), { cache: "force-cache" });
    if (!res.ok) throw new Error("cp catalog HTTP " + res.status);
    const text = await res.text();
    const mod = await import(u("zonas_mx.js"));
    const stateNames = new Map(mod.ZONAS_MX.map((z) => [String(z.id), z.label]));
    const rows = new Map();
    for (const line of text.split("\n")) {
      const t = line.trim();
      if (!/^\d{5}\|/.test(t)) continue;
      const [cp, mun, cEdo] = t.split("|");
      if (!cp || !mun || !cEdo) continue;
      // Un CP pertenece a un municipio (rara vez comparte): primera fila, como la API.
      if (!rows.has(cp)) rows.set(cp, { cp, municipio: mun, estado: stateNames.get(cEdo) ?? "", c_estado: cEdo });
    }
    cpCatalog = { rows, zonas: mod.ZONAS_MX };
    return cpCatalog;
  }

  async function cpLookup(cp) {
    let catalog;
    try {
      catalog = await ensureCpCatalog();
    } catch {
      // Indisponibilidad del catálogo: 503 para disparar la alternativa manual honesta.
      return jsonRes({ error: { code: "UNAVAILABLE", message: "no pude cargar el catálogo de códigos postales; elige tu estado y municipio" } }, 503);
    }
    const hit = catalog.rows.get(cp);
    if (!hit || !hit.estado) return jsonRes({ error: { code: "NOT_FOUND", message: "ese código postal no está en el catálogo oficial; revísalo o elige tu estado y municipio" } }, 404);
    return jsonRes(hit);
  }

  window.fetch = async function (input, init) {
    const urlStr = typeof input === "string" ? input : input?.url || "";
    const parsed = new URL(urlStr, location.href);
    const p = parsed.pathname.replace(BASE, "") || "/";
    if (!p.startsWith("/v1/")) return origFetch(input, init);

    const method = (init?.method || (typeof input !== "string" && input?.method) || "GET").toUpperCase();
    let body = {};
    if (init?.body && typeof init.body === "string") {
      try { body = JSON.parse(init.body); } catch {}
    }
    const state = load();
    const me = authUser(state, new Headers(init?.headers || input?.headers || {}));
    if (!me && !p.startsWith("/v1/public/") && !["/v1/config", "/v1/health", "/v1/users"].includes(p)) {
      return jsonRes({ error: "invalid_session" }, 401);
    }

    // Config & health
    if (p === "/v1/health") return jsonRes({ ok: true, service: "isymarket-pages-demo", time: nowIso() });
    if (p === "/v1/config") {
      return jsonRes({
        dev_signup: true,
        browser_demo: true,
        catalog_batch: true,
        seller_skus: true,
        market_cover_art: true,
        style_cover_art: true,
        payments_real: false,
        payments_mode: "fixture",
        demo_store: "tacos-lupe",
        video_url: null,
        video_embed: false,
        payments_live: false,
        payments_ready: true,
        payments_banner: "DEMO EN NAVEGADOR (GitHub Pages · MODO PRUEBA): cobros CoDi sintéticos sin mover dinero real.",
        studio_available: false,
        workbench: { enabled: false, backends: [] },
      });
    }

    // Users & Me
    if (p === "/v1/users" && method === "POST") {
      const handle = String(body.handle || "comercio_" + Math.floor(Math.random() * 900 + 100)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!state.users[handle]) {
        state.users[handle] = { id: rnd("usr"), handle, display_name: body.display_name || handle, token: "ism_demo_" + handle + "_" + Math.random().toString(36).slice(2, 8) };
        save(state);
      }
      const user = state.users[handle];
      return jsonRes({ user: { id: user.id, handle: user.handle, display_name: user.display_name || user.handle }, token: user.token }, 201);
    }
    if (p === "/v1/me") {
      const provs = state.providers.filter((x) => x.user_id === me.id);
      return jsonRes({ user: { id: me.id, handle: me.handle, display_name: me.display_name || me.handle }, providers: provs });
    }

    // Marketplace tasks & services
    if (p === "/v1/tasks" && method === "GET") return jsonRes(state.tasks);
    if (p === "/v1/tasks" && method === "POST") {
      const t = { id: rnd("tsk"), buyer_id: me.id, buyer_handle: me.handle, ...body, status: "OPEN", created_at: nowIso() };
      state.tasks.unshift(t); save(state); return jsonRes(t, 201);
    }
    let m;
    if ((m = /^\/v1\/tasks\/([^/]+)$/.exec(p)) && method === "GET") {
      const t = state.tasks.find((x) => x.id === m[1]);
      return t ? jsonRes(t) : jsonRes({ error: "not_found" }, 404);
    }
    if ((m = /^\/v1\/tasks\/([^/]+)\/bids$/.exec(p))) {
      if (method === "GET") return jsonRes(state.bids[m[1]] || []);
      const prov = state.providers.find((x) => x.id === body.provider_id) || state.providers[0];
      const b = { id: rnd("bid"), task_id: m[1], provider_id: prov?.id || "prv_1", provider_name: prov?.display_name || me.handle, provider_kind: prov?.kind || "HUMAN", ...body, status: "PENDING", created_at: nowIso() };
      (state.bids[m[1]] ||= []).push(b); save(state); return jsonRes(b, 201);
    }
    if ((m = /^\/v1\/tasks\/([^/]+)\/award$/.exec(p)) && method === "POST") {
      const t = state.tasks.find((x) => x.id === m[1]);
      const b = (state.bids[m[1]] || []).find((x) => x.id === body.bid_id);
      const cid = rnd("ctr");
      const th = "sha256:demo" + Math.random().toString(16).slice(2, 18);
      const c = { id: cid, task_id: m[1], task_title: t?.title || "Encargo", buyer_id: me.id, provider_id: b?.provider_id, status: "PROPOSED", work_status: "NOT_STARTED", active_version: null, latest_version: 1, amount_cents: b?.amount_cents || 10000, currency: "MXN", versions: [{ version: 1, terms_hash: th, amount_cents: b?.amount_cents || 10000, eta_days: b?.eta_days || 3, signed_by: [], created_at: nowIso() }], deliveries: [], payments: [], events: [{ type: "CONTRACT_PROPOSED", at: nowIso() }] };
      if (t) t.status = "AWARDED";
      state.contracts.unshift(c); save(state); return jsonRes(c, 201);
    }
    if (p === "/v1/services" && method === "GET") return jsonRes(state.services);
    if (p === "/v1/services" && method === "POST") {
      const prov = state.providers.find((x) => x.id === body.provider_id) || state.providers[0];
      const s = { id: rnd("srv"), provider_name: prov?.display_name || me.handle, provider_kind: prov?.kind || "HUMAN", ...body, created_at: nowIso() };
      state.services.unshift(s); save(state); return jsonRes(s, 201);
    }
    if (p === "/v1/providers" && method === "POST") {
      const pr = { id: rnd("prv"), user_id: me.id, ...body, created_at: nowIso() };
      state.providers.push(pr); save(state); return jsonRes(pr, 201);
    }
    if ((m = /^\/v1\/providers\/([^/]+)\/payout-account\/refresh$/.exec(p)) && method === "POST") {
      const pid = m[1];
      state.payout_accounts ||= {};
      const acct = state.payout_accounts[pid];
      if (!acct) return jsonRes({ error: { code: "NOT_FOUND", message: "payout account not configured" } }, 404);
      acct.codi_status = "ACTIVE";
      acct.owner_verified = true;
      acct.updated_at = nowIso();
      save(state);
      return jsonRes(acct);
    }
    if ((m = /^\/v1\/providers\/([^/]+)\/payout-account$/.exec(p))) {
      const pid = m[1];
      state.payout_accounts ||= {};
      if (method === "GET") {
        return jsonRes(state.payout_accounts[pid] || { configured: false, provider_id: pid, pey_bank_account_id: null, holder_name: null, clabe_last4: null, codi_status: null, owner_verified: false, updated_at: null });
      }
      if (method === "POST") {
        // Privacidad de la demo estática: se ignora por completo el cuerpo enviado por
        // el visitante (clabe, holder_name, pey_bank_account_id). Nunca se validan,
        // guardan ni devuelven datos bancarios ajenos; solo existe la cuenta ficticia
        // fija DEMO_PAYOUT, para mantener la simulación y el flujo de creación.
        // El flujo real con datos propios vive en el servidor de producción, no aquí.
        const entry = demoPayoutEntry(pid, nowIso());
        state.payout_accounts[pid] = entry;
        save(state);
        return jsonRes(entry, 201);
      }
    }

    // Contracts & contract payments
    if (p === "/v1/contracts" && method === "GET") return jsonRes(state.contracts);
    if ((m = /^\/v1\/contracts\/([^/]+)$/.exec(p)) && method === "GET") {
      const c = state.contracts.find((x) => x.id === m[1]);
      return c ? jsonRes(c) : jsonRes({ error: "not_found" }, 404);
    }
    if ((m = /^\/v1\/contracts\/([^/]+)\/payments$/.exec(p))) {
      const c = state.contracts.find((x) => x.id === m[1]);
      if (!c) return jsonRes({ error: "not_found" }, 404);
      if (method === "GET") return jsonRes(c.payments || []);
      const pid = rnd("pay");
      const pay = { id: pid, contract_id: c.id, method: body.method || "QR", amount_cents: c.amount_cents, status: "AWAITING_BANK", live: false, qr_image: qrSvgDataUri("codi://demo/" + pid), expires_at: new Date(Date.now() + 15 * 60000).toISOString(), created_at: nowIso() };
      c.payments = [pay, ...(c.payments || [])]; save(state); return jsonRes(pay, 201);
    }
    if ((m = /^\/v1\/dev\/fixture\/payments\/([^/]+)\/confirm$/.exec(p)) && method === "POST") {
      for (const c of state.contracts) {
        const pay = (c.payments || []).find((x) => x.id === m[1]);
        if (pay) { pay.status = "CONFIRMED"; c.status = "CLOSED"; save(state); return jsonRes(pay); }
      }
      return jsonRes({ error: "not_found" }, 404);
    }

    // Sites & Studio / Modo Fácil
    if (p === "/v1/sites" && method === "GET") {
      return jsonRes(state.sites.filter(site => site.owner_id === me.id)
        .map(site => ({ ...site, name: site.spec?.name || site.name || site.slug })));
    }
    const owned = /^\/v1\/sites\/([^/]+)/.exec(p);
    if (owned && !state.sites.some(site => site.id === owned[1] && site.owner_id === me.id)) {
      return jsonRes({ error: "not_found" }, 404);
    }
    if (p === "/v1/sites" && method === "POST") {
      const slug = (body.slug || "mi-tienda-" + Math.floor(Math.random() * 900 + 100)).toLowerCase().replace(/[^a-z0-9-]/g, "-");
      if (state.sites.some((s) => s.slug === slug)) return jsonRes({ error: "slug_taken" }, 409);
      const id = rnd("sit");
      const created = nowIso();
      const orderUrl = u("tienda.html?slug=" + encodeURIComponent(slug));
      const site = { id, owner_id: me.id, provider_id: body.provider_id || state.providers[0]?.id, slug, status: "DRAFT", url: null, order_url: orderUrl, spec: { name: body.name || "Mi negocio", business_giro: body.business_giro || "", tagline: body.tagline || "", about: body.about || "", theme: body.theme || "clean-commerce", cover_url: body.cover_url || "", cover_art: body.cover_art || "", accent: body.accent || "#0d5c50", contact: body.contact || {}, faq: body.faq || [] }, products: [], versions: [], orders: [], n: 0, published_version: 0, published_version_id: null, created_at: created, updated_at: created };
      state.sites.unshift(site); save(state); return jsonRes(site, 201);
    }
    if (p === "/v1/studio/templates" && method === "GET") {
      return jsonRes({ templates: [
        { id: "clean-commerce", name: "Comercio Limpio", summary: "Catálogo claro con cobro CoDi directo" },
        { id: "editorial-luxury", name: "Editorial Cálido", summary: "Tipografía Fraunces para panaderías y cafés" },
        { id: "bold-street", name: "Urbano Oscuro", summary: "Alto contraste para marcas independientes" },
      ] });
    }
    if ((m = /^\/v1\/sites\/([^/]+)$/.exec(p)) && method === "GET") {
      const s = state.sites.find((x) => x.id === m[1]);
      if (s) await loadCatalogFiles(s);
      if (s && s.owner_id === me.id && parsed.searchParams.get("seller_skus") === "1") {
        return jsonRes({ ...s, seller_skus: state.sellerRefs?.[s.id] || {} });
      }
      return s ? jsonRes(s) : jsonRes({ error: "not_found" }, 404);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/products\/batch$/.exec(p)) && method === "POST") {
      const site = state.sites.find(x => x.id === m[1] && x.owner_id === me.id);
      const rows = body.products;
      if (!site) return jsonRes({ error: "not_found" }, 404);
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > 10) {
        return jsonRes({ error: { message: "Agrega de 1 a 10 publicaciones por lote." } }, 400);
      }
      const keys = new Set();
      for (const row of rows) {
        const photos = row?.image_urls;
        if (!/^LOTE-[0-9A-Z-]{18}$/.test(row?.sku) || keys.has(row.sku) ||
            typeof row.name !== "string" || !row.name.trim() || row.name.length > 80 ||
            !Number.isInteger(row.price_cents) || row.price_cents < 1 || row.price_cents > 10_000_000 ||
            !["PRODUCT", "SERVICE"].includes(row.kind) || !Array.isArray(photos) || photos.length > 10 ||
            photos.some(url => !/^\/media\/med_[a-zA-Z0-9_-]{8,40}\.(jpg|png|webp)$/.test(String(url))) ||
            (photos[0] || "") !== row.image_url) {
          return jsonRes({ error: { message: "Revisa los datos y las fotos del lote." } }, 400);
        }
        if (row.seller_sku != null && (typeof row.seller_sku !== "string" || row.seller_sku.length > 64)) {
          return jsonRes({ error: { message: "Revisa el SKU privado." } }, 400);
        }
        keys.add(row.sku);
      }
      const current = site.products || [];
      const overlap = current.filter(row => keys.has(row.sku));
      if (overlap.length) {
        if (rows.every(row => overlap.some(saved => Object.keys(row).every(key => JSON.stringify(key === "seller_sku" ? state.sellerRefs?.[site.id]?.[row.sku] : saved[key]) === JSON.stringify(row[key]))))) {
          return jsonRes({ products: current }, 201);
        }
        return jsonRes({ error: { message: "Una de las publicaciones ya está en el catálogo." } }, 409);
      }
      if (current.filter(row => row.active !== false).length + rows.length > 200) {
        return jsonRes({ error: { message: "La tienda admite hasta 200 publicaciones." } }, 400);
      }
      for (const row of rows) {
        if (row.seller_sku) ((state.sellerRefs ||= {})[site.id] ||= {})[row.sku] = row.seller_sku;
      }
      site.products = [...current, ...rows.map(row => ({ ...withoutSellerRef(row), active: true, shippable: row.kind === "PRODUCT", variants: [] }))];
      site.updated_at = nowIso();
      if (!save(state)) return jsonRes({ error: { message: "No hay espacio para guardar el catálogo." } }, 507);
      return jsonRes({ products: site.products }, 201);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/products$/.exec(p)) && method === "POST") {
      const s = state.sites.find((x) => x.id === m[1]);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      s.products = (body.products || []).map(withoutSellerRef); s.updated_at = nowIso();
      if (!save(state)) return jsonRes({ error: { message: "No hay espacio para guardar el catálogo en el navegador." } }, 507);
      return jsonRes({ products: s.products });
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/spec$/.exec(p)) && method === "POST") {
      const s = state.sites.find((x) => x.id === m[1]);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      s.spec = { ...s.spec, ...body }; s.updated_at = nowIso(); save(state); return jsonRes(s);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/versions$/.exec(p))) {
      const s = state.sites.find((x) => x.id === m[1]);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      if (method === "GET") return jsonRes(s.versions || []);
      const n = Math.max(s.n || 0, ...(s.versions || []).map((x) => x.n || x.version || 0)) + 1;
      const v = { id: rnd("ver"), version: n, n, live: false, status: "DRAFT", build_sha256: "demo" + Date.now().toString(16), created_at: nowIso() };
      v.preview_url = BASE + "/tienda.html?slug=" + encodeURIComponent(s.slug) + "&preview=" + v.id;
      state.previews ||= {};
      if (s.published_version_id && s.published_catalog) state.previews[s.published_version_id] ||= s.published_catalog;
      state.previews[v.id] = snapshotCatalog(s);
      s.n = v.n; s.updated_at = v.created_at;
      s.versions = [v, ...(s.versions || [])];
      if (!save(state)) return jsonRes({ error: { message: "No hay espacio para guardar esta vista previa." } }, 507);
      return jsonRes(v, 201);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/versions\/([^/]+)\/preview$/.exec(p)) && method === "POST") {
      const s = state.sites.find(x => x.id === m[1]);
      if (!s.versions.some(v => v.id === m[2]) || !state.previews?.[m[2]])
        return jsonRes({ error: { message: "Esta versión aún no tiene una vista previa guardada." } }, 404);
      return jsonRes({ preview_url: BASE + "/tienda.html?slug=" + encodeURIComponent(s.slug) + "&preview=" + m[2] });
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/publish$/.exec(p)) && method === "POST") {
      const s = state.sites.find((x) => x.id === m[1]);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      // El editor publica la copia elegida. El alta rápida publica su borrador directamente.
      const selected = s.versions.find(v => v.id === body.version_id);
      if (body.version_id && (!selected || !state.previews?.[selected.id]))
        return jsonRes({ error: { message: "Genera otra vista previa antes de publicar." } }, 409);
      s.status = "PUBLISHED";
      const next = (s.n || 0) + 1;
      const published = selected || { id: rnd("ver"), n: next, version: next, status: "PUBLISHED", created_at: nowIso() };
      s.n = Math.max(s.n || 0, published.n);
      s.published_catalog = selected ? state.previews[selected.id] : snapshotCatalog(s);
      for (const version of s.versions || []) version.live = version.id === published.id;
      published.status = "PUBLISHED";
      published.n ||= s.published_version || s.live_version;
      published.live = true;
      s.live_version = s.published_version = published.n;
      if (!s.versions?.includes(published)) s.versions = [published, ...(s.versions || [])];
      s.published_version_id = published.id;
      s.current_version_id = published.id;
      s.updated_at = nowIso();
      s.url = publicStoreUrl(s.slug);
      s.order_url = u("tienda.html?slug=" + encodeURIComponent(s.slug));
      if (!save(state)) return jsonRes({ error: { message: "No hay espacio para publicar estos cambios." } }, 507);
      return jsonRes({ status: "PUBLISHED", version: s.live_version, n: s.n, published_version: s.published_version, published_version_id: s.published_version_id, url: s.url, order_url: s.order_url, build_sha256: "9cd80c3demo" }, 201);
    }
    // La campana del panel consulta notificaciones cada 10 s. La demo no genera avisos
    // (sus pedidos se crean desde la tienda y se ven en la lista de pedidos), así que
    // responde vacío en la misma forma que el servidor: sin esto el panel truena.
    if ((m = /^\/v1\/sites\/([^/]+)\/notifications$/.exec(p)) && method === "GET") {
      return jsonRes({ notifications: [], pending_requests: 0, unread: 0 });
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/notifications\/([^/]+)\/read$/.exec(p)) && method === "POST") {
      return jsonRes({ id: m[2], read: true, status: "READ" });
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/orders$/.exec(p)) && method === "GET") {
      const s = state.sites.find((x) => x.id === m[1]);
      return jsonRes(Object.values(state.orders).filter((o) => o.site_id === s?.id).map(orderView));
    }
    // The dashboard's numbers. Everything here derives from the orders this demo already
    // holds, and it keeps the same honesty as the server: nothing confirmed by a bank is
    // claimed, and gross profit stays null because no cost is known.
    if ((m = /^\/v1\/sites\/([^/]+)\/accounting\/summary$/.exec(p)) && method === "GET") {
      const s = state.sites.find((x) => x.id === m[1]);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      const mine = Object.values(state.orders).filter((o) => o.site_id === s.id);
      const live = mine.filter((o) => o.status !== "CANCELLED");
      const ordered = live.reduce((n, o) => n + (o.total_cents || 0), 0);
      const simulated = live.reduce((n, o) => n + (orderView(o).paid_cents || 0), 0);
      return jsonRes({
        site_id: s.id,
        currency: "MXN",
        range: { from: new URLSearchParams(location.search).get("from"), to: null },
        metrics: {
          ordered_cents: ordered,
          collected_confirmed_cents: 0,
          collected_simulated_cents: simulated,
          receivable_cents: ordered - simulated,
          discounts_cents: 0,
          refunds_cents: 0,
          expenses_cents: 0,
          known_cogs_cents: 0,
          gross_profit_cents: null,
        },
        cost_coverage: ordered === 0 ? "NONE" : "UNKNOWN",
        orders_with_unknown_cost: live.length,
        disclaimer: "Demostración en el navegador: cifras sintéticas, sin valor contable.",
      });
    }
    // Caja + libreta de clientela. All amounts are derived from simulated order settlements.
    if ((m = /^\/v1\/sites\/([^/]+)\/customers(?:\/([^/]+))?$/.exec(p))) {
      const site = state.sites.find((x) => x.id === m[1]);
      if (!site) return jsonRes({ error: "not_found" }, 404);
      const siteCustomers = Object.values(state.customers).filter((c) => c.site_id === site.id);
      const summarize = (c) => {
        const orders = Object.values(state.orders).filter((o) => o.site_id === site.id && o.customer_id === c.id);
        const open = orders.filter((o) => o.status === "OPEN");
        return { ...c, open_orders: open.length, outstanding_cents: open.reduce((n, o) => n + orderView(o).balance_cents, 0), next_due_at: open.map((o) => o.due_at).filter(Boolean).sort()[0] || null };
      };
      if (method === "GET" && m[2]) {
        const c = state.customers[m[2]];
        if (!c || c.site_id !== site.id) return jsonRes({ error: "not_found" }, 404);
        const summary = summarize(c);
        return jsonRes({ ...summary, orders: Object.values(state.orders).filter((o) => o.site_id === site.id && o.customer_id === c.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(orderView) });
      }
      if (method === "GET") return jsonRes({ customers: siteCustomers.map(summarize).sort((a, b) => a.display_name.localeCompare(b.display_name)) });
      if (method === "POST") {
        const display_name = String(body.display_name || "").trim().slice(0, 80);
        if (!display_name) return jsonRes({ error: { message: "Escribe el nombre o apodo" } }, 400);
        const customer = { id: rnd("cus"), site_id: site.id, display_name, contact: String(body.contact || "").trim().slice(0, 60), note: String(body.note || "").trim().slice(0, 200), created_at: nowIso(), updated_at: nowIso() };
        state.customers[customer.id] = customer; site.updated_at = customer.updated_at; save(state);
        return jsonRes({ ...customer, open_orders: 0, outstanding_cents: 0, next_due_at: null }, 201);
      }
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/pos-orders$/.exec(p)) && method === "POST") {
      const site = state.sites.find((x) => x.id === m[1]);
      if (!site) return jsonRes({ error: "not_found" }, 404);
      if (body.customer_id && state.customers[body.customer_id]?.site_id !== site.id) return jsonRes({ error: { message: "La clienta no pertenece a esta tienda" } }, 400);
      let items = [];
      if (Array.isArray(body.items) && body.items.length) {
        for (const it of body.items) {
          const product = site.products.find((x) => x.sku === it?.sku && x.active !== false);
          if (!product || !Number.isSafeInteger(it.qty) || it.qty < 1 || it.qty > 99) return jsonRes({ error: "invalid_item" }, 400);
          const line = product.price_cents * it.qty;
          items.push({ sku: product.sku, name: product.name, qty: it.qty, unit_price_cents: product.price_cents, line_cents: line });
        }
      }
      const amount = items.length ? items.reduce((n, x) => n + x.line_cents, 0) : body.amount_cents;
      if (!Number.isSafeInteger(amount) || amount < 100 || amount > 5_000_000) return jsonRes({ error: { message: "El monto debe estar entre $1 y $50,000." } }, 400);
      const order = { id: rnd("ord"), site_id: site.id, status: "OPEN", channel: "POS", currency: "MXN", concept: String(body.concept || "Venta de mostrador").slice(0, 120), customer_id: body.customer_id || null, due_at: body.due_at || null, items, subtotal_cents: amount, shipping_cents: 0, tip_cents: 0, total_cents: amount, paid_cents: 0, balance_cents: amount, payment: null, payments: [], store: { slug: site.slug, name: site.spec.name }, created_at: nowIso() };
      state.orders[order.id] = order; site.updated_at = order.created_at; save(state);
      return jsonRes({ order: orderView(order), order_token: "otok_demo_" + order.id }, 201);
    }
    if (/^\/v1\/sites\/[^/]+\/media\/assist$/.test(p) && method === "POST") {
      // Sólo el visor local provee el modelo. Nunca enviar la sesión o la foto original.
      if (location.hostname === "127.0.0.1" && document.querySelector('meta[name="ism-local-assist"]'))
        return origFetch("/__preview/assist", { method, credentials: "omit", redirect: "error",
          headers: { "content-type": "application/octet-stream" }, body: init.body });
      return jsonRes({ error: { message: "Para el encuadre automático y quitar el fondo necesitas la demo con CoDIA local. Aquí puedes recortar y mejorar la foto." } }, 503);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/media$/.exec(p)) && method === "POST") {
      const fd = init?.body;
      const role = fd?.get?.("role");
      if (role === "product" || role === "product_video") return uploadCatalogFile(m[1], role, fd.get("file"));
      const f = fd && typeof fd.get === "function" ? fd.get("file") : null;
      if (f && typeof f.arrayBuffer === "function") {
        const buf = await f.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const mime = f.type || "image/jpeg";
        return jsonRes({ id: rnd("med"), url: `data:${mime};base64,${btoa(bin)}` }, 201);
      }
      return jsonRes({ id: rnd("med"), url: "" }, 201);
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/(document|ledger|assets|media)/.exec(p))) {
      return jsonRes({ ok: true, items: [], revision: 1 });
    }

    // Public Storefront Checkout (/tienda & /pedido)
    if (p === "/v1/public/stores" && method === "GET") {
      // El directorio refleja lo publicAdo (published_catalog), no el borrador.
      return jsonRes(state.sites.map((s) => publishedStore(state, s.slug)).filter(Boolean).map((pub) => ({
        slug: pub.slug, name: pub.spec.name, tagline: pub.spec.tagline,
        logo_url: publishedMediaUrl(pub.spec.logo_url), cover_url: publishedMediaUrl(pub.spec._hero_url),
        order_url: u("tienda.html?slug=" + encodeURIComponent(pub.slug)),
        ...storeFacets((pub.products || []).filter((x) => x.active !== false)),
      })));
    }
    if ((m = /^\/v1\/public\/stores\/([^/]+)$/.exec(p)) && method === "GET") {
      const slug = decodeURIComponent(m[1]);
      const previewId = new URL(location.href).searchParams.get("preview");
      let s = publishedStore(state, slug);
      if (previewId) {
        const site = state.sites.find(x => x.slug === slug);
        const version = site?.versions.find(v => v.id === previewId);
        if (!version || !state.previews?.[previewId]) return jsonRes({ error: { message: "Vista previa no disponible" } }, 404);
        s = { ...state.previews[previewId], id: site.id, slug, preview: version.n };
      }
      if (!s) return jsonRes({ error: { message: "Tienda no encontrada" } }, 404);
      await loadCatalogFiles(s);
      return jsonRes({
        catalog_preview: s.preview, slug: s.slug, name: s.spec.name, tagline: s.spec.tagline, accent: s.spec.accent,
        published_version: s.published_version, site_version_id: s.site_version_id,
        logo_url: publishedMediaUrl(s.spec.logo_url), cover_url: publishedMediaUrl(s.spec._hero_url),
        site_url: s.url,
        // Dynamic demo stores share one screen for the shop window and the cart.
        ...(slug !== "tacos-lupe" ? { storefront: { theme: s.spec.theme, cover_url: s.spec.cover_url, cover_art: s.spec.cover_art } } : {}),
        delivery: { pickup: true, delivery: true, fee_cents: 2500 },
        contact: { email: s.spec.contact?.email || "", phone: s.spec.contact?.phone || "",
          whatsapp: s.spec.contact?.whatsapp || "", address: s.spec.contact?.address || "" },
        products: (s.products || []).filter((x) => x.active !== false).map(withoutSellerRef),
      });
    }
    if ((m = /^\/v1\/sites\/([^/]+)\/accounting\/reconcile$/.exec(p)) && method === "GET") {
      const site = state.sites.find((x) => x.id === m[1]);
      if (!site) return jsonRes({ error: "not_found" }, 404);
      const orders = Object.values(state.orders).filter((o) => o.site_id === site.id);
      // The static demo has no journal. Compare each order to its settlement history.
      let expected = 0, recorded = 0;
      const mismatches = [];
      for (const order of orders) {
        if (order.status === "CANCELLED") continue;
        const collected = order.payments.reduce((n, pay) =>
          n + (pay.status === "CONFIRMED" && pay.settlement ? pay.amount_cents : 0), 0);
        const remaining = order.total_cents - collected;
        expected += order.balance_cents;
        recorded += remaining;
        if (remaining !== order.balance_cents || collected !== order.paid_cents) mismatches.push(order.id);
      }
      return jsonRes({
        ok: mismatches.length === 0, site_id: site.id, currency: "MXN",
        expected_ar_cents: expected, ledger_ar_cents: recorded, ar_mismatch_cents: recorded - expected,
        mismatched_orders: mismatches, disclaimer: "Simulación local. Se comparan los saldos con los pagos de prueba.",
      });
    }
    if ((m = /^\/v1\/public\/stores\/([^/]+)\/orders$/.exec(p)) && method === "POST") {
      const slug = decodeURIComponent(m[1]);
      const s = publishedStore(state, slug);
      if (!s) return jsonRes({ error: { message: "Tienda no encontrada" } }, 404);
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 30) return jsonRes({ error: "invalid_cart" }, 400);
      const items = [];
      for (const it of body.items) {
        const prod = s.products.find((pr) => pr.sku === it?.sku && pr.active !== false);
        const qty = it?.qty;
        if (!prod || !Number.isSafeInteger(qty) || qty < 1 || qty > 99) return jsonRes({ error: "invalid_item" }, 400);
        const line = prod.price_cents * qty;
        items.push({ sku: prod.sku, name: prod.name, variant: it.variant || null, qty, unit_price_cents: prod.price_cents, line_cents: line, line_total_cents: line });
      }
      const subtotal = items.reduce((a, b) => a + b.line_cents, 0);
      const isDel = body.delivery?.mode === "DELIVERY" || body.fulfillment === "DELIVERY";
      const shipping = isDel ? 2500 : 0;
      const tip = body.tip_cents === "" ? 0 : body.tip_cents ?? 0;
      const total = subtotal + shipping + tip;
      if (!Number.isSafeInteger(tip) || tip < 0 || total > 5_000_000) {
        return jsonRes({ error: { code: "INVALID_REQUEST", message: "Revisa el importe de la propina y el total del pedido." } }, 400);
      }
      const oid = rnd("ord");
      const order = {
        id: oid, site_id: s.id, status: "OPEN", channel: "ONLINE", paid_cents: 0, balance_cents: total, currency: "MXN",
        delivery: { mode: isDel ? "DELIVERY" : "PICKUP", address: body.delivery?.address || body.address || "", pickup_address: s.spec.contact?.address || "" },
        subtotal_cents: subtotal, shipping_cents: shipping, tip_cents: tip, total_cents: total,
        items, store: { slug: s.slug, name: s.spec.name, site_url: s.url },
        payment: null, created_at: nowIso(),
      };
      state.orders[oid] = order; s.updated_at = order.created_at; save(state);
      return jsonRes({ order: orderView(order), order_token: "otok_demo_" + oid }, 201);
    }
    // Corrección del resumen pendiente desde la propia tienda: la sesión que creó el pedido
    // (token del pedido guardado en ese navegador) puede actualizarlo mientras siga abierto
    // y NINGÚN cobro se haya iniciado. Pedidos pagados, cancelados, ajenos o con cobro ya
    // iniciado se rechazan: en esos casos la tienda crea un pedido nuevo, igual que siempre.
    // Los montos se recalculan aquí desde el catálogo publicado: el navegador nunca impone
    // precios, propinas ni totales.
    if ((m = /^\/v1\/orders\/([^/]+)$/.exec(p)) && (method === "PUT" || method === "PATCH")) {
      const o = state.orders[decodeURIComponent(m[1])];
      if (!o) return jsonRes({ error: "not_found" }, 404);
      const token = new Headers(init?.headers || {}).get("x-order-token") || "";
      if (token !== "otok_demo_" + o.id) return jsonRes({ error: { code: "FORBIDDEN", message: "Este pedido no se puede editar desde este navegador." } }, 403);
      if (o.status !== "OPEN") return jsonRes({ error: { code: "ORDER_NOT_EDITABLE", message: "Solo un pedido pendiente de pago se puede corregir." } }, 409);
      if (o.payment || (o.payments || []).length || (o.paid_cents || 0) > 0) {
        return jsonRes({ error: { code: "CHARGE_ALREADY_STARTED", message: "Este pedido ya tiene un cobro iniciado. Haz un pedido nuevo." } }, 409);
      }
      const s = publishedStore(state, o.store?.slug);
      if (!s) return jsonRes({ error: "not_found" }, 404);
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > 30) return jsonRes({ error: { code: "INVALID_CART", message: "Revisa los productos de tu carrito." } }, 400);
      const items = [];
      for (const it of body.items) {
        const prod = s.products.find((pr) => pr.sku === it?.sku && pr.active !== false);
        const qty = it?.qty;
        if (!prod || !Number.isSafeInteger(qty) || qty < 1 || qty > 99) return jsonRes({ error: { code: "INVALID_ITEM", message: "Producto o cantidad no válidos." } }, 400);
        const line = prod.price_cents * qty;
        items.push({ sku: prod.sku, name: prod.name, variant: it.variant || null, qty, unit_price_cents: prod.price_cents, line_cents: line, line_total_cents: line });
      }
      const subtotal = items.reduce((a, b) => a + b.line_cents, 0);
      const isDel = body.delivery?.mode === "DELIVERY" || body.fulfillment === "DELIVERY";
      const shipping = isDel ? 2500 : 0;
      const tip = body.tip_cents === "" ? 0 : body.tip_cents ?? 0;
      if (!Number.isSafeInteger(tip) || tip < 0) return jsonRes({ error: { code: "INVALID_REQUEST", message: "Revisa el importe de la propina." } }, 400);
      const total = subtotal + shipping + tip;
      if (total > 5_000_000) return jsonRes({ error: { code: "INVALID_REQUEST", message: "Revisa el total del pedido." } }, 400);
      o.items = items;
      o.delivery = { mode: isDel ? "DELIVERY" : "PICKUP", address: body.delivery?.address || body.address || "", pickup_address: o.delivery?.pickup_address || s.spec.contact?.address || "" };
      o.subtotal_cents = subtotal;
      o.shipping_cents = shipping;
      o.tip_cents = tip;
      o.total_cents = total;
      o.balance_cents = Math.max(0, total - (o.paid_cents || 0));
      o.updated_at = nowIso();
      save(state);
      return jsonRes({ order: orderView(o) });
    }
    if ((m = /^\/v1\/orders\/([^/]+)$/.exec(p)) && method === "GET") {
      const o = state.orders[decodeURIComponent(m[1])];
      return o ? jsonRes(orderView(o)) : jsonRes({ error: "not_found" }, 404);
    }
    if ((m = /^\/v1\/orders\/([^/]+)\/pay$/.exec(p)) && method === "POST") {
      const o = state.orders[decodeURIComponent(m[1])];
      if (!o) return jsonRes({ error: "not_found" }, 404);
      if (o.status !== "OPEN") return jsonRes({ error: "order_closed" }, 409);
      if (o.payment && o.payment.status !== "CONFIRMED" && Date.parse(o.payment.expires_at) > Date.now()) {
        if (body.amount_cents != null && body.amount_cents !== o.payment.amount_cents) {
          return jsonRes({ error: { message: "Ya hay un cobro pendiente por otro importe." } }, 409);
        }
        return jsonRes(o.channel === "POS" ? orderView(o) : o.payment);
      }
      const remaining = orderView(o).balance_cents;
      const amount = body.amount_cents ?? remaining;
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > remaining) return jsonRes({ error: { message: `El abono debe ser de 1 a ${remaining} centavos.` } }, 400);
      const pid = rnd("pay");
      o.payment = {
        id: pid, method: body.method || "QR", status: "REQUESTED", live: false,
        amount_cents: amount,
        qr_image: qrSvgDataUri(`codi://demo-fixture/${o.id}/${amount}`),
        phone_number: body.phone_number || null,
        link_url: u("tienda.html?order=" + encodeURIComponent(o.id)),
        expires_at: new Date(Date.now() + 15 * 60000).toISOString(),
      };
      o.payments = [o.payment, ...(o.payments || [])];
      save(state); return jsonRes(o.channel === "POS" ? orderView(o) : o.payment, 201);
    }
    if ((m = /^\/v1\/dev\/fixture\/orders\/([^/]+)\/pay$/.exec(p)) && method === "POST") {
      const o = state.orders[decodeURIComponent(m[1])];
      if (!o) return jsonRes({ error: "not_found" }, 404);
      if (!o.payment) return jsonRes({ error: "charge_required" }, 409);
      if (o.payment.status === "CONFIRMED") return jsonRes({ order: orderView(o) });
      if (o.status !== "OPEN" || Date.parse(o.payment.expires_at) <= Date.now()) {
        return jsonRes({ error: { message: "Este cobro ya no está disponible." } }, 409);
      }
      o.payment.status = "CONFIRMED";
      o.payment.settlement = { payment_method: o.payment.method === "LINK" ? "CARD" : "CODI", transaction_id: "pey_demo_" + o.payment.id.slice(-8) };
      o.payment.paid_at = nowIso();
      o.paid_cents = (o.paid_cents || 0) + o.payment.amount_cents;
      o.balance_cents = Math.max(0, o.total_cents - o.paid_cents);
      if (o.balance_cents === 0) { o.status = "PAID"; o.paid_at = o.payment.paid_at; }
      save(state); return jsonRes({ order: orderView(o) });
    }
    if ((m = /^\/v1\/orders\/([^/]+)\/refresh$/.exec(p)) && method === "POST") {
      const o = state.orders[decodeURIComponent(m[1])];
      return o ? jsonRes(orderView(o)) : jsonRes({ error: "not_found" }, 404);
    }
    if ((m = /^\/v1\/orders\/([^/]+)\/receipt$/.exec(p)) && method === "GET") {
      const o = state.orders[decodeURIComponent(m[1])];
      if (!o) return jsonRes({ error: "not_found" }, 404);
      if (o.status !== "PAID" || !o.payment?.settlement) return jsonRes({ error: "unpaid_order" }, 409);
      return jsonRes({ receipt_version: 1, mode: "fixture_pages_demo", order: o, verified_by: "browser_simulation" });
    }

    // Zona por CP: catálogo Sepomex congelado, la misma correspondencia que la API
    // (GET /v1/cp/NNNNN y GET /v1/cp/zonas en src/api/server.ts). Cualquier otra
    // consulta de CP cae en 404 honesto, nunca en el genérico demo:true.
    if ((m = /^\/v1\/cp\/(\d{5})$/.exec(p)) && method === "GET") return cpLookup(m[1]);
    if (p === "/v1/cp/zonas" && method === "GET") {
      try {
        return jsonRes({ estados: (await ensureCpCatalog()).zonas });
      } catch {
        return jsonRes({ error: { code: "UNAVAILABLE", message: "no pude cargar el catálogo de códigos postales" } }, 503);
      }
    }
    if (p.startsWith("/v1/cp/")) return jsonRes({ error: { code: "NOT_FOUND", message: "ruta de código postal desconocida" } }, 404);

    // Studio demo agent fallback
    if (/^\/v1\/sites\/[^/]+\/agent\/sessions$/.exec(p)) {
      if (method === "GET") return jsonRes([]);
      const sid = rnd("ses");
      state.sessions[sid] = { id: sid, status: "DONE", prompt: body.prompt || "", reply: "Listo (demo en navegador): en el servidor local de Bun + SQLite el agente CoDIA edita tu DocumentIR y compila nuevas versiones en vivo. También puedes probar el constructor interactivo completo en **Modo Fácil**.", created_at: nowIso() };
      save(state);
      return jsonRes({ session: state.sessions[sid], events: [{ seq: 1, type: "assistant", text: state.sessions[sid].reply }] }, 201);
    }
    if ((m = /^\/v1\/agent\/sessions\/([^/]+)$/.exec(p))) {
      const s = state.sessions[m[1]];
      return s ? jsonRes({ session: s, events: [{ seq: 1, type: "assistant", text: s.reply }] }) : jsonRes({ error: "not_found" }, 404);
    }

    return jsonRes({ ok: true, demo: true });
  };
})();
