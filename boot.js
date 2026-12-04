"use strict";
/* Pantalla de contraseña: descifra el contenido (AES-GCM, PBKDF2) en este dispositivo y arranca la app. */
(function () {
  const V = "12";
  const $ = s => document.querySelector(s);
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const KEY = "tp.k";
  let RAW = null;
  async function decrypt(pass) {
    const E = window.ENC, enc = new TextEncoder();
    let raw;
    if (pass.indexOf("k1:") === 0) raw = b64(pass.slice(3));
    else {
      const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
      raw = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: b64(E.s), iterations: E.it, hash: "SHA-256" }, base, 256));
    }
    const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
    const buf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(E.i) }, key, b64(E.c));
    window.__AK = key; // solo en memoria, para descifrar el audio
    window.__RK = "k1:" + btoa(String.fromCharCode.apply(null, raw)); // lo que se guarda al marcar "Recordar": la clave, no la contraseña
    return JSON.parse(new TextDecoder().decode(buf));
  }
  /* Tu frase de presentación: se guarda solo en este dispositivo y se inserta al abrir. */
  function profile() { try { return JSON.parse(localStorage.getItem("pres.profile")) || {}; } catch (e) { return {}; } }
  function personalize(obj) {
    const p = profile();
    const who = [p.rank, p.name].map(x => (x || "").trim()).filter(Boolean).join(" ") || "[Empleo] [Nombre Apellido]";
    const role = (p.role || "").trim() || "[cargo]";
    return JSON.parse(JSON.stringify(obj), (k, v) => typeof v === "string" ? v.replace(/\{RANK\} \{NAME\}/g, who).replace(/\{ROLE\}/g, role) : v);
  }
  window.__reprofile = () => {
    if (!RAW) return;
    const d = personalize(RAW);
    d.SLIDES.forEach((s, i) => Object.assign(window.SLIDES[i], s));
    Object.keys(d.CARDS).forEach(k => { const a = window.CARDS[k]; if (Array.isArray(a)) a.splice(0, a.length, ...d.CARDS[k]); });
  };
  window.getAudio = async () => {
    const r = await fetch("audio.enc?v=" + V); if (!r.ok) throw new Error("audio " + r.status);
    const ab = await r.arrayBuffer();
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(ab.slice(0, 12)) }, window.__AK, ab.slice(12));
    return new Blob([pt], { type: "audio/mpeg" });
  };
  /* pronunciación figurada de una palabra del guion (null si no está) */
  window.figura = (w, prev) => {
    const m = String(w).replace(/\*/g, "").match(/^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/);
    if (!m || !m[2]) return null;
    const k = m[2].toLowerCase().replace(/’/g, "'"), tail = m[3].replace(/["“”(]/g, ""), D = window.PRON || {};
    const pk = prev ? String(prev).replace(/[^A-Za-z]/g, "").toLowerCase() : "";
    if (pk && D[pk + "|" + k]) return D[pk + "|" + k] + tail;
    const v = D[k] || D[k.replace(/'s$/, "")];
    return v ? v + tail : null;
  };
  window.forgetPass = () => { try { localStorage.removeItem(KEY); } catch (e) {} };
  function load(src) { return new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.body.appendChild(s); }); }
  async function start(data) {
    RAW = data;
    const d = personalize(data);
    window.SLIDES = d.SLIDES; window.CARDS = d.CARDS; window.TTS = d.TTS; window.QNOTE = d.QNOTE; window.AUDIO = d.AUDIO || null; window.PRON = d.PRON || {};
    window.APPV = V;
    if (!d.PRON && !sessionStorage.getItem("tp.fix")) { sessionStorage.setItem("tp.fix", "1"); try { const rs = await navigator.serviceWorker.getRegistrations(); await Promise.all(rs.map(r => r.unregister())); const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); } catch (e) {} location.reload(); return; }
    $("#brand").textContent = d.brand || "Teleprompter";
    $("#lock").hidden = true; $("#app").hidden = false;
    await load("ensayo.js?v=" + V); await load("prompter.js?v=" + V); await load("app.js?v=" + V);
  }
  async function attempt(pass, remember, silent) {
    const msg = $("#lmsg"); msg.textContent = silent ? "Abriendo…" : "Descifrando…";
    try {
      if (!(window.crypto && crypto.subtle)) { msg.textContent = "Este navegador no permite descifrar (hace falta HTTPS)."; return; }
      const data = await decrypt(pass.indexOf("k1:") === 0 ? pass : pass.trim().toLowerCase());
      try { if (remember) localStorage.setItem(KEY, window.__RK); else localStorage.removeItem(KEY); } catch (e) {}
      await start(data);
    } catch (e) {
      msg.textContent = silent ? "" : "Contraseña incorrecta.";
      if (silent) { try { localStorage.removeItem(KEY); } catch (x) {} }
      $("#lbtn").disabled = false;
    }
  }
  $("#lform").addEventListener("submit", ev => { ev.preventDefault(); $("#lbtn").disabled = true; attempt($("#lpass").value, $("#lrem").checked, false); });
  let saved = null; try { saved = localStorage.getItem(KEY); } catch (e) {}
  if (saved) { $("#lrem").checked = true; attempt(saved, true, true); } else $("#lpass").focus();
})();
