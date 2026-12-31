/**
 * API tRPC de la integración común de Zadarma (namespace `zadarma`): «Mis números», alta de cuenta, y los recorridos de Voice,
 * WhatsApp AI, Centralita y SMS. Cada procedimiento comprueba la licencia de SU módulo (no hay una capacidad nueva en el
 * catálogo: Voice y Centralita usan `voice-ai`, WhatsApp usa `whatsapp-ai`, SMS además requiere ZADARMA_SMS_ENABLED) y que la
 * integración esté encendida (ZADARMA_MODE). Nunca devuelve claves. Un recurso solo se ve y se toca dentro de la empresa en
 * curso (cada empresa tiene su propia base).
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, protectedProcedure, router, staffProcedure } from "../_core/trpc";
import { isCorporateInternal } from "../_core/licenseClass/access";
import { checkRbacOrLegacy } from "../_core/rbac";
import { managementAllowed } from "../internalTenants/corporateManagement";
import { TELEPHONY_MANAGE } from "../internalTenants/telephonyPermissions";
import { DOC_TYPES, ZADARMA_MODULES, ZADARMA_WEBHOOK_PATH, type ZadarmaModule } from "../../shared/zadarma";
import { ZADARMA_MATRIX } from "../../shared/zadarmaMatrix";
import { integrationHealth, recordSync } from "../_core/credentials/health";
import { CallsService } from "./calls";
import { PhoneDeskService } from "./phoneDesk";
import { contactsWithPhone, searchContacts } from "./contacts";
import { RoutingService } from "./routing";
import type { RoutingDraft } from "../../shared/phoneRouting";
import { normalizePhone } from "../clientImport";
import { CallUsageService } from "./callUsage";
import { getAllUsers } from "../db";
import { ZadarmaServiceError } from "./deps";
import { DocumentsService } from "./documents";
import { NumbersService } from "./numbers";
import { OnboardingService, TELEPHONY_SERVICES, type Externals } from "./onboarding";
import { getVoiceSetup, defaultVoiceSetupDeps } from "../voiceSetup";
import { whatsappService } from "../whatsappCloud/runtime";
import { CatalogService } from "./catalog";
import { WebPhoneService } from "./webPhone";
import { PbxService, QUEUE_STRATEGIES } from "./pbx";
import { connectChannel, isPartnerOperator, moduleAccess, partnerDeps, partnerRegistrationOpen, simulatedScenario, zadarmaDeps, zadarmaMode } from "./runtime";
import { PartnerService, requestConnect, tenantSpainJourney } from "./partnerClients";
import { TENANT_SLUG_RE } from "../../shared/zadarmaSocios";
import { SIM_CONFIRM_CODE } from "./simulated";
import { SmsService } from "./sms";
import { ZadarmaNotInstalled } from "./store";
import { checkPhoneSchema } from "./schemaReady";
import { voiceBridgePlan } from "./voiceBridge";
import { SipCredentialsService } from "./sipCredentials";
import { readyForWebhook } from "./webhookReadiness";
import { receptionLicensed } from "../receptionAi/runtime";
import { TenantDbReceptionStore } from "../receptionAi/store";

const CODES: Record<ZadarmaServiceError["code"], TRPCError["code"]> = {
  invalid_input: "BAD_REQUEST", not_found: "NOT_FOUND", precondition: "PRECONDITION_FAILED", forbidden: "FORBIDDEN", conflict: "CONFLICT", unavailable: "BAD_GATEWAY",
};

async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ZadarmaServiceError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof ZadarmaNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

/**
 * Comprobación automática de la conexión: cada lectura o sincronización REAL con el proveedor deja constancia del
 * resultado (sin datos de la cuenta ni secretos: solo un mensaje fijo). Es lo que Elephant Connect usa para decir
 * «Activo» o «Activado»: una configuración confirmada a mano no basta si el proveedor no responde.
 */
async function tracked<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    const r = await fn();
    await recordSync("zadarma", true, `${what}: correcta`).catch(() => undefined);
    return r;
  } catch (e) {
    await recordSync("zadarma", false, `${what}: no se pudo completar`).catch(() => undefined);
    throw e;
  }
}

/** Abre el procedimiento si alguno de los módulos indicados está licenciado y la integración encendida. */
const gate = (modules: ZadarmaModule[], setup = false) => async ({ type }: { type: string }) => {
  if (zadarmaMode() === "off") throw new TRPCError({ code: "FORBIDDEN", message: "La telefonía no está disponible en esta instalación." });
  const acc = await moduleAccess(type === "mutation", { setup });
  const ok = modules.some((m) => acc[m].allowed);
  if (!ok) throw new TRPCError({ code: "FORBIDDEN", message: acc[modules[0]].reason ?? "No está incluido en tu plan." });
};
/**
 * Procedimientos de CONFIGURACIÓN (conectar la cuenta del proveedor, consultar el catálogo, ver el estado): se abren también con la
 * licencia contratada y pendiente de configurar, como en el resto de módulos Connect (ver setupAccess.ts). Nada que asigne números,
 * pida numeración, aplique la centralita, envíe SMS o llame: eso exige la licencia activa.
 */
const adminSetup = (...modules: ZadarmaModule[]) => adminProcedure.use(async ({ type, next }) => { await gate(modules, true)({ type }); return next(); });
const staffSetup = (...modules: ZadarmaModule[]) => staffProcedure.use(async ({ type, next }) => { await gate(modules, true)({ type }); return next(); });
const adminFor = (...modules: ZadarmaModule[]) => adminProcedure.use(async ({ type, next }) => { await gate(modules)({ type }); return next(); });
const staffFor = (...modules: ZadarmaModule[]) => staffProcedure.use(async ({ type, next }) => { await gate(modules)({ type }); return next(); });
const ANY = [...ZADARMA_MODULES] as ZadarmaModule[];
/**
 * Gestionar las CREDENCIALES de la cuenta de telefonía (sustituir las claves, desconectar la cuenta) es de quien tiene centralita, voz o
 * SMS. WhatsApp AI solo consulta y elige un número compatible: no administra la cuenta de una centralita ajena a su producto.
 */
const ACCOUNT_ADMIN = ZADARMA_MODULES.filter((m) => m !== "whatsapp") as ZadarmaModule[];
/**
 * Los procedimientos comunes de «Mis números» no bastan con tener acceso a ALGÚN módulo: si la petición nombra un módulo
 * (asignar, quitar, pedir un número para…), se exige la licencia de ESE módulo.
 */
const needModule = async (module: ZadarmaModule | undefined, write: boolean) => {
  if (!module) return;
  const acc = await moduleAccess(write);
  if (!acc[module].allowed) throw new TRPCError({ code: "FORBIDDEN", message: acc[module].reason ?? "No está incluido en tu plan." });
};

const partner = () => new PartnerService(partnerDeps());
/** Programa de socios: solo la empresa operadora (la de Big Elephant), con administración y la integración encendida. */
const partnerOperator = adminProcedure.use(async ({ next }) => {
  if (!isPartnerOperator()) throw new TRPCError({ code: "FORBIDDEN", message: "El programa de socios solo lo gestiona la empresa operadora." });
  return next();
});
const numbers = () => new NumbersService(zadarmaDeps());
const calls = () => new CallsService(zadarmaDeps());
const callUsage = () => new CallUsageService(zadarmaDeps());
const sms = () => new SmsService(zadarmaDeps());
const pbx = () => new PbxService(zadarmaDeps());
const webPhone = () => new WebPhoneService(zadarmaDeps());
const fallbackRule = z.object({ action: z.enum(["voicemail", "extension", "hangup", "elea"]), destination: z.string().max(10).nullable() });
const routingDraftInput = z.object({
  mainNumber: z.string().max(30).nullable(),
  first: z.object({ extensions: z.array(z.string().max(10)).max(20), ringSeconds: z.number().int(), simultaneous: z.boolean() }),
  elea: z.object({ enabled: z.boolean(), extension: z.string().max(10).nullable(), ifFails: fallbackRule }),
  schedule: z.object({ days: z.array(z.number().int()).max(7), from: z.string().max(5), to: z.string().max(5) }),
  holidays: z.array(z.string().max(10)).max(100),
  offHours: fallbackRule, busy: fallbackRule, noAnswer: fallbackRule,
});
const routing = () => new RoutingService(zadarmaDeps());
const desk = () => new PhoneDeskService(zadarmaDeps());
const sipCreds = () => new SipCredentialsService(zadarmaDeps());
const docs = () => new DocumentsService(zadarmaDeps());
const catalog = () => new CatalogService(zadarmaDeps());
/** Tras subir o comprobar documentos, el número vinculado puede haber cambiado de estado en Zadarma: se refleja ya (solo lectura; un fallo aquí no invalida la subida). */
const syncAfterDocs = () => numbers().syncNumbers().then(() => undefined, () => undefined);

/** Estado de las conexiones ajenas a Zadarma (datos propios, sin llamar a Meta ni al motor de voz). */
const externals: Externals = {
  whatsappConnected: async () => (await whatsappService().status()).stage === "connected",
  voiceEngineReady: async () => (await getVoiceSetup(await defaultVoiceSetupDeps())).ready,
  voiceAssistantReady: async () => !!(await getVoiceSetup(await defaultVoiceSetupDeps())).assistant.id,
  providerHealth: async () => {
    const h = await integrationHealth();
    if (!h.available) return null;
    const z = h.providers.find((p) => p.provider === "zadarma");
    return z ? z.connection === "connected" : null;
  },
  providerAgeMs: async () => {
    const h = await integrationHealth();
    const at = h.available ? h.providers.find((p) => p.provider === "zadarma")?.stateAt : null;
    return at ? Math.max(0, Date.now() - Date.parse(at)) : null;
  },
  receptionLicensed: () => receptionLicensed(false),
  receptionPendingSetup: () => receptionLicensed(false, { setup: true }),
  receptionReady: async () => (await new TenantDbReceptionStore().settings()).enabled,
};
const onboarding = () => new OnboardingService(zadarmaDeps(), externals);

const moduleEnum = z.enum(ZADARMA_MODULES);
const id = z.number().int().positive();
const holder = z.object({
  kind: z.enum(["company", "individual"]), name: z.string().min(1).max(160), taxId: z.string().min(3).max(40), email: z.string().email().max(160), phone: z.string().max(30).nullable(),
  address: z.string().min(1).max(200), city: z.string().min(1).max(100), postalCode: z.string().min(1).max(20), country: z.string().length(2),
});
const docHolder = z.object({
  salutation: z.enum(["MR", "MS", "COMPANY"]), firstName: z.string().max(80), lastName: z.string().max(80), organization: z.string().max(160).nullish(), organizationRegNumber: z.string().max(60).nullish(),
  nationality: z.string().max(2).nullish(), typeOfId: z.enum(["PASSPORT", "DNI", "NIE", "RESIDENCE_PERMIT", "NATIONAL_ID_CARD", "BUSINESS_REGISTRATION"]).nullish(), idNumber: z.string().max(40).nullish(),
  email: z.string().max(160), phone: z.string().max(30), country: z.string().max(2), city: z.string().max(100), address: z.string().max(200), zipCode: z.string().max(20), street: z.string().max(120), buildingNumber: z.string().max(20),
});

const pbxConfig = z.object({
  mainNumber: z.string().regex(/^\+\d{8,15}$/).nullable(),
  greeting: z.object({ text: z.string().max(400) }),
  extensions: z.array(z.object({ number: z.string().max(3), name: z.string().max(60) })).max(50),
  groups: z.array(z.object({ id: z.string().max(40), name: z.string().max(60), members: z.array(z.string().max(3)).max(50), strategy: z.enum(QUEUE_STRATEGIES), ringSeconds: z.number().int() })).max(10),
  fallback: z.object({ type: z.enum(["voicemail", "phone", "extension", "hangup"]), destination: z.string().max(30).nullable() }),
  voiceTransfer: z.object({ destination: z.string().max(30).nullable(), message: z.string().max(200).nullable() }),
});

export const zadarmaRouter = router({
  // Menú del panel: ¿está encendida la telefonía en esta instalación? (sin datos; la licencia de cada módulo la comprueba cada procedimiento)
  status: staffProcedure.query(async () => ({ enabled: zadarmaMode() !== "off" })),
  // ── Punto común ──────────────────────────────────────────────────────────────────
  // Informa a la interfaz de si la persona puede gestionar la telefonía (no es una barrera: la guarda es del servidor, `corporateTelephonyGate`)
  permissions: protectedProcedure.query(async ({ ctx }) => {
    const internal = await isCorporateInternal();
    // Licencia de telefonía (Phone o Voice) de la empresa, independiente del permiso; si no se puede comprobar, se informa como no activa
    const acc = await moduleAccess(false, { setup: true }).catch(() => null);
    const licensed = !!acc && (acc.pbx.allowed || acc.voice.allowed || acc.sms.allowed);
    const licenseReason = licensed ? null : (acc?.pbx.reason ?? acc?.voice.reason ?? null);
    const caps = ctx.corporate?.caps;
    // Sin sesión corporativa, o con una sin ninguna capacidad vigente (cookie ausente, ajena, caducada, persona desactivada o plano de control sin respuesta), no se puede verificar
    const session = !internal ? "not_applicable" : caps && caps.size > 0 && ctx.corporate?.verified !== false ? "verified" : "unverifiable";
    const canManage = !internal || managementAllowed(ctx.corporate, TELEPHONY_MANAGE);
    // El permiso no sustituye al rol de panel (sin escalada): quien no administra el panel no ve acciones administrativas inutilizables
    const panelAdmin = !internal || (await checkRbacOrLegacy(ctx.user.id, ctx.user.role as string, "settings.manage", ["admin"]).catch(() => false));
    const state = internal && session === "unverifiable" ? "session_unverifiable" : !canManage ? "no_capability" : !panelAdmin ? "no_panel_role" : !licensed ? "no_license" : "ok";
    return { restricted: internal, canManage, panelAdmin, licensed, licenseReason, session, state } as const;
  }),
  overview: adminSetup(...ANY).query(() =>
    handle(async () => {
      const d = zadarmaDeps();
      const n = numbers();
      const [account, list, access] = await Promise.all([n.account(), n.numbers(), moduleAccess(false)]);
      const policy = await d.policy();
      return { mode: d.mode(), orderingCountries: policy.orderingCountries, modalities: policy.modalities, account: { state: account.state, confirmation: account.confirmation, balance: account.balance, currency: account.currency, realActionsOpen: account.realActionsOpen, holderEmail: account.holder?.email ?? null, simulatedCode: d.mode() === "simulated" && account.state === "pending_code" ? SIM_CONFIRM_CODE : null }, numbers: list, access, webhookUrl: d.webhookUrl(), webhookPath: ZADARMA_WEBHOOK_PATH };
    }),
  ),
  matrix: adminSetup(...ANY).query(() => ZADARMA_MATRIX),

  // ── Cuenta ───────────────────────────────────────────────────────────────────────
  registerAccount: adminSetup(...ANY).input(holder).mutation(({ input }) => handle(() => numbers().registerAccount(input))),
  connectExistingAccount: adminSetup(...ANY).input(z.object({ userKey: z.string().min(8).max(128), userSecret: z.string().min(8).max(128) })).mutation(({ input }) => handle(() => tracked("Vinculación de la cuenta", () => numbers().connectExistingAccount(input)))),
  replaceCredentials: adminSetup(...ACCOUNT_ADMIN).input(z.object({ userKey: z.string().min(8).max(128), userSecret: z.string().min(8).max(128) })).mutation(({ input }) => handle(() => numbers().replaceCredentials(input))),
  disconnectAccount: adminSetup(...ACCOUNT_ADMIN).mutation(({ ctx }) => handle(() => numbers().disconnectAccount(`user:${ctx.user.id}`))),
  confirmAccount: adminSetup(...ANY).input(z.object({ code: z.string().min(4).max(20) })).mutation(({ input }) => handle(() => numbers().confirmAccount(input.code))),
  refreshAccount: adminSetup(...ANY).mutation(() => handle(() => tracked("Lectura de la cuenta", () => numbers().refreshAccount()))),
  refreshBalance: adminSetup(...ANY).mutation(() => handle(() => tracked("Lectura del saldo", () => numbers().refreshBalance()))),

  // ── Catálogo y pedidos ───────────────────────────────────────────────────────────
  destinations: adminSetup(...ANY).input(z.object({ country: z.string().length(2).default("ES") })).query(({ input }) => handle(() => numbers().destinations(input.country))),
  availableNumbers: adminFor(...ANY).input(z.object({ directionId: z.string().max(40), mask: z.string().max(10).optional() })).query(({ input }) => handle(() => numbers().availableNumbers(input.directionId, input.mask))),
  orderNumber: adminFor(...ANY)
    .input(z.object({ directionId: z.string().max(40), numberId: z.string().max(80), e164: z.string().regex(/^\+\d{6,15}$/), country: z.string().length(2).optional(), period: z.enum(["month", "3month"]).optional(), receiveSms: z.boolean().optional(), docGroupId: id.optional(), module: moduleEnum.optional() }))
    .use(async ({ input, next }) => { await needModule(input.module, true); return next(); })
    .mutation(({ ctx, input }) => handle(() => numbers().orderNumber({ ...input, actor: ctx.user.id }))),
  reconcileOrder: adminFor(...ANY).input(z.object({ id })).mutation(({ input }) => handle(() => numbers().reconcileOrder(input.id))),
  orders: adminFor(...ANY).query(() => handle(() => zadarmaDeps().store.orders())),

  // ── Mis números ──────────────────────────────────────────────────────────────────
  numbers: staffSetup(...ANY).query(() => handle(() => numbers().numbers())),
  syncNumbers: adminSetup(...ANY).mutation(() => handle(() => tracked("Sincronización de números", () => numbers().syncNumbers()))),
  assign: adminFor(...ANY).input(z.object({ numberId: id, module: moduleEnum, target: z.string().max(160).nullable().default(null), confirmReplace: z.boolean().default(false) })).use(async ({ input, next }) => { await needModule(input.module, true); return next(); }).mutation(({ ctx, input }) => handle(() => numbers().assign(input.numberId, input.module, input.target, ctx.user.id, { confirmReplace: input.confirmReplace }))),
  unassign: adminFor(...ANY).input(z.object({ numberId: id, module: moduleEnum })).use(async ({ input, next }) => { await needModule(input.module, true); return next(); }).mutation(({ input }) => handle(() => numbers().unassign(input.numberId, input.module))),
  setAutorenew: adminFor(...ANY).input(z.object({ numberId: id, on: z.boolean() })).mutation(({ input }) => handle(() => numbers().setAutorenew(input.numberId, input.on))),
  suggestions: adminFor(...ANY).input(z.object({ module: moduleEnum })).use(async ({ input, next }) => { await needModule(input.module, false); return next(); }).query(({ input }) => handle(() => numbers().suggestionsFor(input.module))),

  // ── Documentación del titular (grupos de documentos) ─────────────────────────────
  docRequirements: adminFor(...ANY).input(z.object({ country: z.string().length(2).default("ES"), directionId: z.string().max(40) })).query(({ input }) => handle(() => docs().requirements(input.country, input.directionId))),
  docGroups: adminFor(...ANY).query(() => handle(() => docs().list())),
  createDocGroup: adminFor(...ANY).input(z.object({ directionId: z.string().max(40), holder: docHolder, country: z.string().length(2).default("ES") })).mutation(({ ctx, input }) => handle(() => docs().create(input.directionId, input.holder, ctx.user.id, input.country))),
  updateDocGroup: adminFor(...ANY).input(z.object({ id, holder: docHolder })).mutation(({ input }) => handle(() => docs().update(input.id, input.holder))),
  // El archivo viaja en base64 (hasta 6 MB) y no se guarda en Elephant: se envía a Zadarma.
  uploadDoc: adminFor(...ANY).input(z.object({ id, type: z.enum(DOC_TYPES), fileName: z.string().min(1).max(200), dataBase64: z.string().min(8).max(8_800_000) })).mutation(({ input }) => handle(async () => { const g = await docs().upload(input.id, input.type, input.fileName, input.dataBase64); await syncAfterDocs(); return g; })),
  /** Solo en el recorrido simulado: hace que «Zadarma» termine de revisar el grupo (aprobado o rechazado) y refleja el resultado. */
  simulateReview: adminFor(...ANY).input(z.object({ id, verdict: z.enum(["approve", "reject"]) })).mutation(({ input }) =>
    handle(async () => {
      if (zadarmaMode() !== "simulated") throw new TRPCError({ code: "FORBIDDEN", message: "Solo disponible en el recorrido de prueba." });
      const g = await zadarmaDeps().store.docGroup(input.id);
      if (!g?.providerGroupId) throw new TRPCError({ code: "NOT_FOUND", message: "Grupo de documentos no encontrado." });
      simulatedScenario().reviewGroup(g.providerGroupId, input.verdict);
      const group = await docs().refresh(input.id);
      await numbers().syncNumbers();
      return group;
    })),
  refreshDocGroup: adminFor(...ANY).input(z.object({ id })).mutation(({ input }) => handle(async () => { const g = await docs().refresh(input.id); await syncAfterDocs(); return g; })),

  // ── Asistente y panel de telefonía ───────────────────────────────────────────────
  onboarding: adminSetup(...ANY).query(() => handle(async () => onboarding().view(await moduleAccess(false), await moduleAccess(false, { setup: true })))),
  saveOnboarding: adminSetup(...ANY)
    .input(z.object({ accountPath: z.enum(["existing", "create"]).nullable().optional(), numberPath: z.enum(["have", "new", "compatible"]).nullable().optional(), compatibleNumber: z.string().max(30).nullable().optional(), waitingForNumber: z.boolean().optional(), invitationSent: z.boolean().optional(), catalogViewed: z.boolean().optional(), contractedOnProvider: z.boolean().optional(), services: z.array(z.enum(TELEPHONY_SERVICES)).max(TELEPHONY_SERVICES.length).optional() }))
    .mutation(({ input }) => handle(async () => onboarding().save(input, await moduleAccess(true)))),
  /** Programa de socios: entrega el enlace para que la empresa se registre ella misma en el proveedor. No contrata ni atribuye comisión. */
  partnerRegistrationLink: adminSetup(...ANY).mutation(() => handle(() => onboarding().registrationLink())),
  // ── Catálogo de numeración y tarifas (solo lectura; la contratación la hace la propia empresa en el proveedor) ──
  catalogCountries: adminSetup(...ANY).query(() => handle(() => catalog().countries())),
  catalogDestinations: adminSetup(...ANY).input(z.object({ country: z.string().length(2) })).query(({ input }) => handle(() => catalog().destinations(input.country))),
  catalogTariffs: adminSetup(...ANY).input(z.object({ currency: z.string().length(3).default("EUR") }).optional()).query(({ input }) => handle(() => catalog().tariffs(input?.currency ?? "EUR"))),
  /** ¿Se puede registrar ya el aviso de llamadas? Motivos concretos si no (numeración sincronizada, cuenta, autorización). Solo lectura. */
  webhookReadiness: adminSetup(...ANY).query(() => handle(() => readyForWebhook(zadarmaDeps()))),
  checkServices: adminSetup(...ANY).mutation(() => handle(() => tracked("Comprobación de servicios", async () => onboarding().check(await moduleAccess(true), await moduleAccess(true, { setup: true }))))),
  /** Solo en el recorrido de prueba: simula que el cliente contrata un número directamente en Zadarma. */
  simulateExternalContract: adminSetup(...ANY).input(z.object({ e164: z.string().regex(/^\+34\d{9}$/).optional() }).optional()).mutation(({ input }) =>
    handle(async () => {
      if (zadarmaMode() !== "simulated") throw new TRPCError({ code: "FORBIDDEN", message: "Solo disponible en el recorrido de prueba." });
      return onboarding().simulateExternalContract(simulatedScenario(), input?.e164);
    })),
  panel: adminSetup(...ANY).query(() => handle(async () => onboarding().panel(await moduleAccess(false), await moduleAccess(false, { setup: true })))),
  refreshPanel: adminSetup(...ANY).mutation(() => handle(() => onboarding().refreshPanel())),
  setLowBalanceThreshold: adminSetup(...ANY).input(z.object({ value: z.number().min(0).max(100000).nullable() })).mutation(({ input }) => handle(() => onboarding().setLowBalanceThreshold(input.value))),
  /** Ocho estados independientes y el estado general de Elephant Voice con su detalle (solo lectura). */
  diagnosis: adminSetup(...ANY).query(() => handle(async () => onboarding().diagnosis(await moduleAccess(false), await moduleAccess(false, { setup: true })))),
  voiceChecks: adminFor("voice").query(() => handle(async () => onboarding().voiceChecks(await moduleAccess(false)))),

  // ── Programa de socios (reseller) y recorrido de España ─────────────────────────────
  /** Recorrido de contratación de España visto desde la propia empresa: qué se ha hecho y qué le toca a cada parte. Solo datos de esta empresa. */
  spainJourney: adminSetup(...ANY).query(() => handle(() => {
    const d = zadarmaDeps();
    return tenantSpainJourney(d, (facts) => connectChannel().sync({ tenantId: d.tenantId(), service: "telephony", by: d.tenantId(), facts }).then(() => undefined));
  })),
  /** La empresa pide Elephant Connect (telefonía): se anota en el registro central de solicitudes, sin duplicar. No contrata ni cobra nada. */
  requestConnect: adminSetup(...ANY).input(z.object({ locale: z.enum(["es", "de"]).default("es") }).optional()).mutation(({ ctx, input }) => handle(() => requestConnect(zadarmaDeps(), connectChannel(), ctx.user as { name?: string | null; email?: string | null }, input?.locale ?? "es"))),
  /** ¿Es esta empresa la operadora del programa de socios? (solo para mostrar el acceso; cada procedimiento lo comprueba por su cuenta). */
  partnerAccess: adminProcedure.query(() => ({ operator: isPartnerOperator(), registrationOpen: isPartnerOperator() && partnerRegistrationOpen(), mode: zadarmaMode() })),
  partnerAccount: partnerOperator.query(() => handle(() => partner().account())),
  partnerClients: partnerOperator.input(z.object({ page: z.number().int().min(1).max(1000).default(1) }).optional()).query(({ input }) => handle(() => partner().clients(input?.page ?? 1))),
  partnerLinkClient: partnerOperator.input(z.object({ tenantSlug: z.string().regex(TENANT_SLUG_RE), providerUserId: z.string().regex(/^\d{1,12}$/) })).mutation(({ ctx, input }) => handle(() => partner().link(input, ctx.user.id))),
  /** Registra a un cliente como cliente asociado. En modo real exige además el interruptor ZADARMA_PARTNER_REGISTRATION=1 y la autorización de acciones reales. */
  partnerRegisterClient: partnerOperator
    .input(z.object({
      tenantSlug: z.string().regex(TENANT_SLUG_RE), email: z.string().email().max(255), firstName: z.string().min(1).max(80), lastName: z.string().max(80).optional(), organization: z.string().max(160).optional(),
      country: z.string().length(2).default("ES"), city: z.string().max(100).optional(), phone: z.string().max(30).optional(), language: z.enum(["es", "de", "en"]).default("es"), confirm: z.literal(true),
    }))
    .mutation(({ ctx, input }) => handle(() => partner().register(input, { confirm: input.confirm, by: ctx.user.id }))),
  partnerConfirmCode: partnerOperator.input(z.object({ tenantSlug: z.string().regex(TENANT_SLUG_RE), code: z.string().min(4).max(20), confirm: z.literal(true) })).mutation(({ input }) => handle(() => partner().confirmWithCode(input.tenantSlug, input.code, { confirm: input.confirm }))),
  partnerRefreshClient: partnerOperator.input(z.object({ tenantSlug: z.string().regex(TENANT_SLUG_RE) })).mutation(({ input }) => handle(() => partner().refresh(input.tenantSlug))),
  partnerSync: partnerOperator.mutation(() => handle(() => partner().sync())),

  // ── WhatsApp AI ──────────────────────────────────────────────────────────────────
  whatsappStep: adminFor("whatsapp").query(() => handle(() => numbers().whatsappStep())),

  // ── Voice ────────────────────────────────────────────────────────────────────────
  voicePlan: adminFor("voice").input(z.object({ numberId: id, assistantId: z.string().max(80).nullable().default(null) })).query(({ input }) =>
    handle(async () => {
      const d = zadarmaDeps();
      const num = await d.store.number(input.numberId);
      if (!num) throw new ZadarmaServiceError("not_found", "Número no encontrado.");
      const cfg = await pbx().get();
      const sip = await sipCreds().status();
      return { simulated: d.mode() === "simulated", plan: voiceBridgePlan({ number: num.e164, assistantId: input.assistantId, sipLogin: sip.login, transferTo: cfg.config.voiceTransfer.destination, transferMessage: cfg.config.voiceTransfer.message }), assigned: num.assignments.some((a) => a.module === "voice") };
    }),
  ),

  // Credenciales SIP de la extensión (separadas de las claves de la API). La respuesta NUNCA lleva la contraseña.
  sipStatus: adminFor("voice").query(() => handle(() => sipCreds().status())),
  saveSipCredentials: adminFor("voice").input(z.object({ pbxId: z.string().max(10), extension: z.string().max(5), password: z.string().max(64) })).mutation(({ ctx, input }) => handle(() => sipCreds().save(input, `user:${ctx.user.id}`))),
  clearSipCredentials: adminFor("voice").mutation(({ ctx }) => handle(() => sipCreds().clear(`user:${ctx.user.id}`))),

  saveVoiceTransfer: adminFor("voice").input(z.object({ destination: z.string().max(30).nullable(), message: z.string().max(200).nullable() })).mutation(({ ctx, input }) => handle(() => pbx().saveVoiceTransfer(input.destination, input.message, ctx.user.id))),

  // ── Centralita ───────────────────────────────────────────────────────────────────
  pbx: adminFor("pbx").query(() => handle(() => pbx().get())),
  savePbx: adminFor("pbx").input(pbxConfig).mutation(({ ctx, input }) => handle(() => pbx().save(input, ctx.user.id))),
  applyPbx: adminFor("pbx").mutation(() => handle(() => pbx().apply())),
  pbxAuthorization: adminFor("pbx").query(() => handle(() => pbx().authorization())),
  authorizePbx: adminFor("pbx").input(z.object({ holderName: z.string().max(120), confirmed: z.literal(true) })).mutation(({ ctx, input }) => handle(() => pbx().authorize(input.holderName, ctx.user.id))),
  revokePbxAuthorization: adminFor("pbx").mutation(({ ctx }) => handle(() => pbx().revokeAuthorization(ctx.user.id))),
  webPhoneKey: adminFor("pbx").input(z.object({ extension: z.string().max(3) })).mutation(({ input }) => handle(() => pbx().webPhoneKey(input.extension))),
  // Teléfono web (widget oficial de Zadarma): ajustes solo administración; sesión e identificación para el personal con acceso a la Centralita.
  webPhoneSettings: adminFor("pbx").query(() => handle(() => webPhone().settings())),
  configureWebPhone: adminFor("pbx").input(z.object({ enabled: z.boolean(), extension: z.string().max(3).nullable(), sipAccount: z.string().max(10).nullable().optional(), userExtensions: z.record(z.string().max(10), z.string().max(3)).optional() })).mutation(({ ctx, input }) => handle(() => webPhone().configure(input, ctx.user.id))),
  webPhoneWebrtcStatus: adminFor("pbx").input(z.object({ domain: z.string().max(253) })).query(({ input }) => handle(() => pbx().webrtcStatus(input.domain))),
  webPhoneAuthorizeHost: adminFor("pbx").input(z.object({ domain: z.string().max(253) })).mutation(({ input }) => handle(() => pbx().webrtcEnsureDomain(input.domain))),
  importPbxExtensions: adminFor("pbx").mutation(({ ctx }) => handle(() => pbx().importExtensionsFromProvider(ctx.user.id))),
  webPhoneCallHookStatus: adminFor("pbx").query(() => handle(() => pbx().callWebhookStatus())),
  webPhoneRegisterCallHook: adminFor("pbx").mutation(() => handle(() => pbx().registerCallWebhook())),
  webPhoneSession: staffFor("pbx").query(({ ctx }) => handle(() => webPhone().session(ctx.user.id))),
  webPhoneStaff: adminFor("pbx").query(() => handle(async () => (await getAllUsers()).filter((u) => !["user", "partner_admin", "partner_user", "supplier", "gestoria"].includes(String(u.role))).map((u) => ({ id: u.id, name: u.name ?? u.email ?? `#${u.id}`, email: u.email ?? null })))),
  webPhoneIdentify: staffFor("pbx").input(z.object({ number: z.string().max(30) })).query(({ input }) => handle(() => webPhone().identify(input.number))),
  calls: staffFor("pbx").input(z.object({ limit: z.number().int().min(1).max(200).default(50), missedOnly: z.boolean().default(false), did: z.string().max(30).optional() }).optional()).query(({ input }) => handle(() => calls().list(input ?? {}))),
  // Revisión de discrepancias del consumo de llamadas (informativo, sin facturación). Solo administración, con módulo de telefonía en vigor.
  usageConflicts: adminFor("pbx").query(() => handle(() => callUsage().conflicts())),
  // Consumo registrado del periodo (mes natural en UTC, últimos 30 días o todo), siempre desde el registro persistido de la empresa
  usageReport: adminFor("pbx")
    .input(z.object({ period: z.enum(["month", "last30", "all"]).default("month") }).optional())
    .query(({ input }) => handle(() => {
      const now = new Date();
      const p = input?.period ?? "month";
      const from = p === "month" ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString() : p === "last30" ? new Date(now.getTime() - 30 * 86_400_000).toISOString() : undefined;
      return callUsage().figures({ from });
    })),
  usageReviews: adminFor("pbx").input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => handle(() => callUsage().reviews(input?.limit ?? 50))),
  usageResolve: adminFor("pbx")
    .input(z.object({ callKey: z.string().min(1).max(80), choose: z.enum(["accepted", "candidate"]), reason: z.string().min(1).max(600), expectedRevision: z.number().int().min(0) }))
    .mutation(({ ctx, input }) => handle(() => callUsage().resolve({ ...input, by: { id: ctx.user.id, name: ctx.user.name ?? null } }))),
  // Puesto de trabajo de Elephant Phone (resumen, historial comercial, pendientes). Lectura y seguimiento: personal de la empresa.
  // ¿Está el esquema de la empresa listo para la centralita? Nunca falla: la pantalla lo consulta ANTES de pedir datos.
  phoneSchema: staffFor("pbx").query(() => checkPhoneSchema()),
  deskOverview: staffFor("pbx").query(() => handle(() => desk().overview())),
  deskHistory: staffFor("pbx").input(z.object({
    since: z.string().max(40).optional(), until: z.string().max(40).optional(), direction: z.enum(["in", "out", "internal"]).optional(),
    result: z.enum(["answered", "missed", "ai", "internal", "other"]).optional(), extension: z.string().max(10).optional(), ai: z.boolean().optional(), limit: z.number().int().min(1).max(300).optional(),
  }).default({})).query(({ input }) => handle(() => desk().history(input))),
  deskPending: staffFor("pbx").input(z.object({ state: z.enum(["pending", "resolved"]).default("pending") }).default({ state: "pending" })).query(({ input }) => handle(() => desk().pending(input.state))),
  deskIncoming: staffFor("pbx").query(({ ctx }) => handle(() => desk().incoming(ctx.user.id))),
  deskTeam: staffFor("pbx").query(({ ctx }) => handle(async () => desk().team(ctx.user.id, (await getAllUsers()).filter((u) => !["user", "partner_admin", "partner_user", "supplier", "gestoria"].includes(String(u.role))).map((u) => ({ id: u.id, name: u.name ?? u.email ?? `#${u.id}` }))))),
  // Centralita efectiva leída del proveedor + diferencias con el reparto objetivo. SOLO LECTURA: no existe aquí ningún procedimiento que aplique.
  routingEffective: adminFor("pbx").query(() => handle(() => routing().effective())),
  deskSetup: staffFor("pbx").query(() => handle(() => desk().setup())),
  // Contactos: siempre el CRM de la empresa (tabla de clientes). La creación usa crm.clients.create; aquí solo se busca y se comprueban duplicados.
  deskContactSearch: staffFor("pbx").input(z.object({ q: z.string().max(80) })).query(({ input }) => handle(() => searchContacts(input.q))),
  deskContactMatches: staffFor("pbx").input(z.object({ phone: z.string().max(30) })).query(({ input }) => handle(async () => {
    const list = await contactsWithPhone(input.phone);
    return { normalized: normalizePhone(input.phone), matches: list, state: list.length === 0 ? ("none" as const) : list.length === 1 ? ("one" as const) : ("ambiguous" as const) };
  })),
  routingDraft: adminFor("pbx").query(() => handle(() => routing().draft())),
  routingSaveDraft: adminFor("pbx").input(routingDraftInput).mutation(({ ctx, input }) => handle(() => routing().saveDraft(input as RoutingDraft, ctx.user.id))),
  routingPreview: adminFor("pbx").input(routingDraftInput).mutation(({ input }) => handle(() => routing().preview(input as RoutingDraft))),
  routingApply: adminFor("pbx").input(routingDraftInput).mutation(({ ctx, input }) => handle(() => routing().apply(input as RoutingDraft, ctx.user.id))),
  // Complemento de Reception AI (Voice) de una llamada: solo lectura y tolerante a fallos. Sin Reception AI o con error, devuelve null y la telefonía sigue igual.
  deskAiComplement: staffFor("pbx", "voice").input(z.object({ callKey: z.string().min(1).max(80) })).query(async ({ input }) => {
    try {
      const { getAiComplement } = await import("../voiceCallLinkDb");
      const r = await getAiComplement(input.callKey);
      return { linkState: r.linkState, summary: r.summary, reason: r.reason, needsCallback: r.needsCallback, durationSeconds: r.durationSeconds, inferred: r.inferred === true, transferred: r.transferred === true, failed: r.failed === true };
    } catch { return null; }
  }),
  /** Llamadas de la asistente sin atención efectiva y sin vínculo con la centralita: recuperación comercial a mano. */
  deskAiUnattended: staffFor("pbx", "voice").query(async () => {
    try {
      const { listAiUnattended } = await import("../voiceCallLinkDb");
      const { TenantDbZadarmaStore } = await import("./store");
      return await listAiUnattended((await new TenantDbZadarmaStore().numbers()).map((n) => n.e164));
    } catch { return null; }
  }),
  deskAiUnattendedDone: staffFor("pbx", "voice").input(z.object({ vapiCallId: z.string().min(1).max(128) })).mutation(async ({ ctx, input }) => {
    const { markAiAttended } = await import("../voiceCallLinkDb");
    return { ok: await markAiAttended(input.vapiCallId, ctx.user.id) };
  }),
  deskNotes: staffFor("pbx").input(z.object({ callKey: z.string().min(1).max(80) })).query(({ input }) => handle(() => desk().notes(input.callKey))),
  deskAddNote: staffFor("pbx").input(z.object({ callKey: z.string().min(1).max(80), body: z.string().min(1).max(2000) })).mutation(({ ctx, input }) => handle(() => desk().addNote(input.callKey, ctx.user.id, input.body))),
  deskUpdateFollowup: staffFor("pbx").input(z.object({
    callKey: z.string().min(1).max(80), state: z.enum(["pending", "resolved"]).optional(), assignedTo: z.number().int().nullable().optional(), attempt: z.boolean().optional(), reason: z.enum(["missed", "callback", "ai", "manual"]).optional(),
  })).mutation(({ ctx, input }) => handle(() => desk().updateFollowup(input.callKey, ctx.user.id, input))),
  recording: staffFor("pbx").input(z.object({ callKey: z.string().min(1).max(80) })).mutation(({ input }) => handle(() => calls().recording(input.callKey))),
  placeCall: staffFor("pbx").input(z.object({ from: z.string().max(30), to: z.string().max(30) })).mutation(({ input }) => handle(() => calls().place(input.from, input.to))),

  // ── SMS ──────────────────────────────────────────────────────────────────────────
  smsSenders: staffFor("sms").query(() => handle(() => sms().senders())),
  smsInbox: staffFor("sms").query(() => handle(async () => ({ availability: await sms().inboxAvailable(), messages: await sms().history({ direction: "in", limit: 100 }) }))),
  smsHistory: staffFor("sms").input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => handle(() => sms().history({ limit: input?.limit ?? 50, direction: "out" }))),
  sendSms: staffFor("sms").input(z.object({ sender: z.string().max(30), recipients: z.array(z.string().max(30)).min(1).max(50), text: z.string().min(1).max(1700) })).mutation(({ ctx, input }) => handle(() => sms().send({ ...input, actor: ctx.user.id }))),
  smsTemplates: staffFor("sms").query(() => handle(() => sms().templates())),
  saveSmsTemplate: adminFor("sms").input(z.object({ name: z.string().min(1).max(80), body: z.string().min(1).max(1700) })).mutation(({ input }) => handle(() => sms().saveTemplate(input.name, input.body))),
  deleteSmsTemplate: adminFor("sms").input(z.object({ id })).mutation(({ input }) => handle(() => sms().deleteTemplate(input.id))),
});
