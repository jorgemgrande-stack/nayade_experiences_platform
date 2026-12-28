import { PAYMENT_LABELS, type PaymentMethod } from "@shared/footer";

/** Medios de pago aceptados (ES-025): etiquetas de texto, sin imágenes ni enlaces externos. */
export function PaymentBadges({ methods, label, className }: { methods: PaymentMethod[]; label: string; className?: string }) {
  if (!methods.length) return null;
  return (
    <ul aria-label={label} className={`flex flex-wrap gap-2 ${className ?? ""}`} data-testid="pie-pagos">
      {methods.map((m) => (
        <li key={m} className="rounded border border-current/30 px-2 py-0.5 text-xs opacity-80">{PAYMENT_LABELS[m]}</li>
      ))}
    </ul>
  );
}
