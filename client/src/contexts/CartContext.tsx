/**
 * CartContext — Carrito de la compra multi-experiencia
 *
 * Persiste en localStorage. Cada artículo representa una experiencia/producto
 * con su fecha, personas, variante seleccionada, extras y precio calculado en
 * frontend (estimado). El precio real se calcula siempre en backend al hacer checkout.
 */
import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { applicableSupplements, supplementsTotalEuros, type CartSupplement } from "../../../shared/supplementCart";

// ─── Tipos ───────────────────────────────────────────────────────────────────

export interface CartExtra {
  name: string;
  price: number;
  quantity: number;
}

export interface CartItem {
  /** ID único del artículo en el carrito (uuid local) */
  cartItemId: string;
  /** ID del producto en la BD */
  productId: number;
  /** Nombre del producto */
  productName: string;
  /** Imagen del producto (URL CDN) */
  productImage?: string;
  /** Slug para enlazar a la ficha */
  productSlug?: string;
  /** Fecha de la actividad (YYYY-MM-DD) */
  bookingDate: string;
  /** Número de personas */
  people: number;
  /** Mínimo de personas permitido */
  minPersons?: number;
  /** Máximo de personas permitido */
  maxPersons?: number;
  /** ID de variante seleccionada (opcional) */
  variantId?: number;
  /** Bono de sesiones con calendario: inicio (ms) de la primera sesión elegida; lo revalida el servidor al pagar */
  recurringStart?: number;
  /** Convocatoria elegida (productos con fechas): la valida y la ocupa el servidor al pagar */
  editionId?: number;
  /** Etiqueta de la convocatoria (para mostrar) */
  editionLabel?: string;
  /** Nombre de la variante (para mostrar) */
  variantName?: string;
  /** Extras seleccionados */
  extras: CartExtra[];
  /** Suplementos opcionales marcados (el servidor recalcula tramo e importe y comprueba que la opción los admita) */
  supplements?: CartSupplement[];
  /** Precio por persona (estimado, calculado en frontend) */
  pricePerPerson: number;
  /** Precio por persona original antes de descuento (si hay descuento activo) */
  originalPricePerPerson?: number;
  /** Porcentaje de descuento aplicado (0-100) */
  discountPercent?: number;
  /** Total estimado del artículo (sin servidor) */
  estimatedTotal: number;
  /** ID del time slot seleccionado (opcional) */
  selectedTimeSlotId?: number;
  /** Etiqueta del time slot seleccionado (para mostrar) */
  selectedTimeSlotLabel?: string;
  /** Hora elegida por el cliente (solo para slots tipo flexible) */
  selectedTime?: string;
  /** Modelo de cobro del producto */
  pricingType?: "per_person" | "per_unit";
  /** Personas por unidad (para per_unit) */
  unitCapacity?: number;
  /** IDs de líneas personalizadas en Lego Packs */
  legoPackLineIds?: number[];
  /** Personas por línea en Lego Packs */
  legoPackLinePeople?: Record<number, number>;
  /** Nombres de las líneas (para mostrar) */
  legoPackLineNames?: Record<number, string>;
  /** «participants»: la cantidad son participantes (actividades y retiros) y así se nombra en carrito y pago. */
  quantityKind?: "participants";
}

interface CartContextValue {
  items: CartItem[];
  totalItems: number;
  totalEstimated: number;
  isOpen: boolean;
  addItem: (item: Omit<CartItem, "cartItemId">) => void;
  removeItem: (cartItemId: string) => void;
  updateItem: (cartItemId: string, updates: Partial<Omit<CartItem, "cartItemId">>) => void;
  /** Actualiza el número de personas y recalcula el total estimado */
  updatePeople: (cartItemId: string, people: number) => void;
  /** Actualiza la variante seleccionada y recalcula el total estimado */
  updateVariant: (cartItemId: string, variantId: number | undefined, variantName: string | undefined, pricePerPerson: number) => void;
  clearCart: () => void;
  openCart: () => void;
  closeCart: () => void;
  toggleCart: () => void;
}

// ─── Context ─────────────────────────────────────────────────────────────────

const CartContext = createContext<CartContextValue | null>(null);

const STORAGE_KEY = "nayade_cart_v1";

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function loadFromStorage(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as CartItem[];
  } catch {
    return [];
  }
}

function saveToStorage(items: CartItem[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // localStorage puede estar bloqueado en modo privado
  }
}

// ─── Provider ────────────────────────────────────────────────────────────────

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => loadFromStorage());
  const [isOpen, setIsOpen] = useState(false);

  // Persistir en localStorage cuando cambian los artículos
  useEffect(() => {
    saveToStorage(items);
  }, [items]);

  const addItem = useCallback((item: Omit<CartItem, "cartItemId">) => {
    const newItem: CartItem = { ...item, cartItemId: generateId() };
    setItems(prev => [...prev, newItem]);
    setIsOpen(true); // Abrir el drawer al añadir
    // AddToCart — consentimiento leído inline (useCallback no puede usar hooks)
    try {
      const raw = localStorage.getItem("nayade_cookie_consent");
      if (raw && (JSON.parse(raw) as { marketing?: boolean })?.marketing === true) {
        import("@/lib/meta-pixel/client").then(({ trackEvent }) => {
          trackEvent("AddToCart", {
            content_ids: [String(newItem.productId)],
            content_name: newItem.productName,
            content_type: "product",
            value: newItem.estimatedTotal,
            currency: "EUR",
          }).catch(() => {});
        });
      }
    } catch { /* localStorage bloqueado en modo privado */ }
  }, []);

  const removeItem = useCallback((cartItemId: string) => {
    setItems(prev => prev.filter(i => i.cartItemId !== cartItemId));
  }, []);

  const updateItem = useCallback((cartItemId: string, updates: Partial<Omit<CartItem, "cartItemId">>) => {
    setItems(prev => prev.map(i => i.cartItemId === cartItemId ? { ...i, ...updates } : i));
  }, []);

  /** Calcula unidades facturables según el modelo de pricing */
  function calcUnits(item: CartItem, people: number): number {
    return (item.pricingType === "per_unit" && item.unitCapacity && item.unitCapacity > 0)
      ? Math.ceil(people / item.unitCapacity)
      : people;
  }

  /** Cambia el número de personas y recalcula el total estimado */
  const updatePeople = useCallback((cartItemId: string, people: number) => {
    setItems(prev => prev.map(i => {
      if (i.cartItemId !== cartItemId) return i;
      const extrasTotal = i.extras.reduce((s, e) => s + e.price * e.quantity, 0);
      const estimatedTotal = i.pricePerPerson * calcUnits(i, people) + extrasTotal + supplementsTotalEuros(i.supplements, people);
      return { ...i, people, estimatedTotal };
    }));
  }, []);

  /** Cambia la variante y recalcula el total estimado */
  const updateVariant = useCallback((
    cartItemId: string,
    variantId: number | undefined,
    variantName: string | undefined,
    pricePerPerson: number
  ) => {
    setItems(prev => prev.map(i => {
      if (i.cartItemId !== cartItemId) return i;
      const extrasTotal = i.extras.reduce((s, e) => s + e.price * e.quantity, 0);
      // Un suplemento acotado a otras opciones deja de aplicarse al cambiar de opción
      const supplements = i.supplements ? applicableSupplements(i.supplements, variantId) : undefined;
      const estimatedTotal = pricePerPerson * calcUnits(i, i.people) + extrasTotal + supplementsTotalEuros(supplements, i.people);
      return { ...i, variantId, variantName, pricePerPerson, estimatedTotal, supplements: supplements?.length ? supplements : undefined };
    }));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    setIsOpen(false);
  }, []);

  const openCart = useCallback(() => setIsOpen(true), []);
  const closeCart = useCallback(() => setIsOpen(false), []);
  const toggleCart = useCallback(() => setIsOpen(prev => !prev), []);

  const totalItems = items.reduce((sum) => sum + 1, 0);
  const totalEstimated = items.reduce((sum, i) => sum + i.estimatedTotal, 0);

  return (
    <CartContext.Provider value={{
      items,
      totalItems,
      totalEstimated,
      isOpen,
      addItem,
      removeItem,
      updateItem,
      updatePeople,
      updateVariant,
      clearCart,
      openCart,
      closeCart,
      toggleCart,
    }}>
      {children}
    </CartContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within CartProvider");
  return ctx;
}
