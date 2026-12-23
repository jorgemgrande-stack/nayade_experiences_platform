/**
 * Texto de salida de la IA → texto que WhatsApp muestra limpio.
 * WhatsApp solo entiende *negrita*, _cursiva_, ~tachado~ y ```monoespaciado```; el Markdown habitual de los modelos
 * («**negrita**», «## títulos», «[texto](url)», viñetas con «- ») se vería con símbolos sueltos. No cambia el sentido.
 */
export function toWhatsappText(input: string): string {
  let s = input.replace(/\r\n?/g, "\n");
  // Bloques de código y código en línea: se quedan solo con el texto
  s = s.replace(/```[a-z]*\n?([\s\S]*?)```/gi, "$1").replace(/`([^`\n]+)`/g, "$1");
  // Títulos «# …» → línea en negrita de WhatsApp
  s = s.replace(/^[ \t]*#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/gm, "*$1*");
  // Negrita Markdown (** o __) → *negrita*
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, "*$1*").replace(/__([^_\n]+?)__/g, "*$1*");
  // Enlaces [texto](url) → «texto: url» (o solo la URL si el texto es la propia URL)
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, text: string, url: string) => (text.trim() === url ? url : `${text}: ${url}`));
  // Viñetas «- » y «* » al inicio de línea → «•»
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, "• ");
  // Líneas horizontales y exceso de espacio
  s = s.replace(/^[ \t]*([-*_]){3,}[ \t]*$/gm, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n");
  return s.trim();
}
