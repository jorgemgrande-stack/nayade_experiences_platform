import React, { useState } from "react";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Mail, Plus, Pencil, Trash2, RefreshCw, CheckCircle2, XCircle,
  Eye, EyeOff, ChevronDown, ChevronUp, Server, Send,
} from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { PanelLoading, PanelError, PanelEmpty } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";

// ─── Types ────────────────────────────────────────────────────────────────────

type AccountForm = {
  name: string; email: string;
  imapHost: string; imapPort: number; imapSecure: boolean;
  imapUser: string; imapPassword: string;
  smtpHost: string; smtpPort: number; smtpSecure: boolean;
  smtpUser: string; smtpPassword: string;
  fromName: string; fromEmail: string;
  isDefault: boolean; syncEnabled: boolean; syncIntervalMinutes: number;
  folderInbox: string; folderSent: string; folderArchive: string; folderTrash: string;
  maxEmailsPerSync: number;
};

const EMPTY_FORM: AccountForm = {
  name: "", email: "",
  imapHost: "", imapPort: 993, imapSecure: true, imapUser: "", imapPassword: "",
  smtpHost: "", smtpPort: 587, smtpSecure: false, smtpUser: "", smtpPassword: "",
  fromName: "", fromEmail: "",
  isDefault: false, syncEnabled: true, syncIntervalMinutes: 5,
  folderInbox: "INBOX", folderSent: "Sent", folderArchive: "Archive", folderTrash: "Trash",
  maxEmailsPerSync: 50,
};

// ─── Field row helper ─────────────────────────────────────────────────────────

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

// Sección del formulario: título, descripción breve y los campos (tarjeta local de esta pantalla)
function FormSection({ icon, title, description, tone = "text-foreground", children }: { icon?: React.ReactNode; title: string; description?: string; tone?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border/50 bg-muted/20 p-4">
      <header className="space-y-0.5">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className={`text-xs font-semibold uppercase tracking-wider ${tone}`}>{title}</h3>
        </div>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </header>
      {children}
    </section>
  );
}

function PasswordInput({ value, onChange, placeholder, name }: {
  value: string; onChange: (v: string) => void; placeholder?: string; name: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input type={show ? "text" : "password"} {...serviceSecretProps(name)} value={value} onChange={e => onChange(e.target.value)}
        placeholder={placeholder} className="h-8 text-xs pr-8 font-mono" />
      <button type="button" onClick={() => setShow(s => !s)}
        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground/70">
        {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
      </button>
    </div>
  );
}

// ─── Account form modal ───────────────────────────────────────────────────────

export function AccountModal({
  open, onClose, initial, editId,
}: {
  open: boolean;
  onClose: () => void;
  initial?: AccountForm;
  editId?: number;
}) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [form, setForm] = useState<AccountForm>(initial ?? EMPTY_FORM);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [imapTestResult, setImapTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [smtpTestResult, setSmtpTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testingImap, setTestingImap] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  // Aviso visible en los campos obligatorios que el botón de guardar exige (se muestra al salir del campo vacío)
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const touch = (k: string) => () => setTouched(p => ({ ...p, [k]: true }));
  const missing = (k: "name" | "imapHost" | "smtpHost") => (touched[k] && !form[k].trim() ? t("settingsEmailAccounts.modal.required") : undefined);
  const canSubmit = !!form.name && !!form.imapHost && !!form.smtpHost;

  const f = (k: keyof AccountForm) => (v: any) => setForm(p => ({ ...p, [k]: v }));

  const createMut = trpc.emailAccounts.create.useMutation({
    onSuccess: () => { toast.success(t("settingsEmailAccounts.created")); utils.emailAccounts.list.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const updateMut = trpc.emailAccounts.update.useMutation({
    onSuccess: () => { toast.success(t("settingsEmailAccounts.updated")); utils.emailAccounts.list.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const testImapMut = trpc.emailAccounts.testImap.useMutation({
    onSuccess: r => setImapTestResult(r),
    onError: e => setImapTestResult({ ok: false, message: e.message }),
  });
  const testSmtpMut = trpc.emailAccounts.testSmtp.useMutation({
    onSuccess: r => setSmtpTestResult(r),
    onError: e => setSmtpTestResult({ ok: false, message: e.message }),
  });

  async function handleTestImap() {
    setTestingImap(true); setImapTestResult(null);
    await testImapMut.mutateAsync({
      host: form.imapHost, port: form.imapPort, secure: form.imapSecure,
      user: form.imapUser, password: form.imapPassword, folder: form.folderInbox,
    });
    setTestingImap(false);
  }

  async function handleTestSmtp() {
    setTestingSmtp(true); setSmtpTestResult(null);
    await testSmtpMut.mutateAsync({
      host: form.smtpHost, port: form.smtpPort, secure: form.smtpSecure,
      user: form.smtpUser, password: form.smtpPassword,
    });
    setTestingSmtp(false);
  }

  function handleSubmit() {
    if (editId) {
      updateMut.mutate({ ...form, id: editId });
    } else {
      createMut.mutate(form);
    }
  }

  const isPending = createMut.isPending || updateMut.isPending;

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editId ? t("settingsEmailAccounts.modal.editTitle") : t("settingsEmailAccounts.modal.newTitle")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <p className="text-xs text-muted-foreground">{t("settingsEmailAccounts.modal.requiredNote")}</p>
          {/* General */}
          <FormSection icon={<Mail className="w-3.5 h-3.5 text-muted-foreground" />} title={t("settingsEmailAccounts.modal.account")} description={t("settingsEmailAccounts.modal.accountDesc")}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label={t("settingsEmailAccounts.modal.accountName")} error={missing("name")}>
              <Input {...serviceFieldProps("cuenta-nombre")} value={form.name} onChange={e => f("name")(e.target.value)} onBlur={touch("name")} aria-invalid={!!missing("name")} className="h-9 sm:h-8 text-xs" placeholder={t("settingsEmailAccounts.modal.accountNamePh")} />
            </Field>
            <Field label={t("settingsEmailAccounts.modal.accountEmail")}>
              <Input {...serviceFieldProps("cuenta-direccion")} value={form.email} onChange={e => f("email")(e.target.value)} className="h-8 text-xs" placeholder="info@empresa.es" />
            </Field>
            <Field label={t("settingsEmailAccounts.modal.fromName")}>
              <Input {...serviceFieldProps("cuenta-remitente-nombre")} value={form.fromName} onChange={e => f("fromName")(e.target.value)} className="h-8 text-xs" placeholder={t("settingsEmailAccounts.modal.fromNamePh")} />
            </Field>
            <Field label={t("settingsEmailAccounts.modal.fromEmail")}>
              <Input {...serviceFieldProps("cuenta-remitente-direccion")} value={form.fromEmail} onChange={e => f("fromEmail")(e.target.value)} className="h-9 sm:h-8 text-xs" placeholder="info@tuempresa.es" />
            </Field>
          </div>
          </FormSection>

          {/* IMAP */}
          <FormSection icon={<Server className="w-3.5 h-3.5 text-info" />} tone="text-info" title={t("settingsEmailAccounts.modal.receiving")} description={t("settingsEmailAccounts.modal.receivingDesc")}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Field label={t("settingsEmailAccounts.modal.imapServer")} error={missing("imapHost")}>
                  <Input {...serviceFieldProps("imap-servidor")} value={form.imapHost} onChange={e => f("imapHost")(e.target.value)} onBlur={touch("imapHost")} aria-invalid={!!missing("imapHost")} className="h-9 sm:h-8 text-xs font-mono" placeholder="imap.empresa.es" />
                </Field>
              </div>
              <Field label={t("settingsEmailAccounts.modal.port")}>
                <Input type="number" value={form.imapPort} onChange={e => f("imapPort")(Number(e.target.value))} className="h-8 text-xs" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.imapUser")}>
                <Input {...serviceFieldProps("imap-usuario")} value={form.imapUser} onChange={e => f("imapUser")(e.target.value)} className="h-8 text-xs" placeholder="usuario@empresa.es" />
              </Field>
              <div className="sm:col-span-2">
                <Field label={t("settingsEmailAccounts.modal.imapPassword")}>
                  <PasswordInput name="imap-clave" value={form.imapPassword} onChange={f("imapPassword")} placeholder={editId ? t("settingsEmailAccounts.modal.keepEmpty") : ""} />
                </Field>
              </div>
              <div className="flex items-center gap-2 pt-4">
                <input type="checkbox" id="imap-secure" checked={form.imapSecure}
                  onChange={e => f("imapSecure")(e.target.checked)} className="accent-sky-500" />
                <label htmlFor="imap-secure" className="text-xs cursor-pointer">SSL/TLS</label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={handleTestImap} disabled={testingImap || !form.imapHost}
                className="h-7 text-xs gap-1">
                {testingImap ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Server className="w-3 h-3" />}
                {t("settingsEmailAccounts.modal.testImap")}
              </Button>
              {imapTestResult && (
                <span className={`text-xs flex items-center gap-1 ${imapTestResult.ok ? "text-success" : "text-danger"}`}>
                  {imapTestResult.ok ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                  {imapTestResult.message}
                </span>
              )}
            </div>
          </FormSection>

          {/* SMTP */}
          <FormSection icon={<Send className="w-3.5 h-3.5 text-primary" />} tone="text-primary" title={t("settingsEmailAccounts.modal.sending")} description={t("settingsEmailAccounts.modal.sendingDesc")}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <Field label={t("settingsEmailAccounts.modal.smtpServer")} error={missing("smtpHost")}>
                  <Input {...serviceFieldProps("smtp-servidor")} value={form.smtpHost} onChange={e => f("smtpHost")(e.target.value)} onBlur={touch("smtpHost")} aria-invalid={!!missing("smtpHost")} className="h-9 sm:h-8 text-xs font-mono" placeholder="smtp.empresa.es" />
                </Field>
              </div>
              <Field label={t("settingsEmailAccounts.modal.port")}>
                <Input type="number" value={form.smtpPort} onChange={e => f("smtpPort")(Number(e.target.value))} className="h-8 text-xs" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.smtpUser")}>
                <Input {...serviceFieldProps("smtp-usuario")} value={form.smtpUser} onChange={e => f("smtpUser")(e.target.value)} className="h-8 text-xs" placeholder="usuario@empresa.es" />
              </Field>
              <div className="sm:col-span-2">
                <Field label={t("settingsEmailAccounts.modal.smtpPassword")}>
                  <PasswordInput name="smtp-clave" value={form.smtpPassword} onChange={f("smtpPassword")} placeholder={editId ? t("settingsEmailAccounts.modal.keepEmpty") : ""} />
                </Field>
              </div>
              <div className="flex items-center gap-2 pt-4">
                <input type="checkbox" id="smtp-secure" checked={form.smtpSecure}
                  onChange={e => f("smtpSecure")(e.target.checked)} className="accent-violet-500" />
                <label htmlFor="smtp-secure" className="text-xs cursor-pointer">SSL/TLS</label>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={handleTestSmtp} disabled={testingSmtp || !form.smtpHost}
                className="h-7 text-xs gap-1">
                {testingSmtp ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                {t("settingsEmailAccounts.modal.testSmtp")}
              </Button>
              {smtpTestResult && (
                <span className={`text-xs flex items-center gap-1 ${smtpTestResult.ok ? "text-success" : "text-danger"}`}>
                  {smtpTestResult.ok ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                  {smtpTestResult.message}
                </span>
              )}
            </div>
          </FormSection>

          {/* Advanced */}
          <button type="button" onClick={() => setShowAdvanced(s => !s)}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground/70">
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {t("settingsEmailAccounts.modal.advanced")}
          </button>
          {showAdvanced && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <Field label={t("settingsEmailAccounts.modal.folderInbox")}>
                <Input value={form.folderInbox} onChange={e => f("folderInbox")(e.target.value)} className="h-8 text-xs font-mono" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.folderSent")}>
                <Input value={form.folderSent} onChange={e => f("folderSent")(e.target.value)} className="h-8 text-xs font-mono" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.folderArchive")}>
                <Input value={form.folderArchive} onChange={e => f("folderArchive")(e.target.value)} className="h-8 text-xs font-mono" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.folderTrash")}>
                <Input value={form.folderTrash} onChange={e => f("folderTrash")(e.target.value)} className="h-8 text-xs font-mono" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.perSync")}>
                <Input type="number" value={form.maxEmailsPerSync} onChange={e => f("maxEmailsPerSync")(Number(e.target.value))} className="h-8 text-xs" />
              </Field>
              <Field label={t("settingsEmailAccounts.modal.syncInterval")}>
                <Input type="number" value={form.syncIntervalMinutes} onChange={e => f("syncIntervalMinutes")(Number(e.target.value))} className="h-8 text-xs" />
              </Field>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="sync-enabled" checked={form.syncEnabled}
                  onChange={e => f("syncEnabled")(e.target.checked)} className="accent-sky-500" />
                <label htmlFor="sync-enabled" className="text-xs cursor-pointer">{t("settingsEmailAccounts.modal.autoSync")}</label>
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="is-default" checked={form.isDefault}
                  onChange={e => f("isDefault")(e.target.checked)} className="accent-sky-500" />
                <label htmlFor="is-default" className="text-xs cursor-pointer">{t("settingsEmailAccounts.modal.isDefault")}</label>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="sticky -bottom-6 z-10 -mx-6 -mb-6 flex-row flex-wrap items-center justify-end gap-2 border-t border-border/50 bg-background px-6 py-3">
          {!canSubmit && <p role="status" className="w-full text-xs text-muted-foreground sm:mr-auto sm:w-auto">{t("settingsEmailAccounts.modal.needed")}</p>}
          <Button variant="ghost" size="sm" onClick={onClose}>{t("settingsEmailAccounts.modal.cancel")}</Button>
          <Button size="sm" onClick={handleSubmit} disabled={isPending || !canSubmit}
            className="gap-1">
            {isPending && <RefreshCw className="w-3 h-3 animate-spin" />}
            {editId ? t("settingsEmailAccounts.modal.saveChanges") : t("settingsEmailAccounts.modal.createAccount")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function EmailAccountsSettings() {
  const { t, format } = useI18n();
  const utils = trpc.useUtils();
  const { data: accounts = [], isLoading, isError, error: listError, refetch: refetchList } = trpc.emailAccounts.list.useQuery();
  const [showCreate, setShowCreate] = useState(false);
  const [editAccount, setEditAccount] = useState<any | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const deleteMut = trpc.emailAccounts.delete.useMutation({
    onSuccess: () => { toast.success(t("settingsEmailAccounts.deleted")); utils.emailAccounts.list.invalidate(); setDeleteId(null); },
    onError: e => toast.error(e.message),
  });
  const setActiveMut = trpc.emailAccounts.setActive.useMutation({
    onSuccess: () => utils.emailAccounts.list.invalidate(),
    onError: e => toast.error(e.message),
  });
  const syncMut = trpc.emailAccounts.syncNow.useMutation({
    onSuccess: (data) => {
      toast.success(t("settingsEmailAccounts.syncDone", { synced: data.synced, errors: data.errors ?? 0 }));
      utils.emailAccounts.list.invalidate();
    },
    onError: e => toast.error(e.message),
  });

  function toEditForm(a: any): AccountForm {
    return {
      name: a.name, email: a.email,
      imapHost: a.imapHost, imapPort: a.imapPort, imapSecure: a.imapSecure,
      imapUser: a.imapUser, imapPassword: "",
      smtpHost: a.smtpHost, smtpPort: a.smtpPort, smtpSecure: a.smtpSecure,
      smtpUser: a.smtpUser, smtpPassword: "",
      fromName: a.fromName, fromEmail: a.fromEmail,
      isDefault: a.isDefault, syncEnabled: a.syncEnabled,
      syncIntervalMinutes: a.syncIntervalMinutes,
      folderInbox: a.folderInbox, folderSent: a.folderSent,
      folderArchive: a.folderArchive, folderTrash: a.folderTrash,
      maxEmailsPerSync: a.maxEmailsPerSync,
    };
  }

  return (
    <AdminLayout>
      <div data-be="cfg-correo" className="max-w-4xl mx-auto px-6 py-8 space-y-6">
        {/* Header */}
        <PanelPageHeader
          icon={<Mail />}
          title={t("settingsEmailAccounts.title")}
          description={t("settingsEmailAccounts.intro")}
          actions={
          <>
            <Button size="sm" variant="outline" onClick={() => syncMut.mutate({})} disabled={syncMut.isPending} className="gap-1 text-xs">
              {syncMut.isPending ? <RefreshCw className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              {t("settingsEmailAccounts.syncNow")}
            </Button>
            <Button size="sm" onClick={() => setShowCreate(true)} className="gap-1 text-xs">
              <Plus className="w-3 h-3" /> {t("settingsEmailAccounts.newAccount")}
            </Button>
          </>
          }
        />

        {/* Accounts list */}
        {isLoading ? (
          <PanelLoading />
        ) : isError ? (
          <PanelError error={listError} onRetry={() => void refetchList()} />
        ) : accounts.length === 0 ? (
          <PanelEmpty icon={<Mail className="w-5 h-5" />} title={t("settingsEmailAccounts.empty")}>
            <Button size="sm" onClick={() => setShowCreate(true)} className="gap-1">
              <Plus className="w-3 h-3" /> {t("settingsEmailAccounts.addFirst")}
            </Button>
          </PanelEmpty>
        ) : (
          <div data-be="cfg-correo-lista" className="space-y-3">
            {accounts.map(account => (
              <div key={account.id}
                className="rounded-xl border border-border/40 bg-card p-4 flex items-center gap-4">
                {/* Avatar */}
                <div className="w-10 h-10 rounded-full bg-info/15 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4 text-info" />
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium overflow-hidden text-ellipsis whitespace-nowrap">{account.name}</p>
                    {account.isDefault && (
                      <span className="text-xs bg-info/15 text-info px-1.5 py-0.5 rounded-full">
                        {t("settingsEmailAccounts.isDefaultBadge")}
                      </span>
                    )}
                    {!account.isActive && (
                      <span className="text-xs bg-foreground/10 text-muted-foreground px-1.5 py-0.5 rounded-full">
                        {t("settingsEmailAccounts.inactive")}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap">{account.email}</p>
                  <div className="flex gap-3 mt-1 text-xs text-muted-foreground">
                    <span>IMAP: {account.imapHost}:{account.imapPort}</span>
                    <span>SMTP: {account.smtpHost}:{account.smtpPort}</span>
                    {account.lastSyncAt && (
                      <span>{t("settingsEmailAccounts.lastSync", { date: format.dateTime(account.lastSyncAt, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) })}</span>
                    )}
                  </div>
                  {account.lastSyncError && (
                    <p className="text-xs text-danger mt-0.5 overflow-hidden text-ellipsis whitespace-nowrap">⚠ {account.lastSyncError}</p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 shrink-0">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={account.isActive}
                      onChange={e => setActiveMut.mutate({ id: account.id, isActive: e.target.checked })}
                      className="accent-sky-500" />
                    <span className="text-xs text-muted-foreground">{t("settingsEmailAccounts.active")}</span>
                  </label>
                  <Button aria-label={`Editar: ${account.email}`} size="sm" variant="ghost" className="h-7 px-2"
                    onClick={() => setEditAccount(account)}>
                    <Pencil className="w-3 h-3" />
                  </Button>
                  <Button aria-label={`Eliminar: ${account.email}`} size="sm" variant="ghost" className="h-7 px-2 hover:text-danger"
                    onClick={() => setDeleteId(account.id)}>
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Create modal */}
        {showCreate && (
          <AccountModal open onClose={() => setShowCreate(false)} />
        )}

        {/* Edit modal */}
        {editAccount && (
          <AccountModal
            open
            onClose={() => setEditAccount(null)}
            initial={toEditForm(editAccount)}
            editId={editAccount.id}
          />
        )}

        {/* Delete confirm */}
        <Dialog open={deleteId !== null} onOpenChange={v => { if (!v) setDeleteId(null); }}>
          <DialogContent className="max-w-sm">
            <DialogHeader><DialogTitle>{t("settingsEmailAccounts.deleteTitle")}</DialogTitle></DialogHeader>
            <p className="text-sm text-foreground/70">
              {t("settingsEmailAccounts.deleteText")}
            </p>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setDeleteId(null)}>{t("settingsEmailAccounts.cancel")}</Button>
              <Button size="sm" variant="destructive"
                onClick={() => deleteId && deleteMut.mutate({ id: deleteId })}
                disabled={deleteMut.isPending}>
                {t("settingsEmailAccounts.delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
