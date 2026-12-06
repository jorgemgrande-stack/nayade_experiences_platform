/**
 * Correo simulado: la misma conversación que con Dinahosting (comando, parámetros y código), en memoria. Solo para el
 * modo `simulated` y las pruebas; las formas de respuesta siguen los ejemplos de «DH Api Documentation».
 */
import type { MailCall, MailParam } from "../commerce/mailAdmin";

interface Box { disabled: boolean; date: string; copyTo: string[]; used: number; autoReply: { text: string; from: string; to: string; activated: boolean } | null }
interface Domain {
  boxes: Map<string, Box>;
  redirects: Map<string, string[]>;
  catchAll: string[] | null;
  filters: Array<Record<string, unknown>>;
  geo: boolean;
  antispam: { active: boolean; delete_mesage: boolean; score: number; white: string[]; black: string[] };
  antivirus: { active: boolean; delete_mesage: boolean };
  dkim: boolean;
  tls: boolean;
  seq: number;
}

const OK = 1000;
const fail = (code = 2303) => ({ code, data: null });
const done = (data: unknown = null, code = OK) => ({ code, data });

export function simulatedMail() {
  const domains = new Map<string, Domain>();
  const of = (hosting: string) => {
    let d = domains.get(hosting);
    if (!d) {
      d = { boxes: new Map(), redirects: new Map(), catchAll: null, filters: [], geo: false, antispam: { active: true, delete_mesage: false, score: 5, white: [], black: [] }, antivirus: { active: true, delete_mesage: false }, dkim: false, tls: false, seq: 1 };
      domains.set(hosting, d);
    }
    return d;
  };
  const today = () => new Date().toISOString().slice(0, 10) + " 03:00:00";

  const call: MailCall = async (command, p: Record<string, MailParam>) => {
    const hosting = String(p.hosting);
    const d = of(hosting);
    const name = String(p.account ?? p.alias ?? "");
    const box = d.boxes.get(name);
    const entry = (list: string[]) => list.map((domain, i) => ({ id: i + 1, domain }));
    switch (command.replace("Hosting_", "")) {
      case "Email_Account_GetAll": return done(Array.from(d.boxes, ([alias, b]) => ({ alias, account: `${alias}@${hosting}`, "catch-all": false, auto_response: !!b.autoReply?.activated, date: b.date, disabled: b.disabled })));
      case "Email_Account_Get": return box ? done({ alias: name, password: "????????", date: box.date, disabled: box.disabled }) : fail();
      case "Email_Account_Create": if (box) return fail(2302); d.boxes.set(name, { disabled: false, date: today(), copyTo: [], used: 0, autoReply: null }); return done();
      case "Email_Account_SetPassword": return box ? done() : fail();
      case "Email_Account_Activate": if (!box) return fail(); box.disabled = false; return done();
      case "Email_Account_Deactivate": if (!box) return fail(); box.disabled = true; return done();
      case "Email_Account_Empty": if (!box) return fail(); box.used = 0; return done();
      case "Email_Account_Delete": return d.boxes.delete(name) ? done() : fail();
      case "Email_Account_GetCopyTo": return box ? done(box.copyTo) : fail();
      case "Email_Account_SetCopyTo": if (!box) return fail(); box.copyTo = p.destination as string[]; return done();
      case "Email_Account_RemoveCopyTo": if (!box) return fail(); box.copyTo = []; return done();
      case "Email_UsedSpace_Get": return done(Object.fromEntries(Array.from(d.boxes, ([alias, b]) => [alias, `${b.used} MB`])));
      case "Email_Redirection_GetAll": return done([...Array.from(d.redirects, ([alias, destination]) => ({ alias, "catch-all": false, active: true, destination })), ...(d.catchAll ? [{ alias: "*", "catch-all": true, active: true, destination: d.catchAll }] : [])]);
      case "Email_Redirection_Create": if (box || d.redirects.has(name)) return fail(2302); d.redirects.set(name, p.destination as string[]); return done();
      case "Email_Redirection_Update": if (!d.redirects.has(name)) return fail(); d.redirects.set(name, p.destination as string[]); return done();
      case "Email_Redirection_Delete": return d.redirects.delete(name) ? done() : fail();
      case "Email_Redirection_ActivateCatchAll": d.catchAll = p.destination as string[]; return done();
      case "Email_Redirection_DeactivateCatchAll": d.catchAll = null; return done();
      case "Email_Autoresponse_Get": return box?.autoReply ? done({ alias: name, ...box.autoReply }) : fail();
      case "Email_Autoresponse_Create": if (!box) return fail(); box.autoReply = { text: String(p.text), from: String(p.start ?? ""), to: String(p.end ?? ""), activated: true }; return done();
      case "Email_Autoresponse_Activate": if (!box?.autoReply) return fail(); box.autoReply.activated = true; return done();
      case "Email_Autoresponse_Deactivate": if (!box?.autoReply) return fail(); box.autoReply.activated = false; return done();
      case "Email_Autoresponse_Delete": if (!box?.autoReply) return fail(); box.autoReply = null; return done();
      case "Email_AutomaticDeletion_CreateRule": case "Email_AutomaticDeletion_DeleteRule": return box ? done() : fail();
      case "Email_Filter_GetAll": return done(d.filters);
      case "Email_Filter_Create": d.filters.push({ ruleId: d.seq++, searchSubject: p.searchSubject, searchObject: p.searchObject, action: p.action, markLabel: p.markLabel ?? "" }); return done();
      case "Email_Filter_CreateForSpam": d.filters.push({ ruleId: d.seq++, searchSubject: "Spam", searchObject: "", action: p.action, markLabel: "" }); return done();
      case "Email_Filter_Delete": { const i = d.filters.findIndex((f) => f.ruleId === p.ruleId); if (i < 0) return fail(); d.filters.splice(i, 1); return done(); }
      case "Email_Filter_GetGeolocalization": return done(d.geo);
      case "Email_Filter_SetGeolocalization": d.geo = p.active === true; return done();
      case "Email_Antispam_GetConfig": return done({ active: d.antispam.active, delete_mesage: d.antispam.delete_mesage, label_subject: true });
      case "Email_Antispam_Activate": d.antispam.active = true; return done();
      case "Email_Antispam_Deactivate": d.antispam.active = false; return done();
      case "Email_Antispam_SetConfig": d.antispam.delete_mesage = p.action === "delete"; return done();
      case "Email_Antispam_GetScore": return done(d.antispam.score);
      case "Email_Antispam_SetScore": d.antispam.score = Number(p.score); return done();
      case "Email_Antispam_GetWhitelist": return done(entry(d.antispam.white));
      case "Email_Antispam_GetBlacklist": return done(entry(d.antispam.black));
      case "Email_Antispam_AddDomainToWhitelist": d.antispam.white.push(String(p.domain)); return done();
      case "Email_Antispam_AddDomainToBlacklist": d.antispam.black.push(String(p.domain)); return done();
      case "Email_Antispam_RemoveDomainFromWhitelist": d.antispam.white = d.antispam.white.filter((x) => x !== p.domain); return done();
      case "Email_Antispam_RemoveDomainFromBlacklist": d.antispam.black = d.antispam.black.filter((x) => x !== p.domain); return done();
      case "Email_Antivirus_GetConfig": return done({ ...d.antivirus, label_subject: false });
      case "Email_Antivirus_SetConfig": d.antivirus.delete_mesage = p.action === "delete"; return done();
      case "Email_Antivirus_UpdateAttachedFileFilter": return done();
      case "Email_Dkim_IsActive": return done(d.dkim);
      case "Email_Dkim_Get": return done({ hostname: "default._domainkey", text: "v=DKIM1; k=rsa; p=SIMULADO" });
      case "Email_Dkim_Activate": d.dkim = true; return done();
      case "Email_Dkim_Deactivate": d.dkim = false; return done();
      case "TlsMail_Get": return done(d.tls);
      case "TlsMail_Activate": d.tls = true; return done();
      case "TlsMail_Deactivate": d.tls = false; return done();
      case "GetMailInfo": return done({ server: "vl000.dinaserver.com", host: `mail.${hosting}`, TLS_activable: true, TLS_is_active: d.tls });
      case "Import_ApplyForEmailAccountImap": case "Import_ApplyForEmailAccountPop": {
        const dest = String(p.destinationUser);
        if (p.create && !d.boxes.has(dest)) d.boxes.set(dest, { disabled: false, date: today(), copyTo: [], used: 0, autoReply: null });
        return done(d.seq++, 1001);
      }
      case "Import_ListAll": return done([]);
      case "GetDaysWithBackups": return done([today()]);
      case "Backup_GetEmailAccounts": return done(Array.from(d.boxes.keys()));
      case "Backup_GetStatus": return done([]);
      case "Backup_Restore_EmailAccounts": return done(null, 1001);
      default: return fail(2000);
    }
  };
  return { call, domains };
}
