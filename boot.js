"use strict";
/* Pantalla de contraseña: descifra el contenido (AES-GCM, PBKDF2) en este dispositivo y arranca la app. */
(function () {
  const $ = s => document.querySelector(s);
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const KEY = "tp.k";
  async function decrypt(pass) {
    const E = window.ENC, enc = new TextEncoder();
    const base = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(E.s), iterations: E.it, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const buf = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(E.i) }, key, b64(E.c));
    return JSON.parse(new TextDecoder().decode(buf));
  }
  function load(src) { return new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.body.appendChild(s); }); }
  async function start(data) {
    window.SLIDES = data.SLIDES; window.CARDS = data.CARDS; window.TTS = data.TTS; window.QNOTE = data.QNOTE;
    $("#brand").textContent = data.brand || "Teleprompter";
    $("#lock").hidden = true; $("#app").hidden = false;
    window.APPV = "6"; await load("ensayo.js?v=6"); await load("prompter.js?v=6"); await load("app.js?v=6");
  }
  async function attempt(pass, remember, silent) {
    const msg = $("#lmsg"); msg.textContent = silent ? "" : "Descifrando…";
    try {
      if (!(window.crypto && crypto.subtle)) { msg.textContent = "Este navegador no permite descifrar (hace falta HTTPS)."; return; }
      const data = await decrypt(pass.trim().toLowerCase());
      try { if (remember) localStorage.setItem(KEY, pass.trim().toLowerCase()); else localStorage.removeItem(KEY); } catch (e) {}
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
