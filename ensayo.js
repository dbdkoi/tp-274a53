"use strict";
/* Informe de ensayo, grabadora y pestaña «Día D». Todo se guarda solo en este dispositivo. */
(function () {
const SL = window.SLIDES;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const ls = {
  get(k, d) { try { const v = localStorage.getItem("pres." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { if (v === null) localStorage.removeItem("pres." + k); else localStorage.setItem("pres." + k, JSON.stringify(v)); } catch (e) {} }
};
const fdate = t => { const d = new Date(t); return d.toLocaleDateString("es-ES", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }); };

/* ---------- almacén de grabaciones (IndexedDB; si falla, en memoria) ---------- */
const MEM = new Map();
const DB = {
  p: null,
  open() {
    if (this.p) return this.p;
    this.p = new Promise((ok, ko) => {
      try {
        const r = indexedDB.open("ensayo", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("rec", { keyPath: "id" });
        r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
      } catch (e) { ko(e); }
    });
    this.p.catch(() => {});
    return this.p;
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((ok, ko) => { const t = db.transaction("rec", mode), r = fn(t.objectStore("rec")); t.oncomplete = () => ok(r && r.result); t.onerror = () => ko(t.error); t.onabort = () => ko(t.error); });
  },
  async put(o) { MEM.set(o.id, o); try { await this.tx("readwrite", s => s.put(o)); MEM.delete(o.id); } catch (e) {} },
  async all() { let a = []; try { a = await this.tx("readonly", s => s.getAll()) || []; } catch (e) {} return a.concat([...MEM.values()]).sort((x, y) => y.at - x.at); },
  async del(id) { MEM.delete(id); try { await this.tx("readwrite", s => s.delete(id)); } catch (e) {} }
};
const KEEP = 6;
async function prune() { const a = await DB.all(); for (const r of a.slice(KEEP)) await DB.del(r.id); }

/* ---------- grabadora ---------- */
const REC = {
  active: false, id: null, t0: 0, mr: null, stream: null, chunks: [], label: "",
  async start(label) {
    if (this.active) return this.id;
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) { const e = new Error("nosupport"); e.name = "NotSupported"; throw e; }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg;codecs=opus"];
    const mime = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || "";
    let mr;
    try { mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined); }
    catch (e) { mr = new MediaRecorder(stream); }
    this.chunks = []; mr.ondataavailable = e => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.id = "r" + Date.now(); this.t0 = Date.now(); this.label = label || ""; this.mr = mr; this.stream = stream; this.active = true;
    mr.start(1000);
    return this.id;
  },
  stop() {
    if (!this.active) return Promise.resolve(null);
    const mr = this.mr, id = this.id, t0 = this.t0, label = this.label, stream = this.stream;
    this.active = false;
    return new Promise(ok => {
      let done = false;
      const fin = async () => {
        if (done) return; done = true;
        try { stream.getTracks().forEach(t => t.stop()); } catch (e) {}
        const blob = new Blob(this.chunks, { type: mr.mimeType || "audio/webm" }); this.chunks = [];
        if (blob.size > 0) { await DB.put({ id, at: t0, ms: Date.now() - t0, mime: blob.type, size: blob.size, label, blob }); await prune(); }
        ok(blob.size > 0 ? id : null);
        if (ENS.onchange) ENS.onchange();
      };
      mr.onstop = fin;
      try { mr.stop(); } catch (e) { fin(); }
      setTimeout(fin, 4000);
    });
  },
  elapsed() { return this.active ? Date.now() - this.t0 : 0; }
};

/* ---------- informe ---------- */
const REF = 120; // ppm de referencia, con las pausas marcadas completas
function rate(list) { // ritmo equivalente: la velocidad a la que equivale tu tiempo contando las pausas marcadas
  let ref = 0, ms = 0;
  list.forEach(x => { if (!x.W || !x.ms) return; ref += x.ref * Math.min(1, x.w / x.W); ms += x.ms; });
  return ms > 0 && ref > 0 ? Math.round(REF * ref / ms) : 0;
}
const valid = x => x.ms >= 6000 && x.w >= Math.min(12, x.W * 0.5);
const cls = r => !r ? "" : r > 145 ? "vfast" : r > 130 ? "fast" : r < 100 ? "slow" : "ok";
function verdict(r) {
  if (!r) return "";
  if (r > 145) return `<b class="t-vfast">Muy rápido (${r} ppm).</b> Para un público no nativo apunta a 110–125. Respira en cada pausa y alarga las de 2 y 3 s.`;
  if (r > 130) return `<b class="t-fast">Algo rápido (${r} ppm).</b> Baja un punto: deja respirar las pausas de 2 y 3 s.`;
  if (r >= 100) return `<b class="t-ok">Buen ritmo (${r} ppm)</b> para este público. Mantén esto.`;
  return `<b class="t-slow">Pausado (${r} ppm).</b> Bien si es por las pausas; si es por dudas, repasa las diapositivas marcadas.`;
}
const urls = [];
function freeUrls() { while (urls.length) { try { URL.revokeObjectURL(urls.pop()); } catch (e) {} } }
function audioHtml(r) {
  const u = URL.createObjectURL(r.blob); urls.push(u);
  const ext = /mp4|aac|m4a/.test(r.mime) ? "m4a" : /ogg/.test(r.mime) ? "ogg" : "webm";
  const d = new Date(r.at), name = `ensayo-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}.${ext}`;
  return `<audio controls preload="metadata" src="${u}" style="width:100%"></audio>
    <div class="row" style="margin-top:4px"><span class="meta grow">${fdate(r.at)} · ${mmss(r.ms)}${r.label ? " · desde diap. " + esc(r.label) : ""}</span>
    <a class="btn sm" href="${u}" download="${name}">⬇ Guardar</a><button class="btn sm" data-del="${r.id}">🗑</button></div>`;
}
async function report(root, fresh) {
  if (!root) return;
  freeUrls();
  const hist = ls.get("pthist", []);
  const recs = await DB.all();
  const byId = Object.fromEntries(recs.map(r => [r.id, r]));
  if (!hist.length && !recs.length) {
    root.innerHTML = `<div class="card rep"><b>📊 Informe de ensayo</b>
      <div class="meta" style="margin-top:4px">Ensaya en «Sigue mi voz» y, si quieres, pulsa ⏺ arriba para grabarte. Al salir verás aquí tu tiempo y tu ritmo por diapositiva, y podrás escucharte.</div></div>`;
    return;
  }
  let html = "";
  const s = hist[0];
  if (s) {
    const voz = s.mode === "voz", ok = s.sl.filter(valid), r = voz ? rate(ok) : 0;
    const refAll = s.sl.reduce((a, x) => a + x.ref * Math.min(1, x.w / (x.W || 1)), 0);
    const first = s.sl[0], last = s.sl[s.sl.length - 1];
    let tips = [];
    if (voz && !s.w) tips.push("No se detectó tu voz. Comprueba el permiso de micrófono; si estabas grabando a la vez, prueba sin grabar o usa Auto para grabarte.");
    else if (voz) {
      tips.push(verdict(r));
      const fast = ok.map(x => ({ x, r: rate([x]) })).filter(o => o.r > 130).sort((a, b) => b.r - a.r).slice(0, 3);
      if (fast.length) tips.push(`Te aceleras en: ${fast.map(o => `<b>${o.x.n}</b> (${o.r})`).join(", ")}. Repite esas con ⏺ y escúchate.`);
      const slow = ok.map(x => ({ x, r: rate([x]) })).filter(o => o.r && o.r < 90).sort((a, b) => a.r - b.r).slice(0, 3);
      if (slow.length) tips.push(`Te atascas o improvisas en: ${slow.map(o => `<b>${o.x.n}</b>`).join(", ")}.`);
      const prev = hist.slice(1).find(h => h.mode === "voz" && h.w > 30);
      if (prev && r) { const pr = rate(prev.sl.filter(valid)); if (pr) tips.push(`Frente al ensayo anterior (${pr} ppm): ${r < pr - 3 ? "más pausado ✓" : r > pr + 3 ? "más rápido" : "parecido"}.`); }
    } else tips.push(`Modo Auto: la velocidad la marcaba la app (${s.wpm} ppm). Para medir tu ritmo real, ensaya en «Sigue mi voz».`);
    const rows = s.sl.map(x => {
      const rr = voz && valid(x) ? rate([x]) : 0;
      return `<tr class="${cls(rr)}"><td>${x.n}</td><td>${esc(SL[x.s] ? SL[x.s].title : "")}</td><td class="num">${mmss(x.ms)}</td><td class="num">${mmss(x.ref * Math.min(1, x.w / (x.W || 1)) || x.ref)}</td><td class="num">${rr ? `<span class="rt ${cls(rr)}">${rr}</span>` : "—"}</td></tr>`;
    }).join("");
    const rec = s.rec && byId[s.rec];
    html += `<div class="card rep${fresh ? " fresh" : ""}">
      <div class="row sb"><b>📊 Último ensayo</b><span class="meta">${fdate(s.at)}</span></div>
      <div class="kpis">
        <div><b>${mmss(s.ms)}</b><small>tiempo</small></div>
        <div><b>${first.n}→${last.n}</b><small>diapositivas</small></div>
        <div><b class="${voz ? "t-" + cls(r) : ""}">${voz ? (r || "—") : s.wpm}</b><small>${voz ? "ritmo ppm" : "ppm (Auto)"}</small></div>
        <div><b>${mmss(refAll)}</b><small>a 120 ppm</small></div>
      </div>
      ${tips.map(t => `<div class="tipline">${t}</div>`).join("")}
      ${rec ? `<div style="margin-top:10px"><b style="font-size:15px">🎧 Tu grabación de este ensayo</b>${audioHtml(rec)}</div>` : ""}
      <details ${fresh ? "open" : ""} style="margin-top:10px"><summary><b>Por diapositiva</b></summary>
        <table class="rtab"><tr><th>Diap.</th><th></th><th>Tú</th><th>Ref.</th><th>ppm</th></tr>${rows}</table>
        <div class="meta" style="margin-top:6px">«Ref.» es lo que se tarda a 120 ppm con todas las pausas marcadas. «ppm» es tu ritmo contando las pausas: objetivo 110–125. Naranja: algo rápido; rojo: muy rápido; azul: pausado.</div>
      </details>
    </div>`;
  }
  if (hist.length > 1) {
    html += `<details class="card"><summary><b>📈 Historial (${hist.length})</b></summary><table class="rtab">
      <tr><th>Fecha</th><th>Modo</th><th>Diap.</th><th>Tiempo</th><th>ppm</th></tr>
      ${hist.slice(0, 20).map(h => { const rr = h.mode === "voz" ? rate(h.sl.filter(valid)) : 0; return `<tr><td>${fdate(h.at)}</td><td>${h.mode === "voz" ? "Voz" : "Auto"}</td><td>${h.sl[0].n}→${h.sl[h.sl.length - 1].n}</td><td class="num">${mmss(h.ms)}</td><td class="num">${rr ? `<span class="rt ${cls(rr)}">${rr}</span>` : "—"}</td></tr>`; }).join("")}
    </table><button class="btn sm" id="repClr" style="margin-top:8px">Borrar historial</button></details>`;
  }
  const others = recs.filter(r => !(s && r.id === s.rec));
  if (others.length) html += `<details class="card"><summary><b>🎧 Grabaciones (${recs.length})</b></summary>${others.map(r => `<div style="margin-top:10px">${audioHtml(r)}</div>`).join("")}
    <div class="meta" style="margin-top:6px">Se guardan las ${KEEP} últimas, solo en este dispositivo.</div></details>`;
  root.innerHTML = html;
  $$("[data-del]", root).forEach(b => b.onclick = async () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = "¿Borrar?"; return; }
    await DB.del(b.dataset.del); report(root);
  });
  const c = $("#repClr", root);
  if (c) c.onclick = () => { if (!c.dataset.sure) { c.dataset.sure = 1; c.textContent = "Pulsa otra vez para borrar"; return; } ls.set("pthist", hist.slice(0, 1)); report(root); };
}
function addSession(sess) { const h = ls.get("pthist", []); h.unshift(sess); ls.set("pthist", h.slice(0, 40)); }

/* ---------- pestaña Día D ---------- */
const DDAY = new Date(2026, 11, 15, 10, 35);
const PLAN = [
  ["2026-12-03", "Escucha el audio entero dos veces. Repite en voz alta la apertura (diap. 1) hasta decirla sin mirar.", ["audio", "leer"]],
  ["2026-12-04", "Audio paseando o en el coche, repitiendo a la vez (shadowing). Practicar → Pronunciación: cifras y siglas.", ["audio", "pron"]],
  ["2026-12-05", "Memoriza el cierre (diap. 37). Teleprompter en Auto a 110 ppm, en voz alta, primera mitad.", ["mem", "prompter"]],
  ["2026-12-06", "Día suave: escucha el audio una vez, sin hablar. Repasa las palabras clave.", ["audio", "leer"]],
  ["2026-12-07", "Shadowing de la segunda mitad. Memorizar: huecos de las frases clave.", ["audio", "mem"]],
  ["2026-12-08", "Teleprompter «Sigue mi voz», de pie, charla completa, con ⏺ grabación. Mira el informe.", ["prompter"]],
  ["2026-12-09", "Escucha tu grabación. Repite solo las diapositivas que el informe marca en naranja o rojo.", ["prompter"]],
  ["2026-12-10", "Pasada completa con voz y grábate en vídeo con la cámara. Revisa ritmo, pausas y mirada a la sala.", ["prompter"]],
  ["2026-12-11", "Preguntas: 6 al azar, respondidas en voz alta en 30 s. Frases de rescate de memoria.", ["preg", "resc"]],
  ["2026-12-12", "Simulación real: presentación en pantalla, mando, de pie y con cronómetro. Que un compañero te pregunte.", ["stage", "clock"]],
  ["2026-12-13", "Pasada cronometrada completa con ⏺. Compara el informe con el del día 8.", ["prompter"]],
  ["2026-12-14", "Víspera: una pasada ligera. Modo escenario, comprobación sin conexión y la bolsa preparada.", ["stage", "diad"]],
  ["2026-12-15", "Día D. Respiración de 1 minuto antes de salir. Los primeros 20 segundos, más despacio de lo que crees.", ["diad"]]
];
const CHECK = [
  "Llegar 30 min antes y ver el salón",
  "Probar el micrófono y el volumen desde el fondo de la sala",
  "Probar el mando o pasador con la presentación real",
  "Presentación en dos sitios (USB y correo o nube)",
  "Guion impreso en letra grande, por si falla el móvil",
  "Móvil cargado, en No molestar y con el brillo alto",
  "App abierta y desbloqueada antes de empezar (funciona sin internet)",
  "Título correcto en la diapositiva 1",
  "Saludo y primera frase de memoria",
  "Agua a mano"
];
const dkey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
let breathT = 0;
function stopBreath() { clearTimeout(breathT); breathT = 0; }
function breath(root) {
  const c = $("#brC", root), t = $("#brT", root), b = $("#brB", root);
  if (breathT) { stopBreath(); c.style.transition = "transform .6s"; c.style.transform = "scale(.55)"; t.textContent = "Listo"; b.textContent = "▶ Respirar 1 minuto"; return; }
  const phases = [["Inspira por la nariz", 4000, 1], ["Mantén", 2000, 1], ["Suelta despacio por la boca", 6000, .55]];
  const end = Date.now() + 60000; let k = 0;
  b.textContent = "■ Parar";
  (function step() {
    if (Date.now() >= end && k % 3 === 0) { breathT = 0; t.textContent = "Hecho. Sal a hablar despacio."; b.textContent = "▶ Respirar 1 minuto"; return; }
    const [txt, ms, sc] = phases[k % 3]; k++;
    t.textContent = txt; c.style.transition = `transform ${ms}ms ease-in-out`; c.style.transform = `scale(${sc})`;
    try { if (navigator.vibrate) navigator.vibrate(30); } catch (e) {}
    breathT = setTimeout(step, ms);
  })();
}
const OPT = () => ["audio.enc?v=" + (window.APPV || "")];
const NEED = () => ["./", "style.css", "manifest.webmanifest", "icon.svg"].concat(["data.enc.js", "boot.js", "ensayo.js", "prompter.js", "app.js"].map(f => f + "?v=" + (window.APPV || "")));
async function offline(root, warm) {
  const out = $("#offR", root); out.innerHTML = "<div class='meta'>Comprobando…</div>";
  if (!("caches" in window) || !("serviceWorker" in navigator)) { out.innerHTML = "<div class='tipline'>Este navegador no guarda la app para usarla sin conexión. Ten el guion impreso.</div>"; return; }
  if (warm) {
    for (const f of NEED().concat(OPT())) { try { await fetch(f, { cache: "reload" }); } catch (e) {} }
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    await new Promise(r => setTimeout(r, 700));
  }
  const res = [];
  for (const f of NEED()) { let hit = null; try { hit = await caches.match(new URL(f, location.href).href); } catch (e) {} res.push([f.replace(/\?v=.*/, ""), !!hit]); }
  for (const f of OPT()) { let hit = null; try { hit = await caches.match(new URL(f, location.href).href); } catch (e) {} res.push(["audio (opcional)", !!hit, true]); }
  const ctrl = !!navigator.serviceWorker.controller, allOk = ctrl && res.every(x => x[1] || x[2]);
  let persist = null; try { if (navigator.storage && navigator.storage.persisted) persist = await navigator.storage.persisted(); } catch (e) {}
  out.innerHTML = `<div class="tipline">${allOk ? "<b class='t-ok'>✓ Lista para funcionar sin internet.</b> Ábrela una vez el día D antes de entrar y déjala desbloqueada." : "<b class='t-fast'>Aún no está lista sin conexión.</b> Con internet, pulsa «Preparar» y vuelve a comprobar."}</div>
    <div class="chips" style="margin-top:6px">${res.map(([f, ok, opt]) => `<span class="chip-s ${ok ? "ok" : opt ? "" : "ko"}">${ok ? "✓" : "✗"} ${esc(f === "./" ? "página" : f)}</span>`).join("")}<span class="chip-s ${ctrl ? "ok" : "ko"}">${ctrl ? "✓" : "✗"} modo sin conexión activo</span>${persist === null ? "" : `<span class="chip-s ${persist ? "ok" : ""}">${persist ? "✓ protegida del borrado" : "· almacenamiento normal"}</span>`}</div>`;
}
function diaD(root, extra) {
  if (!root) return;
  stopBreath();
  const today = dkey(new Date()), days = daysLeft();
  const done = ls.get("dd.plan", {}), chk = ls.get("dd.chk", {});
  const head = days > 1 ? `Faltan <b>${days} días</b>` : days === 1 ? "<b>Es mañana</b>" : days === 0 ? "<b>Hoy es el día</b>" : "Presentación hecha";
  const nDone = PLAN.filter(p => done[p[0]]).length, nChk = CHECK.filter((_, i) => chk[i]).length;
  const resc = (window.CARDS && window.CARDS.rescate || []).slice(0, 4);
  root.innerHTML = `
    <div class="card dd-hero"><div class="meta">Martes 15 de diciembre · 10:35</div><div class="dd-big">${head}</div></div>

    <div class="card"><div class="sec">1 · Ensayo final</div><b>▶ Modo escenario</b>
      <div class="meta" style="margin:4px 0 10px">Fondo negro, letra grande, pantalla completa, sin cuenta atrás y la charla entera desde la diapositiva 1. Úsalo en los últimos ensayos y el día D.</div>
      <button class="btn big primary" id="ddStage" style="width:100%">Abrir en modo escenario</button></div>

    <div class="card"><div class="sec">2 · En la sala</div><b>⏱ Cronómetro de sala</b>
      <div class="meta" style="margin-top:4px">Arráncalo al decir «Good morning». Arriba verás si vas por delante o por detrás del plan.</div>
      <div id="ddClock"></div></div>

    <details class="card" ${days <= 1 ? "open" : ""}><summary><div class="sec">3 · Antes de salir de casa y al llegar</div><b>✅ Lista del día D</b> <span class="meta">${nChk}/${CHECK.length}</span></summary>
      ${CHECK.map((t, i) => `<label class="plan"><input type="checkbox" data-c="${i}" ${chk[i] ? "checked" : ""}><span>${esc(t)}</span></label>`).join("")}
      <button class="btn sm" id="ddRst" style="margin-top:8px">Desmarcar todo</button></details>

    <div class="card"><div class="sec">4 · Sin cobertura</div><b>📶 ¿Funciona sin internet?</b>
      <div class="meta" style="margin:4px 0 8px">En un salón oficial puede no haber cobertura. Comprueba que todo está guardado en el móvil.</div>
      <div class="row"><button class="btn primary" id="ddOff">Comprobar</button><button class="btn" id="ddWarm">Preparar</button></div>
      <div id="offR" style="margin-top:8px"></div></div>

    <div class="card"><div class="sec">5 · Un minuto antes</div><b>🫁 Respiración</b>
      <div class="meta" style="margin-top:4px">4 s dentro, 2 s mantén, 6 s fuera. Baja el pulso y la velocidad al hablar.</div>
      <div class="breath"><div class="brc" id="brC"></div><div class="brt" id="brT">Listo</div></div>
      <button class="btn big" id="brB" style="width:100%">▶ Respirar 1 minuto</button></div>

    ${resc.length ? `<div class="card"><div class="sec">6 · Durante la charla</div><b>🛟 Si te bloqueas</b>${resc.map(c => `<div class="item"><div><span class="meta">${esc(c.t)}</span><br><b style="font-size:18px">${esc(c.en.split("\n")[0])}</b></div></div>`).join("")}
      <div class="meta" style="margin-top:6px">Respira, di la frase y sigue. Nadie lo nota tanto como tú.</div></div>` : ""}

    <details class="card"><summary><b>🗓 Plan de ensayo completo</b> <span class="meta">${nDone}/${PLAN.length}</span></summary>
      ${PLAN.map(([d, t]) => { const dt = new Date(d + "T12:00:00"), past = d < today, isT = d === today;
        return `<label class="plan${isT ? " today" : ""}${past && !done[d] ? " miss" : ""}"><input type="checkbox" data-p="${d}" ${done[d] ? "checked" : ""}>
        <span><b>${dt.toLocaleDateString("es-ES", { weekday: "short", day: "numeric" })}${isT ? " · hoy" : ""}</b><br>${esc(t)}</span></label>`; }).join("")}
    </details>`;
  $$("[data-p]", root).forEach(x => x.onchange = () => { setDone(x.dataset.p, x.checked); diaD(root, extra); });
  $$("[data-c]", root).forEach(x => x.onchange = () => { const o = ls.get("dd.chk", {}); if (x.checked) o[x.dataset.c] = 1; else delete o[x.dataset.c]; ls.set("dd.chk", o); diaD(root, extra); });
  $("#ddRst", root).onclick = () => { ls.set("dd.chk", {}); diaD(root, extra); };
  $("#ddOff", root).onclick = () => offline(root, false);
  $("#ddWarm", root).onclick = () => offline(root, true);
  $("#brB", root).onclick = () => breath(root);
  $("#ddStage", root).onclick = () => { if (window.PT && PT.stage) PT.stage(); };
  if (extra) extra($("#ddClock", root));
}

function daysLeft() { const n = new Date(); return Math.round((new Date(DDAY.getFullYear(), DDAY.getMonth(), DDAY.getDate()) - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000); }
function nextTask() {
  const today = dkey(new Date()), done = ls.get("dd.plan", {});
  const t = PLAN.find(x => x[0] === today) || PLAN.find(x => x[0] > today && !done[x[0]]) || PLAN.filter(x => !done[x[0]]).slice(-1)[0];
  return t ? { d: t[0], text: t[1], act: t[2], today: t[0] === today, done: !!done[t[0]] } : null;
}
function setDone(d, v) { const o = ls.get("dd.plan", {}); if (v) o[d] = 1; else delete o[d]; ls.set("dd.plan", o); }
function last() {
  const h = ls.get("pthist", [])[0]; if (!h) return null;
  const voz = h.mode === "voz", r = voz ? rate(h.sl.filter(valid)) : 0;
  return { at: h.at, ms: h.ms, voz, r, cls: cls(r), from: h.sl[0].n, to: h.sl[h.sl.length - 1].n, wpm: h.wpm };
}
const ENS = window.ENS = { rec: REC, report, addSession, diaD, leave: stopBreath, onchange: null,
  PLAN, DDAY, daysLeft, nextTask, setDone, planDone: () => ls.get("dd.plan", {}), last, fdate };
})();
