/**
 * Correo y teléfono tal como se dictan en español («raul punto garcia arroba gmail punto com», «seis cinco cuatro…»,
 * «uve de Valencia»). Solo traducen lo que se dijo: nunca completan un dominio ni cifras que falten, y lo que sale se le
 * sigue leyendo al cliente antes de registrar.
 */

const UNITS: Record<string, number> = {
  cero: 0, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9,
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS: Record<string, number> = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const HUNDREDS: Record<string, number> = {
  cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
};
const LETTERS: Record<string, string> = {
  be: "b", ce: "c", de: "d", efe: "f", ge: "g", hache: "h", jota: "j", ka: "k", ele: "l", eme: "m", ene: "n", pe: "p",
  cu: "q", ere: "r", erre: "r", ese: "s", te: "t", uve: "v", ve: "v", equis: "x", zeta: "z", ceta: "z",
};

const plain = (s: string): string => s.toLowerCase().normalize("NFD").replace(/([^n])[\u0300-\u036f]+|(n)[\u0301]/g, "$1$2").normalize("NFC");
const own = <T>(map: Record<string, T>, k: string): T | undefined => (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : undefined);

/** Sustituye cada número dicho con palabras por sus cifras («treinta y cuatro» → 34, «doble cinco» → 55). */
function digitsFromWords(tokens: string[]): string[] {
  const out: string[] = [];
  let repeat = 1;
  const push = (v: string) => { out.push(v.repeat(repeat)); repeat = 1; };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if ((t === "doble" || t === "triple") && (own(UNITS, tokens[i + 1] ?? "") !== undefined || /^\d$/.test(tokens[i + 1] ?? ""))) {
      repeat = t === "doble" ? 2 : 3;
      continue;
    }
    let value = own(HUNDREDS, t);
    let j = i;
    if (value !== undefined) j++;
    const ten = own(TENS, tokens[j] ?? "");
    const unit = own(UNITS, tokens[j] ?? "");
    if (ten !== undefined) {
      value = (value ?? 0) + ten;
      j++;
      const after = tokens[j] === "y" ? own(UNITS, tokens[j + 1] ?? "") : undefined;
      if (after !== undefined && after >= 1 && after <= 9) { value += after; j += 2; }
    } else if (unit !== undefined && (value === undefined || (unit > 0 && t !== "cien"))) {
      value = (value ?? 0) + unit;
      j++;
    }
    if (value === undefined) { push(t); continue; }
    push(String(value));
    i = j - 1;
  }
  return out;
}

/** Un teléfono dictado, en cifras. Si hay palabras que no son del número, se devuelve tal cual (lo valida quien llama). */
export function spokenPhone(raw: string): string {
  const words = plain(raw).replace(/[.,;:()\-]/g, " ").split(/\s+/).filter(Boolean)
    .filter((w) => !/^(es|el|mi|numero|telefono|prefijo|movil)$/.test(w));
  const tokens = digitsFromWords(words.map((w) => (w === "mas" ? "+" : w)));
  return tokens.every((t) => /^(\+?\d+|\+)$/.test(t)) ? tokens.join("") : raw.trim();
}

const isDigits = (t: string): boolean => /^\d+$/.test(t);
const isNumber = (t: string): boolean => isDigits(t) || own(UNITS, t) !== undefined || own(TENS, t) !== undefined || own(HUNDREDS, t) !== undefined;

/**
 * Las palabras dichas entre dos signos. Solo se juntan si son deletreo (letras y cifras sueltas) o una palabra seguida de su
 * número; cualquier otra cosa («sí, ana», «cinco estrellas», «gracias») se deja separada, que no pasa por correo.
 */
function joinGroup(tokens: string[]): string {
  const doubt = tokens.join(" ");
  if (tokens.length < 2) return doubt;
  if (tokens.includes("mil")) return doubt;
  if (tokens.every((t) => t.length === 1 || isNumber(t) || t === "doble" || t === "triple" || own(LETTERS, t) !== undefined)) {
    return digitsFromWords(tokens).map((t) => own(LETTERS, t) ?? t).join("");
  }
  const from = tokens.findIndex((t) => isNumber(t) || t === "doble" || t === "triple");
  if (from !== 1) return doubt;
  const tail = digitsFromWords(tokens.slice(1));
  return tail.every(isDigits) ? tokens[0] + tail.join("") : doubt;
}

/** Un correo dictado, escrito. No añade terminaciones ni dominios: si falta algo, sigue faltando. */
export function spokenEmail(raw: string): string {
  const trimmed = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) return trimmed.toLowerCase();
  let s = ` ${plain(trimmed).replace(/[.!?\s]+$/, "").replace(/[,;:]/g, " ")} `
    .replace(/^ (?:(?:mi|el) )?(?:correo|email|e-mail)(?: electronico)? es /, " ")
    .replace(/ (?:guion bajo|barra baja|subrayado) /g, " _ ")
    .replace(/ (?:guion medio|guion) /g, " - ")
    .replace(/ arroba /g, " @ ")
    .replace(/ punto /g, " . ")
    .replace(/ (?:uve doble|doble uve|doble ve) /g, " w ")
    .replace(/ (?:i griega|y griega) /g, " y ");
  // «uve de Valencia», «be de burro»: vale la letra si la palabra de ejemplo empieza por ella
  s = s.replace(/ ([a-zñ]{1,5}) de ([a-zñ]{3,})(?= )/g, (all, name: string, example: string) => {
    const letter = name.length === 1 ? name : own(LETTERS, name);
    const same = letter === example[0] || (/^[bv]$/.test(letter ?? "") && /^[bv]/.test(example));
    return letter && same ? ` ${letter}` : all;
  });
  s = s.replace(/ doble ([a-zñ]|ele|erre|ese|ene|ce) /g, (_all, name: string) => { const l = name.length === 1 ? name : LETTERS[name]; return ` ${l} ${l} `; });
  const joined = s.split(" @ ").map((part) => {
    const groups: string[][] = [[]];
    const signs: string[] = [];
    for (const t of part.split(/\s+/).filter(Boolean)) {
      if (t === "." || t === "_" || t === "-") { signs.push(t); groups.push([]); }
      else groups[groups.length - 1].push(t);
    }
    return groups.map((g, i) => joinGroup(g) + (signs[i] ?? "")).join("");
  }).join("@");
  // Un signo suelto al final no forma parte de la dirección
  return joined.replace(/[._-]+$/, "");
}
