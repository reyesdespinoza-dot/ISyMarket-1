// ISyMarket — voz de CoDIA + visual del núcleo de píxeles.
//
// Tres proveedores de voz, sin alta y sin claves:
//  1. Pistas locales (src/web/voz/*.wav) para las preguntas fijas y la pausa:
//     voz neuronal es-MX-DaliaNeural («Dalia», femenina mexicana, cálida y
//     conversacional), generada sin costo con edge-tts desde el guion del
//     repo (scripts/dump_codia_tracks.ts; regeneración documentada en
//     voz-qa, fuera del repo). Se reproducen con Web Audio, así que el
//     núcleo de píxeles recibe la señal REAL (AnalyserNode).
//  2. Eco dinámico con la MISMA Dalia (fase 1 de #27): /v1/codia/tts sintetiza
//     el texto con es-MX-DaliaNeural — idéntico a como se generaron las pistas
//     fijas — y lo cachea por texto en el servidor. CoDIA repite lo que entendió
//     con su propia voz, no con la voz es-ES que el navegador tenga a mano.
//     Requiere ISYMARKET_TTS=edge (o fixture para pruebas); apagado o fallido
//     degrada al punto 3 como antes. El texto del eco son las palabras de la
//     propia persona — no datos de terceros — y con edge viaja al servicio
//     read-aloud de Microsoft igual que los textos fijos. El MP3 llega como
//     Blob directo a Web Audio: una URL blob: la bloquea el CSP de la página.
//  3. Síntesis del navegador (speechSynthesis, es-MX) como respaldo dinámico.
//     El navegador no entrega el audio
//     sintetizado a Web Audio: el núcleo sigue el RITMO de los eventos de palabra
//     (start/boundary/end). Alcance reportado en la demo.
//
// Voces preferidas (configurables en localStorage «ism.codia.voice»; la elección
// manual SIEMPRE gana): 1) Dalia (es-MX, la voz del recorrido), 2) otras mexicanas
// (Sabina/Ximena/Paulina), 3) latinoamericana natural (es-US Paloma, es-CO Salome,
// es-419), 4) español de España y 5) motores robóticos al final. El estilo
// «cheerful» de Dalia es propio de Azure Speech con llave: fuera de alcance sin
// alta; la cadencia amable se logra con puntuación y pausas del texto.
//
// Invariantes: texto siempre por textContent/value, nunca innerHTML. El micrófono
// nunca se usa para medir la voz de CoDIA.

const REC = typeof window !== "undefined"
  ? (typeof window.SpeechRecognition === "function" ? window.SpeechRecognition
    : typeof window.webkitSpeechRecognition === "function" ? window.webkitSpeechRecognition
    : null)
  : null;

export function voiceSupported() {
  return !!REC;
}

/** One active recognizer. React to renders without starting a second microphone session. */
export function continuousDictation({ onText, onStatus, onError, onSpeechActivity }) {
  let turn = null;
  let active = null;
  let restart = null;
  let draining = null;
  const join = (parts) => parts.filter(Boolean).join(" ").trim();

  function pause() {
    if (draining) {
      const cancel = draining;
      draining = null;
      cancel(false);
    }
    turn = null;
    clearTimeout(restart);
    restart = null;
    const previous = active;
    active = null;
    try { previous?.abort(); } catch {}
  }

  function start() {
    if (!turn || active || !REC) return;
    const session = turn;
    const rec = new REC();
    const base = session.confirmed;
    active = rec;
    rec.lang = "es-MX";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onstart = () => { if (active === rec) onStatus("listening"); };
    rec.onspeechstart = () => { if (active === rec) onSpeechActivity?.(true); };
    rec.onspeechend = () => { if (active === rec) onSpeechActivity?.(false); };
    rec.onresult = (event) => {
      if (active !== rec) return;
      const final = [], interim = [];
      for (const result of Array.from(event.results)) {
        const text = result[0]?.transcript?.trim();
        if (text) (result.isFinal ? final : interim).push(text);
      }
      session.confirmed = join([base, ...final]);
      onText(join([session.confirmed, ...interim]), { interim: Boolean(interim.length) });
    };
    rec.onerror = ({ error }) => {
      if (active !== rec || error === "no-speech") return;
      pause();
      onError(error);
    };
    rec.onend = () => {
      if (active !== rec) return;
      if (draining) { draining(true); return; }
      active = null;
      onSpeechActivity?.(false);
      if (turn === session) {
        onStatus("starting");
        restart = setTimeout(start, 360);
      }
    };
    onStatus("starting");
    try { rec.start(); } catch { pause(); onError("audio-capture"); }
  }

  return {
    listen(key, value) {
      if (!REC || turn?.key === key) return;
      pause();
      turn = { key, confirmed: value.trim() };
      start();
    },
    finish() {
      const rec = active;
      if (!rec?.stop) { pause(); return Promise.resolve(true); }
      return new Promise(resolve => {
        const timer = setTimeout(() => draining?.(true), 450);
        draining = (finished) => {
          clearTimeout(timer);
          draining = null;
          if (finished) pause();
          resolve(finished);
        };
        try { rec.stop(); } catch { draining?.(true); }
      });
    },
    pause,
  };
}

// Voces cálidas preferidas por nombre (Dalia es la voz del recorrido).
const VOICE_PREFS = [
  "dalia", "ximena", "sabina", "paulina", "paloma", "mónica", "monica", "elvira",
];

// Sólo «es» o «es-*» / «es_*» (anclado al inicio): el viejo filtro /es/i dejaba
// pasar cualquier etiqueta que contuviera «es» en cualquier posición. Aquí nada
// que no arranque en español pasa.
const SPANISH_LANG = /^es([_-]|$)/i;

// Latinoamérica: es-419 (genérico) más variantes regionales.
const LATAM_LANG = /^es[-_](419|us|ar|bo|cl|co|cr|do|ec|gt|hn|ni|pa|py|pe|pr|sv|uy|ve)$/;

// Motores robóticos / hablado sintético: últimos en la fila, aunque sean es-MX.
const ROBOTIC_MARK = /espeak|mbrola|festival|pico|flite|piper|compact/;

export function codiaVoiceText(text) {
  // «CoDi» se dice Codi (Kó-di), nunca se deletrea; «Pey» se lee Pey en
  // español por reglas de grafo-fonema (p-ey -> pei), no hace cambio.
  return String(text || "").replace(/\bcodi\b/gi, "Códi");
}

function speechVoices() {
  try {
    return typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis.getVoices() || [] : [];
  } catch {
    return [];
  }
}

/**
 * Orden de preferencia del respaldo (todas las voces son españolas):
 *  1. Dalia (es-MX, la voz del recorrido) · 2. otras mexicanas ·
 *  3. latinoamericana natural · 4. español de España · 5. robóticas al final.
 * La región domina: los bonus de nombre/calidad suman menos que el hueco entre
 * regiones, así ninguna voz de España o sintética se cuela antes de una mexicana.
 */
function scoreVoice(v) {
  const name = String(v.name || "").toLowerCase();
  const lang = String(v.lang || "").toLowerCase().replace("_", "-");
  let score = 0;
  if (lang === "es-mx") score += 320; // México primero
  else if (LATAM_LANG.test(lang)) score += 200; // resto de Latinoamérica
  else if (SPANISH_LANG.test(lang)) score += 60; // España y demás «es-*»
  if (name.includes("dalia")) score += 70; // la voz del recorrido
  else if (VOICE_PREFS.some((p) => name.includes(p))) score += 50; // nombre cálido
  if (name.includes("natural") || name.includes("online")) score += 40; // neuronal
  if (name.includes("female") || name.includes("mujer")) score += 10;
  if (ROBOTIC_MARK.test(name)) score -= 400; // robótica: última opción aunque sea es-MX
  return score;
}

/** La voz es-MX femenina cálida disponible, o null. Respeta la elección guardada. */
let cachedVoice = null; // se limpia cuando el navegador agrega voces (carga tardía)
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  try {
    window.speechSynthesis.addEventListener?.("voiceschanged", () => { cachedVoice = null; });
  } catch {}
}

export function pickCodiaVoice() {
  if (cachedVoice) return cachedVoice;
  const cfg = codiaVoiceConfig();
  const voices = speechVoices().filter((v) => SPANISH_LANG.test(String(v.lang || "")));
  if (!voices.length) return null; // voces aún no cargadas: se reintenta en la próxima locución
  let chosen = null;
  if (cfg.voiceName) chosen = voices.find((v) => v.name === cfg.voiceName) || null;
  cachedVoice = chosen || voices.slice().sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || null;
  return cachedVoice;
}

export function listCodiaVoices() {
  return speechVoices()
    .filter((v) => SPANISH_LANG.test(String(v.lang || "")))
    .map((v) => ({ name: v.name, lang: v.lang }));
}

const CONFIG_KEY = "ism.codia.voice";

export function codiaVoiceConfig() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || "{}");
    return {
      provider: raw.provider === "wav" || raw.provider === "speech" ? raw.provider : "auto",
      voiceName: typeof raw.voiceName === "string" ? raw.voiceName : "",
    };
  } catch {
    return { provider: "auto", voiceName: "" };
  }
}

export function setCodiaVoiceConfig(patch) {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({ ...codiaVoiceConfig(), ...patch }));
  } catch {}
  cachedVoice = null; // la elección cambió: se vuelve a escoger en la próxima locución
}

// ---------- Pistas locales (preguntas fijas y pausa) ----------

// Versión de las pistas: al regenerar la voz se sube este número para que el
// caché HTTP del navegador no entregue WAVs de la voz anterior tras desplegar.
// (La caché en memoria `trackCache` sólo guarda EXISTENCIA por sesión y no
// necesita invalidación: cada carga de página vuelve a preguntar al servidor.)
const TRACK_VERSION = "dalia-v2";

const trackCache = new Map(); // id -> true | false

/** ¿Existe la pista local de este turno? (HEAD una sola vez, luego caché) */
export async function codiaTrack(id, { bundled = false } = {}) {
  const url = `${new URL(`./voz/${id}.wav`, import.meta.url).href}?v=${TRACK_VERSION}`;
  if (bundled) return url;
  if (trackCache.has(id)) return trackCache.get(id) ? url : null;
  try {
    const res = await fetch(url, { method: "HEAD" });
    const ok = res.ok;
    trackCache.set(id, ok);
    return ok ? url : null;
  } catch {
    trackCache.set(id, false);
    return null;
  }
}

// ---------- Eco dinámico con la misma Dalia (fase 1 de #27) ----------

// El texto que CoDIA repite (eco «¿es correcto?», seguimientos) suena con la
// MISMA voz del recorrido: el servidor lo sintetiza con es-MX-DaliaNeural y lo
// cachea por texto (ISYMARKET_TTS=edge; fixture en pruebas). Apagado o fallido
// => null y la pantalla degrada a la síntesis del navegador, como siempre.
// El audio se entrega como Blob: crearle una URL blob: y pedirle un fetch
// haría saltar el CSP de la página (default-src 'self') y caer de vuelta al
// respaldo — exactamente el fallo que pintaba a CoDIA con otra voz.
const ttsCache = new Map(); // texto -> Blob con el MP3 (solo aciertos)

/** Audio Dalia para un texto dinámico, o null si el servidor no lo tiene. */
export async function codiaTtsTrack(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 280) return null; // mismo límite que el endpoint (MAX_TTS_CHARS)
  if (ttsCache.has(t)) return ttsCache.get(t) ?? null;
  try {
    const res = await fetch("/v1/codia/tts", {
      method: "POST",
      signal: AbortSignal.timeout(2800),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: t }),
    });
    if (!res.ok) throw new Error(`tts ${res.status}`);
    const blob = await res.blob(); // Blob directo: bytes ya en mano, sin URL blob:
    ttsCache.set(t, blob);
    return blob;
  } catch {
    return null; // el fallo NO se cachea: la próxima vez reintenta (el 503 es barato)
  }
}

// ---------- AudioContext compartido (se crea con un gesto del usuario) ----------

let audioCtx = null;
function ctx() {
  if (!audioCtx) {
    const AC = typeof window !== "undefined" ? window.AudioContext || window.webkitAudioContext : null;
    if (!AC) return null;
    audioCtx = new AC();
  }
  return audioCtx;
}

/** Intenta reanudar el contexto (requiere gesto). Devuelve true si está activo. */
export async function unlockAudio() {
  const c = ctx();
  if (!c) return false;
  if (c.state === "suspended") {
    // Autoplay can leave resume() pending until a gesture. CoDIA still needs to
    // show the answer field when the browser blocks playback.
    let timeout;
    const waitMs = navigator.userActivation?.hasBeenActive === false ? 500 : 2500;
    try {
      await Promise.race([c.resume(), new Promise((resolve) => { timeout = setTimeout(resolve, waitMs); })]);
    } catch {} finally {
      clearTimeout(timeout);
    }
  }
  return c.state === "running";
}

export function audioReady() {
  return audioCtx ? audioCtx.state === "running" : false;
}

// ---------- Hablar ----------

/**
 * CoDIA dice `text`.
 *  - Con pista (`track`): Blob dinámico del eco o URL ./voz/*.wav — Web Audio +
 *    AnalyserNode -> onLevel con la señal real.
 *  - Sin pista: speechSynthesis -> onLevel con el ritmo de eventos de palabra.
 * onState("speaking"|"rest") marca los estados del núcleo. resolve al terminar.
 * stop() cancela de inmediato (salir de la pantalla, Atrás, «Empezar de nuevo»).
 */
export function codiaSay(text, { track = null, voice = null, rate = .94, onLevel = () => {}, onState = () => {}, onPlaybackBlocked = () => {} } = {}) {
  if (track) {
    return sayWithWav(text, track, { onLevel, onState, onPlaybackBlocked });
  }
  return sayWithSpeech(text, { voice, rate, onLevel, onState });
}

function sayWithWav(text, track, { onLevel, onState, onPlaybackBlocked }) {
  return new Promise((resolve) => {
    let finished = false;
    let src = null;
    let raf = 0;
    const finish = (played) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      try { if (src) src.stop(); } catch {}
      onLevel(0);
      onState("rest");
      resolve(played);
    };
    currentStop = finish;
    (async () => {
      try {
        // Si hay un gesto activo, úsalo para desbloquear el audio antes de la red.
        const unlocked = navigator.userActivation?.isActive ? unlockAudio() : null;
        // Eco dinámico: Blob ya descargado por codiaTtsTrack (una URL blob: la
        // bloquearía el CSP). Pistas fijas: URL ./voz/*.wav del mismo origen.
        const sound = track instanceof Blob
          ? await track.arrayBuffer()
          : await (async () => {
              const res = await fetch(track);
              if (!res.ok) throw new Error(`track ${res.status}`);
              return res.arrayBuffer();
            })();
        if (finished) return;
        if (!(await (unlocked ?? unlockAudio()))) {
          if (!finished) onPlaybackBlocked();
          finish(false);
          return;
        }
        if (finished) return;
        const buf = await audioCtx.decodeAudioData(sound);
        if (finished) return;
        src = audioCtx.createBufferSource();
        src.buffer = buf;
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        analyser.connect(audioCtx.destination);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (finished) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          onLevel(Math.min(1, (sum / data.length) / 96)); // señal real normalizada
          raf = requestAnimationFrame(tick);
        };
        src.onended = () => finish(true);
        src.start();
        onState("speaking");
        tick();
      } catch {
        finish(false);
      }
    })();
  });
}

function sayWithSpeech(text, { voice, rate, onLevel, onState }) {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) { onState("rest"); resolve(false); return; }
    let finished = false;
    let raf = 0;
    let level = 0;
    let lastWordAt = 0;
    let timeout;
    const finish = (played) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      clearTimeout(timeout);
      try { window.speechSynthesis.cancel(); } catch {}
      onLevel(0);
      onState("rest");
      resolve(played);
    };
    const decay = () => {
      if (finished) return;
      // El navegador no entrega el audio sintetizado: la amplitud sigue el ritmo de
      // palabras (impulso en cada boundary, decaimiento suave hasta el siguiente).
      const since = performance.now() - lastWordAt;
      const target = since < 90 ? 0.9 : Math.max(0.12, 0.9 - since / 450);
      level += (target - level) * 0.16;
      onLevel(Math.min(1, level));
      raf = requestAnimationFrame(decay);
    };
    const u = new SpeechSynthesisUtterance(codiaVoiceText(text));
    u.lang = "es-MX";
    const v = voice || pickCodiaVoice();
    if (v) u.voice = v;
    u.rate = rate;
    u.pitch = 1.02;
    u.onstart = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => finish(false), Math.max(7000, text.length * 170));
      onState("speaking");
      lastWordAt = performance.now();
      decay();
    };
    u.onboundary = () => { lastWordAt = performance.now(); };
    u.onend = () => finish(true);
    u.onerror = () => finish(false);
    timeout = setTimeout(() => finish(false), 1500);
    try { window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); } catch { finish(false); }
    currentStop = () => finish(false);
  });
}

let currentStop = null;
/** Cancela lo que CoDIA esté diciendo (salir de pantalla, Atrás, reinicio). */
export function codiaStop() {
  if (currentStop) { const s = currentStop; currentStop = null; s(); }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
}

// ---------- Núcleo de píxeles: reposo distinto a hablando ----------

/**
 * Núcleo oscuro rodeado de píxeles claros que aparecen, crecen o se atenúan
 * siguiendo la voz de CoDIA. En reposo respira apenas; al hablar la energía
 * sigue la señal (o el ritmo) de la voz. Respeta prefers-reduced-motion:
 * sin animación continua, el estado se marca con brillo estático.
 */
export function codiaVisual({ size = 230 } = {}) {
  const el = document.createElement("canvas");
  el.className = "codia-core";
  el.width = size * 2; // nitidez en pantallas retina
  el.height = size * 2;
  el.style.width = `${size}px`;
  el.style.height = `${size}px`;
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "Voz de CoDIA");

  const g = el.getContext("2d");
  const W = size * 2;
  const cx = W / 2;
  const cy = W / 2;
  const coreR = size * 0.49;
  const ringR = size * 0.67;
  const N = 110;
  const pixels = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < N; i++) {
    const angle = (i / N) * Math.PI * 2 + rnd() * 0.5;
    const dist = ringR * (0.82 + rnd() * 0.55);
    pixels.push({
      angle,
      dist,
      phase: rnd() * Math.PI * 2,
      speed: 0.6 + rnd() * 1.4,
      size: 2.4 + rnd() * 4.2,
      tone: rnd(),
    });
  }

  let state = "rest";
  let level = 0;
  let smooth = 0;
  let raf = 0;
  let running = false;
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  function draw(t) {
    g.clearRect(0, 0, W, W);
    // Núcleo oscuro
    const grd = g.createRadialGradient(cx - coreR * .24, cy - coreR * .45, 0, cx, cy, coreR * 1.22);
    grd.addColorStop(0, "#163c50");
    grd.addColorStop(0.48, "#0a2134");
    grd.addColorStop(0.86, "#040e1a");
    grd.addColorStop(1, "rgba(4, 14, 26, 0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(cx, cy, coreR * 1.25, 0, Math.PI * 2);
    g.fill();
    const listening = state === "listening";
    const light = smooth * .55 + (listening ? .22 : .06);
    g.save();
    g.translate(cx, cy);
    g.rotate(-Math.PI / 7);
    for (const [radius, alpha] of [[1, .48], [1.24, .28], [1.52, .17]]) {
      g.strokeStyle = `rgba(120, 255, 224, ${alpha + light})`;
      g.lineWidth = radius === 1 ? 2 : 1.2;
      g.beginPath();
      g.ellipse(0, 0, coreR * (radius + smooth * .13), coreR * (radius === 1 ? .96 : radius * .43), 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
    g.strokeStyle = `rgba(129, 230, 255, ${.2 + light})`;
    g.lineWidth = 1.2;
    for (const band of [-.54, -.28, 0, .28, .54]) {
      g.beginPath();
      g.ellipse(cx, cy + coreR * band, coreR * Math.sqrt(1 - band * band) * .96, coreR * .16, 0, 0, Math.PI);
      g.stroke();
    }
    // Píxeles claros alrededor
    for (const p of pixels) {
      const breathe = 0.5 + 0.5 * Math.sin(p.phase + (t / 1000) * p.speed);
      // En reposo: brillo tenue y lento. Al hablar: la señal manda.
      const energy = state === "speaking"
        ? Math.min(1, smooth * 1.25 * (0.35 + 0.65 * breathe))
        : breathe * (listening ? .44 : .26);
      const a = Math.max(0, Math.min(1, energy)) * (p.tone > 0.75 ? 0.95 : 0.65);
      if (a <= 0.02) continue;
      const r = p.size * (0.6 + energy * 0.9);
      const x = cx + Math.cos(p.angle) * p.dist * (0.94 + energy * 0.14);
      const y = cy + Math.sin(p.angle) * p.dist * (0.94 + energy * 0.14);
      g.fillStyle = p.tone > .91 ? `rgba(255, 154, 146, ${a})` : `rgba(139, 255, 222, ${a})`;
      g.fillRect(x, y, r * .9, r * .9);
    }
  }

  function loop(t) {
    smooth += (level - smooth) * 0.2;
    draw(t);
    raf = requestAnimationFrame(loop);
  }

  function start() {
    if (running || reduced) return;
    running = true;
    raf = requestAnimationFrame(loop);
  }
  function stopAnim() {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
  }

  draw(0);
  if (reduced) {
    // Movimiento reducido: un cuadro estático; el estado se marca con opacidad.
    el.dataset.state = "rest";
  } else {
    start();
  }

  return {
    el,
    setLevel(v) { level = Math.max(0, Math.min(1, Number(v) || 0)); },
    setState(next) {
      state = next === "speaking" || next === "listening" ? next : "rest";
      el.dataset.state = state;
      if (reduced) draw(0);
    },
    stop() { stopAnim(); },
  };
}

// ---------- Captura por voz (mantener la API existente) ----------

/**
 * Onda simple (usada por el Modo Fácil): barras que laten mientras alguien habla.
 * En el recorrido de CoDIA se usa el núcleo de píxeles ({@link codiaVisual}).
 */
export function voiceWave({ bars = 9 } = {}) {
  const el = document.createElement("div");
  el.className = "dz-wave";
  el.setAttribute("aria-hidden", "true");
  for (let i = 0; i < bars; i++) {
    const b = document.createElement("i");
    b.style.setProperty("--i", String(i));
    el.append(b);
  }
  return {
    el,
    setLive(on) { el.classList.toggle("live", !!on); },
    stop() {},
  };
}

/**
 * Botón «Hablar» que dicta a un input/textarea y dispara "input" al terminar.
 * Devuelve null si el navegador no soporta reconocimiento de voz.
 * El reconocimiento sólo arranca con un toque explícito (permiso) y nunca
 * mientras CoDIA esté hablando: quien escucha es la persona, no el micrófono.
 */
export function voiceButton(target, { lang = "es-MX", append = false, wave, disabledReason = "", live = null } = {}) {
  if (!REC || !target) return null;
  let rec = null;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "im-voice";
  const setLabel = (listening) => {
    btn.classList.toggle("on", listening);
    btn.setAttribute("aria-pressed", listening ? "true" : "false");
    btn.textContent = listening ? "Detener" : "Hablar";
    btn.setAttribute("aria-label", listening ? "Detener dictado" : "Hablar para dictar la respuesta");
  };
  setLabel(false);
  if (disabledReason) {
    btn.disabled = true;
    btn.title = disabledReason;
  }
  btn.addEventListener("click", () => {
    if (rec) {
      try { rec.stop(); } catch { btn.cancel(); }
      return;
    }
    rec = new REC();
    rec.lang = lang;
    const current = rec;
    const initial = String(target.value || "").trim();
    rec.interimResults = !!live;
    rec.maxAlternatives = 1;
    rec.continuous = false;
    rec.onresult = (e) => {
      if (current !== rec) return;
      const results = Array.from(e.results ?? []);
      const said = results.map((r) => r[0])
        .map((alt) => String(alt?.transcript ?? "").trim())
        .filter(Boolean)
        .join(" ");
      if (!said) return;
      target.value = append ? `${initial} ${said}`.trim() : said;
      target.dispatchEvent(new Event("input", { bubbles: true }));
      live?.result?.(said, results.every((r) => r.isFinal));
    };
    const end = (error) => {
      if (current !== rec) return;
      rec = null;
      setLabel(false);
      wave?.setLive(false);
      live?.end?.(error);
    };
    rec.onend = () => end();
    rec.onerror = (event) => end(event.error || "network");
    setLabel(true);
    wave?.setLive(true);
    try { live?.start?.(); rec.start(); } catch { end("unavailable"); }
  });
  btn.cancel = () => {
    const current = rec;
    rec = null;
    setLabel(false);
    wave?.setLive(false);
    try { current?.abort(); } catch {}
  };
  // El elemento viaja con un ayuda para habilitarlo tras el turno de voz de CoDIA
  // (compatibilidad: quien lo usaba como botón plano sigue funcionando).
  btn.setEnabled = (on) => {
    btn.disabled = !on;
    if (on) btn.removeAttribute("title");
    else if (disabledReason) btn.title = disabledReason;
  };
  return btn;
}
