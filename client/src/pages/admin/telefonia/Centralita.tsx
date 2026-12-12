/**
 * Elephant Centralita (/admin/atencion-comercial/centralita): número principal, extensiones, grupo de atención, saludo y
 * destino si nadie responde; historial de llamadas con perdidas y grabaciones; teléfono web. Lo que la API de Zadarma no
 * permite (nombres de extensión, horarios, saludo sintetizado) se dice tal cual: «solo en el panel de Zadarma».
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge } from "@/components/admin/PanelUi";
import { MODULE_LABELS, MODULE_LIMITS, NUMBERS_PATH } from "@shared/zadarma";
import { Field, Section, SimulatedBanner, selectClass, when } from "./telefoniaUi";

type Cfg = {
  mainNumber: string | null;
  greeting: { text: string };
  extensions: Array<{ number: string; name: string }>;
  groups: Array<{ id: string; name: string; members: string[]; strategy: "off" | "random" | "roundrobin" | "leastrecent" | "rrmemory" | "fewestcalls"; ringSeconds: number }>;
  fallback: { type: "voicemail" | "phone" | "extension" | "hangup"; destination: string | null };
  voiceTransfer: { destination: string | null; message: string | null };
};
const STRATEGIES: Array<[Cfg["groups"][number]["strategy"], string]> = [["off", "Todos a la vez"], ["roundrobin", "Por turnos"], ["random", "Al azar"], ["leastrecent", "El que lleva más sin atender"], ["fewestcalls", "El que menos ha atendido"], ["rrmemory", "Por turnos con memoria"]];
const FALLBACKS: Array<[Cfg["fallback"]["type"], string]> = [["voicemail", "Buzón de voz"], ["phone", "Un teléfono"], ["extension", "Otra extensión"], ["hangup", "Colgar"]];
const APPLY_LABELS: Record<string, { tone: "success" | "info" | "warning" | "danger" | "neutral"; text: string }> = {
  applied: { tone: "success", text: "Aplicado" }, simulated: { tone: "info", text: "Probado con simulación" }, panel_only: { tone: "warning", text: "Solo en el panel de Zadarma" },
  pending_validation: { tone: "warning", text: "Pendiente de validar con cuenta real" }, skipped: { tone: "neutral", text: "Sin cambios" }, error: { tone: "danger", text: "Error" },
};

/** Recorrido de una llamada entrante según lo que hay en pantalla (guardado o no): a quién suena y qué pasa si nadie contesta. */
function CallRoute({ cfg, usedBy }: { cfg: Cfg; usedBy: string[] }) {
  const name = (n: string) => { const e = cfg.extensions.find((x) => x.number === n); return e?.name ? `${e.name} (${n})` : `extensión ${n}`; };
  const g = cfg.groups[0];
  const strategy = g ? (STRATEGIES.find(([v]) => v === g.strategy)?.[1] ?? g.strategy).toLowerCase() : "";
  const members = g ? g.members.filter((m) => cfg.extensions.some((e) => e.number === m)) : [];
  const fb = cfg.fallback;
  const fbText = fb.type === "voicemail" ? "salta el buzón de voz" : fb.type === "hangup" ? "se cuelga" : fb.destination ? (fb.type === "phone" ? `se desvía al teléfono ${fb.destination}` : `pasa a ${name(fb.destination)}`) : "falta elegir el destino";
  const steps: Array<{ ok: boolean; text: string }> = [
    { ok: !!cfg.mainNumber, text: cfg.mainNumber ? `Alguien llama a ${cfg.mainNumber}.` : "Falta elegir el número principal: sin él no entra ninguna llamada." },
    ...(cfg.greeting.text.trim() ? [{ ok: true, text: "Suena el saludo de tu empresa (el audio se sube en Zadarma)." }] : []),
    g && members.length ? { ok: true, text: `Suena en «${g.name}»: ${members.map(name).join(", ")} (${strategy}, ${g.ringSeconds} s).` } : cfg.extensions.length ? { ok: false, text: "Ninguna extensión está en un grupo de atención: no sonaría en nadie." } : { ok: false, text: "No hay extensiones: añade al menos una." },
    { ok: fb.type !== "phone" && fb.type !== "extension" || !!fb.destination, text: `Si nadie contesta: ${fbText}.` },
  ];
  return (
    <Section title="A dónde irá una llamada" help="Así se dirigiría una llamada con lo que ves ahora en pantalla. Pulsa «Guardar y aplicar» para que Zadarma lo tenga igual.">
      <ol className="space-y-1.5 text-sm">
        {steps.map((s, i) => <li key={i} className={s.ok ? "text-foreground" : "text-warning"}><span aria-hidden="true">{i + 1}. </span><span className="sr-only">{s.ok ? "Correcto: " : "Revisar: "}</span>{s.text}</li>)}
      </ol>
      {usedBy.length > 0 && <p className="text-xs text-muted-foreground">Este número también lo usa: {usedBy.join(", ")}. Una llamada entrante la dirige un solo destino a la vez; cómo se reparte con Zadarma real lo confirma el piloto.</p>}
    </Section>
  );
}

function ConfigTab({ mode, numbers }: { mode: "simulated" | "live"; numbers: Array<{ e164: string; assignments: Array<{ module: string }> }> }) {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [results, setResults] = useState<Array<{ item: string; state: string; note: string }>>([]);
  useEffect(() => { if (q.data && !cfg) setCfg(q.data.config as Cfg); }, [q.data, cfg]);
  const save = trpc.zadarma.savePbx.useMutation({ onError: (e) => toastError(e) });
  const apply = trpc.zadarma.applyPbx.useMutation({ onSuccess: (r) => { setResults(r); void utils.zadarma.pbx.invalidate(); }, onError: (e) => toastError(e) });
  if (q.isLoading) return <PanelLoading />;
  if (q.isError || !q.data || !cfg) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const set = (p: Partial<Cfg>) => setCfg({ ...cfg, ...p });
  const nums = cfg.extensions.map((e) => e.number);
  const persist = async (thenApply: boolean) => {
    try { await save.mutateAsync(cfg); toast.success("Centralita guardada"); await utils.zadarma.overview.invalidate(); if (thenApply) apply.mutate(); } catch { /* toast ya mostrado */ }
  };
  return (
    <div className="space-y-4">
      <Section icon={<PhoneIncoming />} title="Número principal y saludo" help="El número por el que entran las llamadas. Se asigna a la Centralita en «Mis números».">
        {q.data.mainNumberOptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no tienes un número que pueda recibir llamadas. <Link href={NUMBERS_PATH} className="text-primary underline">Solicita uno en «Mis números»</Link>.</p>
        ) : (
          <Field label="Número principal"><select className={selectClass} value={cfg.mainNumber ?? ""} onChange={(e) => set({ mainNumber: e.target.value || null })}><option value="">Elige un número…</option>{q.data.mainNumberOptions.map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        )}
        <Field label="Texto del saludo" hint="Zadarma no convierte texto en voz: el audio del saludo se sube en el panel de Zadarma. Aquí queda el texto de referencia."><textarea className="min-h-[72px] w-full rounded-md border border-input bg-background p-2 text-sm" maxLength={MODULE_LIMITS.greetingMax} value={cfg.greeting.text} onChange={(e) => set({ greeting: { text: e.target.value } })} /></Field>
      </Section>

      <Section icon={<PhoneCall />} title="Extensiones" help="Cada persona o puesto que atiende llamadas. Zadarma las nombra «Extensión N»; el nombre real vive en Elephant.">
        <ul className="space-y-2">
          {cfg.extensions.map((e, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Input className="w-24" inputMode="numeric" maxLength={3} value={e.number} aria-label="Extensión" onChange={(ev) => set({ extensions: cfg.extensions.map((x, j) => (j === i ? { ...x, number: ev.target.value.replace(/\D/g, "") } : x)) })} />
              <Input className="min-w-[10rem] flex-1" value={e.name} maxLength={60} aria-label="Nombre" placeholder="Nombre de la persona" onChange={(ev) => set({ extensions: cfg.extensions.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)) })} />
              <Button size="icon" variant="ghost" aria-label="Quitar extensión" onClick={() => set({ extensions: cfg.extensions.filter((_, j) => j !== i), groups: cfg.groups.map((g) => ({ ...g, members: g.members.filter((m) => m !== e.number) })) })}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="outline" onClick={() => set({ extensions: [...cfg.extensions, { number: String(101 + cfg.extensions.length), name: "" }] })}><Plus className="mr-2 h-4 w-4" />Añadir extensión</Button>
      </Section>

      <Section title="Grupo de atención" help="Varias extensiones suenan según la estrategia elegida. En Zadarma es un menú de voz con cola.">
        {cfg.groups.map((g, i) => (
          <div key={g.id} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Nombre"><Input value={g.name} maxLength={60} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></Field>
              <Field label="Cómo suenan"><select className={selectClass} value={g.strategy} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, strategy: e.target.value as typeof g.strategy } : x)) })}>{STRATEGIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field label="Segundos sonando"><Input type="number" min={5} max={120} value={g.ringSeconds} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, ringSeconds: Number(e.target.value) } : x)) })} /></Field>
            </div>
            <div className="flex flex-wrap gap-3 text-sm">
              {nums.map((n) => (
                <label key={n} className="flex items-center gap-1.5"><input type="checkbox" checked={g.members.includes(n)} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, members: e.target.checked ? [...x.members, n] : x.members.filter((m) => m !== n) } : x)) })} />{n} {cfg.extensions.find((x) => x.number === n)?.name}</label>
              ))}
              {nums.length === 0 && <span className="text-muted-foreground">Añade extensiones primero.</span>}
            </div>
            <Button size="sm" variant="ghost" onClick={() => set({ groups: cfg.groups.filter((_, j) => j !== i) })}><Trash2 className="mr-2 h-4 w-4" />Quitar grupo</Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => set({ groups: [...cfg.groups, { id: `g${Date.now().toString(36)}`, name: "Atención", members: cfg.extensions.map((x) => x.number), strategy: "roundrobin", ringSeconds: 20 }] })}><Plus className="mr-2 h-4 w-4" />Añadir grupo</Button>
      </Section>

      <Section title="Si nadie responde">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Destino"><select className={selectClass} value={cfg.fallback.type} onChange={(e) => set({ fallback: { type: e.target.value as Cfg["fallback"]["type"], destination: null } })}>{FALLBACKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          {(cfg.fallback.type === "phone" || cfg.fallback.type === "extension") && <Field label={cfg.fallback.type === "phone" ? "Teléfono (+34…)" : "Extensión"}><Input value={cfg.fallback.destination ?? ""} onChange={(e) => set({ fallback: { ...cfg.fallback, destination: e.target.value } })} /></Field>}
        </div>
        <p className="text-sm text-muted-foreground">Horarios, menús con teclas y colas avanzadas se configuran por ahora solo en el panel de Zadarma: su API no los crea.</p>
      </Section>

      <CallRoute cfg={cfg} usedBy={(numbers.find((n) => n.e164 === cfg.mainNumber)?.assignments ?? []).filter((a) => a.module !== "pbx").map((a) => MODULE_LABELS[a.module as keyof typeof MODULE_LABELS])} />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void persist(false)} disabled={save.isPending}>Guardar</Button>
        <Button onClick={() => void persist(true)} disabled={save.isPending || apply.isPending || !cfg.mainNumber}>{(save.isPending || apply.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar y aplicar en Zadarma</Button>
      </div>
      {mode === "simulated" && <p className="text-sm text-muted-foreground">En modo de prueba, «aplicar» actúa sobre un Zadarma simulado (extensiones y grupos de mentira): no toca ninguna cuenta real.</p>}
      <Section title="Qué cubre esta pantalla">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li><span className="font-medium text-foreground">Se aplica desde aquí:</span> extensiones, grupo de atención y destino si nadie contesta. Aplicar de nuevo reutiliza lo ya creado, no lo duplica.</li>
          <li><span className="font-medium text-foreground">Solo en el panel de Zadarma:</span> horarios, menús con teclas y colas avanzadas.</li>
          <li><span className="font-medium text-foreground">Pendiente de validar con Zadarma real:</span> el audio SIP con Vapi, la llamada desde el navegador (WebRTC) y la transferencia a una persona.</li>
        </ul>
      </Section>
      {results.length > 0 && (
        <Section title="Resultado de aplicar">
          <ul className="space-y-1.5 text-sm">{results.map((r, i) => { const l = APPLY_LABELS[r.state] ?? APPLY_LABELS.skipped; return <li key={i} className="flex flex-wrap items-center gap-2"><StatusBadge tone={l.tone}>{l.text}</StatusBadge><span className="font-medium">{r.item}</span><span className="text-muted-foreground">{r.note}</span></li>; })}</ul>
        </Section>
      )}
    </div>
  );
}

function CallsTab() {
  const [missed, setMissed] = useState(false);
  const q = trpc.zadarma.calls.useQuery({ limit: 100, missedOnly: missed }, { retry: false });
  const rec = trpc.zadarma.recording.useMutation({ onSuccess: (r) => { if (r.links[0]) window.open(r.links[0], "_blank", "noopener"); else toast.message("Zadarma no devolvió enlace."); }, onError: (e) => toastError(e) });
  const place = trpc.zadarma.placeCall.useMutation({ onSuccess: () => toast.success("Llamada solicitada"), onError: (e) => toastError(e) });
  const pbx = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <div className="space-y-4">
      <Section icon={<PhoneOutgoing />} title="Llamar desde una extensión" help="Zadarma llama primero a tu extensión y, al descolgar, marca el número de destino.">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Extensión"><select className={selectClass} value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Elige…</option>{pbx.data?.config.extensions.map((e) => <option key={e.number} value={e.number}>{e.number} {e.name}</option>)}</select></Field>
          <Field label="Número de destino"><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="+34600111222" /></Field>
          <Button disabled={!from || !to || place.isPending} onClick={() => place.mutate({ from, to })}>Llamar</Button>
        </div>
      </Section>
      <Section icon={<PhoneMissed />} title="Historial de llamadas">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={missed} onChange={(e) => setMissed(e.target.checked)} />Solo perdidas</label>
        {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? <PanelEmpty title="Sin llamadas" description="Aparecerán aquí cuando Zadarma avise de la primera." /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">Fecha</th><th>Sentido</th><th>De → a</th><th>Extensiones</th><th>Resultado</th><th>Contacto</th><th /></tr></thead>
            <tbody>{q.data.map((c) => (
              <tr key={c.key} className="border-b">
                <td className="py-1.5">{when(c.startedAt)}</td>
                <td>{c.direction === "in" ? "Entrante" : c.direction === "out" ? "Saliente" : "Interna"}</td>
                <td>{c.from ?? "—"} → {c.to ?? c.did ?? "—"}</td>
                <td>{c.extensions.join(", ") || "—"}</td>
                <td>{c.state !== "ended" ? <StatusBadge tone="info">{c.state === "ringing" ? "Sonando" : "En curso"}</StatusBadge> : c.missed ? <StatusBadge tone="danger">Perdida</StatusBadge> : <span>{c.durationSeconds ?? 0} s</span>}</td>
                <td>{c.contactRef ?? "—"}</td>
                <td>{c.hasRecording ? <Button size="sm" variant="outline" disabled={rec.isPending} onClick={() => rec.mutate({ callKey: c.key })}>Grabación</Button> : c.state === "ended" && c.disposition === "answered" ? <span className="text-xs text-muted-foreground">Grabación pendiente</span> : null}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Section>
    </div>
  );
}

function WebPhoneTab({ simulated }: { simulated: boolean }) {
  const pbx = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [ext, setExt] = useState("");
  const key = trpc.zadarma.webPhoneKey.useMutation({ onError: (e) => toastError(e) });
  return (
    <Section title="Teléfono web" help="Llamar y recibir desde el navegador con el widget WebRTC de Zadarma. La clave caduca a las 72 horas y se pide al servidor, nunca se guarda en la página.">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Extensión"><select className={selectClass} value={ext} onChange={(e) => setExt(e.target.value)}><option value="">Elige…</option>{pbx.data?.config.extensions.map((e) => <option key={e.number} value={e.number}>{e.number} {e.name}</option>)}</select></Field>
        <Button disabled={!ext || key.isPending} onClick={() => key.mutate({ extension: ext })}>Pedir clave temporal</Button>
      </div>
      {key.data && <p className="text-sm text-muted-foreground">Clave obtenida (válida {key.data.validForHours} h){simulated || key.data.simulated ? " — simulada: el audio del navegador solo puede validarse con una cuenta real" : ""}. El widget de Zadarma se incrusta con esta clave; su personalización (forma, posición, idioma) y el dominio autorizado se fijan en el panel de Zadarma.</p>}
      <p className="text-sm text-muted-foreground">Pendiente de validación real: audio en el navegador, permisos de micrófono y dominio permitido.</p>
    </Section>
  );
}

export default function Centralita() {
  const o = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const [tab, setTab] = useState<"config" | "calls" | "web">("config");
  const tabs: Array<["config" | "calls" | "web", string]> = [["config", "Configuración"], ["calls", "Llamadas"], ["web", "Teléfono web"]];
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title="Centralita" description="Quién contesta cuando llaman a tu empresa, y el historial de llamadas." />
        {o.isLoading ? <PanelLoading /> : o.isError || !o.data ? <PanelError error={o.error} onRetry={() => o.refetch()} /> : !o.data.access.pbx.allowed ? <PanelEmpty title="Centralita no disponible" description={o.data.access.pbx.reason ?? "Tu licencia no incluye este módulo."} /> : (
          <>
            <SimulatedBanner mode={o.data.mode} />
            <div role="tablist" className="flex gap-1 border-b">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm font-medium ${tab === k ? "border-b-2 border-primary text-foreground" : "text-muted-foreground"}`}>{l}</button>)}</div>
            {tab === "config" && <ConfigTab mode={o.data.mode} numbers={o.data.numbers} />}
            {tab === "calls" && <CallsTab />}
            {tab === "web" && <WebPhoneTab simulated={o.data.mode === "simulated"} />}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
