/**
 * Ninguna tarea de recuperación puede crear por sí misma un cargo bancario (sin base de datos).
 *
 * Todo lo que el código de `server/paymentRecovery/` importa, y cada clase de efecto que ejecuta, está enumerado aquí:
 * añadir una dependencia o un manejador obliga a revisarlo y anotarlo. La comprobación en ejecución (pasarelas
 * simuladas y red cerrada) está en paymentRecoveryMatrix.mysql.test.ts.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const DIR = path.resolve(__dirname, "paymentRecovery");
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.join(dir, e.name)] : []));
const SOURCES = [...files(DIR), path.resolve(__dirname, "onlinePaymentEffects.ts")];

/** Módulos que se pueden importar desde la recuperación. Ninguno es una pasarela. */
const ALLOWED_MODULES = [
  "drizzle-orm", "node:async_hooks", "node:crypto",
  "drizzle/schema", "shared/consent",
  "server/_core/notification", "server/_core/ops/log", "server/_core/productIdentity", "server/_core/tenant", "server/_core/tenantRegistry/scheduler", "server/_core/capi",
  "server/adapters/notification", "server/config", "server/contributionSubscriptionsDb", "server/contributionsDb", "server/db", "server/emailTemplates",
  "server/fiscalIncidents", "server/ghl", "server/inventoryDb", "server/inventoryHoldsDb", "server/loyaltyDb", "server/mail/tenantMail", "server/mailer",
  "server/onlinePaymentEffects", "server/onlineReservationFiscal", "server/paymentRevival", "server/recurringSessionsDb", "server/reservationEmails", "server/reservationUtils",
  "server/restaurantsDb", "server/shopOrdersDb", "server/tenantBrand",
  // Módulos grandes con más cosas dentro: solo con los nombres de RESTRICTED
  "server/redsys", "server/redsysRoutes", "server/routers/crm", "server/paymentsConnect/contributionPort", "server/paymentsConnect/contributionSubscriptionPort",
];

/** De estos módulos solo se admiten estos nombres (todos de lectura, apunte o correo). */
const RESTRICTED: Record<string, string[]> = {
  // Función pura: solo lee las líneas del presupuesto para saber si tiene fecha de servicio
  "server/reservationUtils": ["reservationProductFromQuoteItems"],
  "server/redsys": ["validateRedsysNotification", "getMerchantCode", "getMerchantTerminal", "RedsysNotification", "RedsysNotificationData"],
  "server/redsysRoutes": ["PaymentResult", "applyPaymentResult", "paymentEffectsPending", "applyRestaurantResult"],
  "server/routers/crm": ["checkAndConfirmInstallmentPlan", "generateInvoicePdf", "confirmQuoteOperation", "createQuoteReavExpedient", "sendConfirmationEmail", "sendInternalNotification"],
  "server/paymentsConnect/contributionPort": ["contributionEmail", "contributionOwnerNotice", "contributionSignature"],
  "server/paymentsConnect/contributionSubscriptionPort": ["contributionContactEmail", "contributionSubscriptionEmail", "subscriptionOwnerNotice", "SubscriptionMailKind"],
};

function usesOf(src: ts.SourceFile, decl: ts.Node): string[] {
  const name = decl.getText(src);
  const names: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n !== decl && n.text === name) names.push(ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n ? n.parent.name.text : "*");
    ts.forEachChild(n, visit);
  };
  visit(src);
  return names;
}

/** Nombres usados de cada módulo importado, estático o dinámico (`await import`, `const crm = () => import`). */
function importsOf(file: string): Array<{ module: string; names: string[] }> {
  const src = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const moduleName = (spec: string) => (spec.startsWith(".") ? path.relative(path.resolve(__dirname, ".."), path.resolve(path.dirname(file), spec)).replace(/\\/g, "/") : spec);
  const out: Array<{ module: string; names: string[] }> = [];
  const lazy = new Map<string, string>();
  const dynamic: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      const clause = ts.isImportDeclaration(n) ? n.importClause : undefined;
      const bindings = clause?.namedBindings ?? (ts.isExportDeclaration(n) ? n.exportClause : undefined);
      const names = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) ? bindings.elements.map((e) => (e.propertyName ?? e.name).getText()) : ["*"];
      const spec = (n.moduleSpecifier as ts.StringLiteral).text;
      if (!spec.startsWith(".") || !moduleName(spec).startsWith("server/paymentRecovery/")) out.push({ module: moduleName(spec), names: clause?.name ? [...names, "default"] : names });
    }
    if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) dynamic.push(n);
    ts.forEachChild(n, visit);
  };
  visit(src);
  for (const call of dynamic) {
    const arg = call.arguments[0];
    const module = ts.isStringLiteral(arg) ? moduleName(arg.text) : "(importación calculada)";
    if (module.startsWith("server/paymentRecovery/")) continue;
    let parent: ts.Node = call.parent;
    if (ts.isArrowFunction(parent) && ts.isVariableDeclaration(parent.parent)) {
      lazy.set(parent.parent.name.getText(), module);
      continue;
    }
    if (ts.isAwaitExpression(parent)) parent = parent.parent;
    if (ts.isParenthesizedExpression(parent)) parent = parent.parent;
    let names = ts.isPropertyAccessExpression(parent) ? [parent.name.text]
      : ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name) ? parent.name.elements.map((e) => (e.propertyName ?? e.name).getText())
        : ["*"];
    // `const rutas = await import(...)`: se miran los usos de `rutas.algo` (cualquier otro uso es `*`)
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) names = usesOf(src, parent.name);
    out.push({ module, names });
  }
  // `(await crm()).algo(...)` y `const { algo } = await crm()`
  const uses = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && lazy.has(n.expression.text) && ts.isAwaitExpression(n.parent)) {
      let p: ts.Node = n.parent.parent;
      if (ts.isParenthesizedExpression(p)) p = p.parent;
      const names = ts.isPropertyAccessExpression(p) ? [p.name.text] : ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name) ? p.name.elements.map((e) => (e.propertyName ?? e.name).getText()) : ["*"];
      out.push({ module: lazy.get(n.expression.text)!, names });
    }
    ts.forEachChild(n, uses);
  };
  uses(src);
  return out;
}

describe("la recuperación de pagos no puede crear cargos", () => {
  it("solo importa módulos y funciones revisados", () => {
    const bad: string[] = [];
    for (const file of SOURCES.filter((f) => f.startsWith(DIR))) {
      for (const { module, names } of importsOf(file)) {
        const where = `${path.relative(__dirname, file).replace(/\\/g, "/")} -> ${module}`;
        if (!ALLOWED_MODULES.includes(module)) bad.push(where);
        else for (const n of RESTRICTED[module] ? names : []) if (!RESTRICTED[module].includes(n)) bad.push(`${where}: ${n}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("ni llama por su cuenta a la red ni menciona una operación de cobro o devolución", () => {
    for (const file of SOURCES) {
      const code = fs.readFileSync(file, "utf8");
      expect(code, file).not.toMatch(/\bfetch\(|axios|https?\.request\(|new Stripe|off_session|paymentIntents|charges\.create|invoices\.pay\b|refunds\.create|checkout\.sessions|buildRedsysForm|trataPeticion|createPaymentProvider|paymentsConnect\/(gateway|service|shopPort|quotePort)|stripe\/gateway|billing\/providers|orchestrator\/payments/);
    }
  });

  it("las clases de efecto que ejecuta son exactamente las revisadas", async () => {
    const { effectHandlers } = await import("./paymentRecovery/handlers");
    expect(Object.keys(effectHandlers).sort()).toEqual([
      "contrib_owner", "contrib_thanks", "csub_canceled", "csub_failed", "csub_owner_canceled", "csub_owner_failed", "csub_owner_started", "csub_renewal", "csub_started",
      "fail_activity", "fail_holds", "fail_lead", "fail_mail", "fail_mail_shop", "fail_owner", "fail_quote",
      "mail_quote_confirm", "mail_quote_final", "mail_quote_internal", "mail_quote_phase1", "mail_quote_redsys", "mail_quote_redsys_copy", "mail_resv_company", "mail_resv_customer", "mail_shop_company", "mail_shop_customer",
      "order_activity", "order_capi", "order_discount", "order_ghl", "order_holds", "order_points", "order_stock", "owner_resv",
      "quote_activity", "quote_booking", "quote_client", "quote_ghl", "quote_order", "quote_pdf", "quote_reav",
      "rest_accounting", "rest_failed", "rest_log", "rest_owner",
      "resv_booking", "resv_client", "resv_invoice", "resv_reav", "shop_close", "shop_recurring",
    ]);
  }, 60_000);
});
