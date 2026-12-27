/** Imágenes ficticias del laboratorio: SVG generados aquí (degradado + rótulo). Sin descargas, sin marcas ni personas reales. */
const PALETAS = [["#2f6fed", "#7c3aed"], ["#0f9d8a", "#2563eb"], ["#d97706", "#db2777"], ["#475569", "#0ea5e9"], ["#16a34a", "#0891b2"], ["#9333ea", "#e11d48"]];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Ruta pública de una imagen ficticia: /lab-img/<id>.svg?t=<rótulo> */
export const imagen = (id, rotulo = "") => `/lab-img/${id}.svg${rotulo ? `?t=${encodeURIComponent(rotulo)}` : ""}`;

export function svgImagen(id, rotulo = "Imagen ficticia", ancho = 1200, alto = 675) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = PALETAS[h % PALETAS.length];
  const g = `g${h % 997}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}"><defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#${g})"/><circle cx="${ancho * 0.82}" cy="${alto * 0.22}" r="${alto * 0.16}" fill="#fff" fill-opacity=".18"/><rect x="${ancho * 0.08}" y="${alto * 0.62}" width="${ancho * 0.5}" height="${alto * 0.12}" rx="10" fill="#fff" fill-opacity=".16"/><text x="50%" y="48%" text-anchor="middle" font-family="system-ui,Segoe UI,Arial" font-size="${Math.round(alto * 0.07)}" font-weight="700" fill="#fff">${esc(rotulo)}</text><text x="50%" y="56%" text-anchor="middle" font-family="system-ui,Segoe UI,Arial" font-size="${Math.round(alto * 0.035)}" fill="#fff" fill-opacity=".85">laboratorio · datos ficticios</text></svg>`;
}
