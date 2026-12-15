/**
 * Documentación del titular exigida por un destino: crear el grupo de documentos, subir cada archivo, ver el estado que
 * devuelve Zadarma y saber qué corregir si lo rechaza. Los archivos viajan al servidor y de ahí a Zadarma; Elephant solo guarda
 * nombre, tipo y tamaño. El estado se consulta (no hay aviso automático del proveedor): «Comprobar estado» lo refresca.
 */
import { useState } from "react";
import { FileUp, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastError } from "@/lib/errorMessage";
import { StatusBadge } from "@/components/admin/PanelUi";
import { DOC_TYPES, type DocGroup, type DocGroupState, type DocType } from "@shared/zadarma";
import { Field, selectClass } from "./telefoniaUi";
import { useI18n } from "@/i18n/I18nProvider";

const TONE: Record<DocGroupState, "success" | "warning" | "danger" | "info" | "neutral"> = { draft: "neutral", incomplete: "warning", in_review: "info", approved: "success", rejected: "danger" };

const toBase64 = (f: File) => new Promise<string>((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1] ?? "");
  r.onerror = () => ko(r.error);
  r.readAsDataURL(f);
});

export function DocGroupStatus({ group }: { group: DocGroup }) {
  const { t } = useI18n();
  const typeLabel = (x: string) => (DOC_TYPES as readonly string[]).includes(x) ? t(`telefoniaB.docs.type.${x}`) : x;
  return (
    <div className="space-y-1 text-sm">
      <p className="flex items-center gap-2"><span className="font-medium">{group.label}</span><StatusBadge tone={TONE[group.state]}>{t(`telefoniaB.docs.state.${group.state}`)}</StatusBadge></p>
      {group.files.length > 0 && <ul className="list-disc pl-5 text-muted-foreground">{group.files.map((f) => <li key={f.id}>{typeLabel(f.type)}: {f.name}{f.verified ? t("telefoniaB.docs.verified") : ""}</li>)}</ul>}
      {group.state === "rejected" && <p className="text-muted-foreground">{t("telefoniaB.docs.fixHint")}</p>}
      {group.issues.length > 0 && <ul className="list-disc pl-5 text-destructive">{group.issues.map((i, k) => <li key={k}>{i.type ? `${typeLabel(i.type)}: ` : ""}{i.message}</li>)}</ul>}
    </div>
  );
}

/** Solo en el recorrido simulado: permite ver qué pasa cuando Zadarma aprueba o rechaza la documentación. */
export function SimReview({ groupId, onDone }: { groupId: number; onDone?: () => void }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const m = trpc.zadarma.simulateReview.useMutation({
    onSuccess: () => { void utils.zadarma.docGroups.invalidate(); void utils.zadarma.whatsappStep.invalidate(); void utils.zadarma.overview.invalidate(); onDone?.(); },
    onError: (e) => toastError(e),
  });
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-warning/50 bg-warning/5 p-2 text-sm">
      <span className="text-muted-foreground">{t("telefoniaB.docs.simNote")}</span>
      <Button size="sm" variant="outline" disabled={m.isPending} onClick={() => m.mutate({ id: groupId, verdict: "approve" })}>{t("telefoniaB.docs.simApprove")}</Button>
      <Button size="sm" variant="outline" disabled={m.isPending} onClick={() => m.mutate({ id: groupId, verdict: "reject" })}>{t("telefoniaB.docs.simReject")}</Button>
    </div>
  );
}

/** `lockedGroupId`: el grupo ya está vinculado a un pedido; solo se puede completar o corregir (subir, comprobar), no elegir otro. */
export function DocsWizard({ directionId, value, onChange, lockedGroupId, country = "ES" }: { country?: string; directionId: string; value: number | null; onChange: (id: number | null) => void; lockedGroupId?: number }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const req = trpc.zadarma.docRequirements.useQuery({ country, directionId }, { retry: false });
  const groups = trpc.zadarma.docGroups.useQuery(undefined, { retry: false });
  const [h, setH] = useState({ salutation: "COMPANY" as "MR" | "MS" | "COMPANY", firstName: "", lastName: "", organization: "", organizationRegNumber: "", email: "", phone: "", country: "ES", city: "", address: "", zipCode: "", street: "", buildingNumber: "" });
  const [type, setType] = useState<DocType>("passport");
  const set = (k: keyof typeof h, v: string) => setH((x) => ({ ...x, [k]: v }));
  const done = () => { void utils.zadarma.docGroups.invalidate(); void utils.zadarma.whatsappStep.invalidate(); void utils.zadarma.overview.invalidate(); };
  const create = trpc.zadarma.createDocGroup.useMutation({ onSuccess: (g) => { toast.success(t("telefoniaB.docs.groupCreated")); onChange(g.id); done(); }, onError: (e) => toastError(e) });
  const upload = trpc.zadarma.uploadDoc.useMutation({ onSuccess: () => { toast.success(t("telefoniaB.docs.docSent")); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.refreshDocGroup.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const mine = (groups.data ?? []).filter((g) => (lockedGroupId ? g.id === lockedGroupId : g.directionId === directionId && (g.orderId == null || g.id === value)));
  const sel = mine.find((g) => g.id === (lockedGroupId ?? value)) ?? null;
  const ready = h.firstName.trim() && h.lastName.trim() && h.email.trim() && h.phone.trim() && h.city.trim() && h.address.trim() && h.zipCode.trim() && h.street.trim() && h.buildingNumber.trim() && (h.salutation !== "COMPANY" || h.organization.trim());
  const pick = async (f: File | undefined) => {
    if (!f || !sel) return;
    if (f.size > (req.data?.maxBytes ?? 6 * 1024 * 1024)) { toast.error(t("telefoniaB.docs.tooBig")); return; }
    upload.mutate({ id: sel.id, type, fileName: f.name, dataBase64: await toBase64(f) });
  };
  if (req.isLoading) return <p className="text-sm text-muted-foreground">{t("telefoniaB.docs.loading")}</p>;
  if (!req.data?.required) return null;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <p className="text-sm font-medium text-foreground">{t("telefoniaB.docs.heading")}</p>
      {!lockedGroupId && mine.length > 0 && (
        <Field label={t("telefoniaB.docs.ready")}>
          <select className={selectClass} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t("telefoniaB.docs.createNew")}</option>
            {mine.map((g) => <option key={g.id} value={g.id}>{g.label} · {t(`telefoniaB.docs.state.${g.state}`)}</option>)}
          </select>
        </Field>
      )}
      {!sel ? (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("telefoniaB.docs.holder")}><select className={selectClass} value={h.salutation} onChange={(e) => set("salutation", e.target.value)}><option value="COMPANY">{t("telefoniaB.docs.company")}</option><option value="MR">{t("telefoniaB.docs.personMr")}</option><option value="MS">{t("telefoniaB.docs.personMs")}</option></select></Field>
            {h.salutation === "COMPANY" && <Field label={t("telefoniaB.docs.holderCompany")}><Input value={h.organization} onChange={(e) => set("organization", e.target.value)} maxLength={160} /></Field>}
            <Field label={t("telefoniaB.docs.firstName")}><Input value={h.firstName} onChange={(e) => set("firstName", e.target.value)} maxLength={80} /></Field>
            <Field label={t("telefoniaB.docs.lastName")}><Input value={h.lastName} onChange={(e) => set("lastName", e.target.value)} maxLength={80} /></Field>
            <Field label={t("telefoniaB.docs.email")}><Input type="email" value={h.email} onChange={(e) => set("email", e.target.value)} maxLength={160} /></Field>
            <Field label={t("telefoniaB.docs.phone")}><Input value={h.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} /></Field>
            <Field label={t("telefoniaB.docs.street")}><Input value={h.street} onChange={(e) => set("street", e.target.value)} maxLength={120} /></Field>
            <Field label={t("telefoniaB.docs.number")}><Input value={h.buildingNumber} onChange={(e) => set("buildingNumber", e.target.value)} maxLength={20} /></Field>
            <Field label={t("telefoniaB.docs.fullAddress")}><Input value={h.address} onChange={(e) => set("address", e.target.value)} maxLength={200} /></Field>
            <Field label={t("telefoniaB.docs.city")}><Input value={h.city} onChange={(e) => set("city", e.target.value)} maxLength={100} /></Field>
            <Field label={t("telefoniaB.docs.zip")}><Input value={h.zipCode} onChange={(e) => set("zipCode", e.target.value)} maxLength={20} /></Field>
          </div>
          <Button variant="outline" disabled={!ready || create.isPending} onClick={() => create.mutate({ country, directionId, holder: { ...h, organization: h.organization || null, organizationRegNumber: h.organizationRegNumber || null } })}>
            {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.docs.createGroup")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <DocGroupStatus group={sel} />
          {sel.state !== "approved" && (
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("telefoniaB.docs.docToUpload")}><select className={selectClass} value={type} onChange={(e) => setType(e.target.value as DocType)}>{DOC_TYPES.map((dt) => <option key={dt} value={dt}>{t(`telefoniaB.docs.type.${dt}`)}</option>)}</select></Field>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-sm focus-within:ring-2 focus-within:ring-ring">
                {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}{t("telefoniaB.docs.chooseFile")}
                <input type="file" className="sr-only" accept="image/jpeg,image/png,application/pdf" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
          )}
          <Button variant="outline" size="sm" onClick={() => refresh.mutate({ id: sel.id })} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaB.docs.checkState")}</Button>
        </div>
      )}
    </div>
  );
}
