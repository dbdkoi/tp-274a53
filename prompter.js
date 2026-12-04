"use strict";
/* Teleprompter: desplazamiento suave sin saltos, seguimiento por voz tolerante a improvisación,
   entrenador de ritmo, espejo, línea de lectura, foco, cuenta atrás, mando/teclado y edición. */
(function () {
const SL = window.SLIDES;
const q = (s, r = document) => r.querySelector(s);
const qa = (s, r = document) => [...r.querySelectorAll(s)];
const ls = {
  get(k, d) { try { const v = localStorage.getItem("pres." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { if (v === null) localStorage.removeItem("pres." + k); else localStorage.setItem("pres." + k, JSON.stringify(v)); } catch (e) {} }
};
const DEF = { scope: "slide", mode: "auto", wpm: 125, pauseF: 1, fs: 38, lh: 1.55, width: 94, line: 33, font: "atk",
  theme: "dark", mirrorH: false, mirrorV: false, focus: true, hl: true, hlMode: "frase", stress: true, intone: true, bionic: false, pron: false, cues: true, sysFS: true, countdown: 3, lang: "en-GB" };
const S = Object.assign({}, DEF, ls.get("pt", {}));
const save = () => ls.set("pt", S);
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mmss = ms => { const s = Math.max(0, Math.round(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
const now = () => performance.now();
const cur = () => (typeof state !== "undefined" ? state.idx : 0);
const setIdx = i => { if (typeof state !== "undefined") state.idx = i; ls.set("idx", i); };

/* ---------- guion: texto (editable) y tokens ---------- */
window.getText = i => { const o = ls.get("edit." + SL[i].n, null); return typeof o === "string" && o.trim() ? o : SL[i].en; };
function tokens(text, s) {
  const out = []; let bold = false, nl = false;
  text.split(/(\*\*|\/{1,3}|\n|[ \t]+)/).forEach(t => {
    if (!t) return;
    if (t === "**") { bold = !bold; return; }
    if (t === "\n") { nl = true; return; }
    if (/^[ \t]+$/.test(t)) return;
    if (/^\/{1,3}$/.test(t)) { out.push({ p: t.length, s }); return; }
    out.push({ w: t, s, b: bold, nl }); nl = false;
  });
  return out;
}
/* Entonación natural: duración real de cada marca (antes 1/2/3 s, que hacía sonar a traductor). */
const PZMS = [0, 350, 800, 1600];
const pzMs = p => PZMS[p] || 0;
const FUNC = new Set(("a an the of to and or but in on at by for with from as is are was were be been being it its this that these those we our us they their them " +
  "you your he she his her i my me can could will would may might must should do does did not no so if than then there here also very more most much " +
  "many all any some each every both just only into over under about after before between through during without within up out down off which who whom " +
  "what when where how why too still even such own same other another has have had like").split(" "));
const bare = w => String(w).toLowerCase().replace(/[^a-z0-9'’\-]/g, "").replace(/’/g, "'");
const isContent = w => { const b = bare(w); return !!b && (/\d/.test(b) || (!FUNC.has(b) && b.replace(/'s$/, "").length >= 3)); };
/* tono al final de un trozo: ↘ baja (fin de frase), ↗ sube (pregunta), → se mantiene (sigue la frase) */
const tone = (prev, p) => /\?["”)]*$/.test(prev || "") ? "rise" : (/[.!]["”)]*$/.test(prev || "") || p >= 3) ? "fall" : "cont";
const GLYPH = { fall: "↘", rise: "↗", cont: "→" };
/* Marca trozos (entre pausas) y la palabra que lleva el acento: la última palabra con contenido del trozo. */
function annotate(it) {
  let c = 0, open = [], prevW = "";
  const close = () => {
    if (!open.length) return;
    const k = [...open].reverse().find(i => isContent(it[i].w));
    it[k === undefined ? open[open.length - 1] : k].st = true;
    open = []; c++;
  };
  it.forEach((x, i) => {
    if (x.w) { x.c = c; open.push(i); prevW = x.w; }
    else if (x.p) { x.m = c; x.tn = tone(prevW, x.p); close(); }
    else if (x.h !== undefined) { close(); prevW = ""; }
  });
  close();
  /* qué trozo está «en juego» en cada posición: en una pausa, el siguiente, para que lo veas mientras respiras */
  let nextC = c; for (let i = it.length - 1; i >= 0; i--) { if (it[i].w) nextC = it[i].c; it[i].cc = it[i].w ? it[i].c : nextC; }
  return it;
}
window.PT_speech = { isContent, tone, GLYPH, pzMs };
/* Peso de cada palabra: longitud + un respiro tras coma o punto. Normalizado para que la media = 1,
   así la velocidad en palabras/minuto es la real (antes iba más lenta de lo indicado). */
const letters = w => (w.match(/[A-Za-z0-9À-ÿ]/g) || []).length || 1;
function wt(w) { let x = Math.min(1.9, Math.max(0.55, letters(w) / 4.6)); if (/[,;:]$/.test(w)) x += 0.15; if (/[.!?]$/.test(w)) x += 0.25; return x; }
const MEAN = (() => { let a = 0, n = 0; SL.forEach((s, i) => tokens(s.en, i).forEach(t => { if (t.w) { a += wt(t.w); n++; } })); return a / n; })();
const GAP = 1500; // respiro al cambiar de diapositiva (modo charla completa)
function estAt(list, wpm, pf) {
  let ms = 0;
  list.forEach((i, k) => { if (k) ms += GAP * pf; tokens(getText(i), i).forEach(t => { ms += t.w ? 60000 / wpm * wt(t.w) / MEAN : t.p ? pzMs(t.p) * pf : 0; }); });
  return ms;
}
const estimate = list => estAt(list, S.wpm, S.pauseF);
const wordsOf = i => tokens(getText(i), i).filter(t => t.w).length;
const scopeList = () => S.scope === "all" ? SL.map((_, i) => i) : [cur()];

/* ---------- seguimiento de voz flexible (no literal) ---------- */
const norm = w => String(w).toLowerCase().replace(/[^a-z0-9]/g, "");
const STOP = new Set("a an the and or but so of to in on at by for from with as is are was were be been it its this that these those there here we our us you your i my me he his they them their not no do does did have has had will would can could should very also just then than which who what when where how about into only all one".split(" "));
const stem = w => w.length > 5 ? w.replace(/(ing|ed|es|s|ly)$/, "") : w.replace(/s$/, "");
function lev1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
const like = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a) || (a.length >= 5 && lev1(a, b))));
function bestSpot(win, script, pos) {
  let best = null, bestScore = 0;
  const end = Math.min(script.length, pos + 300);
  for (let j = Math.max(0, pos - 12); j < end; j++) {
    if (!script[j] || STOP.has(script[j])) continue;
    const seg = []; for (let k = j; k >= 0 && seg.length < 12; k--) if (script[k] && !STOP.has(script[k])) seg.push(script[k]);
    let score = 0;
    win.forEach((w, i) => { if (seg.some(s => like(s, w))) score += 0.5 + 0.5 * (i + 1) / win.length; });
    if (!like(script[j], win[win.length - 1])) score *= 0.6;
    const dist = j - pos;
    if (dist < 0) score -= 0.8; else score -= Math.min(dist, 120) / 120;
    const need = dist >= 0 && dist <= 8 ? 1 : 2;
    if (score >= need && score > bestScore) { bestScore = score; best = j + 1; }
  }
  return best;
}
window.PT_core = { tokens, wt, MEAN, bestSpot, stem, norm, STOP };

/* ---------- estado del escenario ---------- */
const P = { open: false, items: [], spans: [], d: [], cum: [0], wc: [0], script: [], lineOf: [], lineFirst: [], cy: [],
  pos: 0, frac: 0, startPos: 0, startSlide: 0, run: false, last: 0, raf: 0, sy: 0, lineOff: 0, lhpx: 40, userUntil: 0,
  drag: null, cd: 0, cdT: 0, noCd: false, clock0: 0, activeMs: 0, rec: null, off: false, lastHit: 0, heard: 0,
  hist: [], hlPos: 0, curEl: null, pushed: false, wake: null, infoT: 0, msgT: 0, stat: {}, lastW: 0, recId: null, newReport: false };
let st, view, text, frame;

function build() {
  const list = scopeList(), idx = cur(), it = [];
  list.forEach(i => { it.push({ h: i, s: i }); tokens(getText(i), i).forEach(t => it.push(t)); });
  P.items = annotate(it);
  P.wc = []; let c = 0; it.forEach((x, i) => { P.wc[i] = c; if (x.w) c++; }); P.wc[it.length] = c;
  P.script = it.map(x => x.w ? stem(norm(x.w)) : null);
  const h = it.findIndex(x => x.h === idx);
  P.startPos = P.pos = Math.max(0, h) + 1; P.frac = 0; P.startSlide = idx; P.lastW = P.wc[P.pos];
  timing();
}
function timing() {
  P.d = P.items.map((x, i) => x.w ? 60000 / S.wpm * wt(x.w) / MEAN : x.p ? pzMs(x.p) * S.pauseF : (i ? GAP * S.pauseF : 0));
  P.cum = [0]; P.d.forEach((d, i) => { P.cum[i + 1] = P.cum[i] + d; });
}
function renderText() {
  text.innerHTML = ""; P.spans = []; P.hlPos = 0; P.curEl = null;
  const f = document.createDocumentFragment();
  let prevW = "";
  P.items.forEach((x, i) => {
    let el;
    if (x.h !== undefined) {
      el = document.createElement("div"); el.className = "pts-h";
      el.innerHTML = `<span>${SL[x.h].n}/${SL.length} · ${esc(SL[x.h].title)}</span>${S.cues ? `<small>${esc(SL[x.h].kw)}</small>` : ""}`;
    } else {
      if (x.nl) f.appendChild(document.createElement("br"));
      el = document.createElement("span");
      if (x.p) { el.className = `pz p${x.p} t-${x.tn}`; el.textContent = S.intone ? GLYPH[x.tn] + (x.p >= 3 ? " ‖" : "") : "·"; el.title = x.tn === "fall" ? "Baja la voz: fin de frase" : x.tn === "rise" ? "Sube: pregunta" : "Mantén la voz: la frase sigue"; }
      else {
        el.className = "w" + (x.b ? " em" : "") + (x.st && S.stress ? " st" : "");
        let inner = esc(x.w);
        if (S.bionic) { const k = Math.ceil(x.w.length * 0.5); inner = `<b>${esc(x.w.slice(0, k))}</b>${esc(x.w.slice(k))}`; }
        if (S.pron && window.figura) { const fg = window.figura(x.w, prevW); el.className += " rb"; el.innerHTML = `<span class="en">${inner}</span><span class="fg">${fg ? esc(fg) : "&nbsp;"}</span>`; }
        else el.innerHTML = inner;
        prevW = x.w;
      }
    }
    el.dataset.i = i; if (x.c !== undefined) el.dataset.c = x.c; else if (x.m !== undefined) el.dataset.c = x.m;
    f.appendChild(el); if (x.h === undefined) f.appendChild(document.createTextNode(" "));
    P.spans.push(el);
  });
  text.appendChild(f);
  P.chunks = {}; P.spans.forEach(el => { const c = el.dataset.c; if (c !== undefined) (P.chunks[c] = P.chunks[c] || []).push(el); });
  P.curC = null;
  text.classList.toggle("nohl", !S.hl); text.classList.toggle("phr", S.hlMode === "frase");
}
function classes() {
  st.className = `pts th-${S.theme} f-${S.font}${S.focus ? " focus" : ""}${P.run ? " playing" : ""}`;
  frame.style.transform = `scale(${S.mirrorH ? -1 : 1},${S.mirrorV ? -1 : 1})`;
  text.classList.toggle("nohl", !S.hl); text.classList.toggle("phr", S.hlMode === "frase");
}
function layout() {
  const H = view.clientHeight || 1;
  P.lineOff = Math.round(H * S.line / 100); P.lhpx = S.fs * S.lh;
  Object.assign(text.style, { paddingTop: P.lineOff + "px", paddingBottom: (H - P.lineOff) + "px", fontSize: S.fs + "px", lineHeight: S.lh, maxWidth: S.width + "%" });
  P.cy = []; P.lineFirst = []; P.lineOf = new Array(P.items.length); let L = -1;
  P.spans.forEach((el, i) => {
    const c = el.offsetTop + el.offsetHeight / 2;
    if (L < 0 || c - P.cy[L] > P.lhpx * 0.5) { L++; P.cy[L] = c; P.lineFirst[L] = i; }
    P.lineOf[i] = L;
  });
  P.lineFirst.push(P.items.length); P.cy.push((P.cy[L] || 0) + P.lhpx);
  const mk = q(".pts-mark", st); mk.style.top = P.lineOff + "px"; mk.style.height = P.lhpx * 1.05 + "px";
  q(".pts-fade.t", st).style.height = Math.max(0, P.lineOff - P.lhpx * 0.9) + "px";
  const bt = P.lineOff + P.lhpx * (S.hlMode === "frase" ? 3.6 : 1.7); const fb = q(".pts-fade.b", st); fb.style.top = bt + "px"; fb.style.height = Math.max(0, H - bt) + "px";
  P.sy = target(); applyY();
}
const lastLine = () => Math.max(0, P.cy.length - 2);
const clampY = y => Math.min(Math.max(y, 0), Math.max(0, P.cy[lastLine()] - P.lineOff));
function posY(pos, frac) {
  const n = P.items.length; if (!n || !P.cy.length) return 0;
  if (pos >= n) return P.cy[lastLine()];
  const L = P.lineOf[pos], a = P.lineFirst[L], b = P.lineFirst[L + 1];
  const tot = P.cum[b] - P.cum[a], done = P.cum[pos] - P.cum[a] + frac * P.d[pos];
  // la línea que lees pasa por la línea de lectura a mitad de su duración: la palabra resaltada queda siempre dentro de la franja
  return P.cy[L] + ((tot > 0 ? done / tot : 0) - 0.5) * (P.cy[L + 1] - P.cy[L]);
}
function target() {
  const n = P.items.length;
  const y = S.mode === "auto" ? posY(P.pos, P.frac) : P.cy[P.lineOf[Math.min(P.pos, n - 1)]] || 0;
  return clampY(y - P.lineOff);
}
let lastApplied = -1;
function applyY() { if (Math.abs(P.sy - lastApplied) < 0.02) return; lastApplied = P.sy; text.style.transform = `translate3d(0,${-P.sy}px,0)`; }

/* ---------- resaltado ---------- */
function setCur() {
  const n = P.items.length, p = Math.min(P.pos, n), o = Math.min(P.hlPos, n);
  if (p > o) for (let i = o; i < p; i++) P.spans[i].classList.add("done");
  else for (let i = p; i < o; i++) P.spans[i].classList.remove("done");
  if (P.curEl) P.curEl.classList.remove("cur", "wait");
  P.curEl = P.spans[p] || null;
  if (P.curEl) { P.curEl.classList.add("cur"); if (P.off && P.run) P.curEl.classList.add("wait"); }
  P.hlPos = p;
  const it = P.items[p], c = it ? it.cc : null;
  if (c !== P.curC) {
    if (P.curC !== null && P.chunks[P.curC]) P.chunks[P.curC].forEach(el => el.classList.remove("ph"));
    if (c !== null && c !== undefined && P.chunks[c]) P.chunks[c].forEach(el => el.classList.add("ph"));
    P.curC = c;
  }
}

/* ---------- motor ---------- */
function advance(dt) {
  const n = P.items.length; let b = dt;
  while (b > 0 && P.pos < n) {
    const d = P.d[P.pos], rem = d * (1 - P.frac);
    if (b >= rem) { b -= rem; P.pos++; P.frac = 0; } else { P.frac += b / d; b = 0; }
  }
}
function tick(ts) {
  if (!P.open) return;
  P.raf = requestAnimationFrame(tick);
  const dt = P.last ? Math.min(100, ts - P.last) : 16; P.last = ts;
  const n = P.items.length, before = P.pos;
  if (P.run && !P.cd) { P.activeMs += dt; if (S.mode === "auto") advance(dt); }
  if (P.run && !P.cd) {
    stat(sAt(P.pos)).ms += dt;
    const w = P.wc[Math.min(P.pos, n)], dw = w - P.lastW;
    if (dw > 0 && dw <= 14) stat(sAt(Math.max(0, P.pos - 1))).w += dw;
    P.lastW = w;
  } else P.lastW = P.wc[Math.min(P.pos, n)];
  if (P.pos !== before) { setCur(); if (P.pos >= n) finish(); }
  if (now() > P.userUntil && !(P.drag && P.drag.moved)) {
    const t = target(), k = 1 - Math.exp(-dt / (S.mode === "auto" && P.run ? 45 : 130));
    P.sy += (t - P.sy) * k; if (Math.abs(t - P.sy) < 0.05) P.sy = t; applyY();
  }
  if (ts - P.infoT > 250) { P.infoT = ts; info(); }
}
function sAt(p) { const n = P.items.length, it = P.items[Math.min(p, n - 1)]; return it ? it.s : cur(); }
function stat(s) { return P.stat[s] || (P.stat[s] = { ms: 0, w: 0 }); }
function session() {
  const sl = Object.keys(P.stat).map(Number).sort((a, b) => a - b)
    .map(s => ({ s, n: SL[s].n, ms: Math.round(P.stat[s].ms), w: P.stat[s].w, W: wordsOf(s), ref: Math.round(estAt([s], 120, 1)) }))
    .filter(x => x.ms > 2500);
  const ms = sl.reduce((a, x) => a + x.ms, 0);
  if (ms < 15000) return null;
  return { at: Date.now(), mode: S.mode, scope: S.scope, wpm: S.wpm, ms, w: sl.reduce((a, x) => a + x.w, 0), sl, rec: P.recId };
}
function recBtn() {
  const rb = q("#ptsRec"); if (!rb) return;
  const a = !!(window.ENS && ENS.rec.active);
  rb.classList.toggle("recon", a); rb.textContent = a ? "⏺ " + mmss(ENS.rec.elapsed()) : "⏺";
}
async function recToggle() {
  const R = window.ENS && ENS.rec; if (!R) return;
  if (R.active) { await R.stop(); msg("Grabación guardada. La escuchas al salir, en el informe.", null, 3000); recBtn(); return; }
  try {
    P.recId = await R.start(String(SL[sAt(P.pos)].n));
    msg(S.mode === "voz" ? "⏺ Grabando. Si el seguimiento por voz se corta, cambia a Auto mientras grabas." : "⏺ Grabando tu voz.", null, 3000);
  } catch (e) {
    msg(e && e.name === "NotAllowedError" ? "Sin permiso de micrófono para grabar." : "Este navegador no puede grabar audio.", null, 4000);
  }
  recBtn();
}
function pace() {
  const h = P.hist; if (h.length < 2) return 0;
  const a = h[0], b = h[h.length - 1]; if (b[0] - a[0] < 6000) return 0;
  return Math.round((b[1] - a[1]) / (b[0] - a[0]) * 60000);
}
function info() {
  const n = P.items.length, it = P.items[Math.min(P.pos, n - 1)] || {}, s = it.s ?? cur();
  const el = P.clock0 ? now() - P.clock0 : 0;
  let rem;
  if (S.mode === "auto") rem = P.cum[n] - P.cum[Math.min(P.pos, n)] - (P.pos < n ? P.frac * P.d[P.pos] : 0);
  else { const pw = pace() || S.wpm; rem = (P.wc[n] - P.wc[Math.min(P.pos, n)]) / pw * 60000; }
  q("#ptsInfo").innerHTML = `<b>${SL[s].n}/${SL.length}</b> ${esc(SL[s].title)}<br><span class="tm">⏱ ${mmss(el)} · quedan ${mmss(rem)}</span>`;
  q("#ptsBar").style.width = (P.wc[n] ? 100 * P.wc[Math.min(P.pos, n)] / P.wc[n] : 0) + "%";
  const pb = q("#ptsPace");
  if (S.mode === "auto") { pb.className = "pace"; pb.textContent = S.wpm + " ppm"; }
  else {
    const p = pace(), live = now() - P.heard < 1200;
    if (!P.run) { pb.className = "pace"; pb.textContent = "🎙 en pausa"; }
    else if (!p) { pb.className = "pace" + (live ? " live" : ""); pb.textContent = "🎙 escuchando"; }
    else {
      const c = p > 150 ? "vfast" : p > 130 ? "fast" : p < 95 ? "slow" : "ok";
      pb.className = "pace " + c + (live ? " live" : "");
      pb.textContent = `🎙 ${p} ppm${c === "vfast" ? " ¡FRENA!" : c === "fast" ? " · despacio" : ""}`;
    }
  }
  q("#ptsVal").textContent = S.wpm; recBtn();
  q("#ptsPlay").textContent = P.run ? "⏸" : (P.pos >= n ? "↺" : "▶");
}
function msg(t, btn, ms) {
  const m = q("#ptsMsg"); clearTimeout(P.msgT);
  if (!t) { m.hidden = true; return; }
  m.innerHTML = esc(t) + (btn ? ` <button class="mbtn" id="ptsMsgB">${esc(btn[0])}</button>` : "");
  m.hidden = false;
  if (btn) q("#ptsMsgB").onclick = e => { e.stopPropagation(); m.hidden = true; btn[1](); };
  if (ms) P.msgT = setTimeout(() => { m.hidden = true; }, ms);
}

/* ---------- reproducción ---------- */
function play() {
  const n = P.items.length;
  if (P.pos >= n) { P.pos = P.startPos; P.frac = 0; setCur(); }
  if (!P.clock0) P.clock0 = now();
  P.run = true; classes(); msg(""); wake(true);
  const atStart = P.pos === P.startPos && P.frac === 0;
  if (S.countdown && atStart && !P.noCd) countdown(S.countdown); else go();
  P.noCd = false; info();
}
function go() { if (S.mode === "voz") startVoice(); }
function countdown(k) {
  P.cd = k; const c = q("#ptsCd"); c.hidden = false; c.textContent = k;
  clearInterval(P.cdT);
  P.cdT = setInterval(() => { P.cd--; if (P.cd <= 0) { clearInterval(P.cdT); c.hidden = true; P.cd = 0; go(); } else c.textContent = P.cd; }, 1000);
}
function pause() {
  P.run = false; clearInterval(P.cdT); P.cd = 0; q("#ptsCd").hidden = true; stopVoice(); P.off = false; setCur(); classes(); info();
}
const toggle = () => (P.run ? pause() : play());
function finish() {
  P.pos = P.items.length; pause();
  const idx = cur();
  if (S.scope === "slide" && idx < SL.length - 1) msg("Fin de la diapositiva.", ["Siguiente ⏭", () => slide(1, true)]);
  else msg(`Fin. Tiempo: ${mmss(P.clock0 ? now() - P.clock0 : 0)}`, ["📊 Ver informe", () => close()]);
}
function restart() { pause(); P.pos = P.startPos; P.frac = 0; P.clock0 = 0; P.activeMs = 0; P.hist = []; P.stat = {}; P.lastW = P.wc[P.pos]; setCur(); P.userUntil = 0; msg(""); }

/* ---------- navegación ---------- */
const isBrk = x => !x.w;
function phrase(d) {
  const n = P.items.length; if (!n) return;
  const p = Math.min(P.pos, n - 1);
  if (d < 0) {
    let s = p; while (s > 0 && !isBrk(P.items[s - 1])) s--;
    if (P.pos - s < 2) { let k = s - 1; while (k > 0 && isBrk(P.items[k])) k--; s = Math.max(0, k); while (s > 0 && !isBrk(P.items[s - 1])) s--; }
    while (s < n && isBrk(P.items[s])) s++;
    P.pos = s;
  } else {
    let k = P.pos; while (k < n && !isBrk(P.items[k])) k++; while (k < n && isBrk(P.items[k])) k++; P.pos = Math.min(k, n);
  }
  P.frac = 0; P.userUntil = 0; P.lastHit = now(); setCur(); msg("");
  if (P.pos >= n) finish();
}
function slide(d, autoplay) {
  const n = P.items.length, s = (P.items[Math.min(P.pos, n - 1)] || {}).s ?? cur();
  const t = Math.min(SL.length - 1, Math.max(0, s + d)); msg("");
  if (S.scope === "all") {
    const h = P.items.findIndex(x => x.h === t); P.pos = h + 1; P.frac = 0; P.userUntil = 0; P.lastHit = now(); setCur(); setIdx(t);
  } else if (t !== s || autoplay) { setIdx(t); rebuild(autoplay); }
}
function rebuild(forcePlay) {
  const was = P.run || forcePlay; if (P.run) pause();
  build(); renderText(); layout(); setCur();
  if (was) { P.noCd = true; play(); }
}
function syncFromY() {
  const y = P.sy + P.lineOff; let lo = 0, hi = lastLine();
  while (lo < hi) { const m = (lo + hi) >> 1; if (P.cy[m] < y) lo = m + 1; else hi = m; }
  if (lo > 0 && Math.abs(P.cy[lo - 1] - y) < Math.abs(P.cy[lo] - y)) lo--;
  let p = P.lineFirst[lo]; while (p < P.items.length && isBrk(P.items[p])) p++;
  P.pos = p; P.frac = 0; P.lastHit = now(); setCur(); P.userUntil = 0;
}
function speed(d) { S.wpm = Math.min(240, Math.max(60, S.wpm + d)); save(); timing(); info(); }
function font(d) { S.fs = Math.min(110, Math.max(18, S.fs + d)); save(); layout(); }
function setOpt(k, v) { S[k] = v; save(); apply(k); }

/* ---------- voz ---------- */
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { msg("Este navegador no tiene reconocimiento de voz. Usa el modo Auto."); pause(); return; }
  const rec = new SR(); P.rec = rec;
  rec.lang = S.lang; rec.continuous = true; rec.interimResults = true;
  let finals = []; P.lastHit = now(); P.hist = [[now(), P.wc[Math.min(P.pos, P.items.length)]]];
  rec.onresult = e => {
    P.heard = now();
    let interim = [];
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const ws = e.results[i][0].transcript.split(/\s+/).map(w => stem(norm(w))).filter(w => w && !STOP.has(w));
      if (e.results[i].isFinal) finals = finals.concat(ws).slice(-30); else interim = interim.concat(ws);
    }
    const win = finals.concat(interim).slice(-8); if (!win.length) return;
    const n = P.items.length, b = bestSpot(win, P.script, P.pos);
    if (b) { P.pos = b; P.lastHit = now(); P.off = false; } else if (now() - P.lastHit > 4000) P.off = true;
    while (P.pos < n && !P.items[P.pos].w) P.pos++;
    P.hist.push([now(), P.wc[Math.min(P.pos, n)]]); while (P.hist.length > 2 && now() - P.hist[0][0] > 20000) P.hist.shift();
    setCur();
    if (P.pos >= n) { finish(); return; }
    msg(P.off ? "Fuera de guion: te espero aquí. Retoma con palabras de la frase marcada." : "", null);
  };
  rec.onerror = e => {
    if (/not-allowed|service-not-allowed|audio-capture/.test(e.error)) {
      msg(window.ENS && ENS.rec.active ? "El micrófono lo está usando la grabación. Para grabarte, usa el modo Auto." : "Sin acceso al micrófono. Revisa el permiso o usa Auto."); pause();
    }
  };
  rec.onend = () => { if (P.run && P.rec === rec) { try { rec.start(); } catch (e) {} } };
  try { rec.start(); msg("Escuchando… lee en voz alta.", null, 2500); } catch (e) { msg("No se pudo iniciar el micrófono."); pause(); }
}
function stopVoice() { if (P.rec) { const r = P.rec; P.rec = null; r.onend = null; try { r.abort(); } catch (e) {} } }

/* ---------- sistema: pantalla completa, pantalla encendida, atrás ---------- */
function sysFS(on) {
  const el = document.documentElement;
  try {
    if (on) {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        const r = el.requestFullscreen || el.webkitRequestFullscreen;
        if (r) { const p = r.call(el); if (p && p.catch) p.catch(() => {}); }
      }
    } else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
  } catch (e) {}
}
async function wake(on) {
  try {
    if (on && !P.wake && "wakeLock" in navigator && document.visibilityState === "visible") {
      P.wake = await navigator.wakeLock.request("screen"); P.wake.addEventListener("release", () => { P.wake = null; });
    } else if (!on && P.wake) { await P.wake.release(); P.wake = null; }
  } catch (e) {}
}

/* ---------- abrir / cerrar ---------- */
function open() {
  if (!st) init();
  P.open = true; st.hidden = false; document.body.classList.add("lock");
  if (S.sysFS) sysFS(true);
  try { if (location.hash !== "#teleprompter") { location.hash = "teleprompter"; P.pushed = true; } } catch (e) {}
  P.clock0 = 0; P.activeMs = 0; P.hist = []; P.off = false; P.run = false; P.stat = {}; P.recId = null;
  build(); classes(); renderText(); layout(); setCur(); info(); wake(true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (P.open) layout(); });
  msg(S.mode === "voz" ? "Pulsa ▶ y empieza a leer: el texto te sigue." : "Pulsa ▶ o toca el texto para empezar.", null, 3500);
  P.last = 0; cancelAnimationFrame(P.raf); P.raf = requestAnimationFrame(tick);
}
function close(fromHash) {
  if (!P.open) return;
  pause(); P.open = false; cancelAnimationFrame(P.raf);
  st.hidden = true; q("#ptsSheet").hidden = true; document.body.classList.remove("lock");
  sysFS(false); wake(false);
  const n = P.items.length, it = P.items[Math.min(P.pos, n - 1)];
  if (it) setIdx(it.s);
  const sess = session();
  if (sess && window.ENS) { ENS.addSession(sess); P.newReport = true; }
  if (window.ENS && ENS.rec.active) ENS.rec.stop().then(() => { if (!P.open) render(); });
  P.recId = null;
  if (P.clock0) ls.set("ptlast", { at: Date.now(), scope: S.scope, mode: S.mode, from: SL[P.startSlide].n, to: it ? SL[it.s].n : 0,
    ms: now() - P.clock0, words: P.wc[Math.min(P.pos, n)] - P.wc[P.startPos], active: P.activeMs });
  try {
    if (!fromHash && P.pushed && location.hash === "#teleprompter") history.back();
    else if (!fromHash && location.hash === "#teleprompter") location.hash = "";
  } catch (e) {}
  P.pushed = false;
  render();
}
window.addEventListener("hashchange", () => { if (P.open && location.hash !== "#teleprompter") close(true); });
window.addEventListener("resize", () => { if (!P.open) return; clearTimeout(P.rz); P.rz = setTimeout(layout, 120); });
document.addEventListener("fullscreenchange", () => { if (P.open) setTimeout(layout, 120); });
document.addEventListener("visibilitychange", () => { if (P.open && document.visibilityState === "visible") wake(true); });
document.addEventListener("keydown", e => {
  if (!P.open || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key; let h = true;
  if (k === " " || k === "Enter" || k === "k" || k === "." || k === "b" || k === "MediaPlayPause") toggle();
  else if (k === "ArrowUp" || k === "PageUp" || k === "ArrowLeft") phrase(-1);
  else if (k === "ArrowDown" || k === "PageDown" || k === "ArrowRight") phrase(1);
  else if (k === "Home") slide(-1); else if (k === "End") slide(1);
  else if (k === "+" || k === "=") speed(5); else if (k === "-") speed(-5);
  else if (k === "]") font(2); else if (k === "[") font(-2);
  else if (k === "m") setOpt("mirrorH", !S.mirrorH);
  else if (k === "f") sysFS(!document.fullscreenElement);
  else if (k === "Escape") { if (!q("#ptsSheet").hidden) q("#ptsSheet").hidden = true; else if (!document.fullscreenElement) close(); else h = false; }
  else h = false;
  if (h) { e.preventDefault(); e.stopPropagation(); }
}, true);

/* ---------- ajustes (pestaña y panel dentro del teleprompter) ---------- */
const FMT = { wpm: v => v + " ppm", fs: v => v + " px", lh: v => (+v).toFixed(2), width: v => v + " %", line: v => v + " %" };
function form() {
  const rng = (k, l, a, b, s) => `<label class="meta">${l}: <b data-v="${k}">${FMT[k](S[k])}</b></label><input type="range" data-k="${k}" min="${a}" max="${b}" step="${s}" value="${S[k]}">`;
  const seg = (k, o) => `<div class="seg">${o.map(([v, l]) => `<button data-k="${k}" data-val='${JSON.stringify(v)}' class="${S[k] === v ? "on" : ""}">${l}</button>`).join("")}</div>`;
  const tog = (k, l) => `<button class="chip-t ${S[k] ? "on" : ""}" data-k="${k}" data-tog="1">${l}</button>`;
  return `<h3>Velocidad</h3>${rng("wpm", "Velocidad", 60, 240, 5)}
  <div class="meta">Pausas marcadas</div>${seg("pauseF", [[0, "Sin"], [0.5, "½"], [1, "Normal"], [1.5, "×1,5"]])}
  <div class="row" style="margin-top:8px"><span class="meta">Que dure</span><input id="ptMin" type="number" min="0.5" max="90" step="0.5" inputmode="decimal" style="width:84px;font-size:16px;padding:8px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink)"><span class="meta">min</span><button class="btn" id="ptFit">Ajustar velocidad</button></div>
  <h3>Lectura</h3>${rng("fs", "Tamaño de letra", 18, 110, 2)}${rng("lh", "Interlineado", 1.1, 2.4, 0.05)}${rng("width", "Ancho del texto", 50, 100, 2)}${rng("line", "Altura de la línea de lectura", 12, 60, 1)}
  <div class="meta">Tema</div>${seg("theme", [["dark", "Oscuro"], ["black", "Negro"], ["yellow", "Amarillo"], ["light", "Claro"]])}
  <div class="meta">Letra</div>${seg("font", [["atk", "Muy legible"], ["sys", "Sistema"], ["serif", "Serif"]])}
  <h3>Ayudas</h3><div class="chips">${tog("hl", "Resaltar")}${tog("stress", "Acento subrayado")}${tog("intone", "Flechas de entonación")}${tog("focus", "Foco en la línea")}${tog("pron", "Pronunciación debajo")}${tog("bionic", "Lectura biónica")}${tog("cues", "Palabras clave")}${tog("mirrorH", "Espejo ⇋")}${tog("mirrorV", "Espejo ⇅")}${tog("sysFS", "Pantalla completa del sistema")}</div>
  <div class="meta">Qué se resalta</div>${seg("hlMode", [["frase", "La frase entera"], ["palabra", "Solo la palabra"]])}
  <div class="meta" style="margin-top:6px">→ la voz se mantiene, la frase sigue · ↘ baja la voz, fin de frase · ↗ pregunta · <u>subrayado</u> = palabra con más fuerza</div>
  <div class="meta">Cuenta atrás</div>${seg("countdown", [[0, "No"], [3, "3 s"], [5, "5 s"]])}
  <div class="meta">Idioma del reconocimiento de voz</div>${seg("lang", [["en-GB", "Inglés UK"], ["en-US", "Inglés US"]])}`;
}
function apply(k) {
  if (k === "wpm") { const sv = q("#ptSv"); if (sv) sv.textContent = S.wpm; }
  if (k === "scope" || k === "mode") { if (!P.open) refreshEst(); return; }
  if (!P.open) { refreshEst(); return; }
  if (k === "wpm" || k === "pauseF") { timing(); info(); }
  else if (["fs", "lh", "width", "line"].includes(k)) layout();
  else if (k === "font") { classes(); layout(); if (document.fonts) document.fonts.ready.then(layout); }
  else if (["bionic", "cues", "pron", "stress", "intone", "hlMode"].includes(k)) { renderText(); layout(); setCur(); }
  else classes();
}
function bindForm(root) {
  qa("input[type=range][data-k]", root).forEach(r => r.oninput = () => {
    const k = r.dataset.k; S[k] = +r.value; save(); qa(`[data-v="${k}"]`).forEach(b => { b.textContent = FMT[k](S[k]); }); apply(k);
  });
  qa("button[data-k]", root).forEach(b => b.onclick = () => {
    const k = b.dataset.k;
    if (b.dataset.tog) { S[k] = !S[k]; b.classList.toggle("on", S[k]); }
    else { S[k] = JSON.parse(b.dataset.val); qa(`button[data-k="${k}"]`, b.parentNode).forEach(x => x.classList.toggle("on", x === b)); }
    save(); apply(k);
    if (k === "scope" || k === "mode") render();
  });
  const fit = q("#ptFit", root);
  if (fit) fit.onclick = () => {
    const min = parseFloat(String(q("#ptMin", root).value).replace(",", "."));
    if (!(min > 0)) return;
    let W = 0, Pz = 0;
    scopeList().forEach((i, k) => { if (k) Pz += GAP * S.pauseF; tokens(getText(i), i).forEach(t => { if (t.w) W += wt(t.w) / MEAN; else if (t.p) Pz += pzMs(t.p) * S.pauseF; }); });
    const avail = min * 60000 - Pz;
    if (avail <= 0) { alertBox(root, "No cabe en ese tiempo ni sin hablar: reduce las pausas."); return; }
    S.wpm = Math.round(Math.min(240, Math.max(60, W / avail * 60000))); save();
    qa('[data-v="wpm"]').forEach(x => { x.textContent = FMT.wpm(S.wpm); }); qa('input[data-k="wpm"]').forEach(x => { x.value = S.wpm; });
    apply("wpm"); alertBox(root, `Velocidad ajustada a ${S.wpm} ppm.`);
  };
}
function alertBox(root, t) { const el = q(".fitmsg", root); if (el) { el.textContent = t; } }
function refreshEst() {
  const e = q("#ptEst"); if (!e) return;
  const w = S.mode === "voz" ? 120 : S.wpm;
  const one = estAt([cur()], w, S.pauseF), all = estAt(SL.map((_, i) => i), w, S.pauseF);
  const from = S.scope === "all" ? estAt(SL.map((_, i) => i).slice(cur()), w, S.pauseF) : one;
  e.innerHTML = S.scope === "all" ? `Duración ≈ <b>${mmss(from)}</b>${cur() ? `<br>(charla entera ${mmss(all)})` : ""}` : `Duración ≈ <b>${mmss(one)}</b>`;
}

/* ---------- pestaña Ensayar ---------- */
function render() {
  const root = q("#tab-prompter"); if (!root) return;
  const idx = cur(), s = SL[idx], edited = typeof ls.get("edit." + s.n, null) === "string", voz = S.mode === "voz";
  root.innerHTML = `
    <div class="card launch">
      <div class="sec">1 · Qué ensayas</div>
      <div class="seg">
        <button data-k="scope" data-val='"all"' class="${S.scope === "all" ? "on" : ""}">Charla completa</button>
        <button data-k="scope" data-val='"slide"' class="${S.scope === "slide" ? "on" : ""}">Una diapositiva</button></div>
      <select id="ptSlide" class="sel" style="margin-top:8px">${SL.map((x, i) => `<option value="${i}" ${i === idx ? "selected" : ""}>${S.scope === "all" ? "Empezar en " : ""}${x.n}. ${esc(x.title)}</option>`).join("")}</select>
      <div class="sec" style="margin-top:16px">2 · Cómo</div>
      <div class="seg">
        <button data-k="mode" data-val='"voz"' class="${voz ? "on" : ""}">🎙 Sigue mi voz</button>
        <button data-k="mode" data-val='"auto"' class="${!voz ? "on" : ""}">⏩ Auto</button></div>
      <div class="meta" style="margin-top:6px">${voz ? "El texto avanza cuando hablas y te marca el ritmo. Si improvisas o te preguntan, te espera y se recoloca al retomar." : "El texto avanza solo, a la velocidad que elijas. Ideal para leer con la mente o para grabarte."}</div>
      <div class="row sb" style="margin-top:12px">
        ${voz ? `<div class="meta">Objetivo de ritmo: <b>110–125 ppm</b></div>` : `<div class="spd"><button class="btn" id="ptSm" aria-label="Más despacio">−</button><b id="ptSv">${S.wpm}</b><span class="meta">ppm</span><button class="btn" id="ptSp" aria-label="Más rápido">+</button></div>`}
        <div class="meta" id="ptEst" style="text-align:right"></div></div>
      <button class="chip-t ${S.pron ? "on" : ""}" id="ptPron" style="margin-top:12px">🗣 Pronunciación debajo de cada palabra</button>
      <button class="btn big primary" id="ptOpen" style="width:100%;margin-top:12px">▶ Empezar</button>
      <div class="meta" style="margin-top:8px;text-align:center">Dentro: ⏺ graba tu voz · toca el texto para pausar · ✕ o gesto atrás para salir</div>
    </div>
    <details class="card natural"><summary><b>🎙 Cómo sonar natural, no como un traductor</b></summary>
      <ol class="nat">
        <li><b>Mira la frase entera antes de decirla.</b> Mientras respiras en una pausa, ya se ilumina la frase siguiente: léela con los ojos y dila de un tirón, no palabra a palabra.</li>
        <li><span class="pz t-cont">→</span> <b>En una coma no pares.</b> Respiro corto y la voz se queda arriba, como cuando dices «y…».</li>
        <li><span class="pz t-fall">↘</span> <b>Solo aquí baja la voz</b> y para un momento. Si no ves la flecha, la frase no ha terminado: no bajes el tono antes.</li>
        <li><span class="stw">Subrayado</span>: <b>más fuerza y un poco más largo.</b> Las palabras pequeñas (the, of, to, and, a) van rápidas y flojas.</li>
        <li><b>Ejercicio:</b> Guion → Escuchar → «Repetir esta diapositiva». Escucha una frase, pausa e imítala exagerando la melodía. Después grábate aquí con ⏺ y compara.</li>
      </ol></details>
    <div id="ensRep"></div>
    <details class="card"><summary><b>⚙ Ajustes de lectura</b> <span class="meta">letra, tema, pausas, espejo…</span></summary><div class="meta fitmsg" style="margin-top:8px"></div>${form()}</details>
    <details class="card"><summary><b>✎ Editar el texto de la diapositiva ${s.n}</b>${edited ? ' <span class="badge">editado</span>' : ""}</summary>
      <textarea id="ptEd" rows="9" style="width:100%;margin-top:8px;font:inherit;font-size:16px;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--ink)">${esc(getText(idx))}</textarea>
      <div class="row" style="margin-top:6px"><button class="btn primary" id="ptEdS">Guardar</button><button class="btn" id="ptEdR">Restaurar original</button></div>
      <div class="meta">Pausas: / (1 s), // (2 s), /// (3 s). Remates: **texto**. El cambio se usa también en Guion.</div></details>
    <details class="card"><summary><b>⌨ Mandos dentro del teleprompter</b></summary><table>
      <tr><td>Tocar el texto</td><td>Pausa / sigue. En pausa, tocar una palabra fija el punto; tócala otra vez para seguir.</td></tr>
      <tr><td>Arrastrar</td><td>Mover el texto a mano; sigue desde la línea de lectura.</td></tr>
      <tr><td>⏪ ⏩</td><td>Frase anterior / siguiente</td></tr>
      <tr><td>⏮ ⏭</td><td>Diapositiva anterior / siguiente</td></tr>
      <tr><td>⏺</td><td>Grabar tu voz; la escuchas al salir, en el informe</td></tr>
      <tr><td>Gesto atrás, ✕ o Esc</td><td>Salir</td></tr>
      <tr><td>Mando Bluetooth o pedal</td><td>Re Pág / Av Pág o flechas: frase anterior / siguiente. Intro o espacio: pausa.</td></tr>
      <tr><td>Teclado</td><td>+ / − velocidad · [ ] letra · M espejo · F pantalla completa · Inicio/Fin diapositiva</td></tr></table></details>`;
  bindForm(root);
  q("#ptSlide").onchange = e => { setIdx(+e.target.value); render(); };
  q("#ptOpen").onclick = open;
  q("#ptPron").onclick = () => { S.pron = !S.pron; save(); render(); };
  q("#ptEdS").onclick = () => { ls.set("edit." + s.n, q("#ptEd").value); render(); };
  q("#ptEdR").onclick = () => { ls.set("edit." + s.n, null); render(); };
  const sp = d => { S.wpm = Math.min(240, Math.max(60, S.wpm + d)); save(); q("#ptSv").textContent = S.wpm;
    qa('[data-v="wpm"]', root).forEach(x => { x.textContent = FMT.wpm(S.wpm); }); qa('input[data-k="wpm"]', root).forEach(x => { x.value = S.wpm; }); refreshEst(); };
  if (q("#ptSm")) { q("#ptSm").onclick = () => sp(-5); q("#ptSp").onclick = () => sp(5); }
  refreshEst();
  if (window.ENS) { ENS.onchange = () => { if (!P.open && q("#ensRep")) ENS.report(q("#ensRep")); }; ENS.report(q("#ensRep"), P.newReport); }
  P.newReport = false;
}

/* ---------- construcción del escenario ---------- */
function init() {
  st = document.createElement("div"); st.id = "pts"; st.hidden = true;
  st.innerHTML = `
  <div class="pts-top">
    <div class="pts-info" id="ptsInfo"></div>
    <span class="pace" id="ptsPace"></span>
    <button class="ic rec" id="ptsRec" title="Grabar mi voz">⏺</button>
    <button class="ic" id="ptsFs" title="Pantalla completa del sistema">⛶</button>
    <button class="pts-exit" id="ptsExit">✕ Salir</button>
  </div>
  <div class="pts-prog"><i id="ptsBar"></i></div>
  <div class="pts-frame" id="ptsFrame">
    <div class="pts-view" id="ptsView"><div class="pts-text" id="ptsText"></div></div>
    <div class="pts-fade t"></div><div class="pts-fade b"></div><div class="pts-mark"></div>
  </div>
  <div class="pts-cd" id="ptsCd" hidden></div>
  <div class="pts-msg" id="ptsMsg" hidden></div>
  <div class="pts-ctl">
    <button id="cSp" title="Diapositiva anterior">⏮</button><button id="cPb" title="Frase anterior">⏪</button>
    <button id="ptsPlay" class="main">▶</button>
    <button id="cPf" title="Frase siguiente">⏩</button><button id="cSn" title="Diapositiva siguiente">⏭</button>
    <span class="grp"><button id="cVm">−</button><button class="val" id="cV"><span id="ptsVal"></span><small>ppm</small></button><button id="cVp">+</button></span>
    <span class="grp"><button id="cFm">A−</button><button id="cFp">A+</button></span>
    <button id="cMir" title="Espejo">⇋</button><button id="cGo" title="Ir a diapositiva">☰</button>
    <button id="cSet" title="Ajustes">⚙</button><button id="cRs" title="Volver al principio">⟲</button>
  </div>
  <div class="pts-sheet" id="ptsSheet" hidden></div>`;
  document.body.appendChild(st);
  view = q("#ptsView"); text = q("#ptsText"); frame = q("#ptsFrame");
  const on = (id, f) => { q(id).onclick = e => { e.stopPropagation(); f(); }; };
  on("#ptsExit", () => close()); on("#ptsRec", recToggle); on("#ptsFs", () => sysFS(!(document.fullscreenElement || document.webkitFullscreenElement)));
  on("#ptsPlay", toggle); on("#cPb", () => phrase(-1)); on("#cPf", () => phrase(1));
  on("#cSp", () => slide(-1)); on("#cSn", () => slide(1));
  on("#cVm", () => speed(-5)); on("#cVp", () => speed(5)); on("#cV", () => sheet("set"));
  on("#cFm", () => font(-4)); on("#cFp", () => font(4));
  on("#cMir", () => setOpt("mirrorH", !S.mirrorH)); on("#cGo", () => sheet("go")); on("#cSet", () => sheet("set"));
  on("#cRs", restart);
  // gestos sobre el texto: tocar, arrastrar, rueda
  view.addEventListener("pointerdown", e => { if (e.button > 0) return; P.drag = { y: e.clientY, x: e.clientX, t: now(), sy: P.sy, moved: false }; });
  view.addEventListener("pointermove", e => {
    const d = P.drag; if (!d) return; const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) > 9) { d.moved = true; if (P.run && S.mode === "auto") pause(); }
    if (d.moved) { P.userUntil = Infinity; P.sy = clampY(d.sy - dy * (S.mirrorV ? -1 : 1)); applyY(); }
  });
  const end = e => {
    const d = P.drag; P.drag = null; if (!d) return;
    if (d.moved) { syncFromY(); return; }
    if (e.type === "pointerup" && now() - d.t < 450) tap(e);
  };
  view.addEventListener("pointerup", end); view.addEventListener("pointercancel", end);
  view.addEventListener("wheel", e => {
    e.preventDefault(); if (P.run && S.mode === "auto") pause();
    P.sy = clampY(P.sy + e.deltaY * (S.mirrorV ? -1 : 1)); applyY(); P.userUntil = Infinity;
    clearTimeout(P.wt); P.wt = setTimeout(syncFromY, 220);
  }, { passive: false });
}
function tap(e) {
  q("#ptsSheet").hidden = true;
  const el = document.elementFromPoint(e.clientX, e.clientY), w = el && el.closest && el.closest("[data-i]");
  if (!P.run && w && view.contains(w)) {
    let i = +w.dataset.i; while (i < P.items.length && isBrk(P.items[i])) i++;
    if (i === P.pos) { play(); return; }
    P.pos = i; P.frac = 0; P.userUntil = 0; P.lastHit = now(); setCur(); info();
    msg("Seguirás desde aquí. Toca de nuevo esa palabra o ▶.", null, 2500);
    return;
  }
  toggle();
}
function sheet(kind) {
  const sh = q("#ptsSheet");
  if (!sh.hidden && sh.dataset.kind === kind) { sh.hidden = true; return; }
  if (P.run) pause();
  sh.dataset.kind = kind; sh.hidden = false;
  const head = t => `<div class="row sb" style="margin-bottom:6px"><b>${t}</b><button class="btn" id="shX">Cerrar</button></div>`;
  if (kind === "go") {
    const n = P.items.length, s = (P.items[Math.min(P.pos, n - 1)] || {}).s ?? cur();
    sh.innerHTML = head("Ir a la diapositiva") + SL.map((x, i) => `<button class="golist ${i === s ? "on" : ""}" data-g="${i}"><b>${x.n}</b> ${esc(x.title)}<small>${typeof starts !== "undefined" ? mmss(starts[i] * 60000) : ""}</small></button>`).join("");
    qa("[data-g]", sh).forEach(b => b.onclick = () => { sh.hidden = true; const t = +b.dataset.g; const cs = (P.items[Math.min(P.pos, P.items.length - 1)] || {}).s ?? cur(); slide(t - cs); });
  } else {
    sh.innerHTML = head("Ajustes") + `<div class="meta fitmsg"></div>` + form();
    bindForm(sh);
  }
  q("#shX", sh).onclick = () => { sh.hidden = true; };
}

function stage() {
  Object.assign(S, { theme: "black", fs: Math.max(S.fs, 46), focus: true, hl: true, cues: true, sysFS: true, countdown: 0, scope: "all", mirrorH: false, mirrorV: false });
  save(); setIdx(0); open();
}
window.PT = { render, open, stage, leave() { if (P.open) close(); } };
})();
