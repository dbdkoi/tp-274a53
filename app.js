"use strict";
/* Ensayo de la charla. Sin servidor ni cuentas: el contenido va cifrado y todo lo tuyo se guarda solo en este dispositivo. */
const SLIDES = window.SLIDES, CARDS = window.CARDS;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- almacenamiento local (puede fallar: siempre con try) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem("pres." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { if (v === null) localStorage.removeItem("pres." + k); else localStorage.setItem("pres." + k, JSON.stringify(v)); } catch (e) {} }
};
const TABS = ["inicio", "prompter", "guion", "practicar", "diad"];
const state = {
  tab: TABS.includes(store.get("tab7", "inicio")) ? store.get("tab7", "inicio") : "inicio", back: "inicio",
  idx: Math.min(Math.max(store.get("idx", 0), 0), SLIDES.length - 1),
  gMode: store.get("gMode", "leer"),      // leer | escuchar | memorizar
  pMode: store.get("pMode", "preguntas"), // preguntas | rescate | pron
  view: store.get("view", "full"),        // kw | full
  showES: store.get("showES", false),
  rate: store.get("rate", 0.85),
  hide: store.get("hide", 50),
  memIdx: store.get("memIdx", 0),
  pronHide: store.get("pronHide", false),
  auRate: store.get("auRate", 1), auText: store.get("auText", true)
};

/* ---------- utilidades ---------- */
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/* Marcas de entonación: → la voz se mantiene · ↘ baja (fin de frase) · ↗ pregunta. Mismas reglas que el teleprompter. */
const TONE_T = { fall: "Baja la voz: fin de frase", rise: "Sube: pregunta", cont: "Mantén la voz: la frase sigue" };
function pill(m, prev) {
  const p = m.length, sp = window.PT_speech;
  if (!sp) return `<span class="pz p${p}">${p}s</span>`;
  const tn = sp.tone(String(prev || "").replace(/\*/g, ""), p);
  return `<span class="pz p${p} t-${tn}" title="${TONE_T[tn]}">${sp.GLYPH[tn]}${p >= 3 ? " ‖" : ""}</span>`;
}
/* Texto con pausas, entonación y la palabra acentuada de cada trozo subrayada. */
function fmt(t) {
  const sp = window.PT_speech;
  let out = "", prev = "";
  t.split(/(\/{1,3})/).forEach(seg => {
    if (/^\/{1,3}$/.test(seg)) { const tn = sp ? sp.tone(prev.replace(/\*/g, ""), seg.length) : "cont"; out += `\u0003${seg.length}${tn}\u0004`; return; }
    const toks = seg.split(/(\s+)/);
    if (sp) {
      for (let i = toks.length - 1; i >= 0; i--) if (/\S/.test(toks[i]) && sp.isContent(toks[i].replace(/\*/g, ""))) { toks[i] = toks[i].replace(/([A-Za-z0-9À-ÿ][A-Za-z0-9À-ÿ'’\-]*)/, "\u0001$1\u0002"); break; }
    }
    const last = [...toks].reverse().find(x => /\S/.test(x)); if (last) prev = last;
    out += toks.join("");
  });
  let h = esc(out);
  h = h.replace(/\u0003(\d)(\w+)\u0004/g, (m, p, tn) => `<span class="pz p${p} t-${tn}" title="${TONE_T[tn]}">${sp ? sp.GLYPH[tn] : ""}${+p >= 3 ? " ‖" : ""}</span>`);
  h = h.replace(/\u0001/g, '<span class="stw">').replace(/\u0002/g, "</span>");
  h = h.replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>");
  return h.replace(/\n/g, "<br>");
}
const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function toast(t) { let el = $("#toast"); if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); } el.textContent = t; el.className = "show"; clearTimeout(toast.t); toast.t = setTimeout(() => { el.className = ""; }, 2200); }
const seg = (name, cur, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-${name}="${v}" class="${cur === v ? "on" : ""}">${l}</button>`).join("")}</div>`;

/* ---------- voz sintética del navegador (frases sueltas) ---------- */
let voice = null, speakToken = 0;
function pickVoice() {
  if (!("speechSynthesis" in window)) return;
  const vs = speechSynthesis.getVoices();
  voice = vs.find(v => /en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function stopSpeak() { speakToken++; if ("speechSynthesis" in window) speechSynthesis.cancel(); }
function speak(text) {
  if (!("speechSynthesis" in window)) { toast("Este navegador no tiene voz integrada."); return; }
  stopSpeak(); AU.el.pause();
  const my = speakToken;
  let clean = text.replace(/\*\*/g, "").replace(/\[[^\]]*\]/g, "");
  (window.TTS || []).forEach(([a, b]) => { clean = clean.split(a).join(b); });
  const queue = clean.split(/(\/{1,3})/).map(s => s.trim()).filter(Boolean)
    .map(p => /^\/+$/.test(p) ? { pause: p.length * 1000 } : { say: p });
  (function next() {
    if (my !== speakToken || !queue.length) return;
    const q = queue.shift();
    if (q.pause) { setTimeout(next, q.pause); return; }
    const u = new SpeechSynthesisUtterance(q.say);
    if (voice) u.voice = voice;
    u.lang = voice ? voice.lang : "en-GB";
    u.rate = state.rate;
    u.onend = next; u.onerror = next;
    speechSynthesis.speak(u);
  })();
}

/* ---------- plan de tiempos y cronómetro de sala ---------- */
const BASE = 10 * 60 + 35;                     // 10:35
const starts = []; let acc = 0;
SLIDES.forEach(s => { starts.push(acc); acc += s.min; });
const TOTAL = acc;
const hhmm = m => { const t = Math.round(BASE + m); return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"); };
const timer = Object.assign({ running: false, start: 0, acc: 0 }, store.get("timer", {}));
const elapsed = () => timer.acc + (timer.running ? Date.now() - timer.start : 0);
function saveTimer() { store.set("timer", timer); }
function tickClock() {
  const el = $("#clock"); if (!el) return;
  const e = elapsed(), on = timer.running || e > 0;
  el.hidden = !on;
  if (on) {
    const d = e - starts[state.idx] * 60000;
    el.className = "chip " + (d > 90000 ? "late" : "ok");
    el.textContent = `⏱ ${mmss(e)} · ${d > 0 ? "+" : "−"}${mmss(Math.abs(d))}`;
    el.title = "Tiempo de sala y desvío respecto al plan de la diapositiva actual";
  }
  const big = $("#bigtimer"); if (big) big.textContent = mmss(e);
}
setInterval(tickClock, 500);
function renderClock(el) {
  if (!el) return;
  const blocks = [];
  SLIDES.forEach((s, i) => { if (!blocks.length || blocks[blocks.length - 1].name !== s.block) blocks.push({ name: s.block, i, from: starts[i], mins: 0 }); blocks[blocks.length - 1].mins += s.min; });
  el.innerHTML = `
    <div class="timer" id="bigtimer">${mmss(elapsed())}</div>
    <div class="row">
      <button class="btn big primary grow" id="tgo">${timer.running ? "Pausar" : (elapsed() > 0 ? "Continuar" : "Empezar")}</button>
      <button class="btn big" id="trs">Reiniciar</button></div>
    <details style="margin-top:10px"><summary class="meta">Dónde debes ir en cada momento</summary><table style="margin-top:6px">
      <tr><th>Bloque</th><th>Diap.</th><th>Hora</th><th>Min</th></tr>
      ${blocks.map(b => `<tr><td>${esc(b.name)}</td><td>${SLIDES[b.i].n}</td><td>${hhmm(b.from)} <span class="meta">(${mmss(b.from * 60000)})</span></td><td>${b.mins}</td></tr>`).join("")}
    </table><div class="meta" style="margin-top:6px">Plan de ${Math.round(TOTAL)} min dentro de la franja de 50. El resto: preguntas de la delegación e imágenes.</div></details>`;
  $("#tgo", el).onclick = () => {
    if (timer.running) { timer.acc += Date.now() - timer.start; timer.running = false; }
    else { timer.start = Date.now(); timer.running = true; }
    saveTimer(); renderClock(el); tickClock();
  };
  $("#trs", el).onclick = () => { timer.running = false; timer.acc = 0; saveTimer(); renderClock(el); tickClock(); };
}

/* ---------- audio de la charla (cifrado, con capítulos) ---------- */
const AU = { el: new Audio(), url: null, loading: null, loop: false, loopIdx: 0, lastCh: -1 };
AU.el.preload = "auto";
const MK = (window.AUDIO && window.AUDIO.marks) || [];
const DUR = (window.AUDIO && window.AUDIO.dur) || 0;
const chapAt = t => { let i = 0; for (let k = 0; k < MK.length; k++) if (MK[k][1] <= t + 0.05) i = k; return i; };
const chapEnd = i => (MK[i + 1] ? MK[i + 1][1] : (AU.el.duration || DUR));
const slideIdxOfN = n => Math.max(0, SLIDES.findIndex(s => s.n === n));
async function audioLoad() {
  if (AU.url) return true;
  if (!AU.loading) AU.loading = window.getAudio().then(b => { AU.url = URL.createObjectURL(b); AU.el.src = AU.url; AU.el.playbackRate = state.auRate; });
  try { await AU.loading; return true; } catch (e) { AU.loading = null; return false; }
}
function seekChap(i, play) {
  i = Math.max(0, Math.min(MK.length - 1, i));
  AU.el.currentTime = MK[i][1] + 0.01; if (AU.loop) AU.loopIdx = i;
  if (play) AU.el.play().catch(() => {});
  auUI();
}
function mediaSession() {
  if (!("mediaSession" in navigator)) return;
  const i = chapAt(AU.el.currentTime), s = SLIDES[slideIdxOfN(MK[i] ? MK[i][0] : 1)];
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: `${s.n}. ${s.title}`, artist: "Ensayo de la charla", album: "Teleprompter" });
    const set = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) {} };
    set("play", () => AU.el.play()); set("pause", () => AU.el.pause());
    set("seekbackward", () => { AU.el.currentTime = Math.max(0, AU.el.currentTime - 10); });
    set("seekforward", () => { AU.el.currentTime = AU.el.currentTime + 10; });
    set("previoustrack", () => seekChap(chapAt(AU.el.currentTime) - (AU.el.currentTime - MK[chapAt(AU.el.currentTime)][1] < 3 ? 1 : 0), true));
    set("nexttrack", () => seekChap(chapAt(AU.el.currentTime) + 1, true));
  } catch (e) {}
}
AU.el.addEventListener("timeupdate", () => {
  if (AU.loop && MK.length) { const end = chapEnd(AU.loopIdx); if (AU.el.currentTime >= end - 0.2 || AU.el.currentTime < MK[AU.loopIdx][1] - 0.5) AU.el.currentTime = MK[AU.loopIdx][1] + 0.01; }
  auUI();
});
["play", "pause", "ended", "loadedmetadata"].forEach(ev => AU.el.addEventListener(ev, () => { if (ev === "play") { stopSpeak(); mediaSession(); } auUI(); }));
window.addEventListener("hashchange", () => { if (location.hash === "#teleprompter") AU.el.pause(); miniUI(); });
function auUI() {
  const t = AU.el.currentTime || 0, d = AU.el.duration || DUR, i = chapAt(t), n = MK[i] ? MK[i][0] : 1, si = slideIdxOfN(n), s = SLIDES[si];
  const pb = $("#auPlay"); if (pb) pb.textContent = AU.el.paused ? "▶" : "⏸";
  const tt = $("#auTime"); if (tt) tt.textContent = `${mmss(t * 1000)} / ${mmss(d * 1000)}`;
  const bar = $("#auBar"); if (bar && !bar.dragging) bar.value = d ? Math.round(1000 * t / d) : 0;
  if (i !== AU.lastCh) {
    AU.lastCh = i;
    const h = $("#auNow"); if (h) h.innerHTML = `<span class="meta">Diapositiva ${s.n} de ${SLIDES.length}</span><br><b>${esc(s.title)}</b>`;
    const tx = $("#auTxt"); if (tx) tx.innerHTML = `<div class="script small">${fmt(getText(si))}</div>`;
    $$("[data-ch]").forEach(b => b.classList.toggle("on", +b.dataset.ch === i));
    const on = $(`[data-ch="${i}"]`); if (on && $("#auList") && $("#auList").open) on.scrollIntoView({ block: "nearest" });
    if (!AU.el.paused) mediaSession();
  }
  miniUI();
}
function miniUI() {
  const m = $("#mini"); if (!m) return;
  const show = !!AU.url && !AU.shadow && !AU.segUsed && !SEG.end && (AU.el.currentTime > 0 || !AU.el.paused) && !(state.tab === "guion" && state.gMode === "escuchar") && location.hash !== "#teleprompter";
  m.hidden = !show; document.body.classList.toggle("withmini", show);
  if (!show) return;
  const i = chapAt(AU.el.currentTime), s = SLIDES[slideIdxOfN(MK[i] ? MK[i][0] : 1)];
  $("#miniPlay").textContent = AU.el.paused ? "▶" : "⏸";
  $("#miniT").innerHTML = `<b>${s.n}. ${esc(s.title)}</b><small>${mmss(AU.el.currentTime * 1000)} · audio de la charla</small>`;
}
$("#miniPlay").onclick = () => { if (AU.el.paused) AU.el.play().catch(() => {}); else AU.el.pause(); };
$("#miniGo").onclick = () => { state.gMode = "escuchar"; store.set("gMode", "escuchar"); showTab("guion"); };

/* ---------- navegación ---------- */
function showTab(t) {
  stopSpeak(); qStop(); if (typeof shStop === "function") shStop(); if (window.PT) PT.leave(); if (window.ENS) ENS.leave();
  if (t !== "ajustes") { state.tab = t; store.set("tab7", t); } else state.back = state.tab === "ajustes" ? state.back : state.tab;
  $$(".tab").forEach(s => s.hidden = s.id !== "tab-" + t);
  $$("#nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  ({ inicio: renderInicio, prompter: () => PT.render(), guion: renderGuion, practicar: renderPracticar, diad: renderDiaD, ajustes: renderAjustes })[t]();
  if (t === "ajustes") { $$(".tab").forEach(s => s.hidden = s.id !== "tab-ajustes"); }
  window.scrollTo(0, 0); miniUI();
}
$$("#nav button").forEach(b => b.onclick = () => showTab(b.dataset.tab));
$("#gear").onclick = () => showTab("ajustes");

/* ---------- INICIO ---------- */
const ACT = {
  audio: ["🎧 Escuchar", () => { state.gMode = "escuchar"; store.set("gMode", "escuchar"); showTab("guion"); }],
  leer: ["📄 Guion", () => { state.gMode = "leer"; store.set("gMode", "leer"); showTab("guion"); }],
  mem: ["🧠 Memorizar", () => { state.gMode = "memorizar"; store.set("gMode", "memorizar"); showTab("guion"); }],
  prompter: ["▶ Ensayar", () => showTab("prompter")],
  pron: ["🗣 Pronunciación", () => { state.pMode = "pron"; store.set("pMode", "pron"); showTab("practicar"); }],
  preg: ["❓ Preguntas", () => { state.pMode = "preguntas"; store.set("pMode", "preguntas"); showTab("practicar"); }],
  resc: ["🛟 Rescate", () => { state.pMode = "rescate"; store.set("pMode", "rescate"); showTab("practicar"); }],
  stage: ["🎬 Modo escenario", () => PT.stage()],
  clock: ["⏱ Cronómetro", () => showTab("diad")],
  diad: ["★ Día D", () => showTab("diad")]
};
function renderInicio() {
  const root = $("#tab-inicio"), days = ENS.daysLeft(), done = ENS.planDone(), nDone = ENS.PLAN.filter(p => done[p[0]]).length;
  const task = ENS.nextTask(), last = ENS.last(), prof = store.get("profile", {});
  const head = days > 1 ? `Faltan <b>${days}</b> días` : days === 1 ? "<b>Es mañana</b>" : days === 0 ? "<b>Hoy es el día</b>" : "<b>Presentación hecha</b>";
  const verdict = last && last.voz && last.r ? { vfast: "muy rápido", fast: "algo rápido", ok: "buen ritmo", slow: "pausado" }[last.cls] : "";
  let tlabel = "";
  if (task) { const dt = new Date(task.d + "T12:00:00"); tlabel = task.today ? "Hoy toca" : `Próximo · ${dt.toLocaleDateString("es-ES", { weekday: "long", day: "numeric" })}`; }
  root.innerHTML = `
    <div class="card hero"><div class="meta">Martes 15 de diciembre · 10:35</div>
      <div class="dd-big">${head}</div>
      <div class="pbar"><i style="width:${Math.round(100 * nDone / ENS.PLAN.length)}%"></i></div>
      <div class="meta">Plan de ensayo: ${nDone} de ${ENS.PLAN.length} días</div></div>
    ${!(prof.name || "").trim() ? `<div class="card warnc"><b>Falta tu frase de presentación</b><div class="meta" style="margin:4px 0 8px">El guion dice «[Empleo] [Nombre Apellido]». Escríbelos una vez: se guardan solo en este móvil.</div><button class="btn primary" id="goProf">Escribirla</button></div>` : ""}
    ${task ? `<div class="card today"><div class="row sb"><div class="sec" style="margin:0">${tlabel}</div>
        <label class="donebox"><input type="checkbox" id="tDone" ${task.done ? "checked" : ""}> Hecho</label></div>
      <div class="todo">${esc(task.text)}</div>
      <div class="row" style="margin-top:10px">${task.act.map(a => `<button class="btn ${a === task.act[0] ? "primary" : ""}" data-act="${a}">${ACT[a][0]}</button>`).join("")}</div></div>` : ""}
    <div class="tiles">
      <button class="tile" data-act="prompter"><i>▶</i><b>Ensayar</b><small>Teleprompter con voz</small></button>
      <button class="tile" data-act="audio"><i>🎧</i><b>Escuchar</b><small>Charla completa · ${mmss(DUR * 1000)}</small></button>
      <button class="tile" data-act="mem"><i>🧠</i><b>Memorizar</b><small>Frases con huecos</small></button>
      <button class="tile" data-act="preg"><i>❓</i><b>Preguntas</b><small>Simulacro de 30 s</small></button>
    </div>
    ${last ? `<div class="card"><div class="row sb"><b>📊 Último ensayo</b><span class="meta">${ENS.fdate(last.at)}</span></div>
      <div class="meta" style="margin-top:4px">${mmss(last.ms)} · diapositivas ${last.from}→${last.to} · ${last.voz ? (last.r ? `ritmo <b class="t-${last.cls}">${last.r} ppm (${verdict})</b>` : "sin voz detectada") : `Auto a ${last.wpm} ppm`}</div>
      <button class="btn sm" id="goRep" style="margin-top:8px">Ver informe completo</button></div>` : ""}
    <div class="meta" style="text-align:center;margin-top:14px">Tus ensayos, grabaciones y datos se guardan solo en este móvil.</div>`;
  $$("[data-act]", root).forEach(b => b.onclick = () => ACT[b.dataset.act][1]());
  const td = $("#tDone"); if (td) td.onchange = () => { ENS.setDone(task.d, td.checked); renderInicio(); };
  const gp = $("#goProf"); if (gp) gp.onclick = () => showTab("ajustes");
  const gr = $("#goRep"); if (gr) gr.onclick = () => showTab("prompter");
}

/* ---------- GUION: leer · escuchar · memorizar ---------- */
function renderGuion() {
  const root = $("#tab-guion");
  root.innerHTML = seg("g", state.gMode, [["leer", "📄 Leer"], ["escuchar", "🎧 Escuchar"], ["memorizar", "🧠 Memorizar"]]) + `<div id="gBody" style="margin-top:10px"></div>`;
  $$("[data-g]", root).forEach(b => b.onclick = () => { stopSpeak(); state.gMode = b.dataset.g; store.set("gMode", state.gMode); renderGuion(); });
  ({ leer: renderLeer, escuchar: renderEscuchar, memorizar: renderMem })[state.gMode]($("#gBody"));
  miniUI();
}
function renderLeer(root) {
  const s = SLIDES[state.idx];
  root.innerHTML = `
    <select id="jump" class="sel" aria-label="Ir a la diapositiva">
      ${SLIDES.map((x, i) => `<option value="${i}" ${i === state.idx ? "selected" : ""}>${x.n}. ${esc(x.title)}</option>`).join("")}
    </select>
    <div class="card">
      <div class="meta">${esc(s.block)} · ${s.min} min · a las ${hhmm(starts[state.idx])}
        ${s.mem ? '<span class="badge">DE MEMORIA</span>' : ""}${s.cut ? '<span class="badge cut">recortable</span>' : ""}</div>
      <h2>${s.n}. ${esc(s.title)}</h2>
      ${state.view === "kw" ? `<div class="kw">${esc(s.kw)}</div>` : `<div class="script">${fmt(getText(state.idx))}</div>`}
      ${state.showES ? `<div class="es">${esc(s.es)}</div>` : ""}
      ${s.tip ? `<div class="tip">${esc(s.tip)}</div>` : ""}
    </div>
    <div class="row">
      <div class="seg grow">
        <button data-v="full" class="${state.view === "full" ? "on" : ""}">Texto</button>
        <button data-v="kw" class="${state.view === "kw" ? "on" : ""}">Palabras clave</button></div>
      <button class="btn ${state.showES ? "on" : ""}" id="es">ES</button></div>
    <div class="row" style="margin-top:10px">
      <button class="btn big" id="prev" aria-label="Anterior">◀</button>
      <button class="btn big primary grow" id="say">🔊 Escuchar esta</button>
      <button class="btn big" id="next" aria-label="Siguiente">▶</button></div>
    <details class="card"><summary class="meta">Velocidad de la voz: <b id="rv">${state.rate.toFixed(2)}×</b></summary>
      <input type="range" id="rate" min="0.6" max="1.1" step="0.05" value="${state.rate}"></details>
    <div class="meta">Desliza a los lados para cambiar de diapositiva. <span class="pz t-cont">→</span> mantén la voz, la frase sigue · <span class="pz t-fall">↘</span> baja la voz, fin de frase · <span class="stw">subrayado</span> = palabra con más fuerza.</div>`;
  $("#jump").onchange = e => goSlide(+e.target.value);
  $$("[data-v]", root).forEach(b => b.onclick = () => { state.view = b.dataset.v; store.set("view", state.view); renderLeer(root); });
  $("#es").onclick = () => { state.showES = !state.showES; store.set("showES", state.showES); renderLeer(root); };
  $("#prev").onclick = () => goSlide(state.idx - 1);
  $("#next").onclick = () => goSlide(state.idx + 1);
  $("#say").onclick = () => speak(getText(state.idx));
  $("#rate").oninput = e => { state.rate = +e.target.value; store.set("rate", state.rate); $("#rv").textContent = state.rate.toFixed(2) + "×"; };
  tickClock();
}
function goSlide(i) {
  stopSpeak();
  state.idx = Math.min(Math.max(i, 0), SLIDES.length - 1);
  store.set("idx", state.idx);
  renderLeer($("#gBody")); window.scrollTo(0, 0);
}
const leyendo = () => state.tab === "guion" && state.gMode === "leer" && $("#gBody");
let tx = null;
document.addEventListener("touchstart", e => { tx = e.touches[0].clientX; }, { passive: true });
document.addEventListener("touchend", e => {
  if (tx === null || !leyendo()) return;
  const dx = e.changedTouches[0].clientX - tx; tx = null;
  if (Math.abs(dx) > 90 && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) goSlide(state.idx + (dx < 0 ? 1 : -1));
}, { passive: true });
document.addEventListener("keydown", e => {
  if (!leyendo() || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || location.hash === "#teleprompter") return;
  if (e.key === "ArrowRight") goSlide(state.idx + 1);
  if (e.key === "ArrowLeft") goSlide(state.idx - 1);
});

async function renderEscuchar(root) {
  AU.segUsed = false;
  if (!MK.length) { root.innerHTML = `<div class="card meta">Esta versión no trae audio.</div>`; return; }
  if (!AU.url) {
    root.innerHTML = `<div class="card"><b>🎧 Audio de la charla</b><div class="meta" style="margin-top:6px">Descifrando el audio (5 MB)…</div></div>`;
    const ok = await audioLoad();
    if (state.tab !== "guion" || state.gMode !== "escuchar") return;
    if (!ok) { root.innerHTML = `<div class="card"><b>No se pudo cargar el audio.</b><div class="meta">La primera vez necesita conexión. Después queda guardado en el móvil.</div><button class="btn" id="auRetry" style="margin-top:8px">Reintentar</button></div>`; $("#auRetry").onclick = () => renderEscuchar(root); return; }
  }
  AU.lastCh = -1;
  const rates = [[0.8, "0,8×"], [0.9, "0,9×"], [1, "1×"], [1.1, "1,1×"], [1.25, "1,25×"]];
  root.innerHTML = `
    <div class="card player">
      <div id="auNow"></div>
      <input type="range" id="auBar" min="0" max="1000" value="0" aria-label="Posición">
      <div class="row sb meta"><span id="auTime">0:00</span><span>voz sintética en inglés británico</span></div>
      <div class="ctl">
        <button id="auPc" aria-label="Diapositiva anterior">⏮</button><button id="auB" aria-label="Atrás 10 segundos">↺10</button>
        <button id="auPlay" class="main" aria-label="Reproducir">▶</button>
        <button id="auF" aria-label="Adelante 10 segundos">10↻</button><button id="auNc" aria-label="Diapositiva siguiente">⏭</button></div>
      <div class="meta" style="margin-top:10px">Velocidad</div>
      <div class="seg">${rates.map(([v, l]) => `<button data-r="${v}" class="${state.auRate === v ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="chips" style="margin-top:10px">
        <button class="chip-t ${AU.loop ? "on" : ""}" id="auLoop">🔁 Repetir esta diapositiva</button>
        <button class="chip-t ${state.auText ? "on" : ""}" id="auTx">📝 Ver el texto</button></div>
      <div id="auTxt" ${state.auText ? "" : "hidden"}></div>
    </div>
    <details class="card" id="auList"><summary><b>Capítulos</b> <span class="meta">una por diapositiva</span></summary>
      ${MK.map(([n, t], i) => { const s = SLIDES[slideIdxOfN(n)]; return `<button class="golist" data-ch="${i}"><b>${n}</b> ${esc(s.title)}<small>${mmss(t * 1000)}</small></button>`; }).join("")}</details>
    <div class="card meta">Para escucharlo andando o en el coche: dale a ▶ y bloquea el móvil; los controles salen en la pantalla de bloqueo. Repite en voz alta a la vez (shadowing).
      Tu frase de presentación no está en el audio: esa la dices tú. <a href="${AU.url}" download="charla.mp3">⬇ Guardar MP3</a></div>`;
  $("#auPlay").onclick = () => { if (AU.el.paused) AU.el.play().catch(() => toast("Toca de nuevo ▶")); else AU.el.pause(); };
  $("#auB").onclick = () => { AU.el.currentTime = Math.max(0, AU.el.currentTime - 10); };
  $("#auF").onclick = () => { AU.el.currentTime = Math.min((AU.el.duration || DUR) - 0.5, AU.el.currentTime + 10); };
  $("#auPc").onclick = () => { const i = chapAt(AU.el.currentTime); seekChap(AU.el.currentTime - MK[i][1] < 3 ? i - 1 : i, !AU.el.paused); };
  $("#auNc").onclick = () => seekChap(chapAt(AU.el.currentTime) + 1, !AU.el.paused);
  const bar = $("#auBar");
  bar.oninput = () => { bar.dragging = true; const d = AU.el.duration || DUR; $("#auTime").textContent = `${mmss(bar.value / 1000 * d * 1000)} / ${mmss(d * 1000)}`; };
  bar.onchange = () => { const d = AU.el.duration || DUR; AU.el.currentTime = bar.value / 1000 * d; bar.dragging = false; if (AU.loop) AU.loopIdx = chapAt(AU.el.currentTime); };
  $$("[data-r]", root).forEach(b => b.onclick = () => { state.auRate = +b.dataset.r; store.set("auRate", state.auRate); AU.el.playbackRate = state.auRate; $$("[data-r]", root).forEach(x => x.classList.toggle("on", x === b)); });
  $("#auLoop").onclick = e => { AU.loop = !AU.loop; AU.loopIdx = chapAt(AU.el.currentTime); e.target.classList.toggle("on", AU.loop); toast(AU.loop ? "Repitiendo esta diapositiva" : "Sigue la charla completa"); };
  $("#auTx").onclick = e => { state.auText = !state.auText; store.set("auText", state.auText); e.target.classList.toggle("on", state.auText); $("#auTxt").hidden = !state.auText; };
  $$("[data-ch]", root).forEach(b => b.onclick = () => seekChap(+b.dataset.ch, true));
  auUI();
}

/* memorizar: huecos progresivos */
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let seed = Date.now() % 100000;
function memItems() {
  const marked = SLIDES.filter(s => s.mem).map(s => ({ t: `Diap. ${s.n} — ${s.title}`, en: s.en.replace(/\*\*/g, "") }));
  const fr = CARDS.frases.map(c => ({ t: c.t, en: c.en }));
  const tr = CARDS.trans.map(c => ({ t: c.t, en: c.en }));
  return [...marked, ...fr, ...tr];
}
function renderMem(root) {
  const items = memItems();
  state.memIdx = Math.min(state.memIdx, items.length - 1);
  const it = items[state.memIdx];
  const rnd = mulberry(seed + state.memIdx * 977);
  const toks = it.en.split(/(\s+)/);
  const wordIdx = toks.map((t, i) => /[A-Za-zÀ-ÿ0-9]/.test(t) ? i : -1).filter(i => i >= 0);
  const order = wordIdx.map(i => [rnd(), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const hidden = new Set(order.slice(0, Math.round(wordIdx.length * state.hide / 100)));
  const html = toks.map((t, i) => {
    if (/^\s+$/.test(t)) return t.includes("\n") ? "<br>" : " ";
    if (/^\/{1,3}$/.test(t)) return pill(t, toks.slice(0, i).reverse().find(x => /\S/.test(x) && !/^\/+$/.test(x)));
    if (hidden.has(i)) return `<span class="blank">${esc(t)}</span>`;
    return esc(t);
  }).join("");
  root.innerHTML = `
    <select id="mi" class="sel">${items.map((x, i) => `<option value="${i}" ${i === state.memIdx ? "selected" : ""}>${esc(x.t)}</option>`).join("")}</select>
    <div class="card"><div class="script">${html}</div></div>
    <div class="card">
      <label class="meta">Palabras ocultas: <b id="hv">${state.hide}%</b> · toca un hueco para ver la palabra</label>
      <input type="range" id="hide" min="0" max="100" step="25" value="${state.hide}"></div>
    <div class="row">
      <button class="btn grow" id="again">Otra ronda</button>
      <button class="btn grow" id="reveal">Mostrar todo</button>
      <button class="btn primary grow" id="msay">🔊</button></div>
    <div class="meta" style="margin-top:10px">Método: empieza en 0 %, súbelo de 25 en 25 y dilo en voz alta cada vez. Cuando te salga al 100 % dos veces seguidas, está.</div>`;
  $("#mi").onchange = e => { state.memIdx = +e.target.value; store.set("memIdx", state.memIdx); renderMem(root); };
  $("#hide").oninput = e => { state.hide = +e.target.value; store.set("hide", state.hide); renderMem(root); };
  $("#again").onclick = () => { seed = Math.floor(Math.random() * 1e6); renderMem(root); };
  $("#reveal").onclick = () => $$(".blank", root).forEach(b => b.classList.add("show"));
  $("#msay").onclick = () => speak(it.en);
  $$(".blank", root).forEach(b => b.onclick = () => b.classList.toggle("show"));
}

/* ---------- PRACTICAR: preguntas · rescate · pronunciación ---------- */
let qi = store.get("qi", 0), qOpen = false, qT = 0, qLeft = 0;
function qStop() { clearInterval(qT); qT = 0; }
function renderPracticar() {
  const root = $("#tab-practicar");
  root.innerHTML = seg("p", state.pMode, [["preguntas", "❓ Preguntas"], ["rescate", "🛟 Rescate"], ["pron", "🗣 Pronunciar"]]) + `<div id="pBody" style="margin-top:10px"></div>`;
  $$("[data-p]", root).forEach(b => b.onclick = () => { stopSpeak(); qStop(); state.pMode = b.dataset.p; store.set("pMode", state.pMode); renderPracticar(); });
  ({ preguntas: renderPreg, rescate: renderResc, pron: renderPron })[state.pMode]($("#pBody"));
}
function renderPreg(root) {
  const N = CARDS.preguntas.length, c = CARDS.preguntas[qi % N];
  root.innerHTML = `
    <div class="card"><div class="meta">Pregunta ${qi % N + 1} de ${N}</div><div class="kw" style="margin-top:4px">${esc(c.q)}</div>
      <div class="qtimer" id="qTm" ${qT ? "" : "hidden"}></div>
      ${qOpen ? `<div class="ans"><div class="meta">Respuesta modelo</div><div class="script" style="font-size:20px">${esc(c.a)}</div></div>` : ""}</div>
    <button class="btn big primary" id="qSim" style="width:100%">${qT ? "■ Parar" : "⏱ Simulacro: responde en 30 s"}</button>
    <div class="row" style="margin-top:8px">
      <button class="btn grow" id="qs">🔊 Pregunta</button>
      <button class="btn grow" id="qo">${qOpen ? "Ocultar" : "Ver respuesta"}</button>
      <button class="btn grow" id="qa">🔊 Respuesta</button></div>
    <div class="row" style="margin-top:8px">
      <button class="btn big grow" id="qn">Siguiente ▶</button><button class="btn big" id="qr" aria-label="Al azar">🎲</button></div>
    <div class="meta" style="margin-top:10px">Simulacro: oyes la pregunta, respondes en voz alta antes de que acabe el tiempo y luego comparas. Respuestas cortas: idea principal y un dato.${window.QNOTE ? " " + esc(window.QNOTE) : ""}</div>`;
  const draw = () => { const el = $("#qTm"); if (el) { el.hidden = !qT; el.textContent = qLeft; el.className = "qtimer" + (qLeft <= 5 ? " end" : ""); } };
  $("#qSim").onclick = () => {
    if (qT) { qStop(); renderPreg(root); return; }
    qOpen = false; renderPreg(root); speak(c.q); qLeft = 30;
    qT = setInterval(() => { qLeft--; draw(); if (qLeft <= 0) { qStop(); try { navigator.vibrate && navigator.vibrate([120, 80, 120]); } catch (e) {} qOpen = true; renderPreg(root); toast("Tiempo. Compara con la respuesta modelo."); } }, 1000);
    renderPreg(root); draw();
  };
  $("#qs").onclick = () => speak(c.q);
  $("#qa").onclick = () => speak(c.a);
  $("#qo").onclick = () => { qOpen = !qOpen; renderPreg(root); };
  const next = i => { qStop(); stopSpeak(); qi = i; store.set("qi", qi); qOpen = false; renderPreg(root); };
  $("#qn").onclick = () => next(qi + 1);
  $("#qr").onclick = () => { let k; do { k = Math.floor(Math.random() * N); } while (N > 1 && k === qi % N); next(k); };
  draw();
}
function renderResc(root) {
  root.innerHTML = `<div class="meta" style="margin-bottom:6px">Si te pierdes, respira y di una de estas. Apréndete al menos las tres primeras.</div><div class="card">${CARDS.rescate.map((c, i) => `
    <div class="item"><div><span class="meta">${esc(c.t)}</span><br><b style="font-size:19px">${esc(c.en.split("\n")[0])}</b>${c.en.includes("\n") ? `<div class="meta">${esc(c.en.split("\n").slice(1).join(" "))}</div>` : ""}</div>
    <button class="say" data-r="${i}" aria-label="Escuchar">🔊</button></div>`).join("")}</div>`;
  $$("[data-r]", root).forEach(b => b.onclick = () => speak(CARDS.rescate[+b.dataset.r].en.split("\n")[0]));
}
function renderPron(root) {
  const m = store.get("prMode", "texto");
  root.innerHTML = seg("pm", m, [["texto", "📜 Guion completo"], ["palabras", "🔤 Palabras sueltas"]]) + `<div id="prBody" style="margin-top:10px"></div>`;
  $$("[data-pm]", root).forEach(b => b.onclick = () => { stopSpeak(); store.set("prMode", b.dataset.pm); renderPron(root); });
  (m === "texto" ? renderFigura : renderPalabras)($("#prBody"));
}

/* Pronunciación figurada de un texto: lo grande como se dice, el inglés debajo. */
function figHtml(text, solo) {
  let bold = false, prev = "", html = "";
  text.split(/(\s+)/).forEach(t => {
    if (!t) return;
    if (/^\s+$/.test(t)) { html += t.includes("\n") ? "<br>" : " "; return; }
    if (/^\/{1,3}$/.test(t)) { html += pill(t, prev) + " "; return; }
    const parts = t.split("**"), w = parts.join("");
    const wasBold = bold || (parts.length > 1 && parts[0] === "");
    if (parts.length > 1) bold = (parts.length - 1) % 2 ? !bold : bold;
    if (!w) return;
    const fg = window.figura ? window.figura(w, prev) : null; prev = w;
    html += `<span class="fw${wasBold ? " em" : ""}" data-w="${esc(w.replace(/[^A-Za-z0-9'’\- ]/g, ""))}"><b>${esc(fg || w)}</b>${solo ? "" : `<small>${esc(w)}</small>`}</span> `;
  });
  return html;
}
/* Frases tal como se generó el audio: separadas por // o ///. */
const sentencesOf = text => text.replace(/\n/g, " ").split(/\s*(?:\/\/\/|\/\/)\s*/).filter(p => p.replace(/\*\*/g, "").replace(/\s*\/\s*/g, ", ").replace(/^[\s,]+|[\s,]+$/g, ""));
const SENT = (window.AUDIO && window.AUDIO.sent) || [];
const sentTimes = (i, sents) => (SENT[i] && SENT[i].length === sents.length) ? SENT[i] : null;

/* Reproducir un trozo del audio y parar solo al final. */
const SEG = { raf: 0, end: 0, onEnd: null };
function segStop() { cancelAnimationFrame(SEG.raf); SEG.raf = 0; SEG.end = 0; SEG.onEnd = null; }
function segCheck() {
  if (!SEG.end) return;
  if (AU.el.currentTime >= SEG.end) { AU.el.pause(); const f = SEG.onEnd; segStop(); AU.el.playbackRate = state.auRate; if (f) f(); }
}
AU.el.addEventListener("timeupdate", segCheck);
async function playSeg(a, b, rate, onEnd) {
  if (!(await audioLoad())) return false;
  stopSpeak(); segStop(); AU.loop = false; AU.segUsed = true;
  AU.el.playbackRate = rate; AU.el.currentTime = Math.max(0, a - 0.05);
  try { await AU.el.play(); } catch (e) { return false; }
  SEG.end = b + 0.08; SEG.onEnd = onEnd;
  const loop = () => { if (!SEG.end) return; if (AU.el.paused) { segStop(); return; } segCheck(); if (SEG.end) SEG.raf = requestAnimationFrame(loop); };
  SEG.raf = requestAnimationFrame(loop);
  return true;
}

/* Estado del modo «frase a frase» (shadowing) */
const SH = { i: store.get("shI", 0), t: 0, mr: null, stream: null, chunks: [], url: null, me: null };
function shStop() {
  clearTimeout(SH.t); SH.t = 0; segStop();
  if (AU.shadow) AU.el.pause();
  AU.shadow = false;
  if (SH.mr && SH.mr.state !== "inactive") { SH.mr.onstop = null; try { SH.mr.stop(); } catch (e) {} }
  if (SH.stream) { SH.stream.getTracks().forEach(t => t.stop()); SH.stream = null; }
  if (SH.me) { SH.me.pause(); SH.me = null; }
}

let prIdx = store.get("prIdx", 0);
function renderFigura(root) {
  prIdx = Math.min(Math.max(prIdx, 0), SLIDES.length - 1);
  const view = store.get("prView", "frase");
  root.innerHTML = seg("pv", view, [["frase", "🎧 Frase a frase"], ["texto", "📜 Texto completo"]]) + `<div id="pvBody" style="margin-top:10px"></div>`;
  $$("[data-pv]", root).forEach(b => b.onclick = () => { shStop(); stopSpeak(); store.set("prView", b.dataset.pv); renderFigura(root); });
  (view === "frase" ? renderShadow : renderFigTexto)($("#pvBody"));
}
function renderFigTexto(root) {
  AU.shadow = false;
  const solo = store.get("prSolo", false);
  root.innerHTML = `
    <select id="prSel" class="sel">${SLIDES.map((x, i) => `<option value="${i}" ${i === prIdx ? "selected" : ""}>${x.n}. ${esc(x.title)}</option>`).join("")}</select>
    <div class="card"><div class="fgtext">${figHtml(getText(prIdx), solo)}</div></div>
    <div class="row">
      <button class="btn big" id="prP" aria-label="Anterior">◀</button>
      <button class="btn big primary grow" id="prSay">🔊 Escuchar</button>
      <button class="btn big" id="prN" aria-label="Siguiente">▶</button></div>
    <div class="row" style="margin-top:8px"><button class="chip-t ${solo ? "on" : ""}" id="prSolo">Ocultar el inglés</button></div>
    <details class="card" open><summary><b>Cómo leerlo</b></summary><div class="meta" style="line-height:1.6">
      Lee lo grande como si fuera español. Toca una palabra para oírla.<br>
      <b>Tilde</b> = sílaba fuerte (azóriti). · <b>z</b> = lengua entre los dientes, como «zapato». · <b>d</b> en «de», «dis» = d suave, casi z.<br>
      <b>sh</b> = como mandar callar. · <b>j</b> = aspirada y suave, como un suspiro. · <b>w</b> = u rápida (wi, wel). · <b>y</b> = i de «yo» (yu, yes).<br>
      <b>v</b> = labio de abajo con los dientes de arriba, no como b. · <b>e</b> en sílaba débil = sonido flojo y corto, casi mudo.<br>
      Es una aproximación en inglés británico, como el audio. Las palabras en español (nombres, siglas españolas) se leen en español.</div></details>`;
  $("#prSel").onchange = e => { prIdx = +e.target.value; store.set("prIdx", prIdx); renderFigTexto(root); };
  const go = d => { stopSpeak(); segStop(); AU.el.pause(); prIdx = Math.min(Math.max(prIdx + d, 0), SLIDES.length - 1); store.set("prIdx", prIdx); renderFigTexto(root); window.scrollTo(0, 0); };
  $("#prP").onclick = () => go(-1); $("#prN").onclick = () => go(1);
  $("#prSay").onclick = async () => {
    const tm = sentTimes(prIdx, sentencesOf(getText(prIdx)));
    if (!tm || !(await playSeg(tm[0][0], tm[tm.length - 1][1], state.auRate, null))) speak(getText(prIdx));
  };
  $("#prSolo").onclick = () => { store.set("prSolo", !solo); renderFigTexto(root); };
  $$(".fw", root).forEach(el => el.onclick = () => { $$(".fw.on", root).forEach(x => x.classList.remove("on")); el.classList.add("on"); speak(el.dataset.w); });
}
function renderShadow(root, autoplay) {
  shStop(); AU.shadow = true;
  const sents = sentencesOf(getText(prIdx));
  SH.i = Math.min(Math.max(SH.i, 0), sents.length - 1); store.set("shI", SH.i);
  const tms = sentTimes(prIdx, sents), tm = tms ? tms[SH.i] : null;
  const solo = store.get("prSolo", false), rate = store.get("shRate", 0.9), auto = store.get("shAuto", false);
  const P0 = window.AUDIO && window.AUDIO.personal, personal = P0 && P0[0] === prIdx && P0[1] === SH.i;
  const durS = tm ? (tm[1] - tm[0]) / rate : Math.max(2, sents[SH.i].split(/\s+/).length / 2.2);
  root.innerHTML = `
    <select id="prSel" class="sel">${SLIDES.map((x, i) => `<option value="${i}" ${i === prIdx ? "selected" : ""}>${x.n}. ${esc(x.title)}</option>`).join("")}</select>
    <div class="card shadow">
      <div class="row sb"><span class="meta">Diapositiva ${SLIDES[prIdx].n} · frase ${SH.i + 1} de ${sents.length}</span><span class="meta">${Math.round(durS)} s</span></div>
      <div class="dots">${sents.map((_, k) => `<i class="${k < SH.i ? "d" : k === SH.i ? "on" : ""}" data-k="${k}"></i>`).join("")}</div>
      <div class="fgtext sh">${figHtml(sents[SH.i] + " //", solo)}</div>
      ${personal ? `<div class="meta" style="margin-top:6px">Tu presentación no está en el audio: solo suena «and I also contribute to the doctrine section on drones». El principio lo dices tú.</div>` : ""}
      ${tm ? "" : `<div class="meta" style="margin-top:6px">Esta frase no coincide con el audio (texto editado): suena con la voz del móvil.</div>`}
      <div class="shst" id="shSt">Pulsa ▶, escucha mirando la pronunciación y repítela tú.</div>
      <div class="shbar"><i id="shBar"></i></div>
    </div>
    <div class="ctl">
      <button id="shP" aria-label="Frase anterior">⏮</button>
      <button id="shPlay" class="main" aria-label="Escuchar la frase">▶</button>
      <button id="shN" aria-label="Frase siguiente">⏭</button></div>
    <div class="row" style="margin-top:12px">
      <button class="btn big grow" id="shRep">🔁 Otra vez</button>
      <button class="btn big grow" id="shRec">🎙 Grabarme</button></div>
    <div class="meta" style="margin-top:10px">Velocidad</div>
    <div class="seg">${[[0.75, "0,75×"], [0.9, "0,9×"], [1, "1×"]].map(([v, l]) => `<button data-sr="${v}" class="${rate === v ? "on" : ""}">${l}</button>`).join("")}</div>
    <div class="chips" style="margin-top:10px">
      <button class="chip-t ${auto ? "on" : ""}" id="shAuto">Pasar solo a la siguiente</button>
      <button class="chip-t ${solo ? "on" : ""}" id="shSolo">Ocultar el inglés</button></div>
    <details class="card"><summary><b>Cómo hacer el shadowing</b></summary><ol class="nat">
      <li>Pulsa ▶ y escucha la frase mirando la pronunciación.</li>
      <li>Cuando pare, repítela en voz alta imitando la melodía: <span class="pz t-cont">→</span> sigue arriba, <span class="pz t-fall">↘</span> baja, y la palabra <span class="stw">subrayada</span> con más fuerza.</li>
      <li>Si te cuesta, ponla a 0,75× y repite con 🔁 hasta que salga sin pensar. Luego sube a 1×.</li>
      <li>🎙 Grabarme: dila, pulsa ■ y oirás el original y después a ti, para comparar.</li>
      <li>Con «Pasar solo a la siguiente» te deja tiempo para repetir y sigue sola: útil paseando con auriculares.</li></ol></details>`;
  const st = t => { const e = $("#shSt"); if (e) e.textContent = t; };
  const bar = (ms) => { const b = $("#shBar"); if (!b) return; b.style.transition = "none"; b.style.width = "0"; if (!ms) return; void b.offsetWidth; b.style.transition = `width ${ms}ms linear`; b.style.width = "100%"; };
  const pb = on => { const b = $("#shPlay"); if (b) b.textContent = on ? "⏸" : "▶"; };
  const go = (d, play) => {
    shStop();
    let i = SH.i + d;
    if (i >= sents.length) { if (prIdx >= SLIDES.length - 1) { st("Fin de la charla. ¡Bien hecho!"); return; } prIdx++; i = 0; }
    else if (i < 0) { if (prIdx === 0) i = 0; else { prIdx--; i = sentencesOf(getText(prIdx)).length - 1; } }
    SH.i = i; store.set("prIdx", prIdx); renderShadow(root, play);
  };
  const yourTurn = () => {
    pb(false); st("🗣 Ahora tú: repítela en voz alta");
    const T = Math.round(durS * 1400 + 1200); bar(T);
    if (store.get("shAuto", false)) SH.t = setTimeout(() => go(1, true), T);
  };
  const play = async () => {
    clearTimeout(SH.t); bar(0);
    if (SEG.end) { segStop(); AU.el.pause(); pb(false); st("En pausa."); return; }
    st("🔊 Escucha…"); pb(true);
    if (!tm || !(await playSeg(tm[0], tm[1], rate, yourTurn))) {
      speak(sents[SH.i].replace(/\//g, " ")); SH.t = setTimeout(yourTurn, durS * 1000 + 400);
    }
  };
  $("#prSel").onchange = e => { prIdx = +e.target.value; SH.i = 0; store.set("prIdx", prIdx); renderShadow(root); };
  $("#shPlay").onclick = play;
  $("#shRep").onclick = () => { shStop(); AU.shadow = true; play(); };
  $("#shN").onclick = () => go(1, true);
  $("#shP").onclick = () => go(-1, true);
  $$(".dots i", root).forEach(d => d.onclick = () => { SH.i = +d.dataset.k; renderShadow(root, true); });
  $$("[data-sr]", root).forEach(b => b.onclick = () => { store.set("shRate", +b.dataset.sr); renderShadow(root); });
  $("#shAuto").onclick = () => { store.set("shAuto", !auto); renderShadow(root); };
  $("#shSolo").onclick = () => { store.set("prSolo", !solo); renderShadow(root); };
  $$(".fw", root).forEach(el => el.onclick = () => { $$(".fw.on", root).forEach(x => x.classList.remove("on")); el.classList.add("on"); speak(el.dataset.w); });
  /* Grabarme: grabas tu frase y suena el original seguido de ti */
  $("#shRec").onclick = async () => {
    const btn = $("#shRec");
    if (SH.mr && SH.mr.state === "recording") { SH.mr.stop(); return; }
    clearTimeout(SH.t); segStop(); AU.el.pause(); pb(false); bar(0);
    try {
      SH.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      SH.chunks = []; SH.mr = new MediaRecorder(SH.stream);
      SH.mr.ondataavailable = e => { if (e.data && e.data.size) SH.chunks.push(e.data); };
      SH.mr.onstop = () => {
        if (SH.stream) { SH.stream.getTracks().forEach(t => t.stop()); SH.stream = null; }
        btn.textContent = "🎙 Grabarme"; btn.classList.remove("recon");
        if (SH.url) URL.revokeObjectURL(SH.url);
        SH.url = URL.createObjectURL(new Blob(SH.chunks, { type: SH.mr.mimeType || "audio/webm" }));
        const mine = () => { st("🎧 Ahora tú…"); SH.me = new Audio(SH.url); SH.me.onended = () => st("Compara: ¿suena igual la melodía? Repite o pasa a la siguiente."); SH.me.play().catch(() => {}); };
        st("🎧 Primero el original…");
        if (tm) playSeg(tm[0], tm[1], rate, () => setTimeout(mine, 400)); else mine();
      };
      SH.mr.start(); btn.textContent = "■ Parar"; btn.classList.add("recon"); st("🎙 Grabando… di la frase y pulsa ■");
    } catch (e) { st("No hay acceso al micrófono. Revisa el permiso del navegador."); }
  };
  if (autoplay) play();
}
function renderPalabras(root) {
  const all = [...CARDS.nums.map(c => ({ ...c, num: true })), ...CARDS.pron];
  root.innerHTML = `
    <div class="row">
      <input type="search" id="q" class="grow" placeholder="Buscar palabra…" autocomplete="off">
      <button class="btn ${state.pronHide ? "on" : ""}" id="ph">Autotest</button></div>
    <div class="meta" style="margin:6px 0">Dilo en voz alta y toca para comprobar. «Autotest» difumina la pronunciación.</div>
    <div class="card" id="plist"></div>`;
  const list = $("#plist");
  function draw(filter) {
    const f = filter.trim().toLowerCase();
    const rows = all.filter(c => !f || c.en.toLowerCase().includes(f) || c.es.toLowerCase().includes(f));
    list.innerHTML = rows.map((c, i) => `
      <div class="item">
        <div><b>${esc(c.en)}</b>${c.num ? ' <span class="badge">cifra</span>' : ""}
          <div class="${state.pronHide ? "pron" : ""}">${c.num ? esc(c.es).replace(/\n/g, "<br>") : esc(c.es)}</div></div>
        <button class="say" data-s="${i}" aria-label="Escuchar">🔊</button></div>`).join("") || '<div class="meta">Sin resultados.</div>';
    $$(".pron", list).forEach(p => p.onclick = () => p.classList.toggle("open"));
    $$("[data-s]", list).forEach(b => b.onclick = () => { const c = rows[+b.dataset.s]; speak(c.num ? c.es.split("\n")[0].replace(/«.*»/, "") : c.en); });
  }
  $("#q").oninput = e => draw(e.target.value);
  $("#ph").onclick = () => { state.pronHide = !state.pronHide; store.set("pronHide", state.pronHide); renderPron(root); };
  draw("");
}

/* ---------- DÍA D ---------- */
function renderDiaD() { ENS.diaD($("#tab-diad"), renderClock); }

/* ---------- AJUSTES ---------- */
function renderAjustes() {
  const root = $("#tab-ajustes"), p = store.get("profile", {});
  root.innerHTML = `
    <button class="btn" id="ajBack">← Volver</button>
    <div class="card"><b>👤 Tu frase de presentación</b>
      <div class="meta" style="margin:4px 0 10px">Se guarda solo en este móvil. No está en GitHub ni en el archivo cifrado. Escríbelo en inglés, tal como lo vas a decir.</div>
      <label class="fl">Empleo<input id="pfR" value="${esc(p.rank || "")}" placeholder="p. ej. Captain" autocomplete="off"></label>
      <label class="fl">Nombre y apellido<input id="pfN" value="${esc(p.name || "")}" placeholder="p. ej. Ana García" autocomplete="off"></label>
      <label class="fl">Cargo, con «a» o «an» delante<input id="pfC" value="${esc(p.role || "")}" placeholder="p. ej. an operations officer" autocomplete="off"></label>
      <div class="preview" id="pfPrev"></div>
      <div class="row" style="margin-top:10px"><button class="btn primary grow" id="pfSave">Guardar</button><button class="btn" id="pfDel">Borrar</button></div></div>
    <div class="card"><b>🔒 Seguridad y datos</b>
      <div class="meta" style="margin:4px 0 10px">El guion y el audio van cifrados (AES-256). Tus ensayos, grabaciones, plan y frase personal están solo en este móvil.</div>
      <button class="btn" id="ajForget" style="width:100%">Pedir la contraseña al abrir</button>
      <button class="btn" id="ajWipe" style="width:100%;margin-top:8px">Borrar mis ensayos, grabaciones y plan</button></div>
    <div class="card meta">Versión ${esc(window.APPV || "")} · funciona sin conexión después de la primera carga.</div>`;
  const val = () => ({ rank: $("#pfR").value.trim(), name: $("#pfN").value.trim(), role: $("#pfC").value.trim() });
  const prev = () => { const v = val(); const who = [v.rank, v.name].filter(Boolean).join(" ") || "[Empleo] [Nombre Apellido]"; $("#pfPrev").innerHTML = `«I am <b>${esc(who)}</b>. I am <b>${esc(v.role || "[cargo]")}</b>, and I also contribute to the doctrine section on drones.»`; };
  ["#pfR", "#pfN", "#pfC"].forEach(s => $(s).oninput = prev); prev();
  $("#ajBack").onclick = () => showTab(state.back || "inicio");
  $("#pfSave").onclick = () => { store.set("profile", val()); window.__reprofile && window.__reprofile(); toast("Guardado. Ya sale en el guion."); };
  $("#pfDel").onclick = () => { store.set("profile", null); window.__reprofile && window.__reprofile(); renderAjustes(); toast("Borrado."); };
  $("#ajForget").onclick = () => { window.forgetPass && window.forgetPass(); toast("La próxima vez te pedirá la contraseña."); };
  const w = $("#ajWipe");
  w.onclick = () => {
    if (!w.dataset.sure) { w.dataset.sure = 1; w.textContent = "Pulsa otra vez para borrarlo todo"; return; }
    ["pthist", "ptlast", "dd.plan", "dd.chk", "timer"].forEach(k => store.set(k, null));
    try { indexedDB.deleteDatabase("ensayo"); } catch (e) {}
    timer.running = false; timer.acc = 0; tickClock();
    w.textContent = "Borrado"; w.disabled = true; toast("Datos de ensayo borrados.");
  };
}

/* ---------- arranque y modo sin conexión ---------- */
showTab(state.tab);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
