/**
 * Proxy local SOLO para la demo: el navegador entra por http://localhost:3002 y se reenvía al servidor local con el dominio de
 * la empresa de prueba (el Core rechaza *.localhost a propósito). Uso: node scripts/zadarma/demo-proxy.cjs [puertoDestino]
 */
const http = require("http");
const net = require("net");
const TARGET = Number(process.argv[2] || 3001);
const PORT = Number(process.env.DEMO_PROXY_PORT || 3002);
const HOST = process.env.DEMO_HOST || "demo.elephantsource.es";
const rewrite = (h) => { const o = { ...h, host: HOST }; for (const k of ["origin", "referer"]) if (o[k]) o[k] = o[k].replace(new RegExp("localhost:" + PORT), HOST); return o; };
process.on("uncaughtException", (e) => console.error("proxy:", e.message));
const server = http.createServer((req, res) => {
  const p = http.request({ host: "127.0.0.1", port: TARGET, path: req.url, method: req.method, headers: rewrite(req.headers) }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end("sin servidor"); });
  req.pipe(p);
});
server.on("upgrade", (req, socket, head) => {
  const t = net.connect(TARGET, "127.0.0.1", () => {
    t.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(rewrite(req.headers)).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
    t.write(head); socket.pipe(t); t.pipe(socket);
  });
  t.on("error", () => socket.destroy());
});
server.listen(PORT, "127.0.0.1", () => console.log("proxy listo en http://localhost:" + PORT + " →", HOST, ":" + TARGET));
