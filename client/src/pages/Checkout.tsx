/**
 * Checkout — Página de resumen de pedido antes de redirigir a Redsys
 *
 * Muestra todos los artículos del carrito, permite editar datos del cliente
 * y lanza el pago Redsys con un único formulario POST.
 */
import { useState, useEffect, useRef, useCallback } from "react";
import { supplementIdsFor } from "../../../shared/supplementCart";
import { Link, useLocation } from "wouter";
import PublicLayout from "@/components/PublicLayout";
import { useCart } from "@/contexts/CartContext";
import { useMarketingConsent } from "@/hooks/useMarketingConsent";
import { trackEvent } from "@/lib/meta-pixel/client";
import { getFbp, getFbc } from "@/lib/meta-pixel/cookies";
import { trpc } from "@/lib/trpc";
import { usePublicSite } from "@/hooks/usePublicSite";
import { useBuyerLocale, useCheckoutConfig } from "@/hooks/useBuyerLocale";
import { cartItemDate, quantityText } from "@shared/publicSite";
import { fillUiText, siteUiText } from "@shared/siteUiText";
import { consentSentenceParts } from "@shared/checkoutExtras";
import { useShownPolicies } from "@/hooks/useShownPolicies";
import { usePageTitle } from "@/components/TenantTheme";
import { Button } from "@/components/ui/button";
import {
  ShoppingCart, Calendar, Users, Tag, Trash2, ArrowLeft,
  Lock, CreditCard, AlertCircle, CheckCircle2, ChevronRight,
  Phone, Mail, User, Shield, Clock, Package, Receipt,
} from "lucide-react";
import { formatEuros } from "@shared/storefront";
import { checkoutErrorMessage, validateBuyer } from "@shared/shopOrders";
import { onlinePayable } from "@shared/purchaseState";
import RecurringSessionDates from "@/components/site/RecurringSessionDates";
import { TestSaleNotice, useTestSale } from "@/components/site/TestSale";
import { estimateCartLine, madridToday, type PricingRule } from "@shared/pricingRules";
import { useStorefront } from "@/components/StorefrontRoute";

/** Importe en formato es-ES («1.234,50 €»). */
const eur = (n: number) => formatEuros(n) ?? "0,00 €";

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Fecha del artículo; null si no tiene (productos de la tienda sin fecha): no se muestra. */
function formatDate(dateStr: string, locale: string): string | null {
  return cartItemDate(dateStr, { weekday: "long", day: "numeric", month: "long", year: "numeric" }, locale === "de" ? "de-DE" : locale === "en" ? "en-GB" : "es-ES");
}

// ─── Checkout ─────────────────────────────────────────────────────────────────

export default function Checkout() {
  const { items, totalItems, totalEstimated, removeItem, clearCart } = useCart();
  const [, navigate] = useLocation();
  // Textos de la empresa: genéricos en una pyme (tienda, pedido), los de siempre en la instalación propia
  const locale = useBuyerLocale();
  const t = siteUiText(locale);
  const { features: site, text } = usePublicSite(locale);
  const shopHref = site?.licensed && !site.store ? "/" : text.shopHref;
  usePageTitle(t.coCheckoutTitle);
  // Condiciones y participantes: solo si la empresa los ha configurado (sin configurar, el pago de siempre)
  const cfg = useCheckoutConfig();
  const policies = useShownPolicies(cfg, locale);
  const [consent, setConsent] = useState(false);
  const [participants, setParticipants] = useState<Record<string, string[]>>({});
  const hasConsent = useMarketingConsent();
  const initiateCheckoutFired = useRef(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [comments, setComments] = useState("");
  // Factura con datos fiscales (opcional)
  const [wantsInvoice, setWantsInvoice] = useState(false);
  const [nif, setNif] = useState("");
  const [billingName, setBillingName] = useState("");
  const [billingAddress, setBillingAddress] = useState("");
  // La confirmación por correo solo se promete si llega al comprador (no en la prueba gratuita)
  const { storefront } = useStorefront();
  const isTestSale = useTestSale();
  const buyerEmails = site?.licensed ? storefront?.buyerEmails === true : true;
  const QtyIcon = site?.licensed ? Package : Users;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Promo code
  const [promoInput, setPromoInput] = useState("");
  const [promoData, setPromoData] = useState<{ id: number; code: string; discountType: "percent" | "fixed"; discountPercent: number; discountAmount: number } | null>(null);
  const validatePromo = trpc.discounts.validate.useMutation({
    onSuccess: (data) => {
      setPromoData({ id: data.id, code: data.code, discountType: data.discountType, discountPercent: data.discountPercent, discountAmount: data.discountAmount });
    },
    onError: (e) => {
      setPromoData(null);
      setErrors(p => ({ ...p, promo: e.message }));
    },
  });
  // Promociones de la empresa (reglas de precios Business, canal web) de cada producto: precio final y ahorro antes del
  // cupón con el mismo motor que el servidor, que recalcula siempre el importe al pagar.
  const slugs = Array.from(new Set(items.map((i) => i.productSlug).filter((s): s is string => !!s)));
  const productQueries = trpc.useQueries((t) => slugs.map((slug) => t.public.getExperienceBySlug({ slug }, { retry: false, staleTime: 60_000 })));
  const today = madridToday();
  const ruleLines = items.map((item) => {
    const product = productQueries[slugs.indexOf(item.productSlug ?? "")]?.data as { id: number; categoryId: number | null; pricingRules?: PricingRule[] } | undefined;
    if (!product || product.id !== item.productId || !product.pricingRules?.length) return null;
    const extras = item.extras.reduce((s, e) => s + e.price * e.quantity, 0);
    return estimateCartLine(product.pricingRules, { productId: item.productId, categoryId: product.categoryId ?? null, unitPrice: item.pricePerPerson, quantity: item.people, serviceDate: item.bookingDate, lineTotal: item.estimatedTotal - extras }, today);
  });
  const ruleSavings = Math.round(ruleLines.reduce((s, l) => s + (l?.savings ?? 0), 0) * 100) / 100;
  const subtotalAfterRules = Math.max(0, Math.round((totalEstimated - ruleSavings) * 100) / 100);
  const promoDiscount = promoData
    ? promoData.discountType === "fixed"
      ? promoData.discountAmount
      : Math.round(subtotalAfterRules * promoData.discountPercent) / 100
    : 0;
  const finalTotal = Math.max(0, subtotalAfterRules - promoDiscount);
  const countLabel = `${totalItems} ${site?.licensed ? (totalItems === 1 ? t.coArticle1 : t.coArticleN) : totalItems === 1 ? t.coExperience1 : t.coExperienceN}`;
  const participantItems = cfg.participantsEnabled ? items.filter((i) => i.people > 1) : [];

  const cartCheckout = trpc.reservations.cartCheckout.useMutation();
  const trpcUtils = trpc.useUtils();
  // Bonos de sesiones recurrentes: la primera fecha que el comprador ha visto por línea (el servidor rechaza el pago si cambia)
  const recurringSeen = useRef<Record<string, number>>({});
  const rememberRecurringSeen = useCallback((p: { productId: number; variantId: number | null; firstStartsAt: number }) => {
    recurringSeen.current[`${p.productId}:${p.variantId ?? 0}`] = p.firstStartsAt;
  }, []);

  // Métodos de pago de la empresa: Redsys como siempre; Stripe solo si la empresa tiene su cuenta verificada y activada.
  // Con los dos, elige quien compra (por defecto Redsys); con solo Stripe, Stripe.
  const payments = storefront?.payments;
  const stripeOffered = !!payments?.stripe;
  const redsysOffered = payments ? payments.redsys : true;
  // Sin ningún método (la empresa aún no puede cobrar online): aviso y botón de pago desactivado. Sin dato, como siempre.
  const canPayOnline = onlinePayable(payments);
  const [chosen, setChosen] = useState<"redsys" | "stripe">("redsys");
  const payWith: "redsys" | "stripe" = stripeOffered && (!redsysOffered || chosen === "stripe") ? "stripe" : "redsys";

  // Redirigir si el carrito está vacío
  useEffect(() => {
    // Se espera a saber qué web es (la tienda de una pyme o el catálogo de la instalación propia)
    if (items.length === 0 && !cartCheckout.isPending && site) {
      navigate(shopHref);
    }
  }, [items.length, cartCheckout.isPending, navigate, shopHref, site]);

  // InitiateCheckout — page mount, una sola vez
  useEffect(() => {
    if (!hasConsent || items.length === 0 || initiateCheckoutFired.current) return;
    initiateCheckoutFired.current = true;
    trackEvent('InitiateCheckout', {
      content_ids: items.map(i => String(i.productId)),
      contents: items.map(i => ({ id: String(i.productId), quantity: i.people, item_price: i.pricePerPerson })),
      num_items: items.length,
      value: finalTotal,
      currency: 'EUR',
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasConsent]);

  function validate(): boolean {
    const errs: Record<string, string> = { ...validateBuyer({ name, email, phone, wantsInvoice, nif, billingName, billingAddress }, locale) };
    if (cfg.consentRequired && !consent) errs.consent = t.coConsentMissing;
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handlePay() {
    setSubmitError(null);
    if (!canPayOnline) { setSubmitError(t.coErrPayUnavailable); return; }
    if (!validate()) return;

    try {
      const result = await cartCheckout.mutateAsync({
        items: items.map(i => ({
          productId: i.productId,
          bookingDate: i.bookingDate,
          people: i.people,
          variantId: i.variantId,
          supplementIds: i.supplements?.length ? supplementIdsFor(i.supplements, i.people) : undefined,
          editionId: i.editionId,
          recurringStart: i.recurringStart,
          extras: i.extras,
          legoPackLineIds: i.legoPackLineIds,
          legoPackLinePeople: i.legoPackLinePeople,
          participants: cfg.participantsEnabled && i.people > 1 ? (participants[i.cartItemId] ?? []).slice(0, i.people).map((n) => n.trim()).filter(Boolean) : undefined,
        })),
        locale,
        consentAccepted: cfg.consentRequired ? consent : undefined,
        policiesSeen: cfg.consentRequired ? policies.seen : undefined,
        recurringSeen: Object.keys(recurringSeen.current).length
          ? Object.entries(recurringSeen.current).map(([k, firstStartsAt]) => { const [pid, vid] = k.split(":").map(Number); return { productId: pid, variantId: vid || null, firstStartsAt }; })
          : undefined,
        customerName: name.trim(),
        customerEmail: email.trim(),
        customerPhone: phone.trim() || undefined,
        origin: window.location.origin,
        discountCodeId: promoData?.id,
          discountCode: promoData?.code,
        // Meta CAPI attribution — solo si el usuario aceptó marketing consent
        fbp: hasConsent ? getFbp() : undefined,
        fbc: hasConsent ? getFbc() : undefined,
        comments: comments.trim() || undefined,
        billing: wantsInvoice ? { nif: nif.trim(), name: billingName.trim() || undefined, address: billingAddress.trim() || undefined } : undefined,
        provider: payWith,
      });

      // AddPaymentInfo — el backend confirmó la sesión Redsys, el usuario va
      // a introducir su tarjeta. Se dispara ANTES de clearCart para tener items.
      if (hasConsent) {
        await trackEvent('AddPaymentInfo', {
          content_ids: items.map(i => String(i.productId)),
          contents: items.map(i => ({ id: String(i.productId), quantity: i.people, item_price: i.pricePerPerson })),
          num_items: items.length,
          value: finalTotal,
          currency: 'EUR',
        }, { email: email.trim() });
      }

      // Vaciar carrito antes de redirigir. En la tienda de una pyme se conserva hasta que el pago se confirma
      // (página de pago correcto): si el banco lo rechaza, el comprador lo reintenta sin volver a llenarlo
      if (!site?.licensed) clearCart();

      // Cuenta Stripe de la empresa: se sale a la página de pago de Stripe. El pedido queda PENDIENTE hasta que Stripe lo
      // confirma al servidor (la página de vuelta solo consulta su estado). El carrito se vacía al confirmarse el pago.
      if ("stripeUrl" in result && result.stripeUrl) {
        window.location.href = result.stripeUrl;
        return;
      }
      if (!result.redsysForm) return;

      // Enviar formulario Redsys
      const form = document.createElement("form");
      form.method = "POST";
      form.action = result.redsysForm.url;
      form.style.display = "none";

      const fields = {
        Ds_SignatureVersion: result.redsysForm.Ds_SignatureVersion,
        Ds_MerchantParameters: result.redsysForm.Ds_MerchantParameters,
        Ds_Signature: result.redsysForm.Ds_Signature,
      };
      for (const [k, v] of Object.entries(fields)) {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = k;
        input.value = v;
        form.appendChild(input);
      }
      document.body.appendChild(form);
      form.submit();
    } catch (err: unknown) {
      const e = err as { message?: string; data?: { code?: string } | null } | null;
      setSubmitError(checkoutErrorMessage({ code: e?.data?.code ?? null, message: e?.message ?? null }, locale));
      // Si las fechas de un bono han cambiado, el checkout vuelve a pedirlas y enseña la nueva selección antes de otro intento
      void trpcUtils.recurringSessions.preview.invalidate();
    }
  }

  if (items.length === 0 && !cartCheckout.isPending) {
    return null; // useEffect redirige
  }

  return (
    <PublicLayout forcePublicLight>
      <div className="min-h-screen bg-slate-50">
        {/* Breadcrumb / Header */}
        <div className="bg-white border-b border-slate-200">
          <div className="container max-w-5xl py-4">
            <div className="flex items-center gap-2 text-sm text-slate-500 mb-3">
              <Link href="/" className="hover:text-primary transition-colors">{t.home}</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <Link href={shopHref} className="hover:text-primary transition-colors">{text.shopLabel}</Link>
              <ChevronRight className="w-3.5 h-3.5" />
              <span className="text-slate-900 font-medium">{t.coCheckoutTitle}</span>
            </div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <ShoppingCart className="w-5 h-5 text-primary" />
                </div>
                <div>
                  <h1 className="text-xl font-black text-slate-900">{t.coCheckoutTitle}</h1>
                  <p className="text-xs text-slate-500">
                    {countLabel} · {t.coEstimatedTotal}: <span className="font-bold text-primary">{eur(totalEstimated)}</span>
                  </p>
                </div>
              </div>
              <Link href={shopHref}>
                <button className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 transition-colors">
                  <ArrowLeft className="w-4 h-4" />
                  {t.coContinueShopping}
                </button>
              </Link>
            </div>
          </div>
        </div>

        {/* Contenido principal */}
        <div className="container max-w-5xl py-8">
          <div className="grid lg:grid-cols-5 gap-8">

            {/* ── Columna izquierda: Resumen del pedido ── */}
            <div className="lg:col-span-3 space-y-4">
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                  <h2 className="font-bold text-slate-900 flex items-center gap-2">
                    <ShoppingCart className="w-4 h-4 text-primary" />
                    {t.coOrderSummary}
                  </h2>
                  <button
                    onClick={() => { clearCart(); navigate(shopHref); }}
                    className="text-xs text-slate-400 hover:text-red-500 transition-colors flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    {t.coEmptyCart}
                  </button>
                </div>

                <div className="divide-y divide-slate-100">
                  {items.map((item, index) => {
                    const extrasTotal = item.extras.reduce((s, e) => s + e.price * e.quantity, 0);
                    const rule = ruleLines[index] ?? null;
                    return (
                      <div key={item.cartItemId} className="flex gap-4 p-5">
                        {/* Imagen */}
                        {item.productImage ? (
                          <img
                            src={item.productImage}
                            alt={item.productName}
                            className="w-20 h-20 rounded-xl object-cover flex-shrink-0 shadow-sm"
                          />
                        ) : (
                          <div className="w-20 h-20 rounded-xl bg-gradient-to-br from-primary/10 to-primary/20 flex items-center justify-center flex-shrink-0">
                            <ShoppingCart className="w-7 h-7 text-primary/50" />
                          </div>
                        )}

                        {/* Detalles */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="font-bold text-slate-900 text-sm leading-tight">{item.productName}</h3>
                              {item.variantName && (
                                <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                                  <Tag className="w-3 h-3" />
                                  {item.variantName}
                                </p>
                              )}
                              {item.supplements?.map((s) => (
                                <p key={s.group} className="text-xs text-slate-500 mt-0.5">+ {s.name}</p>
                              ))}
                            </div>
                            <button
                              onClick={() => removeItem(item.cartItemId)}
                              className="flex-shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                              aria-label={fillUiText(t.coRemoveItem, { name: item.productName })}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-slate-600">
                            {formatDate(item.bookingDate, locale) && (
                              <span className="flex items-center gap-1">
                                <Calendar className="w-3 h-3 text-primary" />
                                {formatDate(item.bookingDate, locale)}
                              </span>
                            )}
                            {!formatDate(item.bookingDate, locale) && <RecurringSessionDates productId={item.productId} variantId={item.variantId ?? null} locale={locale} mode="line" start={item.recurringStart ?? null} people={item.people} productSlug={item.productSlug} onLoaded={rememberRecurringSeen} />}
                            <span className="flex items-center gap-1">
                              <QtyIcon className="w-3 h-3 text-primary" aria-hidden="true" />
                              {item.quantityKind === "participants" ? quantityText(t, item.people, "participants") : text.quantity(item.people)}
                            </span>
                          </div>

                          {item.extras.length > 0 && (
                            <div className="mt-2 space-y-0.5">
                              {item.extras.map((e, i) => (
                                <p key={i} className="text-xs text-slate-600">
                                  + {e.name} ×{e.quantity}
                                  <span className="ml-1 text-slate-700">({eur(e.price * e.quantity)})</span>
                                </p>
                              ))}
                            </div>
                          )}

                          {rule && (
                            <p className="mt-2 text-xs font-medium text-green-700">
                              {rule.savings >= 0 ? t.coPromotion : t.coSurcharge}: {rule.rules.join(" + ")}
                            </p>
                          )}
                          <div className="flex items-center justify-between mt-3">
                            <span className="text-xs text-slate-600">
                              {rule ? (
                                <>
                                  <span className="line-through text-slate-400 mr-1">{eur(rule.baseUnitPrice)}</span>
                                  {eur(rule.unitPrice)}
                                </>
                              ) : eur(item.pricePerPerson)}{text.perUnitLong.replace("€", "")}
                              {extrasTotal > 0 && ` + ${eur(extrasTotal)} ${t.coExtras}`}
                            </span>
                            <span className="font-black text-base text-primary">
                              {eur(rule ? Math.max(0, item.estimatedTotal - rule.savings) : item.estimatedTotal)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Código promocional */}
                <div className="px-5 py-3 bg-slate-50 border-t border-slate-100">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center gap-1">
                    <Tag className="w-3 h-3 text-primary" /> {t.coPromoCode}
                  </label>
                  {promoData ? (
                    <div className="flex items-center justify-between bg-green-50 border border-green-200 rounded-xl px-3 py-2">
                      <div>
                        <span className="font-mono font-bold text-green-700 text-sm">{promoData.code}</span>
                        <span className="text-xs text-green-600 ml-2">
                          {promoData.discountType === "fixed"
                            ? fillUiText(t.coPromoFixed, { amount: eur(promoData.discountAmount) })
                            : fillUiText(t.coPromoPct, { n: promoData.discountPercent })}
                        </span>
                      </div>
                      <button
                        onClick={() => { setPromoData(null); setPromoInput(""); }}
                        className="text-slate-400 hover:text-red-500 transition-colors ml-2"
                      >
                        <span className="text-xs">{t.coRemovePromo}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={promoInput}
                        onChange={e => { setPromoInput(e.target.value.toUpperCase()); setErrors(p => ({ ...p, promo: "" })); }}
                        onKeyDown={e => e.key === "Enter" && validatePromo.mutate({ code: promoInput, amount: subtotalAfterRules })}
                        placeholder={text.promoPlaceholder}
                        className={`flex-1 px-3 py-2 text-sm border rounded-xl font-mono uppercase focus:outline-none focus:ring-2 focus:ring-primary/40 ${errors.promo ? "border-red-400 bg-red-50" : "border-slate-300"}`}
                      />
                      <button
                        onClick={() => validatePromo.mutate({ code: promoInput, amount: subtotalAfterRules })}
                        disabled={validatePromo.isPending || !promoInput.trim()}
                        className="px-3 py-2 text-sm font-semibold bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl disabled:opacity-50 transition-colors"
                      >
                        {validatePromo.isPending ? "..." : t.coApply}
                      </button>
                    </div>
                  )}
                  {errors.promo && <p className="text-xs text-red-500 mt-1">{errors.promo}</p>}
                </div>

                {/* Subtotal */}
                <div className="px-5 py-4 bg-slate-50 border-t border-slate-100">
                  <div className="flex items-center justify-between text-sm text-slate-600 mb-1">
                    <span>{fillUiText(t.coSubtotalOf, { count: countLabel })}</span>
                    <span>{eur(totalEstimated)}</span>
                  </div>
                  {ruleSavings !== 0 && (
                    <div className={`flex items-center justify-between text-sm mb-1 ${ruleSavings > 0 ? "text-green-600" : "text-slate-600"}`}>
                      <span>{ruleSavings > 0 ? t.coSavings : t.coSurcharges}</span>
                      <span>{ruleSavings > 0 ? `-${eur(ruleSavings)}` : `+${eur(-ruleSavings)}`}</span>
                    </div>
                  )}
                  {promoDiscount > 0 && (
                    <div className="flex items-center justify-between text-sm text-green-600 mb-1">
                      <span>{fillUiText(t.coDiscountCode, { code: promoData?.code ?? "" })}</span>
                      <span>-{eur(promoDiscount)}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between font-black text-lg text-slate-900 border-t border-slate-200 pt-2 mt-2">
                    <span>{t.total}</span>
                    <span className="text-primary">{eur(finalTotal)}</span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1.5">{site?.licensed ? t.coVatNoteGeneric : t.coVatNoteLegacy}</p>
                </div>
              </div>

              {/* Garantías */}
              <div className={`grid gap-3 ${text.showCancellationBadge ? "grid-cols-3" : "grid-cols-2"}`}>
                {[
                  { icon: Shield, label: t.coSecurePay, desc: text.secureBadge },
                  // Política de cancelación de la instalación propia: una pyme tiene la suya (no se inventa)
                  ...(text.showCancellationBadge ? [{ icon: Clock, label: t.coCancellation, desc: t.coUpTo48h }] : []),
                  buyerEmails
                    ? { icon: CheckCircle2, label: t.coConfirmation, desc: site?.licensed ? t.coConfByEmail : t.coConfEmailNow }
                    : { icon: CheckCircle2, label: t.coConfirmation, desc: t.coConfOrderNumber },
                ].map(({ icon: Icon, label, desc }) => (
                  <div key={label} className="bg-white rounded-xl border border-slate-200 p-3 text-center">
                    <Icon className="w-5 h-5 text-primary mx-auto mb-1" />
                    <p className="text-xs font-bold text-slate-800">{label}</p>
                    <p className="text-xs text-slate-600">{desc}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* ── Columna derecha: Datos del cliente + Pago ── */}
            <div className="lg:col-span-2">
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden sticky top-24">
                <div className="px-5 py-4 border-b border-slate-100">
                  <h2 className="font-bold text-slate-900 flex items-center gap-2">
                    <User className="w-4 h-4 text-primary" />
                    {t.coContactTitle}
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">{buyerEmails ? text.contactHint : t.coContactHintOrder}</p>
                </div>

                <div className="px-5 py-5 space-y-4">
                  {/* Nombre */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t.coFullName} <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="text"
                        value={name}
                        onChange={e => { setName(e.target.value); setErrors(p => ({ ...p, name: "" })); }}
                        placeholder={t.coNamePlaceholder}
                        className={`w-full pl-9 pr-3 py-2.5 text-sm border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors ${errors.name ? "border-red-400 bg-red-50" : "border-slate-300"}`}
                      />
                    </div>
                    {errors.name && <p className="text-xs text-red-500 mt-1 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{errors.name}</p>}
                  </div>

                  {/* Email */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t.coEmailField} <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="email"
                        value={email}
                        onChange={e => { setEmail(e.target.value); setErrors(p => ({ ...p, email: "" })); }}
                        placeholder="carlos@ejemplo.com"
                        className={`w-full pl-9 pr-3 py-2.5 text-sm border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors ${errors.email ? "border-red-400 bg-red-50" : "border-slate-300"}`}
                      />
                    </div>
                    {errors.email && <p className="text-xs text-red-500 mt-1 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{errors.email}</p>}
                  </div>

                  {/* Teléfono */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t.coPhoneField} <span className="text-slate-500 font-normal">{t.coOptional}</span>
                    </label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                      <input
                        type="tel"
                        value={phone}
                        onChange={e => { setPhone(e.target.value); setErrors(p => ({ ...p, phone: "" })); }}
                        placeholder="+34 600 000 000"
                        className={`w-full pl-9 pr-3 py-2.5 text-sm border rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors ${errors.phone ? "border-red-400 bg-red-50" : "border-slate-300"}`}
                      />
                    </div>
                    {errors.phone && <p className="text-xs text-red-500 mt-1 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{errors.phone}</p>}
                  </div>

                  {/* Factura con NIF (opcional) */}
                  <div className="rounded-xl border border-slate-200 p-3">
                    <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                      <input type="checkbox" checked={wantsInvoice} onChange={e => { setWantsInvoice(e.target.checked); setErrors(p => ({ ...p, nif: "" })); }} className="mt-0.5 h-4 w-4 accent-primary" />
                      <span className="flex items-center gap-1.5"><Receipt className="w-4 h-4 shrink-0 text-primary" aria-hidden="true" />{t.coWantInvoice}</span>
                    </label>
                    {wantsInvoice && (
                      <div className="mt-3 space-y-3">
                        <div>
                          <label htmlFor="checkout-nif" className="block text-xs font-semibold text-slate-700 mb-1.5">{t.coTaxId} <span className="text-red-500">*</span></label>
                          <input id="checkout-nif" type="text" value={nif} autoComplete="off" onChange={e => { setNif(e.target.value.toUpperCase()); setErrors(p => ({ ...p, nif: "" })); }} placeholder="12345678Z" className={`w-full px-3 py-2.5 text-sm border rounded-xl bg-white uppercase focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors ${errors.nif ? "border-red-400 bg-red-50" : "border-slate-300"}`} />
                          {errors.nif && <p className="text-xs text-red-500 mt-1 flex items-center gap-1"><AlertCircle className="w-3 h-3" />{errors.nif}</p>}
                        </div>
                        <div>
                          <label htmlFor="checkout-billing-name" className="block text-xs font-semibold text-slate-700 mb-1.5">{t.coBillingName} <span className="text-slate-500 font-normal">{t.coIfDifferent}</span></label>
                          <input id="checkout-billing-name" type="text" value={billingName} onChange={e => setBillingName(e.target.value)} placeholder={t.coBillingNamePlaceholder} className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors" />
                        </div>
                        <div>
                          <label htmlFor="checkout-billing-address" className="block text-xs font-semibold text-slate-700 mb-1.5">{t.coBillingAddress} <span className="text-slate-500 font-normal">{t.coOptional}</span></label>
                          <input id="checkout-billing-address" type="text" value={billingAddress} onChange={e => setBillingAddress(e.target.value)} placeholder={t.coBillingAddressPlaceholder} className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors" />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Comentarios */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      {t.coComments} <span className="text-slate-500 font-normal">{t.coOptional}</span>
                    </label>
                    <textarea
                      value={comments}
                      onChange={e => setComments(e.target.value)}
                      placeholder={text.commentsPlaceholder}
                      rows={3}
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors resize-none"
                    />
                  </div>

                  {/* Participantes (opcional, solo si la empresa lo ha activado y la cantidad es mayor que 1) */}
                  {participantItems.length > 0 && (
                    <fieldset className="rounded-xl border border-slate-200 p-3 space-y-3">
                      <legend className="px-1 text-xs font-semibold text-slate-700">{t.coParticipantsTitle} <span className="text-slate-500 font-normal">{t.coOptional}</span></legend>
                      <p className="text-xs text-slate-600">{t.coParticipantsHint}</p>
                      {participantItems.map((item) => (
                        <div key={item.cartItemId} className="space-y-2">
                          <p className="text-xs font-semibold text-slate-800 break-words">{item.productName}</p>
                          {Array.from({ length: Math.min(item.people, 100) }, (_, n) => (
                            <input
                              key={n}
                              type="text"
                              maxLength={120}
                              value={participants[item.cartItemId]?.[n] ?? ""}
                              aria-label={`${item.productName} · ${fillUiText(t.coParticipantNumber, { n: n + 1 })}`}
                              placeholder={`${fillUiText(t.coParticipantNumber, { n: n + 1 })} · ${t.coParticipantPlaceholder}`}
                              onChange={(e) => setParticipants((p) => {
                                const list = [...(p[item.cartItemId] ?? [])];
                                list[n] = e.target.value;
                                return { ...p, [item.cartItemId]: list };
                              })}
                              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-colors"
                            />
                          ))}
                        </div>
                      ))}
                    </fieldset>
                  )}

                  {items.some((i) => isTestSale(i.productId)) && <TestSaleNotice locale={locale} />}

                  {/* Error de envío */}
                  {submitError && (
                    <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
                      <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* Total + botón pagar */}
                  <div className="border-t border-slate-100 pt-4">
                    <div className="flex items-center justify-between mb-4">
                      <span className="text-sm font-semibold text-slate-700">{t.coTotalToPay}</span>
                      <span className="text-2xl font-black text-primary">
                        {eur(finalTotal)}
                      </span>
                    </div>

                    {!canPayOnline && (
                      <p role="status" data-testid="pago-no-disponible" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                        <span>{t.coPayNotYetAvailable}</span>
                      </p>
                    )}
                    {stripeOffered && redsysOffered && (
                      <fieldset className="mb-4 space-y-2" aria-label={t.coPayMethod}>
                        {(["redsys", "stripe"] as const).map((m) => (
                          <label key={m} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                            <input type="radio" name="payWith" checked={payWith === m} onChange={() => setChosen(m)} />
                            {m === "redsys" ? t.coPayBank : t.coPayStripe}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {/* Aceptación de condiciones: solo si la empresa la ha configurado (el servidor también la exige) */}
                    {cfg.consentRequired && (
                      <div className="mb-4">
                        <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={consent}
                            disabled={policies.loading}
                            onChange={(e) => { setConsent(e.target.checked); setErrors((p) => ({ ...p, consent: "" })); }}
                            aria-invalid={!!errors.consent}
                            data-testid="checkout-consent"
                            className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
                          />
                          <span>
                            {consentSentenceParts(policies.cfg, t).map((part, i) =>
                              part.href ? (
                                <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="underline text-primary">{part.text}</a>
                              ) : (
                                <span key={i}>{part.text}</span>
                              ),
                            )}
                          </span>
                        </label>
                        {errors.consent && <p className="text-xs text-red-500 mt-1 flex items-center gap-1" role="alert"><AlertCircle className="w-3 h-3" />{errors.consent}</p>}
                      </div>
                    )}
                    <Button
                      size="lg"
                      className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-black text-base rounded-xl transition-all"
                      onClick={handlePay}
                      disabled={cartCheckout.isPending || !canPayOnline}
                      aria-disabled={!canPayOnline || undefined}
                    >
                      {cartCheckout.isPending ? (
                        <span className="flex items-center gap-2">
                          <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                          </svg>
                          {t.coProcessing}
                        </span>
                      ) : (
                        <span className="flex items-center gap-2">
                          <CreditCard className="w-5 h-5" />
                          {canPayOnline ? t.coPayCard : t.soonOnline}
                          <Lock className="w-4 h-4 ml-1 opacity-70" />
                        </span>
                      )}
                    </Button>

                    <p className="text-center text-xs text-slate-500 mt-3 flex items-center justify-center gap-1">
                      <Lock className="w-3 h-3" />
                      {text.securePaymentLong}
                    </p>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    </PublicLayout>
  );
}
