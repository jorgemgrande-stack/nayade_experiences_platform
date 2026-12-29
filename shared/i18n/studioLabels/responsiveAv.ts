import { OVERFLOW_BASE, OVERFLOW_HINT } from "../../studio/responsiveAv";

/** Elephant Studio ES-047: textos de interfaz (español → alemán) del responsive avanzado. */
const DE_BASE: Record<keyof typeof OVERFLOW_BASE, string> = {
  page: "Die Seite lässt sich in der Ansicht {device} seitlich verschieben: Etwas ragt {n} px heraus.",
  outside: "Ragt in der Ansicht {device} {n} px nach rechts heraus.",
  block: "Inhalt ist breiter als sein Kasten ({n} px) in der Ansicht {device}: Er könnte abgeschnitten wirken.",
  distorted: "Ein Bild wirkt in der Ansicht {device} verzerrt: Prüfe den Bildausschnitt.",
};
const DE_HINT: Record<string, string> = {
  heading: " Wahrscheinliche Ursache: die Größe der Überschriften.",
  text: " Wahrscheinliche Ursache: die Textgröße.",
  image: " Wahrscheinliche Ursache: ein zu breites Bild.",
  table: " Wahrscheinliche Ursache: eine Tabelle; markiere sie als beabsichtigten Überlauf, falls das so gewollt ist.",
};

/** Las frases del aviso se componen (base + causa probable): se generan todas las combinaciones. */
const COMPOSED: Record<string, string> = {};
(Object.keys(OVERFLOW_BASE) as Array<keyof typeof OVERFLOW_BASE>).forEach((k) => {
  COMPOSED[OVERFLOW_BASE[k]] = DE_BASE[k];
  Object.keys(OVERFLOW_HINT).forEach((c) => { COMPOSED[OVERFLOW_BASE[k] + OVERFLOW_HINT[c as keyof typeof OVERFLOW_HINT]] = DE_BASE[k] + DE_HINT[c]; });
});

export const STUDIO_DE_RESPONSIVE_AV: Record<string, string> = {
  ...COMPOSED,
  "Valor propio de {dispositivo}": "Eigener Wert für {dispositivo}",
  "Heredado del ajuste móvil anterior de la página": "Übernommen aus der früheren Mobil-Einstellung der Seite",
  "Heredado de la base (todos los tamaños)": "Von der Basis übernommen (alle Größen)",
  "De serie: sin ajuste en ningún tamaño": "Standard: in keiner Größe angepasst",
  "También propio en {lista}": "Auch eigen in {lista}",
  "Desborde intencionado": "Beabsichtigter Überlauf",
  "Márcalo si este bloque se sale del ancho a propósito (cinta, carrusel propio…): el aviso de desbordes lo mostrará como intencionado y no como error.": "Markiere dies, wenn dieser Block absichtlich über die Breite hinausgeht (Band, eigenes Karussell …): Die Überlauf-Warnung zeigt ihn als beabsichtigt und nicht als Fehler.",
  "desde {a} px": "ab {a} px",
  "hasta {b} px": "bis {b} px",
  "de {a} a {b} px": "von {a} bis {b} px",
  "Los ajustes de {dispositivo} se aplican {rango}.": "Die Einstellungen für {dispositivo} gelten {rango}.",
  "Informe de desbordes: mide el lienzo en varios anchos a la vez": "Überlauf-Bericht: misst die Leinwand in mehreren Breiten zugleich",
  "Desbordes": "Überläufe",
  "Informe de desbordes por ancho": "Überlauf-Bericht nach Breite",
  "Recorre los anchos de referencia y avisa de qué se sale de la pantalla, en qué ancho y por qué probablemente. El lienzo cambia de ancho unos segundos y vuelve al que tenías.": "Geht die Referenzbreiten durch und meldet, was über den Bildschirm hinausragt, in welcher Breite und wahrscheinlich warum. Die Leinwand ändert für einige Sekunden ihre Breite und kehrt dann zur vorherigen zurück.",
  "Mis anchos de referencia": "Meine Referenzbreiten",
  "Se añaden al informe y a la lista de anchos del lienzo. Se guardan en este navegador. Los cortes de la web publicada siguen siendo 767 y 1023 px.": "Sie werden dem Bericht und der Breitenliste der Leinwand hinzugefügt und in diesem Browser gespeichert. Die Umbruchpunkte der veröffentlichten Website bleiben 767 und 1023 px.",
  "Quitar el ancho {w}": "Breite {w} entfernen",
  "Nuevo ancho de referencia en píxeles": "Neue Referenzbreite in Pixeln",
  "Añadir": "Hinzufügen",
  "Midiendo…": "Messe …",
  "Medir en todos los anchos": "In allen Breiten messen",
  "Parar": "Stoppen",
  "Sin desbordes que revisar.": "Keine Überläufe zu prüfen.",
  "{n} desbordes que revisar.": "{n} Überläufe zu prüfen.",
  "Página": "Seite",
  "Error": "Fehler",
  "Intencionado (desplazamiento propio)": "Beabsichtigt (eigenes Scrollen)",
  "Intencionado (marcado)": "Beabsichtigt (markiert)",
  "La página se desplaza hacia los lados": "Die Seite lässt sich seitlich verschieben",
  "Sobresale por la derecha": "Ragt rechts heraus",
  "Contenido más ancho que su caja": "Inhalt breiter als sein Kasten",
  "Imagen deformada": "Verzerrtes Bild",
  "hasta {n} px": "bis zu {n} px",
  "En: {anchos} px": "Bei: {anchos} px",
  "Probable causa: {causa}": "Wahrscheinliche Ursache: {causa}",
  "un título": "eine Überschrift",
  "un texto": "ein Text",
  "una imagen": "ein Bild",
  "una tabla": "eine Tabelle",
  "un vídeo o contenido incrustado": "ein Video oder eingebetteter Inhalt",
  "una caja o columnas": "ein Kasten oder Spalten",
  "un elemento sin identificar": "ein nicht identifiziertes Element",
  "No se pudo medir en: {anchos} px (el lienzo no llegó a ese ancho).": "Nicht messbar bei: {anchos} px (die Leinwand erreichte diese Breite nicht).",
  "Solo se mide la parte visible del lienzo; lo que aparece al pasar el ratón o al abrir un menú no se recorre.": "Gemessen wird nur der sichtbare Teil der Leinwand; was erst beim Überfahren mit der Maus oder beim Öffnen eines Menüs erscheint, wird nicht erfasst.",
};
