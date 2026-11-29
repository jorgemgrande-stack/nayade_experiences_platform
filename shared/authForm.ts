/**
 * Validación de los formularios de acceso (lógica pura; mensajes en español salvo que se pasen los textos del idioma
 * de la web, `AuthFormTexts`). La comprobación real de las
 * credenciales sigue en el servidor: esto solo evita envíos vacíos o mal escritos y explica qué falta.
 */
export interface LoginErrors {
  email?: string;
  password?: string;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Textos de los mensajes en el idioma de la web pública (claves de `siteUiText`). Sin ellos, español. */
export interface AuthFormTexts {
  loginErrEmailEmpty: string;
  loginErrEmailFormat: string;
  loginErrPasswordEmpty: string;
  loginErrTooMany: string;
  loginErrService: string;
  loginErrForbidden: string;
  loginErrInvalid: string;
}

export function validateEmail(email: string, texts?: AuthFormTexts): string | undefined {
  const e = email.trim();
  if (!e) return texts?.loginErrEmailEmpty ?? "Escribe tu correo electrónico.";
  if (!EMAIL.test(e) || e.length > 254) return texts?.loginErrEmailFormat ?? "Revisa el correo: debe tener el formato nombre@dominio.es.";
  return undefined;
}

export function validateLogin(email: string, password: string, texts?: AuthFormTexts): LoginErrors {
  const out: LoginErrors = {};
  const e = validateEmail(email, texts);
  if (e) out.email = e;
  if (!password) out.password = texts?.loginErrPasswordEmpty ?? "Escribe tu contraseña.";
  return out;
}

/**
 * Mensaje de error del servidor al iniciar sesión, en lenguaje llano y sin detalles internos. Con `texts` (web en otro
 * idioma) se usan sus mensajes genéricos: el texto que manda el servidor está en español.
 */
export function loginErrorMessage(status: number, serverMessage: unknown, texts?: AuthFormTexts): string {
  if (texts) {
    if (status === 429) return texts.loginErrTooMany;
    if (status >= 500) return texts.loginErrService;
    if (status === 403) return texts.loginErrForbidden;
    return texts.loginErrInvalid;
  }
  if (status === 429) return "Demasiados intentos seguidos. Espera unos minutos y vuelve a intentarlo.";
  if (status >= 500) return "No hemos podido iniciar sesión por un problema del servicio. Inténtalo de nuevo en unos minutos.";
  if (typeof serverMessage === "string" && serverMessage.trim() && serverMessage.length <= 200) return serverMessage;
  return "El correo o la contraseña no son correctos.";
}
