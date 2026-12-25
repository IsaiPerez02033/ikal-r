"use strict";
// Godot arma cinco programas gráficos por cada material y dibuja con uno; en iPhone cada programa
// nuevo tarda cerca de medio segundo, y así la primera carrera tardaba minutos en abrir. Aquí se
// aplaza cada programa hasta que de verdad se dibuja con él, y los que se sabe que hacen falta
// (programas.json, ver publicar.mjs) se compilan en paralelo mientras baja el juego.
const Programas = (() => {
  const P = WebGL2RenderingContext.prototype, o = {};
  for (const k of ["createShader", "shaderSource", "compileShader", "getShaderParameter", "getShaderInfoLog", "deleteShader", "attachShader", "detachShader", "transformFeedbackVaryings",
    "createProgram", "linkProgram", "deleteProgram", "useProgram", "getProgramParameter", "getProgramInfoLog", "getActiveUniform", "getUniformLocation", "getUniformBlockIndex",
    "uniformBlockBinding", "uniform1i", "uniform1iv", "getActiveUniformBlockName"]) o[k] = P[k];
  const VS = 0x8b31, FS = 0x8b30, ENLAZO = 0x8b82, UNIFORMES = 0x8b86, ACABO = 0x91b1, NADA = 0xffffffff;
  const alberca = new Map(), vivos = new Map(), usadas = [];
  let gl = null, paralelo = null, datos = null, quiere = [], cola = [], vuelo = [];

  const clave = (t) => { // cyrb53
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  // Los textos se parecen casi por completo: guardarlos por trozos compartidos ahorra unos 40 MB.
  const trozos = new Map(), copia = (t) => new TextDecoder().decode(new TextEncoder().encode(t));
  const parte = (t) => t.split("\n}\n").map((q) => { let r = trozos.get(q); if (r === undefined) trozos.set(r = copia(q), r); return r; });
  const junta = (q) => q.join("\n}\n");
  const par = (v, f, tf) => clave(v) + "." + clave(f) + (tf ? "." + tf : "");

  function lanza(g, v, f, tf) {
    const p = o.createProgram.call(g);
    for (const [tipo, texto] of [[VS, v], [FS, f]]) {
      const s = o.createShader.call(g, tipo);
      o.shaderSource.call(g, s, texto);
      o.compileShader.call(g, s);
      o.attachShader.call(g, p, s);
      o.deleteShader.call(g, s);
      (p.$s || (p.$s = [])).push(s);
    }
    if (tf) o.transformFeedbackVaryings.call(g, p, tf[0], tf[1]);
    o.linkProgram.call(g, p);
    return p;
  }

  // Ya compilado, sus textos (65 KB cada uno) solo ocupan memoria.
  function olvida(g, p) { for (const s of p.$s || []) o.detachShader.call(g, p, s); p.$s = null; }

  // --- Lo que ve Godot ---------------------------------------------------------------------

  // Recibe programas de mentiras: el de verdad se pide hasta que haga falta. El cargador tiene uno
  // suyo, para pasar el dibujo a la pantalla, que se reconoce por ser de la versión vieja: ése va directo.
  let ajeno = false;
  class Texto { constructor(tipo) { this.k = tipo; this.t = []; this.real = null; } }
  class Falso { constructor() { this.$ = { v: [], f: [], tf: null, real: null, k: "", listo: false, armado: false, cola: [], bloques: [], nombres: null }; } }

  P.createShader = function (tipo) { return new Texto(tipo); };
  P.shaderSource = function (s, texto) {
    ajeno = !texto.startsWith("#version 300 es");
    if (ajeno) o.shaderSource.call(this, s.real = o.createShader.call(this, s.k), texto); else s.t = parte(texto);
  };
  P.compileShader = function (s) { if (s.real) o.compileShader.call(this, s.real); };
  P.getShaderParameter = function (s, q) { return s.real ? o.getShaderParameter.call(this, s.real, q) : true; };
  P.getShaderInfoLog = function (s) { return s.real ? o.getShaderInfoLog.call(this, s.real) : ""; };
  P.getShaderSource = function (s) { return junta(s.t); };
  P.deleteShader = function (s) { if (s && s.real) o.deleteShader.call(this, s.real); };
  P.createProgram = function () { const suyo = ajeno; ajeno = false; return suyo ? o.createProgram.call(this) : new Falso(); };
  P.attachShader = function (p, s) { if (p.$) p.$[s.k === VS ? "v" : "f"] = s.t; else o.attachShader.call(this, p, s.real); };
  P.detachShader = function (p, s) { if (!p.$) o.detachShader.call(this, p, s.real); };
  P.linkProgram = function (p) { if (!p.$) o.linkProgram.call(this, p); };
  P.transformFeedbackVaryings = function (p, n, m) { p.$.tf = [n, m]; };

  // Los uniformes se leen del texto: aquí sobran los que el compilador quitaría, y no estorban.
  const UNI = /^[ \t]*uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)(?:\[(\w+)\])?\s+(\w+)(?:\[(\w+)\])?\s*;/gm;
  function nombra(x) {
    if (x.nombres) return x.nombres;
    const van = new Map();
    for (const t of [junta(x.v), junta(x.f)]) for (const m of t.matchAll(UNI)) {
      const n = m[2] || m[4];
      let largo = 1;
      if (n) largo = +n || +(new RegExp("#define\\s+" + n + "\\s+(\\d+)").exec(t) || [0, 1])[1];
      if (!van.has(m[3]) || van.get(m[3]).size < largo) van.set(m[3], { name: n ? m[3] + "[0]" : m[3], size: largo, type: 0 });
    }
    return x.nombres = [...van.values()];
  }

  class Lugar { constructor(p, n) { this.p = p; this.n = n; } }

  // Llegó la hora de dibujar con él.
  function materializa(g, p) {
    const x = p.$, tv = junta(x.v), tf = junta(x.f), k = par(tv, tf, x.tf && x.tf[0].join());
    // Dos materiales con el mismo texto comparten programa: Godot vuelve a poner sus datos al dibujar.
    const listo = alberca.get(k), otro = vivos.get(k);
    if (!otro) alberca.delete(k);
    x.real = otro ? otro.p : listo ? listo.p : lanza(g, tv, tf, x.tf);
    x.k = k;
    vivos.set(k, { p: x.real, n: otro ? otro.n + 1 : 1 });
    if (Programas.apunta) usadas.push([k, tv, tf, x.tf]);
    if (!o.getProgramParameter.call(g, x.real, ENLAZO)) {
      console.error("PROGRAMA", o.getProgramInfoLog.call(g, x.real));
      for (const [tipo, t] of [[VS, tv], [FS, tf]]) {
        const s = o.createShader.call(g, tipo);
        o.shaderSource.call(g, s, t); o.compileShader.call(g, s);
        if (!o.getShaderParameter.call(g, s, 0x8b81)) console.error(o.getShaderInfoLog.call(g, s));
      }
    }
    olvida(g, x.real);
    x.listo = true;
    o.useProgram.call(g, x.real);
    for (const [q, l, v] of x.cola) { const r = o.getUniformLocation.call(g, x.real, l.n); if (r) o[q].call(g, r, v); }
    for (const [n, b] of x.bloques) if (b !== undefined) { const i = o.getUniformBlockIndex.call(g, x.real, n); if (i !== NADA) o.uniformBlockBinding.call(g, x.real, i, b); }
    // Las direcciones que ya había repartido el motor se cambian por las de verdad.
    const ya = p.uniformLocsById;
    if (ya) for (const i in ya) if (ya[i] instanceof Lugar) ya[i] = o.getUniformLocation.call(g, x.real, ya[i].n);
    x.v = x.f = null; x.cola = x.nombres = null;
  }

  P.useProgram = function (p) {
    const x = p && p.$;
    if (!x) return o.useProgram.call(this, p);
    if (x.listo) return o.useProgram.call(this, x.real);
    // La primera vez es Godot acomodando sus texturas; la segunda ya es para dibujar.
    if (!x.armado) { x.armado = true; return; }
    materializa(this, p);
  };
  P.uniform1i = function (l, v) {
    if (l instanceof Lugar) { const x = l.p.$; if (!x.listo) x.cola.push(["uniform1i", l, v]); return; }
    o.uniform1i.call(this, l, v);
  };
  P.uniform1iv = function (l, v, de, n) {
    if (l instanceof Lugar) { const x = l.p.$; if (!x.listo) x.cola.push(["uniform1iv", l, Int32Array.from(n ? v.subarray(de, de + n) : v)]); return; }
    if (n === undefined) o.uniform1iv.call(this, l, v); else o.uniform1iv.call(this, l, v, de, n);
  };
  P.getProgramParameter = function (p, q) {
    const x = p.$;
    if (!x) return o.getProgramParameter.call(this, p, q);
    if (!x.listo) { if (q === ENLAZO) return true; if (q === UNIFORMES) return nombra(x).length; materializa(this, p); }
    return o.getProgramParameter.call(this, x.real, q);
  };
  P.getProgramInfoLog = function (p) { return p.$ && !p.$.listo ? "" : o.getProgramInfoLog.call(this, p.$ ? p.$.real : p); };
  P.getActiveUniform = function (p, i) { const x = p.$; return x && !x.listo ? nombra(x)[i] : o.getActiveUniform.call(this, x ? x.real : p, i); };
  P.getUniformLocation = function (p, n) { const x = p.$; return x && !x.listo ? new Lugar(p, n) : o.getUniformLocation.call(this, x ? x.real : p, n); };
  P.getActiveUniformBlockName = function (p, i) { return o.getActiveUniformBlockName.call(this, p.$ ? p.$.real : p, i); };
  P.getUniformBlockIndex = function (p, n) {
    const x = p.$;
    if (!x || x.listo) return o.getUniformBlockIndex.call(this, x ? x.real : p, n);
    let i = x.bloques.findIndex((b) => b[0] === n);
    if (i < 0) { const hay = (q) => q.includes("uniform " + n); if (!x.v.some(hay) && !x.f.some(hay)) return NADA; i = x.bloques.push([n, undefined]) - 1; }
    return i;
  };
  P.uniformBlockBinding = function (p, i, b) {
    const x = p.$;
    if (x && !x.listo) x.bloques[i][1] = b; else o.uniformBlockBinding.call(this, x ? x.real : p, i, b);
  };
  P.deleteProgram = function (p) {
    const x = p && p.$;
    if (!x) return o.deleteProgram.call(this, p);
    if (x.real) {
      const v = vivos.get(x.k);
      if (--v.n === 0) { vivos.delete(x.k); o.deleteProgram.call(this, x.real); }
    }
    x.v = x.f = x.real = null;
  };

  // --- Los que se adelantan ----------------------------------------------------------------

  // Cada texto viene como diferencias contra otro anterior: casi todos son la misma plantilla. Se
  // arman cuando toca compilarlos y se sueltan al acabar; todos juntos ocupan 60 MB.
  const armados = new Map();
  function texto(i) {
    const falta = [];
    for (let k = i; k >= 0 && !armados.has(k); k = datos.textos[k][0]) falta.push(k);
    while (falta.length) {
      const k = falta.pop(), [ref, ops] = datos.textos[k], de = armados.get(ref), t = [];
      for (const op of ops) if (typeof op === "string") t.push(...op.split("\n")); else for (let j = op[0]; j < op[0] + op[1]; j++) t.push(de[j]);
      armados.set(k, t);
    }
    return armados.get(i).join("\n");
  }

  // Uno que ya se tomó para dibujar, o se tiró, no se sigue esperando.
  const espera = ({ p, q }) => { const a = alberca.get(q.k); return a !== undefined && a.p === p; };

  const api = {
    apunta: false, usadas,
    cuenta: () => alberca.size + " listos " + vivos.size + " en uso, " + [...vivos.values()].reduce((a, b) => a + b.n, 0) + " materiales",
    // El lienzo se abre desde ahora, con lo mismo que pide Godot después: recibe este mismo.
    empieza(lienzo, d) {
      gl = lienzo.getContext("webgl2", { alpha: false, depth: true, stencil: false, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: "default", failIfMajorPerformanceCaveat: false });
      if (!gl || !d) return;
      paralelo = gl.getExtension("KHR_parallel_shader_compile");
      datos = { textos: d.textos, programas: d.programas.map(([v, f, tf, gs]) => ({ v, f, tf, gs, k: "" })) };
    },
    // Pone a compilar lo de estos grupos, de a pocos para no trabar el teléfono, y tira lo que se
    // había preparado para otra pista y nadie usó.
    para(grupos) {
      if (!datos) return;
      quiere = grupos;
      const sirve = (q) => q.gs.some((g) => quiere.includes(g));
      for (const [k, { p, q }] of alberca) if (!sirve(q)) { olvida(gl, p); o.deleteProgram.call(gl, p); alberca.delete(k); }
      vuelo = vuelo.filter(espera);
      cola = datos.programas.filter((q) => sirve(q) && !(q.k && (alberca.has(q.k) || vivos.has(q.k))));
      api.avanza();
    },
    avanza() {
      vuelo = vuelo.filter(espera).filter(({ p }) => {
        if (paralelo && !o.getProgramParameter.call(gl, p, ACABO)) return true;
        if (!paralelo) o.getProgramParameter.call(gl, p, ENLAZO);
        olvida(gl, p);
        return false;
      });
      while (cola.length && vuelo.length < (paralelo ? 8 : 1)) api.una();
      if (!cola.length && armados.size) armados.clear();
      return cola.length + vuelo.length;
    },
    una() {
      const q = cola.shift(), v = texto(q.v), f = texto(q.f);
      q.k = par(v, f, q.tf && q.tf[0].join());
      if (alberca.has(q.k) || vivos.has(q.k)) return;
      const p = lanza(gl, v, f, q.tf);
      alberca.set(q.k, { p, q });
      vuelo.push({ p, q });
    },
    // Lo que falte se manda junto: lo que sigue ya lo necesita.
    suelta() { while (cola.length) api.una(); armados.clear(); },
  };
  return api;
})();
