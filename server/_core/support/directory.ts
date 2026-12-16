/**
 * Directorio de responsables de tickets: personas (`operator:<usuario>`) y equipos (`team:<id>`).
 *
 * Sin migración: las personas salen del servicio de operadores y los equipos se guardan como un ajuste versionado del
 * CRM (clave `support.teams`). Un equipo es un nombre y una lista de usuarios; asignar a un equipo es «de este grupo»,
 * y cualquiera de sus miembros lo ve en «Mis tickets».
 */
import { z } from "zod";
import type { SettingsStore } from "../../crm/leadNotices";

export const TEAMS_KEY = "support.teams";
export interface Agent { id: string; name: string }
export interface SupportTeam { id: string; name: string; members: string[] }
export interface AssigneeOption { value: string; label: string; kind: "agent" | "team" }

const slug = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$/, "identificador de equipo no válido");
const teamSchema = z.object({ id: slug, name: z.string().trim().min(1).max(60), members: z.array(z.string().trim().toLowerCase().min(1).max(60)).max(50) }).strict();
export const teamsSchema = z.array(teamSchema).max(20);

export class DirectoryError extends Error {
  constructor(public readonly code: "invalid_input", message: string) {
    super(message);
  }
}

export class SupportDirectory {
  constructor(private d: { settings: SettingsStore; agents: () => Promise<Agent[]>; now?: () => number }) {}

  async teams(): Promise<{ teams: SupportTeam[]; version: number }> {
    const row = await this.d.settings.get(TEAMS_KEY);
    const parsed = teamsSchema.safeParse(row?.value ?? []);
    return { teams: parsed.success ? parsed.data : [], version: row?.version ?? 0 };
  }

  /** Guarda los equipos (versión esperada para no pisar a otra persona). Los miembros deben ser agentes activos. */
  async saveTeams(raw: unknown, expectedVersion: number, by: string): Promise<{ teams: SupportTeam[]; version: number }> {
    const teams = teamsSchema.parse(raw);
    if (new Set(teams.map((t) => t.id)).size !== teams.length) throw new DirectoryError("invalid_input", "Hay dos equipos con el mismo identificador");
    const agents = new Set((await this.d.agents()).map((a) => a.id.toLowerCase()));
    for (const t of teams) for (const m of t.members) if (!agents.has(m)) throw new DirectoryError("invalid_input", `«${m}» no es una persona activa del equipo de soporte`);
    // Un conflicto de versión llega como CrmError("conflict") del almacén de ajustes
    const row = await this.d.settings.save(TEAMS_KEY, teams, expectedVersion, by, null, (this.d.now ?? Date.now)());
    return { teams, version: row.version };
  }

  async options(): Promise<{ agents: AssigneeOption[]; teams: AssigneeOption[] }> {
    const [agents, { teams }] = await Promise.all([this.d.agents(), this.teams()]);
    return {
      agents: agents.map((a) => ({ value: `operator:${a.id}`, label: a.name, kind: "agent" as const })),
      teams: teams.map((t) => ({ value: `team:${t.id}`, label: t.name, kind: "team" as const })),
    };
  }

  /**
   * Un responsable solo puede ser una persona activa o un equipo existente. Lo ya guardado como texto libre se conserva
   * en los tickets antiguos (no se valida lo que no se toca): esto se aplica solo al asignar.
   */
  async validate(assignee: string | null): Promise<void> {
    if (assignee === null) return;
    const { agents, teams } = await this.options();
    if (![...agents, ...teams].some((o) => o.value === assignee)) throw new DirectoryError("invalid_input", "El responsable debe ser una persona activa o un equipo existente");
  }

  /** ¿Pertenece a este usuario? Asignado a él o a un equipo del que es miembro. */
  async mineOf(username: string): Promise<string[]> {
    const { teams } = await this.teams();
    return [`operator:${username}`, ...teams.filter((t) => t.members.includes(username.toLowerCase())).map((t) => `team:${t.id}`)];
  }
}
