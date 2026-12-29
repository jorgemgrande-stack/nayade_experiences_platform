/**
 * Elephant Studio · ES-049 — «Conexiones de IA» (alemán: «KI-Verbindungen»).
 * Equivalencia humano ↔ IA (P0): lo que un asistente de IA hace en Studio con una conexión, una persona lo ve, lo limita y lo revoca aquí,
 * con los mismos permisos. Todo está APAGADO por defecto. Nada de lo que se muestra son datos de acceso: las conexiones solo enseñan
 * cliente, persona, permisos y fechas; el registro de operaciones, un resumen sin contenido.
 *
 * Ruta: /admin/studio-conexiones-ia (enlace en el menú «Más opciones» del editor de Studio). Sin entrada en el menú lateral.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { ArrowLeft, Bot, Copy, Loader2, ShieldAlert } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAdmin2 } from "@/components/be-ui/useAdmin2";
import { useAuth } from "@/_core/hooks/useAuth";
import { AuthRequired, PanelSpinner } from "@/components/auth/AuthRequired";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { useStudioDeniedText, useStudioPermissions } from "@/hooks/useStudioPermissions";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { studioRouteAccess } from "@shared/studio/routeAccess";
import { PanelEmpty, PanelError } from "@/components/admin/PanelStates";

export const MCP_CONNECTIONS_PATH = "/admin/studio-conexiones-ia";

const fmt = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleString() : "—");
const SCOPE_TEXT: Record<string, string> = { "studio:read": "Leer", "studio:edit": "Editar borradores", "studio:publish": "Publicar", "studio:admin": "Administrar" };

export default function McpConnectionsPage() {
  const { loading, isAuthenticated, user } = useAuth();
  const [location] = useLocation();
  const { data: publicSettings } = trpc.config.getPublicSettings.useQuery(undefined, { enabled: isAuthenticated, staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false });
  useAdmin2(publicSettings);
  const tx = useStudioText();
  const role = (user as { role?: string } | null)?.role;
  const corp = trpc.cms.studioPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const perms = trpc.auth.myPermissions.useQuery(undefined, { enabled: isAuthenticated && !!role && role !== "admin", staleTime: 60_000, refetchOnWindowFocus: false, retry: false });
  const subscription = usePanelSubscription();
  if (loading) return <PanelSpinner />;
  if (!isAuthenticated) return <AuthRequired returnTo={location} />;
  const access = studioRouteAccess({
    role, corporate: corp.data, corporateSettled: corp.data !== undefined || corp.isError, permissions: perms.data, permissionsSettled: perms.data !== undefined || perms.isError, permissionsFailed: perms.isError,
  });
  if (access === "loading" || subscription.mode === "loading") return <PanelSpinner />;
  // Misma licencia que el editor de Studio (el servidor la exige igualmente en cada procedimiento)
  if (access === "denied" || !subscription.can("cms-editor")) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <PanelEmpty title={tx("Sin acceso a Elephant Studio")} description={tx("Tu usuario no tiene permiso para editar la web. Pide acceso a un administrador.")}>
          <Button asChild variant="outline" size="sm"><Link href="/admin">{tx("Volver al panel")}</Link></Button>
        </PanelEmpty>
      </div>
    );
  }
  return <McpConnectionsScreen />;
}

function CopyField({ label, value }: { label: string; value: string }) {
  const tx = useStudioText();
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => { void navigator.clipboard?.writeText(value).then(() => toast.success(tx("Copiado"))).catch(() => toast.error(tx("No se pudo copiar"))); }}>
          <Copy className="mr-1.5 h-4 w-4" aria-hidden />{tx("Copiar")}
        </Button>
      </div>
    </div>
  );
}

type Confirm = null | { kind: "enable" | "adminTools" | "revoke" | "revokeMine" | "revokeAll"; id?: string };

function McpConnectionsScreen() {
  const tx = useStudioText();
  const perms = useStudioPermissions();
  const denied = useStudioDeniedText();
  const utils = trpc.useUtils();
  const canAdmin = perms.canAdmin;
  const settings = trpc.mcpConnections.settings.useQuery(undefined, { enabled: canAdmin, retry: false, refetchOnWindowFocus: false });
  const mine = trpc.mcpConnections.myConnections.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const all = trpc.mcpConnections.connections.useQuery(undefined, { enabled: canAdmin, retry: false, refetchOnWindowFocus: false });
  const [confirm, setConfirm] = useState<Confirm>(null);
  const done = () => Promise.all([utils.mcpConnections.settings.invalidate(), utils.mcpConnections.myConnections.invalidate(), utils.mcpConnections.connections.invalidate(), utils.mcpConnections.auditList.invalidate()]);
  const fail = (e: { message?: string }) => toast.error(e.message || tx("No se pudo completar la acción"));
  const setEnabled = trpc.mcpConnections.setEnabled.useMutation({ onSuccess: (r) => { toast.success(r.oauthEnabled ? tx("Conexiones de IA activadas") : tx("Conexiones de IA desactivadas")); void done(); }, onError: fail });
  const setAdminTools = trpc.mcpConnections.setAdminTools.useMutation({ onSuccess: () => { toast.success(tx("Ajuste guardado")); void done(); }, onError: fail });
  const revoke = trpc.mcpConnections.revoke.useMutation({ onSuccess: () => { toast.success(tx("Conexión revocada")); void done(); }, onError: fail });
  const revokeMine = trpc.mcpConnections.revokeMine.useMutation({ onSuccess: () => { toast.success(tx("Conexión revocada")); void done(); }, onError: fail });
  const revokeAll = trpc.mcpConnections.revokeAll.useMutation({ onSuccess: (r) => { toast.success(tx("{n} conexiones revocadas", { n: r.revoked })); void done(); }, onError: fail });

  const s = settings.data;
  const busy = setEnabled.isPending || setAdminTools.isPending || revoke.isPending || revokeMine.isPending || revokeAll.isPending;
  const runConfirmed = () => {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === "enable") setEnabled.mutate({ enabled: true });
    else if (c.kind === "adminTools") setAdminTools.mutate({ enabled: true });
    else if (c.kind === "revoke" && c.id) revoke.mutate({ id: c.id });
    else if (c.kind === "revokeMine" && c.id) revokeMine.mutate({ id: c.id });
    else if (c.kind === "revokeAll") revokeAll.mutate();
  };
  const confirmText: Record<string, { title: string; body: string; action: string }> = {
    enable: { title: tx("¿Activar las conexiones de IA?"), body: tx("Permitirás que personas de tu empresa autoricen a un asistente de IA (por ejemplo ChatGPT) a trabajar en Elephant Studio con SUS permisos. Cada persona decide qué concede: leer, editar borradores y, solo si lo marca, publicar. Puedes apagarlo y revocar todas las conexiones en cualquier momento."), action: tx("Activar") },
    adminTools: { title: tx("¿Permitir herramientas de administración?"), body: tx("Los asistentes con el permiso «Administrar» podrán leer y cambiar la cabecera, el pie y la apariencia de TODA la web en vivo. Solo lo concede quien tenga administración de Studio. Recomendado: déjalo desactivado."), action: tx("Permitir") },
    revoke: { title: tx("¿Revocar esta conexión?"), body: tx("El asistente pierde el acceso en su siguiente llamada. Para volver a usarlo habrá que conectarlo de nuevo."), action: tx("Revocar") },
    revokeMine: { title: tx("¿Revocar tu conexión?"), body: tx("El asistente pierde el acceso en su siguiente llamada. Para volver a usarlo habrá que conectarlo de nuevo."), action: tx("Revocar") },
    revokeAll: { title: tx("¿Revocar TODAS las conexiones?"), body: tx("Todos los asistentes conectados a tu empresa pierden el acceso ahora mismo."), action: tx("Revocar todas") },
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Button asChild variant="ghost" size="icon" aria-label={tx("Volver a Studio")}><Link href="/admin/studio"><ArrowLeft className="h-4 w-4" aria-hidden /></Link></Button>
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold"><Bot className="h-5 w-5" aria-hidden />{tx("Conexiones de IA")}</h1>
          <p className="text-sm text-muted-foreground">{tx("Qué asistentes de IA trabajan en tu Studio, con qué permisos y qué han hecho. Todo lo que hacen lo puede hacer una persona desde la interfaz, y tú puedes cortarlo cuando quieras.")}</p>
        </div>
      </div>

      {/* 1. Interruptores de la empresa (administración de Studio) */}
      <section aria-labelledby="mcp-ajustes" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 id="mcp-ajustes" className="text-base font-semibold">{tx("Ajustes de la empresa")}</h2>
        {!canAdmin ? (
          <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{denied("admin")}. {tx("Aquí solo puedes ver y revocar tus propias conexiones.")}</p>
        ) : settings.isError ? (
          <PanelError error={settings.error} onRetry={() => void settings.refetch()} />
        ) : !s ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{tx("Cargando…")}</div>
        ) : (
          <>
            {s.globalDisabled && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />{tx("El servidor tiene un corte global activo (MCP_OAUTH_DISABLED): aunque actives la empresa, ninguna conexión funciona hasta que se retire.")}</p>
            )}
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="mcp-enabled" className="text-sm font-medium">{tx("Permitir conexiones de asistentes de IA")}</Label>
                <p className="text-sm text-muted-foreground">{tx("Apagado por defecto. Apagarlo corta al instante todas las conexiones sin borrarlas.")}</p>
              </div>
              <Switch id="mcp-enabled" checked={s.oauthEnabled} disabled={busy} onCheckedChange={(v) => (v ? setConfirm({ kind: "enable" }) : setEnabled.mutate({ enabled: false }))} />
            </div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor="mcp-admin-tools" className="text-sm font-medium">{tx("Herramientas de administración para asistentes")}</Label>
                <p className="text-sm text-muted-foreground">{tx("Desactivado por defecto. Permite al asistente con el permiso «Administrar» cambiar cabecera, pie y apariencia de toda la web.")}</p>
              </div>
              <Switch id="mcp-admin-tools" checked={s.adminToolsEnabled} disabled={busy || !s.oauthEnabled} onCheckedChange={(v) => (v ? setConfirm({ kind: "adminTools" }) : setAdminTools.mutate({ enabled: false }))} />
            </div>
          </>
        )}
      </section>

      {/* 2. Datos para configurar el conector en ChatGPT */}
      {canAdmin && s?.connector && (
        <section aria-labelledby="mcp-chatgpt" className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 id="mcp-chatgpt" className="text-base font-semibold">{tx("Datos para configurar el conector en ChatGPT")}</h2>
          <CopyField label={tx("Dirección del servidor MCP")} value={s.connector.mcpUrl} />
          <CopyField label={tx("Metadatos del recurso")} value={s.connector.resourceMetadataUrl} />
          <CopyField label={tx("Metadatos del servidor de autorización")} value={s.connector.authorizationServerMetadataUrl} />
          {s.connector.redirectUris.map((u) => <CopyField key={u} label={tx("Dirección de retorno admitida")} value={u} />)}
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{tx("En ChatGPT, activa el modo desarrollador y añade un conector personalizado (MCP).")}</li>
            <li>{tx("Pega la dirección del servidor MCP y elige OAuth como autenticación.")}</li>
            <li>{tx("ChatGPT te llevará a Elephant Studio: inicia sesión si hace falta y revisa los permisos. Por defecto solo se proponen leer y editar borradores; publicar queda sin marcar.")}</li>
            <li>{tx("Vuelve aquí para comprobar la conexión y, si algo no te gusta, revocarla.")}</li>
          </ol>
          <p className="text-xs text-muted-foreground">{tx("Permisos que puede conceder cada persona: leer y editar borradores (marcados por defecto), publicar (sin marcar) y administrar (solo si lo permite la empresa). Nunca más de lo que esa persona puede hacer hoy.")}</p>
        </section>
      )}

      {/* 3. Mis conexiones (cualquier persona) */}
      <ConnectionsTable title={tx("Mis conexiones")} q={mine} showUser={false} onRevoke={(id) => setConfirm({ kind: "revokeMine", id })} busy={busy} />

      {/* 4. Conexiones de la empresa (administración) */}
      {canAdmin && (
        <ConnectionsTable title={tx("Conexiones de la empresa")} q={all} showUser onRevoke={(id) => setConfirm({ kind: "revoke", id })} busy={busy}
          extra={<Button type="button" variant="destructive" size="sm" disabled={busy || !all.data?.length} onClick={() => setConfirm({ kind: "revokeAll" })}>{tx("Revocar todas")}</Button>} />
      )}

      {/* 5. Registro de operaciones (administración) */}
      {canAdmin && <AuditViewer retentionMonths={s?.retentionMonths ?? 13} />}

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm ? confirmText[confirm.kind].title : ""}</AlertDialogTitle>
            <AlertDialogDescription>{confirm ? confirmText[confirm.kind].body : ""}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={runConfirmed}>{confirm ? confirmText[confirm.kind].action : ""}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type ConnRow = { id: string; clientName: string | null; userId: string; scopes: string[]; createdAt: number; lastRefreshedAt: number | null; expiresAt: number };

function ConnectionsTable({ title, q, showUser, onRevoke, busy, extra }: { title: string; q: { data?: ConnRow[]; isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }; showUser: boolean; onRevoke: (id: string) => void; busy: boolean; extra?: ReactNode }) {
  const tx = useStudioText();
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {extra}
      </div>
      {q.isError ? <PanelError error={q.error} onRetry={() => void q.refetch()} />
        : q.isLoading ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />{tx("Cargando…")}</div>
        : !q.data?.length ? <p className="text-sm text-muted-foreground">{tx("No hay conexiones activas.")}</p>
        : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tx("Asistente")}</TableHead>
                {showUser && <TableHead>{tx("Persona")}</TableHead>}
                <TableHead>{tx("Permisos")}</TableHead>
                <TableHead>{tx("Creada")}</TableHead>
                <TableHead>{tx("Última actividad")}</TableHead>
                <TableHead>{tx("Caduca")}</TableHead>
                <TableHead><span className="sr-only">{tx("Acciones")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>{c.clientName ?? tx("Asistente sin nombre")}</TableCell>
                  {showUser && <TableCell>#{c.userId}</TableCell>}
                  <TableCell><span className="flex flex-wrap gap-1">{c.scopes.map((sc) => <Badge key={sc} variant={sc === "studio:publish" || sc === "studio:admin" ? "destructive" : "secondary"}>{tx(SCOPE_TEXT[sc] ?? sc)}</Badge>)}</span></TableCell>
                  <TableCell>{fmt(c.createdAt)}</TableCell>
                  <TableCell>{fmt(c.lastRefreshedAt)}</TableCell>
                  <TableCell>{fmt(c.expiresAt)}</TableCell>
                  <TableCell className="text-right"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => onRevoke(c.id)}>{tx("Revocar")}</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
    </section>
  );
}

const PAGE = 50;
function AuditViewer({ retentionMonths }: { retentionMonths: number }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const [tool, setTool] = useState("");
  const [result, setResult] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [rows, setRows] = useState<Array<{ id: number; createdAt: number; userId: string; authVia: string; tool: string; slug: string | null; result: string; argsSummary: unknown }>>([]);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const load = async (append: boolean) => {
    setState("loading");
    try {
      const r = await utils.mcpConnections.auditList.fetch({
        limit: PAGE,
        ...(tool.trim() ? { tool: tool.trim() } : {}),
        ...(result !== "all" ? { result } : {}),
        ...(from ? { from: new Date(`${from}T00:00:00`).getTime() } : {}),
        ...(to ? { to: new Date(`${to}T23:59:59`).getTime() } : {}),
        ...(append && rows.length ? { beforeId: rows[rows.length - 1].id } : {}),
      });
      setRows((cur) => (append ? [...cur, ...r.rows] : r.rows));
      setMore(r.rows.length === PAGE);
      setState("idle");
    } catch {
      setState("error");
    }
  };
  useEffect(() => { void load(false); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  return (
    <section aria-labelledby="mcp-auditoria" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 id="mcp-auditoria" className="text-base font-semibold">{tx("Registro de operaciones de los asistentes")}</h2>
      <p className="text-sm text-muted-foreground">{tx("Una fila por llamada: quién, con qué herramienta y con qué resultado. Es un resumen sin contenido de páginas ni datos de acceso. Se conserva {n} meses.", { n: retentionMonths })}</p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void load(false); }}>
        <div className="space-y-1"><Label htmlFor="mcp-f-tool">{tx("Herramienta")}</Label><Input id="mcp-f-tool" name="mcp-herramienta" autoComplete="off" value={tool} onChange={(e) => setTool(e.target.value)} placeholder="modificar_bloque" className="w-48" /></div>
        <div className="space-y-1">
          <Label htmlFor="mcp-f-result">{tx("Resultado")}</Label>
          <Select value={result} onValueChange={setResult}>
            <SelectTrigger id="mcp-f-result" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tx("Todos")}</SelectItem>
              <SelectItem value="ok">{tx("Correcto")}</SelectItem>
              <SelectItem value="PERMISO_DENEGADO">{tx("Permiso denegado")}</SelectItem>
              <SelectItem value="CONFLICTO">{tx("Conflicto")}</SelectItem>
              <SelectItem value="LIMITE">{tx("Límite de uso")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label htmlFor="mcp-f-from">{tx("Desde")}</Label><Input id="mcp-f-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="mcp-f-to">{tx("Hasta")}</Label><Input id="mcp-f-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <Button type="submit" size="sm" disabled={state === "loading"}>{tx("Filtrar")}</Button>
      </form>
      {state === "error" ? <PanelError onRetry={() => void load(false)} />
        : !rows.length ? <p className="text-sm text-muted-foreground">{state === "loading" ? tx("Cargando…") : tx("No hay operaciones en este periodo.")}</p>
        : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{tx("Fecha")}</TableHead><TableHead>{tx("Persona")}</TableHead><TableHead>{tx("Vía")}</TableHead><TableHead>{tx("Herramienta")}</TableHead><TableHead>{tx("Página")}</TableHead><TableHead>{tx("Resultado")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{fmt(r.createdAt)}</TableCell>
                    <TableCell>#{r.userId}</TableCell>
                    <TableCell>{r.authVia === "bearer" ? tx("Conexión de IA") : tx("Sesión")}</TableCell>
                    <TableCell className="font-mono text-xs">{r.tool}</TableCell>
                    <TableCell>{r.slug ?? "—"}</TableCell>
                    <TableCell><Badge variant={r.result === "ok" ? "secondary" : "destructive"}>{r.result}</Badge></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {more && <Button type="button" variant="outline" size="sm" disabled={state === "loading"} onClick={() => void load(true)}>{tx("Cargar más")}</Button>}
          </>
        )}
    </section>
  );
}
