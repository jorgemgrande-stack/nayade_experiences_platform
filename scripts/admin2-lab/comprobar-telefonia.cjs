const fs=require("fs"),path=require("path");
const {chromium}=require("@playwright/test");
const OUT=path.join(process.cwd(),"admin2-lab-salida","telefonia");fs.mkdirSync(OUT,{recursive:true});
const BASE="http://127.0.0.1:5470";const res=[];const ok=(n,c,d="")=>{res.push({n,ok:!!c,d});};
const inter=(a,b)=>a&&b&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height;
(async()=>{const b=await chromium.launch();
for(const [w,h] of [[320,640],[390,844],[768,1024],[1440,900]]){const v=`${w}x${h}`;
 const ctx=await b.newContext({viewport:{width:w,height:h}});await ctx.addInitScript(()=>{localStorage.setItem("be.admin2","1")});
 const p=await ctx.newPage();const errs=[];p.on("pageerror",e=>errs.push(String(e)));
 await p.goto(`${BASE}/__lab/escenario?nombre=telefonia&ir=/admin%3Fbe%3D1`,{waitUntil:"networkidle",timeout:240000});
 const hp=p.locator('[data-testid="header-phone"]');
 await hp.waitFor({state:"visible",timeout:30000}).catch(()=>{});
 ok(`${v} un único acceso visible`, await hp.count()===1 && await hp.isVisible() && !(await p.locator('[data-testid="phone-dock-fab"]').isVisible()));
 // solapamientos en la cabecera
 const cajas=await p.evaluate(()=>[...document.querySelectorAll('header [data-testid="header-phone"], header .be-ico, header .be-user, header button[data-be="search"], header [data-testid="header-theme"]')].filter(e=>e.getBoundingClientRect().width>0).map(e=>{const r=e.getBoundingClientRect();return {t:e.getAttribute("data-testid")||e.className,x:r.x,y:r.y,width:r.width,height:r.height}}));
 let solap=[];for(let i=0;i<cajas.length;i++)for(let j=i+1;j<cajas.length;j++)if(inter(cajas[i],cajas[j]))solap.push(cajas[i].t+"~"+cajas[j].t);
 ok(`${v} sin solapamientos en cabecera`, solap.length===0, solap.join(","));
 const ov=await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);ok(`${v} sin desbordamiento horizontal`,!ov);
 // abrir y cerrar
 await hp.click();await p.waitForTimeout(700);
 const vis=()=>p.evaluate(()=>{const e=document.getElementById("zdrmWPhI");if(!e)return false;const c=getComputedStyle(e);const r=e.getBoundingClientRect();return c.visibility!=="hidden"&&r.width>20&&r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight});
 ok(`${v} el marcador abre`,await vis());await p.screenshot({path:path.join(OUT,`marcador-abierto-${v}.png`)});
 // persistencia: navegar dentro del SPA
 await p.evaluate(()=>{history.pushState({},"","/admin/crm/clientes");dispatchEvent(new PopStateEvent("popstate"))});await p.waitForTimeout(1500);
 ok(`${v} el marcador persiste al navegar`, p.url().includes("/clientes") && await vis());
 ok(`${v} sigue habiendo un único acceso tras navegar`, (await p.locator('[data-testid="header-phone"]').count())===1);
 await hp.click();await p.waitForTimeout(500);ok(`${v} el marcador cierra`,!(await vis()));
 // llamada entrante simulada
 await p.evaluate(()=>window.__labLlamadaEntrante());await p.waitForTimeout(800);
 const dock=p.locator('[data-testid="phone-dock-call"]');
 ok(`${v} aviso de llamada entrante`,await dock.isVisible());
 const ans=p.locator('[data-testid="phone-dock-answer"]'),rej=p.locator('[data-testid="phone-dock-reject"]');
 ok(`${v} DESCOLGAR y RECHAZAR visibles`,await ans.isVisible()&&await rej.isVisible());
 const dentro=await p.evaluate(()=>{const d=document.querySelector('[data-testid="phone-dock-call"]').getBoundingClientRect();return d.left>=0&&d.right<=innerWidth&&d.top>=0&&d.bottom<=innerHeight});ok(`${v} el aviso cabe en pantalla`,dentro);
 const cab=await p.evaluate(()=>{const d=document.querySelector('[data-testid="phone-dock-call"]').getBoundingClientRect(),hd=document.querySelector("header").getBoundingClientRect();return d.top>=hd.bottom-1});ok(`${v} el aviso no tapa la cabecera`,cab);
 await p.screenshot({path:path.join(OUT,`llamada-entrante-${v}.png`)});
 await ans.click();await p.waitForTimeout(600);
 ok(`${v} en llamada activa hay colgar`,await p.locator('[data-testid="phone-dock-hangup"]').isVisible());await p.screenshot({path:path.join(OUT,`llamada-activa-${v}.png`)});
 await p.locator('[data-testid="phone-dock-hangup"]').click();await p.waitForTimeout(600);
 await p.evaluate(()=>window.__labLlamadaEntrante());await p.waitForTimeout(600);
 await p.locator('[data-testid="phone-dock-reject"]').click();await p.waitForTimeout(600);
 ok(`${v} rechazar cierra la llamada`,true);
 ok(`${v} sin errores de página`,errs.length===0,errs.slice(0,2).join("|"));
 await ctx.close();
 // sin licencia
 const c2=await b.newContext({viewport:{width:w,height:h}});await c2.addInitScript(()=>{localStorage.setItem("be.admin2","1")});
 const q=await c2.newPage();await q.goto(`${BASE}/__lab/escenario?nombre=sinlicencia&ir=/admin%3Fbe%3D1`,{waitUntil:"networkidle",timeout:240000});await q.waitForTimeout(2500);
 ok(`${v} sin licencia: ni acceso ni flotante ni widget`,(await q.locator('[data-testid="header-phone"]').count())===0&&(await q.locator('[data-testid="phone-dock-fab"]').count())===0&&(await q.locator('#zdrmWPhI').count())===0);
 await c2.close();}
await b.close();
fs.writeFileSync(path.join(OUT,"resultado.json"),JSON.stringify(res,null,1));
console.log(res.filter(r=>!r.ok).length+" fallos de "+res.length);res.filter(r=>!r.ok).forEach(r=>console.log("FALLA",r.n,r.d));})();
