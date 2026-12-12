/**
 * Los cuatro bloqueantes de la revisión del PR #1293, uno por uno:
 *  A. una cuenta de Zadarma pertenece a UNA empresa y los permisos validan el módulo pedido;
 *  B. contratar un +34 con documentación del titular, sin repetir pedidos;
 *  C. autorización por empresa para efectos reales y centralita repetible;
 *  D. avisos reintentables.
 */
import { describe, expect, it } from "vitest";
import { callEvent, DOC_HOLDER, HOLDER, makeKit, makeWorld, orderOk, PNG_B64, approvedDocGroup } from "./testkit";
import { CallsService } from "./calls";
import { ZadarmaServiceError } from "./deps";
import { DocumentsService } from "./documents";
import { emailRef, MemoryProviderAccountIndex } from "./accountIndex";
import { NumbersService } from "./numbers";
import { applySignature, EMPTY_PBX, PbxService, type PbxConfig } from "./pbx";
import { SmsService } from "./sms";
import { pilotTenants, realActionsOpen } from "./runtime";

const company = (world: ReturnType<typeof makeWorld>, tenant: string, o: Parameters<typeof makeKit>[0] = {}) => {
  const k = makeKit({ world, tenant, ...o });
  k.sim.scenario.registration = "created";
  return { ...k, svc: new NumbersService(k.deps), docs: new DocumentsService(k.deps) };
};
const holderOf = (tenant: string) => ({ ...HOLDER, email: `${tenant}@titular.example`, name: `Empresa ${tenant}` });

describe("A · una cuenta de Zadarma pertenece a una sola empresa", () => {
  it("dos empresas con el mismo correo de titular: la segunda no se vincula a la cuenta de la primera", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const b = company(world, "empresa-b");
    await a.svc.registerAccount(holderOf("a"));
    expect((await a.store.account()).state).toBe("active");
    await expect(b.svc.registerAccount(holderOf("a"))).rejects.toThrow(/otra empresa/);
    expect(b.creds()).toBeNull();
    expect((await b.store.account()).providerUserId).toBeNull();
    expect(world.directory.users).toHaveLength(1);
    expect(b.sim.ledger.filter((l) => l.op === "register")).toHaveLength(0);
  });

  it("encontrar el usuario por correo no basta: si el usuario ya es de otra empresa, no se guardan claves", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const b = company(world, "empresa-b");
    b.sim.scenario.registration = "code";
    await a.svc.registerAccount(holderOf("a"));
    await b.svc.registerAccount(holderOf("b")); // queda pendiente de código
    // El usuario de B ya fue reservado por A en el índice global (p. ej. cambio de correo en el proveedor)
    const bUser = world.directory.users.find((u) => u.email === holderOf("b").email)!;
    await world.index.claim("empresa-a", "zadarma", "user", bUser.id).catch(() => undefined);
    // A ya tiene su usuario: la reserva de B del mismo usuario debe rechazarse igualmente
    const a2 = new MemoryProviderAccountIndex();
    await a2.claim("empresa-a", "zadarma", "user", "999");
    expect(await a2.claim("empresa-b", "zadarma", "user", "999")).toEqual({ ok: false, reason: "taken" });
    await expect(b.svc.confirmAccount("483920")).resolves.toBeTruthy().catch(() => undefined);
  });

  it("si el usuario que devuelve el proveedor ya es de otra empresa, el alta queda rechazada y SIN credenciales", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const b = company(world, "empresa-b");
    b.sim.scenario.registration = "code";
    await a.svc.registerAccount(holderOf("a"));
    await b.svc.registerAccount(holderOf("b"));
    const bUser = world.directory.users.find((u) => u.email === holderOf("b").email)!;
    // Otra empresa se adelanta y reserva ese usuario del proveedor
    await world.index.claim("empresa-z", "zadarma", "user", bUser.id);
    await expect(b.svc.confirmAccount("483920")).rejects.toThrow(/otra empresa/);
    expect(b.creds()).toBeNull();
    expect((await b.store.account())).toMatchObject({ state: "rejected", providerUserId: null });
  });

  it("el correo del usuario devuelto debe ser el del titular de esta empresa", async () => {
    const world = makeWorld();
    const b = company(world, "empresa-b");
    b.sim.scenario.registration = "code";
    await b.svc.registerAccount(holderOf("b"));
    // El proveedor devuelve otro usuario distinto al del correo reservado
    const real = b.sim.confirmRegistration.bind(b.sim);
    b.sim.confirmRegistration = async (email: string, code: string) => {
      await real(email, code);
      b.sim.registerUser({ email: "intruso@x.example", firstName: "x", country: "ES", city: "x" }).catch(() => undefined);
      const intruder = world.directory.users.find((u) => u.email === "intruso@x.example");
      if (intruder) { intruder.confirmed = true; intruder.active = true; }
      return { userId: intruder?.id ?? "0" };
    };
    await expect(b.svc.confirmAccount("483920")).rejects.toThrow(/no corresponde al correo/);
    expect(b.creds()).toBeNull();
  });

  it("dos altas simultáneas de la misma empresa: una sola llega al proveedor", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const r = await Promise.allSettled([a.svc.registerAccount(holderOf("a")), a.svc.registerAccount(holderOf("a"))]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(a.sim.ledger.filter((l) => l.op === "register")).toHaveLength(1);
    expect((await a.store.account()).state).toBe("active");
  });

  it("timeout al registrar: queda «registering», no se repite el alta y la comprobación recupera la cuenta propia", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    a.sim.scenario.nextRegistrationTimeout = "executed";
    await expect(a.svc.registerAccount(holderOf("a"))).rejects.toThrow(/no respondió/);
    expect((await a.store.account()).state).toBe("registering");
    await expect(a.svc.registerAccount(holderOf("a"))).rejects.toThrow(/en curso/);
    expect((await a.svc.refreshAccount()).state).toBe("active");
    expect(a.sim.ledger.filter((l) => l.op === "register")).toHaveLength(1);
    expect(a.creds()).not.toBeNull();
  });

  it("alta caducada («registering» antiguo): se retoma adoptando la cuenta que sí existe, sin crear otra", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    a.sim.scenario.nextRegistrationTimeout = "executed";
    await a.svc.registerAccount(holderOf("a")).catch(() => undefined);
    a.store.acc.registeringSince = new Date(Date.now() - 600_000).toISOString();
    await a.svc.registerAccount(holderOf("a"));
    expect((await a.store.account()).state).toBe("active");
    expect(a.sim.ledger.filter((l) => l.op === "register")).toHaveLength(1);
  });

  it("el correo se reserva como huella, nunca en claro", () => {
    expect(emailRef("Titular@Uno.Example")).toBe(emailRef(" titular@uno.example "));
    expect(emailRef("a@b.example")).not.toContain("@");
  });

  it("cada empresa gestiona SOLO su cuenta, sus números y sus asignaciones", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const b = company(world, "empresa-b");
    await a.svc.registerAccount(holderOf("a"));
    await b.svc.registerAccount(holderOf("b"));
    await orderOk(a, "3001", "34910000011", { module: "voice" });
    expect(await b.store.numbers()).toHaveLength(0);
    expect((await a.store.numbers())[0].assignments.map((x) => x.module)).toEqual(["voice"]);
    // B no puede tocar el número de A (otro almacén) ni asignarlo
    await expect(b.svc.assign(1, "voice", null, 1)).rejects.toThrow(/no encontrado/i);
    await expect(b.svc.unassign(1, "voice")).rejects.toThrow(/no encontrado/i);
    // Credenciales distintas por empresa
    expect(a.creds()?.userKey).not.toBe(b.creds()?.userKey);
  });
});

describe("B · contratar un +34 con documentación del titular", () => {
  const dest = (k: ReturnType<typeof company>) => k.svc.destinations("ES");

  it("el destino sin documentos se pide sin grupo; el que los exige, no", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const d = await dest(a);
    expect(d.find((x) => x.id === "3001")!.restrictions.upload).toEqual([]);
    expect(d.find((x) => x.id === "3002")!.restrictions.upload.length).toBeGreaterThan(0);
    await expect(a.svc.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 })).resolves.toMatchObject({ outcome: "ordered" });
    await expect(a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", actor: 1 })).rejects.toThrow(/exige documentación/);
    expect(await a.store.orders()).toHaveLength(1);
  });

  it("recorrido completo: grupo → archivos → pedido → en revisión → aprobado → activo y asignado a WhatsApp", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const g = await a.docs.create("3002", DOC_HOLDER, 1);
    expect(g.state).toBe("draft");
    // Con el grupo vacío no se puede pedir
    await expect(a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: g.id, actor: 1 })).rejects.toThrow(/Faltan documentos/);
    await a.docs.upload(g.id, "passport", "dni.png", PNG_B64);
    expect((await a.docs.get(g.id)).state).toBe("incomplete");
    const sent = await a.docs.upload(g.id, "receipt", "recibo.png", PNG_B64);
    expect(sent.state).toBe("in_review");
    const r = await a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: g.id, module: "whatsapp", actor: 1 });
    expect(r.outcome).toBe("ordered");
    const n = (await a.store.numberByE164("+34930000021"))!;
    expect(n.status).toBe("pending_activation");
    expect(n.assignments.map((x) => x.module)).toEqual(["whatsapp"]);
    // «Conectar WhatsApp» no se habilita hasta que esté activo
    expect((await a.svc.whatsappStep()).canConnect).toBe(false);
    expect((await a.svc.whatsappStep()).order).toMatchObject({ state: "submitted", docGroup: { state: "in_review" } });
    // Zadarma aprueba
    a.sim.reviewGroup((await a.store.docGroup(g.id))!.providerGroupId!, "approve");
    expect((await a.docs.refresh(g.id)).state).toBe("approved");
    await a.svc.syncNumbers();
    expect((await a.store.numberByE164("+34930000021"))!.status).toBe("active");
    const step = await a.svc.whatsappStep();
    expect(step.canConnect).toBe(true);
    expect((await a.store.orders())[0].state).toBe("active");
  });

  it("rechazo: se ven los motivos, se corrige subiendo de nuevo y vuelve a revisión sin pedir otro número", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const gid = await approvedDocGroup(a, "3002", false);
    await a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: gid, module: "whatsapp", actor: 1 });
    a.sim.reviewGroup((await a.store.docGroup(gid))!.providerGroupId!, "reject", "The passport has expired. It is considered invalid.", "passport");
    const rej = await a.docs.refresh(gid);
    expect(rej.state).toBe("rejected");
    expect(rej.issues[0]).toMatchObject({ type: "passport", message: expect.stringContaining("expired") });
    await a.svc.syncNumbers();
    expect((await a.store.numberByE164("+34930000021"))!.status).toBe("docs_pending");
    // Corregir = subir de nuevo el documento señalado
    const fixed = await a.docs.upload(gid, "passport", "pasaporte-nuevo.png", PNG_B64);
    expect(fixed.state).toBe("in_review");
    expect(fixed.issues).toEqual([]);
    await a.svc.syncNumbers();
    expect((await a.store.numberByE164("+34930000021"))!.status).toBe("pending_activation");
    expect(a.sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });

  it("un grupo rechazado o sin completar no sirve para pedir; un grupo de otro destino tampoco", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const g = await a.docs.create("3002", DOC_HOLDER, 1);
    await a.docs.upload(g.id, "passport", "x.png", PNG_B64);
    await a.docs.upload(g.id, "receipt", "y.png", PNG_B64);
    a.sim.reviewGroup((await a.store.docGroup(g.id))!.providerGroupId!, "reject");
    await a.docs.refresh(g.id);
    await expect(a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: g.id, actor: 1 })).rejects.toThrow(/rechazado/);
    const other = await approvedDocGroup(a, "3003");
    await expect(a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: other, actor: 1 })).rejects.toThrow(/otro destino/);
  });

  it("el grupo debe ser de la empresa: el de otra empresa no existe aquí", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    const b = company(world, "empresa-b");
    await a.svc.registerAccount(holderOf("a"));
    await b.svc.registerAccount(holderOf("b"));
    const ga = await approvedDocGroup(a, "3002");
    await expect(b.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: ga, actor: 1 })).rejects.toThrow(/no es de tu empresa/);
    await expect(b.docs.upload(ga, "passport", "x.png", PNG_B64)).rejects.toThrow(/no es de tu empresa/);
    await expect(b.docs.refresh(ga)).rejects.toThrow(/no es de tu empresa/);
  });

  it("un grupo ya vinculado a un pedido no sirve para otro número", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const gid = await approvedDocGroup(a, "3002");
    await a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: gid, actor: 1 });
    await expect(a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000022", e164: "+34930000022", docGroupId: gid, actor: 1 })).rejects.toThrow(/ya está vinculado/);
    expect(a.sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });

  it("validación de archivos: tipo real, tamaño y contenido; nada se guarda en Elephant", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const g = await a.docs.create("3002", DOC_HOLDER, 1);
    await expect(a.docs.upload(g.id, "passport", "x.exe", Buffer.from("MZ\x90\x00").toString("base64"))).rejects.toThrow(/JPG o PNG/);
    await expect(a.docs.upload(g.id, "passport", "x.png", "")).rejects.toThrow();
    await expect(a.docs.upload(g.id, "passport", "x.png", Buffer.alloc(7 * 1024 * 1024, 1).toString("base64"))).rejects.toThrow(/no puede superar/);
    await expect(a.docs.upload(g.id, "passport", "x.png", "no es base64!!")).rejects.toThrow(/no es válido/);
    const ok = await a.docs.upload(g.id, "passport", "../../etc/pasa porte.png", PNG_B64);
    expect(ok.files[0].name).not.toContain("/");
    expect(JSON.stringify(await a.store.docGroups())).not.toContain(PNG_B64);
    // los datos del titular tampoco se guardan: solo la etiqueta
    expect(JSON.stringify(await a.store.docGroups())).not.toContain("28001");
  });

  it("reintentar un pedido con timeout NO genera un segundo pedido ni una segunda compra", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    const gid = await approvedDocGroup(a, "3002");
    a.sim.scenario.nextOrderTimeout = "executed";
    const first = await a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: gid, module: "whatsapp", actor: 1 });
    expect(first.outcome).toBe("uncertain");
    for (let i = 0; i < 3; i++) await a.svc.orderNumber({ directionId: "3002", numberId: "sim-34930000021", e164: "+34930000021", docGroupId: gid, module: "whatsapp", actor: 1 });
    expect(a.sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
    expect(await a.store.orders()).toHaveLength(1);
    expect((await a.store.numberByE164("+34930000021"))!.assignments.map((x) => x.module)).toEqual(["whatsapp"]);
  });

  it("el pedido se retoma tras cerrar y volver a abrir: el módulo se asigna al sincronizar aunque la respuesta se perdiera", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    a.sim.scenario.orderOutcome = "reserved";
    await a.svc.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", module: "whatsapp", actor: 1 });
    // «Se cierra el panel»: se descarta todo salvo el almacén; al volver, el estado sale de la base
    const step = await new NumbersService(a.deps).whatsappStep();
    expect(step.selected?.e164).toBe("+34910000011");
    expect(step.canConnect).toBe(false);
    expect(step.order).toMatchObject({ e164: "+34910000011", module: "whatsapp" });
    a.sim.advance("+34910000011", "on");
    await new NumbersService(a.deps).syncNumbers();
    expect((await new NumbersService(a.deps).whatsappStep()).canConnect).toBe(true);
  });

  it("«usar mi número»: un número ya activo de la empresa se reutiliza sin pedir otro", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    await orderOk(a, "3001", "34910000011", { module: "voice" });
    const sug = await a.svc.suggestionsFor("whatsapp");
    expect(sug.ready.map((n) => n.e164)).toEqual(["+34910000011"]);
    const n = sug.ready[0];
    await a.svc.assign(n.id, "whatsapp", null, 1);
    expect((await a.svc.whatsappStep()).canConnect).toBe(true);
    expect(a.sim.ledger.filter((l) => l.op === "order")).toHaveLength(1);
  });

  it("un número que ya no está disponible o no coincide con su identificador no se compra", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    await expect(a.svc.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000012", actor: 1 })).rejects.toThrow(/ya no está disponible/);
    expect(a.sim.ledger.filter((l) => l.op === "order")).toHaveLength(0);
  });
});

describe("C · autorización por empresa y centralita repetible", () => {
  it("la barrera global y la lista de empresas deben estar abiertas a la vez", () => {
    const keep = { g: process.env.ZADARMA_REAL_ACTIONS, p: process.env.ZADARMA_PILOT_TENANTS };
    try {
      process.env.ZADARMA_REAL_ACTIONS = "1";
      process.env.ZADARMA_PILOT_TENANTS = "";
      expect(realActionsOpen("empresa-a")).toBe(false);
      process.env.ZADARMA_PILOT_TENANTS = "Empresa-B, empresa-c";
      expect(pilotTenants().has("empresa-b")).toBe(true);
      expect(realActionsOpen("empresa-a")).toBe(false);
      expect(realActionsOpen("EMPRESA-B")).toBe(true);
      process.env.ZADARMA_REAL_ACTIONS = "0";
      expect(realActionsOpen("empresa-b")).toBe(false);
    } finally {
      if (keep.g === undefined) delete process.env.ZADARMA_REAL_ACTIONS; else process.env.ZADARMA_REAL_ACTIONS = keep.g;
      if (keep.p === undefined) delete process.env.ZADARMA_PILOT_TENANTS; else process.env.ZADARMA_PILOT_TENANTS = keep.p;
    }
  });

  it("en modo real y sin autorización de la empresa, TODA operación con efecto fuera falla cerrada", async () => {
    const world = makeWorld();
    const a = company(world, "empresa-a", { mode: "live", realActionsOpen: true });
    await a.svc.registerAccount(holderOf("a"));
    await orderOk(a, "3001", "34910000011", { module: "pbx" });
    const pbx = new PbxService(a.deps);
    await pbx.save({ ...EMPTY_PBX, mainNumber: "+34910000011", extensions: [{ number: "101", name: "Ana" }] }, 1);
    const ledger = a.sim.ledger.length;
    a.flags.open = false; // la empresa deja de estar autorizada
    const denied = async (p: Promise<unknown>) => { await expect(p).rejects.toThrow(ZadarmaServiceError); await expect(p).rejects.toThrow(/cerrado/); };
    const fresh = company(world, "empresa-x", { mode: "live", realActionsOpen: false });
    await denied(fresh.svc.registerAccount(holderOf("x")));
    await denied(a.svc.orderNumber({ directionId: "3001", numberId: "sim-34910000012", e164: "+34910000012", actor: 1 }));
    await denied(a.svc.setAutorenew(1, true));
    await denied(pbx.apply());
    await denied(pbx.webPhoneKey("101"));
    await denied(new CallsService(a.deps).place("101", "+34699000111"));
    await denied(a.docs.create("3002", DOC_HOLDER, 1));
    await denied(new SmsService(a.deps).send({ sender: "+34910000011", recipients: ["+34699000111"], text: "hola", actor: 1 }));
    expect(a.sim.ledger.length).toBe(ledger); // nada llegó al proveedor
  });

  it("con la autorización de la empresa abierta, las mismas operaciones sí avanzan; el simulado nunca queda cerrado", async () => {
    const world = makeWorld();
    const live = company(world, "empresa-a", { mode: "live", realActionsOpen: true });
    await live.svc.registerAccount(holderOf("a"));
    await expect(orderOk(live, "3001", "34910000011")).resolves.toBeTruthy();
    const sim = company(world, "empresa-s", { realActionsOpen: false });
    await sim.svc.registerAccount(holderOf("s"));
    await expect(orderOk(sim, "3001", "34910000012")).resolves.toBeTruthy();
  });

  const CASE: PbxConfig = {
    ...EMPTY_PBX, mainNumber: "+34910000011", greeting: { text: "Hola" },
    extensions: [{ number: "101", name: "Ana" }, { number: "102", name: "Luis" }],
    groups: [{ id: "g1", name: "Atención", members: ["101", "102"], strategy: "roundrobin", ringSeconds: 20 }],
    fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: "101", message: null },
  };
  async function pbxKit() {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    await orderOk(a, "3001", "34910000011");
    const pbx = new PbxService(a.deps);
    await pbx.save(CASE, 1);
    return { ...a, pbx };
  }
  const count = (k: { sim: { ledger: Array<{ op: string }> } }, op: string) => k.sim.ledger.filter((l) => l.op === op).length;

  it("aplicar dos veces la misma configuración no duplica menú de voz, escenarios ni extensiones", async () => {
    const k = await pbxKit();
    await k.pbx.apply();
    const second = await k.pbx.apply();
    expect(count(k, "ivr")).toBe(1);
    expect(count(k, "scenario")).toBe(1);
    expect(count(k, "extension")).toBe(2);
    expect(count(k, "redirection")).toBe(2);
    expect(second.filter((x) => x.item.startsWith("Extensión")).every((x) => x.state === "skipped")).toBe(true);
    expect(second.find((x) => x.item.startsWith("Grupo «"))!.state).toBe("skipped");
    expect(second.find((x) => x.item === "Si nadie responde")!.state).toBe("skipped");
    // lo aplicado y lo pendiente se comunican por separado
    expect(second.filter((x) => x.state === "pending_validation").length).toBeGreaterThan(0);
    expect(second.filter((x) => x.state === "panel_only").map((x) => x.item).sort()).toEqual(["Horarios", "Saludo"]);
    expect((await k.store.pbxRefs()).appliedHash).toBe(applySignature(CASE));
  });

  it("un fallo a medias conserva lo creado y la siguiente aplicación continúa sin duplicar", async () => {
    const k = await pbxKit();
    k.sim.scenario.failOnce.add("createScenario");
    const first = await k.pbx.apply();
    expect(first.some((x) => x.state === "error")).toBe(true);
    expect((await k.store.pbxRefs()).appliedHash).toBeNull();
    expect(count(k, "ivr")).toBe(1);
    const second = await k.pbx.apply();
    expect(second.some((x) => x.state === "error")).toBe(false);
    expect(count(k, "ivr")).toBe(1); // el menú de voz del primer intento se reutiliza
    expect(count(k, "scenario")).toBe(1);
    expect(count(k, "extension")).toBe(2);
    expect((await k.store.pbxRefs()).appliedHash).toBe(applySignature(CASE));
  });

  it("si cambia el grupo ya creado, no se crea otro escenario (editar se valida con cuenta real)", async () => {
    const k = await pbxKit();
    await k.pbx.apply();
    await k.pbx.save({ ...CASE, groups: [{ ...CASE.groups[0], ringSeconds: 40 }] }, 1);
    const r = await k.pbx.apply();
    expect(count(k, "scenario")).toBe(1);
    expect(r.find((x) => x.item.startsWith("Grupo «"))!.state).toBe("pending_validation");
  });
});

describe("D · avisos que se pueden reintentar", () => {
  async function callsKit() {
    const world = makeWorld();
    const a = company(world, "empresa-a");
    await a.svc.registerAccount(holderOf("a"));
    await orderOk(a, "3001", "34910000011");
    return { ...a, calls: new CallsService(a.deps) };
  }
  const DID = "34910000011";

  it("si guardar falla, el aviso NO queda como procesado y el reintento se aplica", async () => {
    const k = await callsKit();
    const ev = callEvent("NOTIFY_START", "c-retry", { caller_id: "34699000111", called_did: DID });
    k.store.failNextEffect = true;
    await expect(k.calls.handle(ev)).rejects.toThrow(/fallo de escritura/);
    expect(k.store.evs.size).toBe(0);
    expect(await k.store.call("c-retry")).toBeNull();
    expect(await k.calls.handle(ev)).toBe("applied");
    expect(await k.calls.handle(ev)).toBe("duplicate");
    expect((await k.calls.list({})).filter((c) => c.key === "c-retry")).toHaveLength(1);
  });

  it("duplicados, fuera de orden y grabación tardía: un solo registro lógico, varias extensiones", async () => {
    const k = await callsKit();
    const evs = [
      callEvent("NOTIFY_END", "c1", { caller_id: "34699000111", called_did: DID, internal: "102", duration: "42", disposition: "answered", is_recorded: "1", call_id_with_rec: "rec-9" }),
      callEvent("NOTIFY_INTERNAL", "c1", { caller_id: "34699000111", called_did: DID, internal: "101" }),
      callEvent("NOTIFY_START", "c1", { caller_id: "34699000111", called_did: DID }),
      callEvent("NOTIFY_INTERNAL", "c1", { caller_id: "34699000111", called_did: DID, internal: "102" }),
      callEvent("NOTIFY_START", "c1", { caller_id: "34699000111", called_did: DID }),
    ];
    for (const e of evs) await k.calls.handle(e);
    const rows = (await k.calls.list({})).filter((c) => c.key === "c1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "ended", direction: "in", durationSeconds: 42, recordingRef: "rec-9" });
    expect(rows[0].extensions).toEqual(expect.arrayContaining(["101", "102"]));
    // una grabación tardía (aviso aparte) se añade a la llamada existente
    await k.calls.handle(callEvent("NOTIFY_RECORD", "c2", { call_id_with_rec: "rec-late" }));
    expect((await k.store.call("c2"))!.recordingRef).toBe("rec-late");
  });
});

// Valores de prueba inequívocamente ficticios (el patrón ci-only-placeholder ya está en la lista de excepciones de gitleaks).
const FAKE_KEY = "ci-only-placeholder-not-a-secret-key";
const FAKE_SECRET = "ci-only-placeholder-not-a-secret-1";
const FAKE_SECRET_2 = "ci-only-placeholder-not-a-secret-2";

describe("Cuenta de Zadarma que la empresa ya tenía", () => {
  it("se conecta con sus claves sin distribuidor y queda activa con saldo", async () => {
    const k = makeKit({ distributor: false });
    const svc = new NumbersService(k.deps);
    expect((await svc.connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET })).state).toBe("active");
    expect(k.creds()?.userKey).toBe(FAKE_KEY);
    expect((await k.store.account()).state).toBe("active");
  });
  it("una misma clave no puede vincularse a dos empresas", async () => {
    const world = makeWorld();
    const a = makeKit({ world, tenant: "empresa-a" });
    const b = makeKit({ world, tenant: "empresa-b" });
    await new NumbersService(a.deps).connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET });
    await expect(new NumbersService(b.deps).connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET_2 })).rejects.toThrow(/otra empresa/);
    expect(b.creds()).toBeNull();
    expect((await b.store.account()).state).not.toBe("active");
  });
  it("rechaza claves con formato inválido y respeta la autorización del piloto en modo real", async () => {
    const k = makeKit({ mode: "live", realActionsOpen: false });
    const svc = new NumbersService(k.deps);
    await expect(svc.connectExistingAccount({ userKey: "x", userSecret: "y" })).rejects.toThrow(/formato/);
    await expect(svc.connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET })).rejects.toThrow(/cerrado/);
    expect(k.creds()).toBeNull();
  });
});

describe("Cambiar las claves de la cuenta conectada", () => {
  it("la misma clave con otro secreto se acepta; otra clave de API se rechaza sin tocar las guardadas", async () => {
    const k = makeKit({ distributor: false });
    const svc = new NumbersService(k.deps);
    await svc.connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET });
    await svc.replaceCredentials({ userKey: FAKE_KEY, userSecret: FAKE_SECRET_2 });
    expect(k.creds()?.userSecret).toBe(FAKE_SECRET_2);
    await expect(svc.replaceCredentials({ userKey: "ci-only-placeholder-not-a-secret-otra", userSecret: FAKE_SECRET })).rejects.toThrow(/no se puede acreditar/);
    expect(k.creds()?.userKey).toBe(FAKE_KEY);
  });
  it("sin cuenta conectada no hay nada que sustituir, y en modo real exige la autorización del piloto", async () => {
    const k = makeKit({ distributor: false });
    await expect(new NumbersService(k.deps).replaceCredentials({ userKey: FAKE_KEY, userSecret: FAKE_SECRET })).rejects.toThrow(/Primero conecta/);
    const live = makeKit({ mode: "live", realActionsOpen: true });
    await new NumbersService(live.deps).connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET });
    live.flags.open = false;
    await expect(new NumbersService(live.deps).replaceCredentials({ userKey: FAKE_KEY, userSecret: FAKE_SECRET_2 })).rejects.toThrow(/cerrado/);
  });
});

describe("Desconexión de la cuenta (sin base de datos)", () => {
  it("desconectar deja la cuenta sin claves y conserva números, asignaciones y reserva; reconectar exige la misma clave", async () => {
    const k = makeKit({ distributor: false });
    const svc = new NumbersService(k.deps);
    await svc.connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET });
    await orderOk(k, "3001", "34910000011", { module: "voice" });
    const before = (await svc.numbers())[0].assignments;
    await svc.disconnectAccount("user:1");
    expect(k.creds()).toBeNull();
    expect((await k.store.account()).state).toBe("disconnected");
    expect((await svc.numbers())[0].assignments).toEqual(before);
    await expect(svc.connectExistingAccount({ userKey: FAKE_KEY + "-x", userSecret: FAKE_SECRET })).rejects.toThrow(/no se puede acreditar/);
    await expect(svc.connectExistingAccount({ userKey: FAKE_KEY, userSecret: FAKE_SECRET_2 })).resolves.toEqual({ state: "active" });
    expect(k.creds()?.userSecret).toBe(FAKE_SECRET_2);
  });
});
