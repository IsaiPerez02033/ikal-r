"use strict";
// El paquete del juego pesa 150 MB y el motor lo quiere entero en la memoria, donde un iPhone no lo
// aguanta mucho rato: cierra la página. Aquí se queda guardado en el teléfono y el motor lo va
// leyendo por bloques, como cualquier archivo. Si no se puede guardar, se queda en la memoria.
const Paquete = (() => {
  const TROZO = 4 << 20, BLOQUE = 1 << 18, CABEN = 24;
  const cerca = new Map();
  let base = null, id = "", pesa = 0, trozos = [], enMemoria = false, pide = null;

  const promesa = (r) => new Promise((ok, mal) => { r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
  function termina(t) { return new Promise((ok, mal) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => mal(t.error || new Error("no se guardó")); }); }
  const rango = (cual) => IDBKeyRange.bound([cual, 0], [cual, 1e9]);

  async function abre() {
    if (base) return base;
    const r = indexedDB.open("ikal-r", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("paquete");
    base = await promesa(r);
    base.onclose = base.onversionchange = () => { base = null; };
    return base;
  }

  // Direcciones de los trozos guardados, o nada si falta alguno. Se sueltan los trozos porque el
  // navegador, aunque no los tenga en la memoria, cree que sí y tarda más en limpiar la basura.
  async function busca() {
    const t = await promesa((await abre()).transaction("paquete").objectStore("paquete").getAll(rango(id)));
    if (t.length !== Math.ceil(pesa / TROZO) || t.reduce((a, b) => a + b.size, 0) !== pesa + Math.ceil(pesa / BLOQUE)) return null;
    return t.map((b) => URL.createObjectURL(b));
  }

  async function guarda(lee) {
    const b = await abre(), t = b.transaction("paquete", "readwrite");
    t.objectStore("paquete").clear();
    await termina(t);
    await enTrozos(lee, async (datos, i) => {
      const t = b.transaction("paquete", "readwrite");
      const partes = [];
      for (let k = 0; k < datos.length; k += BLOQUE) partes.push("x", datos.subarray(k, k + BLOQUE));
      t.objectStore("paquete").put(new Blob(partes), [id, i]);
      await termina(t);
    });
  }

  // Junta lo que va llegando en trozos parejos.
  async function enTrozos(lee, da) {
    let caja = null, en = 0, i = 0, van = 0;
    for (;;) {
      const { done, value } = await lee.read();
      if (done) break;
      for (let de = 0; de < value.length;) {
        if (!caja) { caja = new Uint8Array(Math.min(TROZO, pesa - van)); en = 0; }
        const n = Math.min(caja.length - en, value.length - de);
        if (!n) throw new Error("sobra");
        caja.set(value.subarray(de, de + n), en);
        de += n; en += n; van += n;
        if (en === caja.length) { await da(caja, i++); caja = null; }
      }
    }
    if (van !== pesa) throw new Error("incompleto");
  }

  // El motor no espera: hay que leer del disco ahí mismo, y para eso solo queda una petición de las
  // de antes, que entrega texto. A un texto que empieza con ciertos bytes (FF FE, por ejemplo: un
  // sonido casi callado) el navegador se los quita, así que cada bloque se guardó con una "x" antes.
  function trae(i) {
    const de = i * BLOQUE, n = Math.min(BLOQUE, pesa - de), t = de / TROZO | 0, en = de - t * TROZO;
    if (enMemoria) return trozos[t].subarray(en, en + n);
    const x = new XMLHttpRequest(), va = en + en / BLOQUE;
    x.open("GET", trozos[t], false);
    x.overrideMimeType("text/plain; charset=x-user-defined");
    x.setRequestHeader("Range", "bytes=" + va + "-" + (va + n));
    x.send();
    const s = x.responseText;
    if (s.length !== n + 1 || s[0] !== "x") throw new Error("bloque " + i + ": " + x.status + " " + s.length);
    const b = cerca.size >= CABEN && n === BLOQUE ? recicla() : new Uint8Array(n);
    for (let k = 0; k < n; k++) b[k] = s.charCodeAt(k + 1);
    return b;
  }
  function recicla() {
    const [k, b] = cerca.entries().next().value;
    cerca.delete(k);
    return b.length === BLOQUE ? b : new Uint8Array(BLOQUE);
  }
  function bloque(i) {
    let b = cerca.get(i);
    if (b) cerca.delete(i); else b = trae(i);
    cerca.set(i, b);
    return b;
  }

  return {
    alFallar: () => {},
    get length() { return pesa; },
    get enDisco() { return !enMemoria; },
    // ¿Ya está guardado éste?
    async esta(cual, cuanto) {
      id = cual; pesa = cuanto;
      cerca.clear();
      try { trozos = await busca() || []; } catch (e) { trozos = []; }
      return trozos.length > 0;
    },
    // `flujo` da el paquete desde el principio; se vuelve a pedir si el teléfono no dejó guardar.
    async llena(flujo) {
      try {
        await guarda(flujo().getReader());
        trozos = await busca();
        if (!trozos) throw new Error("no quedó");
        trae(0);
      } catch (e) {
        console.warn("paquete en memoria", e);
        enMemoria = true;
        trozos = [];
        await enTrozos(flujo().getReader(), (datos) => { trozos.push(datos); });
      }
    },
    // Las referencias se pierden si el teléfono reinicia lo que lee los archivos: se piden otra vez.
    refresca() {
      if (enMemoria || !trozos.length || pide) return pide;
      return pide = busca().then((t) => { if (t) { trozos.forEach((u) => URL.revokeObjectURL(u)); trozos = t; } }).catch(() => { base = null; }).finally(() => { pide = null; });
    },
    // Lo que usa el motor para leer.
    copia(a, en, de, n) {
      try {
        for (let van = 0; van < n;) {
          const p = de + van, i = p / BLOQUE | 0, b = bloque(i), q = p - i * BLOQUE, m = Math.min(b.length - q, n - van);
          a.set(m === b.length ? b : b.subarray(q, q + m), en + van);
          van += m;
        }
      } catch (e) { console.error("paquete", e); this.alFallar(); }
    },
  };
})();
