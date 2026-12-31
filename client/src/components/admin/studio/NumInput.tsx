import { useEffect, useState, type InputHTMLAttributes } from "react";

/**
 * Campo numérico con borrador, común a los paneles de Studio. Lo que se teclea se muestra tal cual y solo se aplica (y se acota)
 * cuando ya es un valor dentro de los límites, al salir del campo o con Intro. Antes cada pulsación se acotaba al instante
 * (teclear «800» en un campo con mínimo 200 acababa en 4000; «2000» en una duración con mínimo 50 daba 50000).
 * `onCommit` recibe `{ target: { value } }` para poder sustituir directamente a un `onChange` de `<input type="number">`.
 */
export function NumInput({ value, min, max, onCommit, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type" | "min" | "max"> & { value: number | string; min?: number; max?: number; onCommit: (e: { target: { value: string } }) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => onCommit({ target: { value: raw } });
  return (
    <input
      {...rest}
      type="number"
      min={min}
      max={max}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== "" && Number.isFinite(n) && (min == null || n >= min) && (max == null || n <= max)) commit(e.target.value);
      }}
      // Si no se acepta (repetido o fuera de límites) el campo vuelve a enseñar lo guardado; si cambia, lo pone el efecto
      onBlur={() => { if (draft !== String(value)) commit(draft); setDraft(String(value)); }}
      onKeyDown={(e) => { if (e.key === "Enter") commit(draft); rest.onKeyDown?.(e); }}
    />
  );
}
