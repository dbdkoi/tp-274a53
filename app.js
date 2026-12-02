"use strict";
/* Teleprompter y ensayo. Sin servidor ni cuentas; el contenido va cifrado. */
const SLIDES = window.SLIDES, CARDS = window.CARDS;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- almacenamiento local (puede fallar: siempre con try) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem("pres." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("pres." + k, JSON.stringify(v)); } catch (e) {} }
};
const state = {
  tab: store.get("tab3", "prompter"),
  idx: Math.min(Math.max(store.get("idx", 0), 0), SLIDES.length - 1),
  view: store.get("view", "kw"),       // kw | full
  showES: store.get("showES", false),
  rate: store.get("rate", 0.85),
  hide: store.get("hide", 50),
  memIdx: store.get("memIdx", 0),
  pronHide: store.get("pronHide", false),
  qMode: store.get("qMode", "preguntas")
};

/* ---------- utilidades de texto ---------- */
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const pill = m => `<span class="pz p${m.length}" title="Pausa de ${m.length} s">${m.length}s</span>`;
function fmt(t) {
  let h = esc(t);
  h = h.replace(/\*\*([\s\S]+?)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/\/{1,3}/g, pill);
  return h.replace(/\n/g, "<br>");
}

/* ---------- voz (síntesis del navegador, inglés británico) ---------- */
let voice = null, speakToken = 0;
function pickVoice() {
  if (!("speechSynthesis" in window)) return;
  const vs = speechSynthesis.getVoices();
  voice = vs.find(v => /en[-_]GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
}
if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
function stopSpeak() { speakToken++; if ("speechSynthesis" in window) speechSynthesis.cancel(); }
function speak(text) {
  if (!("speechSynthesis" in window)) { alert("Este navegador no tiene voz integrada."); return; }
  stopSpeak();
  const my = speakToken;
  let clean = text.replace(/\*\*/g, "");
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

/* ---------- plan de tiempos ---------- */
const BASE = 10 * 60 + 35;                     // 10:35
const starts = []; let acc = 0;
SLIDES.forEach(s => { starts.push(acc); acc += s.min; });
const TOTAL = acc;
const hhmm = m => { const t = Math.round(BASE + m); return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0"); };
const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

const timer = Object.assign({ running: false, start: 0, acc: 0 }, store.get("timer", {}));
const elapsed = () => timer.acc + (timer.running ? Date.now() - timer.start : 0);
function saveTimer() { store.set("timer", timer); }
function tickClock() {
  const el = $("#clock"); if (!el) return;
  const e = elapsed();
  const plan = starts[state.idx] * 60000;
  const d = e - plan;
  let txt = "⏱ " + mmss(e);
  el.className = "chip";
  if (timer.running || e > 0) {
    const sign = d > 0 ? "+" : "−";
    txt += ` · plan ${mmss(plan)} (${sign}${mmss(Math.abs(d))})`;
    if (d > 90000) el.classList.add("late"); else if (d < 90000) el.classList.add("ok");
  }
  el.textContent = txt;
  const big = $("#bigtimer"); if (big) big.textContent = mmss(e);
}
setInterval(tickClock, 500);

/* ---------- pestañas ---------- */
function showTab(t) {
  stopSpeak(); if (window.PT) PT.leave(); if (window.ENS) ENS.leave();
  state.tab = t; store.set("tab3", t);
  $$(".tab").forEach(s => s.hidden = s.id !== "tab-" + t);
  $$("#nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  ({ charla: renderCharla, prompter: () => PT.render(), memorizar: renderMem, pronunciar: renderPron, preguntas: renderPreg, reloj: renderReloj, diad: () => ENS.diaD($("#tab-diad")) })[t]();
  window.scrollTo(0, 0);
}
$$("#nav button").forEach(b => b.onclick = () => showTab(b.dataset.tab));

/* ---------- 1. CHARLA ---------- */
function renderCharla() {
  const s = SLIDES[state.idx];
  const root = $("#tab-charla");
  root.innerHTML = `
    <div class="row sb">
      <select id="jump" class="grow" aria-label="Ir a la diapositiva">
        ${SLIDES.map((x, i) => `<option value="${i}" ${i === state.idx ? "selected" : ""}>${x.n}. ${esc(x.title)}</option>`).join("")}
      </select>
    </div>
    <div class="card">
      <div class="meta">${esc(s.block)} · ${s.min} min · desde ${hhmm(starts[state.idx])}
        ${s.mem ? '<span class="badge">DE MEMORIA</span>' : ""}${s.cut ? '<span class="badge cut">recortable</span>' : ""}</div>
      <h2>Diapositiva ${s.n} — ${esc(s.title)}</h2>
      ${state.view === "kw"
        ? `<div class="kw">${esc(s.kw)}</div>`
        : `<div class="script">${fmt(getText(state.idx))}</div>`}
      ${state.showES ? `<div class="es">${esc(s.es)}</div>` : ""}
      ${s.tip ? `<div class="tip">${esc(s.tip)}</div>` : ""}
    </div>
    <div class="row">
      <div class="seg grow">
        <button data-v="kw" class="${state.view === "kw" ? "on" : ""}">Palabras clave</button>
        <button data-v="full" class="${state.view === "full" ? "on" : ""}">Texto completo</button>
      </div>
      <button class="btn ${state.showES ? "on" : ""}" id="es">ES</button>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="btn big" id="prev">◀</button>
      <button class="btn big primary grow" id="say">🔊 Escuchar</button>
      <button class="btn big" id="next">▶</button>
    </div>
    <div class="card"><label class="meta">Velocidad de la voz: <b id="rv">${state.rate.toFixed(2)}×</b></label>
      <input type="range" id="rate" min="0.6" max="1.1" step="0.05" value="${state.rate}"></div>
    <div class="meta">Las marcas <span class="pz">1s</span> <span class="pz p2">2s</span> <span class="pz p3">3s</span> son pausas: respira por la nariz en cada una.</div>`;
  $("#jump").onchange = e => go(+e.target.value);
  $$("[data-v]", root).forEach(b => b.onclick = () => { state.view = b.dataset.v; store.set("view", state.view); renderCharla(); });
  $("#es").onclick = () => { state.showES = !state.showES; store.set("showES", state.showES); renderCharla(); };
  $("#prev").onclick = () => go(state.idx - 1);
  $("#next").onclick = () => go(state.idx + 1);
  $("#say").onclick = () => speak(getText(state.idx));
  $("#rate").oninput = e => { state.rate = +e.target.value; store.set("rate", state.rate); $("#rv").textContent = state.rate.toFixed(2) + "×"; };
  tickClock();
}
function go(i) {
  stopSpeak();
  state.idx = Math.min(Math.max(i, 0), SLIDES.length - 1);
  store.set("idx", state.idx);
  renderCharla(); window.scrollTo(0, 0);
}
let tx = null;
document.addEventListener("touchstart", e => { tx = e.touches[0].clientX; }, { passive: true });
document.addEventListener("touchend", e => {
  if (tx === null || state.tab !== "charla") return;
  const dx = e.changedTouches[0].clientX - tx; tx = null;
  if (Math.abs(dx) > 90 && !/INPUT|SELECT/.test(e.target.tagName)) go(state.idx + (dx < 0 ? 1 : -1));
}, { passive: true });
document.addEventListener("keydown", e => {
  if (state.tab !== "charla" || /INPUT|SELECT/.test(e.target.tagName)) return;
  if (e.key === "ArrowRight") go(state.idx + 1);
  if (e.key === "ArrowLeft") go(state.idx - 1);
});

/* ---------- 2. MEMORIZAR (huecos progresivos) ---------- */
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let seed = Date.now() % 100000;
function memItems() {
  const marked = SLIDES.filter(s => s.mem).map(s => ({ t: `Diap. ${s.n} — ${s.title}`, en: s.en.replace(/\*\*/g, "") }));
  const fr = CARDS.frases.map(c => ({ t: c.t, en: c.en }));
  const tr = CARDS.trans.map(c => ({ t: c.t, en: c.en }));
  return [...fr, ...tr, ...marked];
}
function renderMem() {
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
    if (/^\/{1,3}$/.test(t)) return pill(t);
    if (hidden.has(i)) return `<span class="blank">${esc(t)}</span>`;
    return esc(t);
  }).join("");
  $("#tab-memorizar").innerHTML = `
    <select id="mi" class="sel">${items.map((x, i) => `<option value="${i}" ${i === state.memIdx ? "selected" : ""}>${esc(x.t)}</option>`).join("")}</select>
    <div class="card"><div class="script">${html}</div></div>
    <div class="card">
      <label class="meta">Palabras ocultas: <b id="hv">${state.hide}%</b> — toca un hueco para ver la palabra</label>
      <input type="range" id="hide" min="0" max="100" step="25" value="${state.hide}">
    </div>
    <div class="row">
      <button class="btn grow" id="again">Otra ronda</button>
      <button class="btn grow" id="reveal">Mostrar todo</button>
      <button class="btn primary grow" id="msay">🔊</button>
    </div>
    <div class="meta" style="margin-top:10px">Método: empieza en 0 %, súbelo de 25 en 25 y dilo en voz alta cada vez. Cuando te salga al 100 % sin fallar dos veces seguidas, está.</div>`;
  $("#mi").onchange = e => { state.memIdx = +e.target.value; store.set("memIdx", state.memIdx); renderMem(); };
  $("#hide").oninput = e => { state.hide = +e.target.value; store.set("hide", state.hide); renderMem(); };
  $("#again").onclick = () => { seed = Math.floor(Math.random() * 1e6); renderMem(); };
  $("#reveal").onclick = () => $$(".blank").forEach(b => b.classList.add("show"));
  $("#msay").onclick = () => speak(it.en);
  $$(".blank").forEach(b => b.onclick = () => b.classList.toggle("show"));
}

/* ---------- 3. PRONUNCIAR ---------- */
function renderPron() {
  const all = [...CARDS.nums.map(c => ({ ...c, num: true })), ...CARDS.pron];
  $("#tab-pronunciar").innerHTML = `
    <div class="row">
      <input type="search" id="q" class="grow" placeholder="Buscar palabra…" autocomplete="off">
      <button class="btn ${state.pronHide ? "on" : ""}" id="ph">Autotest</button>
    </div>
    <div class="meta" style="margin:6px 0">Dilo en voz alta y toca para comprobar. «Autotest» difumina la pronunciación.</div>
    <div class="card" id="plist"></div>`;
  const list = $("#plist");
  function draw(filter) {
    const f = filter.trim().toLowerCase();
    const rows = all.filter(c => !f || c.en.toLowerCase().includes(f) || c.es.toLowerCase().includes(f));
    list.innerHTML = rows.map((c, i) => `
      <div class="item">
        <div><b>${esc(c.en)}</b>${c.num ? ' <span class="badge">cifra</span>' : ""}
          <div class="${state.pronHide ? "pron" : ""}" data-i="${i}">${c.num ? c.es.replace(/\n/g, "<br>") : esc(c.es)}</div></div>
        <button class="say" data-s="${i}" aria-label="Escuchar">🔊</button>
      </div>`).join("") || '<div class="meta">Sin resultados.</div>';
    $$(".pron", list).forEach(p => p.onclick = () => p.classList.toggle("open"));
    $$("[data-s]", list).forEach(b => b.onclick = () => {
      const c = rows[+b.dataset.s];
      speak(c.num ? c.es.split("\n")[0].replace(/<br>.*/, "") : c.en);
    });
  }
  $("#q").oninput = e => draw(e.target.value);
  $("#ph").onclick = () => { state.pronHide = !state.pronHide; store.set("pronHide", state.pronHide); renderPron(); };
  draw("");
}

/* ---------- 4. PREGUNTAS Y FRASES DE RESCATE ---------- */
let qi = 0, qOpen = false;
function renderPreg() {
  const root = $("#tab-preguntas");
  const head = `<div class="seg" style="margin-bottom:10px">
      <button data-m="preguntas" class="${state.qMode === "preguntas" ? "on" : ""}">Preguntas</button>
      <button data-m="rescate" class="${state.qMode === "rescate" ? "on" : ""}">Frases de rescate</button></div>`;
  if (state.qMode === "preguntas") {
    const c = CARDS.preguntas[qi % CARDS.preguntas.length];
    root.innerHTML = head + `
      <div class="meta">Escucha la pregunta, responde en voz alta y luego compara.</div>
      <div class="card"><div class="kw">${esc(c.q)}</div>
        ${qOpen ? `<div class="script" style="margin-top:12px;font-size:20px">${esc(c.a)}</div>` : ""}</div>
      <div class="row">
        <button class="btn big" id="qs">🔊 Pregunta</button>
        <button class="btn big grow ${qOpen ? "" : "primary"}" id="qo">${qOpen ? "Ocultar" : "Ver respuesta"}</button>
        <button class="btn big" id="qa" ${qOpen ? "" : ""}>🔊 Resp.</button>
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn big grow" id="qn">Otra pregunta ▶</button>
        <button class="btn big" id="qr">🎲</button>
      </div>
      <div class="meta" style="margin-top:10px">Pregunta ${qi % CARDS.preguntas.length + 1} de ${CARDS.preguntas.length}.${window.QNOTE ? " " + window.QNOTE : ""}</div>`;
    $("#qs").onclick = () => speak(c.q);
    $("#qa").onclick = () => speak(c.a);
    $("#qo").onclick = () => { qOpen = !qOpen; renderPreg(); };
    $("#qn").onclick = () => { qi++; qOpen = false; stopSpeak(); renderPreg(); };
    $("#qr").onclick = () => { qi = Math.floor(Math.random() * CARDS.preguntas.length); qOpen = false; stopSpeak(); renderPreg(); };
  } else {
    root.innerHTML = head + `<div class="card">${CARDS.rescate.map((c, i) => `
      <div class="item"><div><span class="meta">${esc(c.t)}</span><br><b style="font-size:19px">${esc(c.en)}</b></div>
      <button class="say" data-r="${i}">🔊</button></div>`).join("")}</div>`;
    $$("[data-r]", root).forEach(b => b.onclick = () => speak(CARDS.rescate[+b.dataset.r].en));
  }
  $$("[data-m]", root).forEach(b => b.onclick = () => { state.qMode = b.dataset.m; store.set("qMode", state.qMode); renderPreg(); });
}

/* ---------- 5. RELOJ ---------- */
function renderReloj() {
  const blocks = [];
  SLIDES.forEach((s, i) => { if (!blocks.length || blocks[blocks.length - 1].name !== s.block) blocks.push({ name: s.block, i, from: starts[i], mins: 0 }); blocks[blocks.length - 1].mins += s.min; });
  $("#tab-reloj").innerHTML = `
    <div class="card">
      <div class="timer" id="bigtimer">${mmss(elapsed())}</div>
      <div class="row">
        <button class="btn big primary grow" id="tgo">${timer.running ? "Pausar" : (elapsed() > 0 ? "Continuar" : "Empezar")}</button>
        <button class="btn big" id="trs">Reiniciar</button>
      </div>
      <div class="meta" style="margin-top:8px">Arranca el reloj al empezar la apertura. Arriba verás cuánto vas por delante o por detrás del plan en la diapositiva actual.</div>
    </div>
    <div class="card"><table>
      <tr><th>Bloque</th><th>Diap.</th><th>Debes llegar</th><th>Min</th></tr>
      ${blocks.map(b => `<tr><td>${esc(b.name)}</td><td>${SLIDES[b.i].n}</td><td>${hhmm(b.from)} <span class="meta">(${mmss(b.from * 60000)})</span></td><td>${b.mins}</td></tr>`).join("")}
    </table>
    <div class="meta" style="margin-top:8px">Plan: ${TOTAL} min de charla en una franja de 50. Colchón: ${(50 - TOTAL).toFixed(1)} min para preguntas, bienvenida y proyector.</div></div>
    <div class="card"><b>Franja de 50 min</b><div class="meta">Las notas originales dan unos ${Math.round(TOTAL)} min de charla leída. El resto de la franja queda para preguntas de la delegación y para ir más despacio en las diapositivas con imagen.</div></div>`;
  $("#tgo").onclick = () => {
    if (timer.running) { timer.acc += Date.now() - timer.start; timer.running = false; }
    else { timer.start = Date.now(); timer.running = true; }
    saveTimer(); renderReloj(); tickClock();
  };
  $("#trs").onclick = () => { timer.running = false; timer.acc = 0; saveTimer(); renderReloj(); tickClock(); };
}

/* ---------- arranque y modo sin conexión ---------- */
showTab(state.tab);
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
