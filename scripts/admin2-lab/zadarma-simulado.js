/* SOLO LABORATORIO. Sustituye al widget de Zadarma: no abre conexiones, no usa audio ni credenciales.
   window.__labLlamadaEntrante() simula una llamada entrante; el resto del ciclo (descolgar, rechazar, colgar) lo hacen los
   controles reales del panel contra esta API simulada. */
(function () {
  var handlers = {}, sesion = null;
  function emitir(ev, a) { (handlers[ev] || []).forEach(function (f) { f(a); }); }
  function Ua() {}
  Ua.prototype.start = function () { var u = this; setTimeout(function () { u.__reg = true; u.__h && u.__h.registered && u.__h.registered.forEach(function (f) { f({}); }); }, 50); };
  Ua.prototype.on = function (ev, cb) { this.__h = this.__h || {}; (this.__h[ev] = this.__h[ev] || []).push(cb); };
  Ua.prototype.stop = function () {};
  Ua.prototype.isRegistered = function () { return !!this.__reg; };
  Ua.prototype.isConnected = function () { return true; };
  window.JsSIP = { UA: Ua };
  window.ZadarmaWebphoneAPI = function () {};
  var ua;
  window.zadarmaWidgetFn = function () {
    var el = document.createElement("div");
    el.id = "zdrmWPhI";
    el.setAttribute("style", "position:fixed;right:16px;bottom:16px;width:300px;height:380px;background:#fff;color:#222;border:1px solid #ccc;font:14px sans-serif;padding:12px");
    el.innerHTML = '<b>Marcador (simulado · laboratorio)</b><br><input id="zdrm-webphone-phonenumber-input" placeholder="Número" style="margin-top:12px;width:90%;padding:8px;border:1px solid #aaa">';
    document.body.appendChild(el);
    ua = new window.JsSIP.UA();
    ua.start();
  };
  function sesionNueva() {
    var h = {};
    sesion = {
      id: "lab-llamada-1", direction: "incoming", remote_identity: { uri: { user: "34600111222" }, display_name: "Marta López" },
      on: function (ev, cb) { (h[ev] = h[ev] || []).push(cb); },
      emit: function (ev) { (h[ev] || []).forEach(function (f) { f({}); }); },
      answer: function () { sesion.emit("accepted"); }, terminate: function () { sesion.emit("ended"); },
      mute: function () {}, unmute: function () {},
    };
    return sesion;
  }
  window.zdrmWebrtcPhone = { apiWidget: {
    answer: function () { sesion && sesion.emit("accepted"); },
    cancel: function () { sesion && sesion.emit("ended"); },
    finishCall: function () { sesion && sesion.emit("ended"); },
  } };
  window.__labLlamadaEntrante = function () {
    var s = sesionNueva();
    ua.__h["newRTCSession"].forEach(function (f) { f({ session: s, originator: "remote" }); });
  };
})();
