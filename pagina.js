"use strict";
// Página del juego. Todo lo pesado viene cifrado en la carpeta d/; la llave va en el link, después
// del #, y el navegador nunca se la manda a nadie. Sin ella no se puede jugar ni descargar.
const MOTOR = "motor-f292fb41e1";
const $ = (id) => document.getElementById(id);
const agente = navigator.userAgent;
const esApple = /iPhone|iPad|iPod/.test(agente) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const esAndroid = /Android/.test(agente);
const enInicio = navigator.standalone === true || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;

// Abierta desde el inicio, iOS le quita a la página el alto de la barra de estado aunque no la
// dibuje: quedaría una franja vacía abajo. La medida buena es 100vh.
if (esApple && enInicio) {
  document.documentElement.classList.add("inicio");
  const regla = document.body.appendChild(document.createElement("div")), alto = Object.getOwnPropertyDescriptor(window, "innerHeight");
  regla.style.cssText = "position:fixed;top:0;width:0;height:100vh;visibility:hidden;pointer-events:none";
  Object.defineProperty(window, "innerHeight", { configurable: true, get: () => Math.max(alto.get.call(window), regla.offsetHeight) });
}

let llave = null, lista = null, despensa = null, motor = null, despierto = null;

// --- Pantallas -------------------------------------------------------------------------------

function pinta(cual) {
  $("portada").hidden = false;
  $("panel").replaceChildren($("t-" + cual).content.cloneNode(true));
  $("quienes").hidden = !lista || cual === "carga";
  if (!lista) return;
  const mb = (n) => Math.round(n / 1e6) + " MB";
  for (const e of $("panel").querySelectorAll("[data-peso]"))
    e.textContent = e.dataset.peso === "apk" ? mb(lista.apk.baja) : mb(lista.pck.baja + lista.wasm.baja) + ", solo la primera vez";
}

function falla(titulo, texto) {
  pinta("error");
  $("falla").textContent = titulo;
  $("porque").textContent = texto;
}

function avance(parte, texto) {
  if (!$("barra")) return;
  $("barra").classList.toggle("viva", parte < 0);
  if (parte >= 0) $("barra").firstChild.style.transform = "scaleX(" + Math.min(parte, 1) + ")";
  if (texto) $("cuanto").textContent = texto;
}

$("panel").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  ({ pega: pegar, jugar: prepara, apk: bajaApp, empezar: empieza, otra: () => location.reload() })[b.dataset.haz]();
});

// Quién hizo los modelos, sonidos y canciones (CREDITOS.md del proyecto).
$("quienes").addEventListener("click", async () => {
  const caja = $("creditos"), pon = (tipo, texto) => caja.appendChild(Object.assign(document.createElement(tipo), { textContent: texto }));
  caja.replaceChildren();
  pon("button", "Volver").onclick = () => { caja.hidden = true; };
  caja.hidden = false;
  try {
    const plano = (t) => t.replace(/\*\*|`/g, "").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");
    for (const t of new TextDecoder().decode(await entero(lista.creditos, () => {})).split(/\n(?=[|#-])|\n\s*\n/)) {
      if (!t.trim() || /^\|[\s|:-]+$/.test(t)) continue;
      if (t[0] === "#") pon("h2", t.replace(/^#+\s*/, ""));
      else pon("p", plano(t[0] === "|" ? t.split("|").map((x) => x.trim()).filter(Boolean).join(" · ") : t));
    }
  } catch (e) { pon("p", "No se pudieron bajar. Revisa tu internet."); }
});

// --- Llave y archivos ------------------------------------------------------------------------

const deBase64 = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function busca(texto) {
  const m = /#(?:.*&)?k=([\w-]{22})/.exec(texto) || /^\s*([\w-]{22})\s*$/.exec(texto);
  return m && m[1];
}

function pegar() {
  const k = busca($("pega").value);
  if (!k) { $("pega").value = ""; $("pega").placeholder = "Ese link tampoco está completo"; return; }
  location.hash = "k=" + k;
  location.reload();
}

async function abre(datos) {
  const v = new Uint8Array(datos);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: v.subarray(0, 12) }, llave, v.subarray(12));
}

// Un pedazo: de lo guardado, o de la red. Devuelve lo descifrado.
async function pedazo(nombre, cuenta, guardar) {
  const dir = "d/" + nombre;
  for (let vez = 0; ; vez++) {
    try {
      const antes = despensa && await despensa.match(dir);
      if (antes) {
        const datos = await antes.arrayBuffer();
        try { const claro = await abre(datos); cuenta(datos.byteLength); return claro; } catch (e) { await despensa.delete(dir); }
      }
      const r = await fetch(dir);
      if (!r.ok) throw new Error("respuesta " + r.status);
      const lee = r.body.getReader(), partes = [];
      let van = 0;
      try {
        for (;;) {
          const { done, value } = await lee.read();
          if (done) break;
          partes.push(value); van += value.length; cuenta(value.length);
        }
      } catch (e) { cuenta(-van); throw e; }
      const datos = await new Blob(partes).arrayBuffer();
      const claro = await abre(datos);
      if (guardar && despensa) await despensa.put(dir, new Response(datos)).catch(() => {});
      return claro;
    } catch (e) {
      if (vez >= 4) throw e;
      await new Promise((ok) => setTimeout(ok, 700 * 2 ** vez));
    }
  }
}

// Todos los pedazos en orden, con tres descargas a la vez.
function corriente(archivo, cuenta, guardar) {
  const cola = [];
  let sig = 0;
  const pide = () => { while (cola.length < 3 && sig < archivo.partes.length) { const p = pedazo(archivo.partes[sig++], cuenta, guardar); p.catch(() => {}); cola.push(p); } };
  return new ReadableStream({
    async pull(c) {
      pide();
      if (!cola.length) return c.close();
      c.enqueue(new Uint8Array(await cola.shift()));
      pide();
    },
  }, { highWaterMark: 1 });
}

const infla = (archivo, cuenta) => corriente(archivo, cuenta, true).pipeThrough(new DecompressionStream("gzip"));

async function entero(archivo, cuenta) {
  const todo = new Uint8Array(archivo.pesa), lee = infla(archivo, cuenta).getReader();
  let en = 0;
  for (;;) {
    const { done, value } = await lee.read();
    if (done) break;
    todo.set(value, en);
    en += value.length;
  }
  if (en !== archivo.pesa) throw new Error("incompleto");
  return todo;
}

// --- Jugar -----------------------------------------------------------------------------------

function faltaAlgo() {
  if (typeof DecompressionStream === "undefined" || typeof WebAssembly === "undefined" || !document.createElement("canvas").getContext("webgl2"))
    return esApple ? "Actualiza tu iPhone: hace falta iOS 16.4 o más nuevo." : "Este navegador es muy viejo. Prueba con Chrome, Safari o Edge al día.";
  return "";
}

const carga = (src) => new Promise((ok, mal) => {
  const s = document.createElement("script");
  s.src = src; s.onload = ok; s.onerror = () => mal(new Error(src));
  document.head.append(s);
});

let bomba = 0;
async function prepara() {
  const sin = faltaAlgo();
  if (sin) return falla("Aquí no se puede jugar", sin);
  pinta("carga");
  const total = lista.pck.baja + lista.wasm.baja;
  let van = 0;
  const cuenta = (n) => { van += n; avance(van / total, "Van " + Math.round(van / 1e6) + " de " + Math.round(total / 1e6) + " MB. Solo la primera vez."); };
  try {
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    await carga(MOTOR + ".js");
    const datos = lista.programas && await new Response(infla(lista.programas, () => {})).json();
    Programas.empieza($("canvas"), datos);
    prende(ultimaPista());
    bomba = setInterval(() => Programas.avanza(), 40);
    // El motor pide su archivo .wasm por su cuenta: se le entrega ya descifrado.
    const pide = window.fetch.bind(window);
    window.fetch = (que, ...mas) => String(que && que.url || que).endsWith(MOTOR + ".wasm")
      ? Promise.resolve(new Response(infla(lista.wasm, cuenta), { headers: { "Content-Type": "application/wasm" } })) : pide(que, ...mas);
    motor = new Engine({ args: [], canvas: $("canvas"), canvasResizePolicy: 2, executable: MOTOR, fileSizes: {}, focusCanvas: true, gdextensionLibs: [], emscriptenPoolSize: 0, godotPoolSize: 0, experimentalVK: true });
    const listo = motor.init(MOTOR);
    listo.catch(() => {});
    if (await Paquete.esta(lista.pck.partes.join(""), lista.pck.pesa)) cuenta(lista.pck.baja);
    else {
      let suyo = 0;
      await Paquete.llena(() => { cuenta(-suyo); suyo = 0; return infla(lista.pck, (n) => { suyo += n; cuenta(n); }); });
    }
    $("que").textContent = "Preparando los gráficos";
    avance(0, "Solo la primera vez tarda.");
    await listo;
    for (let falta, total = 0; (falta = Programas.avanza()); await new Promise((ok) => setTimeout(ok, 40))) {
      total = Math.max(total, falta);
      avance(1 - falta / total);
    }
    clearInterval(bomba);
    limpia();
    pinta("listo");
  } catch (e) {
    console.error(e);
    falla("No se pudo descargar", "Revisa tu internet y vuelve a intentar: lo que ya bajó no se pierde.");
  }
}

// Lo de versiones anteriores ya no sirve, ni las partes del paquete si ya quedó armado.
async function limpia() {
  if (!despensa) return;
  const usa = new Set(["m-guardada", ...(Paquete.enDisco ? [] : lista.pck.partes), ...lista.wasm.partes, ...lista.creditos.partes, ...(lista.programas ? lista.programas.partes : []), ...Object.values(lista.canciones)]);
  for (const r of await despensa.keys()) if (!usa.has(r.url.split("/").pop())) despensa.delete(r);
}

async function empieza() {
  Musica.despierta();
  pinta("carga");
  $("que").textContent = "Armando la pista";
  avance(-1, "Unos segundos.");
  if (esAndroid && document.documentElement.requestFullscreen) {
    try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); await screen.orientation.lock("landscape"); } catch (e) { /* sigue normal */ }
  }
  await new Promise((ok) => setTimeout(ok, 120));
  try {
    motor.copyToFS("juego.pck", Paquete);
    await motor.start({ args: ["--main-pack", "juego.pck"], onExit: () => location.reload() });
  } catch (e) {
    console.error(e);
    falla("El juego no abrió", "Cierra otras apps y vuelve a intentar. " + (e && e.message || ""));
  }
  try { despierto = await navigator.wakeLock.request("screen"); } catch (e) { /* no pasa nada */ }
}

// El juego avisa qué pista va a armar, para adelantar sus gráficos mientras la construye.
// Con luces (de noche) cada material es otro programa: "3d" es la pista 3 de día y "3n", de noche.
function ultimaPista() { try { return localStorage.getItem("ikal-pista") || "0n"; } catch (e) { return "0n"; } }
const prende = (p) => Programas.para(["base", p.endsWith("n") ? "noche" : "dia", "pista-" + p]);
window.ikalPista = (n, noche) => {
  const p = n + (noche ? "n" : "d");
  try { localStorage.setItem("ikal-pista", p); } catch (e) { /* sin almacén */ }
  Paquete.refresca();
  prende(p);
  Programas.suelta();
};
window.ikalFalta = () => Programas.avanza();

// El teléfono puede quitarle la parte gráfica a una página que llevaba rato guardada.
$("canvas").addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  e.stopImmediatePropagation();
  $("portada").classList.remove("va");
  Musica.calla();
  falla("El juego se quedó sin pantalla", "Pasa cuando el teléfono anda corto de memoria. Cierra otras apps y ábrelo otra vez.");
});

Paquete.alFallar = () => {
  if ($("falla")) return;
  $("portada").classList.remove("va");
  Musica.calla();
  falla("El juego se quedó sin sus archivos", "Pasa cuando el teléfono anda corto de memoria. Ábrelo otra vez.");
};

// La llama el juego cuando ya se puede ver.
window.ikalListo = () => {
  $("portada").classList.add("va");
  setTimeout(() => { $("portada").hidden = true; }, 400);
  $("canvas").focus();
};

// Cuánto tapan la muesca y las orillas, en partes de la pantalla.
window.ikalInsets = () => {
  const s = getComputedStyle($("orillas")), w = innerWidth, h = innerHeight;
  return [parseFloat(s.paddingLeft) / w, parseFloat(s.paddingTop) / h, parseFloat(s.paddingRight) / w, parseFloat(s.paddingBottom) / h].join(",");
};

// --- Jugar en línea --------------------------------------------------------------------------

// El juego no puede sacar el teclado del iPhone: la página pregunta y le regresa lo escrito.
window.ikalEscribe = (titulo, antes, largo, ejemplo, esCodigo, contesta) => {
  const caja = $("escribe"), campo = $("texto");
  $("pregunta").textContent = titulo;
  campo.value = esCodigo ? "" : antes;
  campo.maxLength = largo;
  campo.placeholder = ejemplo;
  campo.autocapitalize = esCodigo ? "characters" : "words";
  const acaba = (si) => {
    campo.blur();
    caja.hidden = true;
    scrollTo(0, 0);
    $("canvas").focus();
    if (si) contesta(campo.value.trim());
  };
  $("formulario").onsubmit = (e) => { e.preventDefault(); acaba(true); };
  $("deja").onclick = () => acaba(false);
  caja.hidden = false;
  // Con el teclado puesto queda poco a la vista: la caja se acomoda en lo que sobra.
  const vista = window.visualViewport;
  caja.style.height = "";
  if (vista) vista.onresize = vista.onscroll = () => {
    if (caja.hidden) { vista.onresize = vista.onscroll = null; return; }
    caja.style.height = vista.height + "px";
    caja.style.transform = "translateY(" + vista.offsetTop + "px)";
  };
  caja.style.transform = "";
  setTimeout(() => campo.focus(), 60);      // el juego se queda con el foco justo después del toque
};
window.ikalInvita = (codigo) => {
  const text = "Únete a mi sala de IKAL R. Código: " + codigo;
  if (navigator.share) navigator.share({ text }).catch(() => {});
  else if (navigator.clipboard) navigator.clipboard.writeText(codigo).catch(() => {});
};

// --- Música ----------------------------------------------------------------------------------

// Las canciones no van en el paquete: se bajan cuando tocan y suenan con el reproductor del
// navegador, que no le quita tiempo al juego.
const Musica = window.ikalMusica = {
  ctx: null, tapa: null, fuerza: null, voces: [], va: 0, turno: 0,
  despierta() {
    if (this.ctx) return;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) { /* solo Safari */ }
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.tapa = this.ctx.createBiquadFilter();
    this.tapa.type = "lowpass";
    this.tapa.frequency.value = 20000;
    this.fuerza = this.ctx.createGain();
    this.fuerza.gain.value = 0;
    this.fuerza.connect(this.tapa).connect(this.ctx.destination);
    for (let i = 0; i < 2; i++) {
      const a = new Audio();
      a.playsInline = true;
      // iPhone solo deja sonar después lo que se tocó una vez con el dedo.
      a.src = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==";
      a.play().catch(() => {});
      const g = this.ctx.createGain();
      g.gain.value = 0;
      this.ctx.createMediaElementSource(a).connect(g).connect(this.fuerza);
      this.voces.push({ a, g, url: "" });
    }
    this.ctx.resume();
  },
  async pon(nombre, repite) {
    const turno = ++this.turno, dato = lista.canciones[nombre];
    if (!this.ctx || !dato) return;
    let claro;
    try { claro = await pedazo(dato, () => {}, true); } catch (e) { return; }
    if (turno !== this.turno) return;
    const vieja = this.voces[this.va], v = this.voces[this.va = 1 - this.va], t = this.ctx.currentTime;
    clearTimeout(v.fin);
    if (v.url) URL.revokeObjectURL(v.url);
    v.a.src = v.url = URL.createObjectURL(new Blob([claro], { type: "audio/mpeg" }));
    v.a.loop = !!repite;
    this.ctx.resume();
    v.a.play().catch(() => {});
    v.g.gain.setTargetAtTime(1, t, 0.35);
    vieja.g.gain.setTargetAtTime(0, t, 0.35);
    vieja.fin = setTimeout(() => vieja.a.pause(), 2200);
  },
  volumen(v) { if (this.ctx) this.fuerza.gain.setTargetAtTime(v, this.ctx.currentTime, 0.04); },
  tapada(si) { if (this.ctx) this.tapa.frequency.setTargetAtTime(si ? 750 : 20000, this.ctx.currentTime, 0.1); },
  calla() { this.turno++; for (const v of this.voces) v.a.pause(); },
};
document.addEventListener("visibilitychange", async () => {
  if (!document.hidden) Paquete.refresca();
  if (!Musica.ctx) return;
  if (document.hidden) { for (const v of Musica.voces) { v.sonaba = !v.a.paused; v.a.pause(); } return; }
  Musica.ctx.resume();
  for (const v of Musica.voces) if (v.sonaba) v.a.play().catch(() => {});
  try { despierto = await navigator.wakeLock.request("screen"); } catch (e) { /* no pasa nada */ }
});

// --- App de Android --------------------------------------------------------------------------

async function bajaApp() {
  pinta("carga");
  $("que").textContent = "Descargando la app";
  let van = 0;
  const cuenta = (n) => { van += n; avance(van / lista.apk.baja, "Van " + Math.round(van / 1e6) + " de " + Math.round(lista.apk.baja / 1e6) + " MB. No cierres esta página."); };
  try {
    const partes = [], lee = corriente(lista.apk, cuenta, false).getReader();
    for (;;) {
      const { done, value } = await lee.read();
      if (done) break;
      partes.push(new Blob([value]));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(partes, { type: "application/vnd.android.package-archive" }));
    a.download = "ikal-r.apk";
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
    pinta("bajo");
  } catch (e) {
    console.error(e);
    falla("No se pudo descargar", "Revisa tu internet y vuelve a intentar.");
  }
}

// --- Arranque --------------------------------------------------------------------------------

function mira() {
  $("gira").hidden = !(motor && !$("portada").matches(":not([hidden])") && innerHeight > innerWidth && matchMedia("(pointer: coarse)").matches);
}
addEventListener("resize", mira);
setInterval(mira, 1000);
for (const e of ["gesturestart", "dblclick", "contextmenu"]) document.addEventListener(e, (x) => x.preventDefault(), { passive: false });

(async () => {
  let k = busca(location.hash);
  try { if (k) localStorage.setItem("ikal-k", k); else if (enInicio) k = localStorage.getItem("ikal-k"); } catch (e) { /* sin almacén */ }
  if (!k) return pinta("sin");
  if (!window.crypto || !crypto.subtle) return falla("Aquí no se puede abrir", "Abre el link con https.");
  if (!location.hash) history.replaceState(null, "", "#k=" + k);
  try { despensa = await caches.open("ikal-r"); } catch (e) { /* navegación privada */ }
  llave = await crypto.subtle.importKey("raw", deBase64(k), "AES-GCM", false, ["decrypt"]);
  let datos;
  try {
    const r = await fetch("m.bin", { cache: "no-cache" });
    if (!r.ok) throw new Error("respuesta " + r.status);
    datos = await r.arrayBuffer();
    if (despensa) despensa.put("m-guardada", new Response(datos)).catch(() => {});
  } catch (e) {
    const g = despensa && await despensa.match("m-guardada");
    if (!g) return falla("Sin internet", "La primera vez hace falta conexión.");
    datos = await g.arrayBuffer();
  }
  try { lista = JSON.parse(new TextDecoder().decode(await abre(datos))); } catch (e) { return pinta("sin"); }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (enInicio) prepara();
  else pinta(esApple ? "iphone" : esAndroid ? "android" : "compu");
})();
