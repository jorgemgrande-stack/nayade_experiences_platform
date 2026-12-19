/**
 * Ventana intermedia de «Conectar con Meta» (GET /api/whatsapp/conectar?state=…): carga el SDK de Meta, abre el alta
 * incrustada y devuelve el resultado SOLO al origen que figura en el estado firmado. No lee ni escribe datos de ninguna
 * empresa: el canje del código lo hace después el panel, con su sesión.
 */
import { randomBytes } from "node:crypto";
import express, { type Request, type RequestHandler, type Response, type Router } from "express";
import rateLimit from "express-rate-limit";
import { normalizeHost } from "../_core/tenantRegistry/host";
import { GRAPH_VERSION, META_SIGNUP_MESSAGE, META_SIGNUP_PATH } from "../../shared/whatsappCloud";
import { metaPlatform, readState, signupCentralHost, type MetaPlatform } from "./metaSignup";

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");

function html(p: MetaPlatform, returnOrigin: string, nonce: string): string {
  const cfg = json({ appId: p.appId, configId: p.configId, version: GRAPH_VERSION, returnOrigin, type: META_SIGNUP_MESSAGE });
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Conectar con Meta</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color:#111}button{font:inherit;padding:.7rem 1.2rem;border:0;border-radius:.5rem;background:#1877f2;color:#fff;cursor:pointer}button:disabled{opacity:.5}</style></head>
<body><h1>Conectar con Meta</h1><p>Elige tu negocio y tu número de WhatsApp y autoriza a Big Elephant. Al terminar, esta ventana se cierra sola.</p>
<button id="go" disabled>Continuar con Meta</button><p id="msg" role="status"></p>
<script nonce="${nonce}">
(function(){
  var cfg=${cfg}, code=null, ids=null, sent=false;
  var go=document.getElementById('go'), msg=document.getElementById('msg');
  function send(data){
    if(sent) return;
    if(!window.opener){ msg.textContent='Vuelve a tu panel y pulsa «Conectar con Meta» desde allí.'; return; }
    sent=true; data.type=cfg.type; window.opener.postMessage(data,cfg.returnOrigin); window.close();
  }
  function done(){ if(code&&ids) send({status:'finish',code:code,wabaId:ids.waba_id,phoneNumberId:ids.phone_number_id}); }
  window.addEventListener('message',function(e){
    var host; try{ host=new URL(e.origin).hostname; }catch(_){ return; }
    if(host!=='facebook.com'&&!/\\.facebook\\.com$/.test(host)) return;
    var d; try{ d=typeof e.data==='string'?JSON.parse(e.data):e.data; }catch(_){ return; }
    if(!d||d.type!=='WA_EMBEDDED_SIGNUP') return;
    if(d.event==='CANCEL'){ send({status:'cancel',step:String((d.data||{}).current_step||'')}); }
    else if(d.event==='ERROR'){ send({status:'error',message:String((d.data||{}).error_message||'')}); }
    else if(d.data&&d.data.waba_id&&d.data.phone_number_id){ ids=d.data; done(); }
  });
  window.fbAsyncInit=function(){ FB.init({appId:cfg.appId,autoLogAppEvents:true,xfbml:false,version:cfg.version}); go.disabled=false; };
  go.addEventListener('click',function(){
    FB.login(function(r){
      if(r&&r.authResponse&&r.authResponse.code){ code=r.authResponse.code; msg.textContent='Autorizado. Terminando…'; done(); }
      else msg.textContent='No se ha completado la autorización. Puedes volver a intentarlo.';
    },{config_id:cfg.configId,response_type:'code',override_default_response_type:true,extras:{setup:{}}});
  });
})();
</script>
<script nonce="${nonce}" async defer crossorigin="anonymous" src="https://connect.facebook.net/es_ES/sdk.js"></script>
</body></html>`;
}

export function metaSignupPageHandler(o: { platform?: () => MetaPlatform | null; now?: () => Date } = {}) {
  return (req: Request, res: Response) => {
    const p = (o.platform ?? metaPlatform)();
    const state = p ? readState(p, req.query.state, o.now?.()) : null;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (!p || !state) return void res.status(p ? 400 : 404).type("text/plain; charset=utf-8").send("El enlace ha caducado. Vuelve a tu panel y pulsa «Conectar con Meta».");
    const nonce = randomBytes(16).toString("base64");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}' https://connect.facebook.net; style-src 'unsafe-inline'; connect-src https://*.facebook.com https://*.facebook.net; frame-src https://*.facebook.com; img-src https://*.facebook.com data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    res.status(200).type("text/html; charset=utf-8").send(html(p, state.returnOrigin, nonce));
  };
}

/**
 * Origen central de «Conectar con Meta» (ES_WA_SIGNUP_ORIGIN, p. ej. connect.bigelephant.es): su host no es de ninguna
 * empresa, así que se atiende ANTES de resolverla (como el acceso centralizado). Solo GET {META_SIGNUP_PATH} y solo en ese
 * host; en cualquier otro host, o con otra ruta, no hace nada y la petición sigue su curso normal. La página no lee ni
 * escribe datos de ninguna empresa: el estado firmado dice a qué panel vuelve el resultado.
 */
export function createMetaSignupCentralRouter(o: { host: string; platform?: () => MetaPlatform | null; now?: () => Date; perIpMinute?: number }): Router {
  const r = express.Router({ caseSensitive: true });
  const onlyCentral: RequestHandler = (req, _res, next) => (normalizeHost(req.headers.host) === o.host ? next() : next("router"));
  const limiter = rateLimit({ windowMs: 60_000, limit: o.perIpMinute ?? 120, standardHeaders: true, legacyHeaders: false });
  r.get(META_SIGNUP_PATH, onlyCentral, limiter, metaSignupPageHandler({ platform: o.platform, now: o.now }));
  return r;
}

/** El router del origen central, si el servidor tiene la app de Meta configurada y un origen central válido; si no, `null`. */
export function metaSignupCentralFromEnv(env: Record<string, string | undefined> = process.env): { host: string; router: Router } | null {
  const platform = metaPlatform(env);
  const host = signupCentralHost(platform);
  return host ? { host, router: createMetaSignupCentralRouter({ host, platform: () => metaPlatform(env) }) } : null;
}
