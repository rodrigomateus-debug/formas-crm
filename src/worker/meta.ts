import type { ObjectType } from './env';
import { seedConfig } from './seed';

export interface Property {
  object_type: ObjectType;
  name: string;
  label: string;
  type: string;
  options: { value: string; label: string }[];
  group_name: string;
  description: string;
  display_order: number;
  system: number;
  read_only: number;
  in_create_form: number;
  required: number;
}

export interface StageConfig {
  // Propiedades que hay que completar para pasar a esta etapa (HubSpot: «propiedades condicionales de etapa»).
  required_props?: string[];
  ask_props?: string[];   // se piden al entrar a la etapa, sin ser obligatorias
  // Tarea que se crea sola al entrar a la etapa, para el propietario del negocio.
  task?: { subject: string; due_days?: number; task_type?: string } | null;
}

export interface PipelineConfig {
  rules?: {
    no_skip?: boolean;          // no saltear etapas abiertas hacia adelante
    no_backward?: boolean;      // no volver a una etapa anterior (ni reabrir un cerrado)
    require_company?: boolean;  // el negocio tiene que tener una empresa asociada
    create_stages?: string[];   // etapas en las que se puede crear un negocio (vacío = todas)
  };
  visible_teams?: number[];     // quién lo ve: vacío = todos; si no, solo estos equipos (y los administradores)
  card_props?: string[];        // datos de las tarjetas del tablero
  key_props?: string[];         // «Acerca de este negocio» en la ficha
}

export interface Stage {
  id: string;
  pipeline_id: string;
  label: string;
  display_order: number;
  probability: number;
  is_closed: number;
  is_won: number;
  config: StageConfig;
}

export interface Pipeline {
  id: string;
  label: string;
  display_order: number;
  team_id: number | null;
  config: PipelineConfig;
  stages: Stage[];
}

let seeded = false;

export async function ensureSeeded(db: D1Database) {
  if (seeded) return;
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'seeded'").first<{ value: string }>();
  if (!row) await seedConfig(db);
  seeded = true;
}

// Etiqueta de color con regla (como las «deal tags» de HubSpot): se pone sola a los registros que cumplen el filtro.
export interface TagRule { groups?: Array<Array<{ prop: string; op: string; value?: unknown; values?: unknown[]; high?: unknown }>>; pipelines?: string[] }
export interface Tag { id: number; name: string; color: string; object_type: string; description: string; display_order: number; rule: TagRule }

const PROPIEDADES = 'SELECT * FROM properties WHERE archived = 0 ORDER BY object_type, display_order, label';
const PIPELINES = 'SELECT id, label, display_order, team_id, config FROM pipelines WHERE archived = 0 ORDER BY display_order';
const ETAPAS = 'SELECT * FROM stages WHERE archived = 0 ORDER BY display_order';

function leerPropiedades(rows: unknown[]): Property[] {
  return (rows as Array<Omit<Property, 'options'> & { options: string }>).map((p) => ({ ...p, options: JSON.parse(p.options) }));
}

function leerPipelines(p: unknown[], s: unknown[]): Pipeline[] {
  const parse = (v: unknown) => { try { return JSON.parse(String(v ?? '{}')); } catch { return {}; } };
  const stages = (s as Array<Stage & { config: string }>).map((st) => ({ ...st, config: parse(st.config) }));
  return (p as Array<Pipeline & { config: string }>).map((pl) => ({ ...pl, config: parse(pl.config), stages: stages.filter((st) => st.pipeline_id === pl.id) }));
}

// Una sola copia por instancia del Worker. Guardar solo datos comunes ya resueltos, nunca
// promesas de otra solicitud, usuarios ni resultados filtrados por permisos.
async function leerCatalogo(db: D1Database) {
  const [v, props, pipes, etapas, teams, tags] = await db.batch([
    db.prepare('SELECT version FROM catalogo_inicio WHERE id = 1'),
    db.prepare(PROPIEDADES), db.prepare(PIPELINES), db.prepare(ETAPAS),
    db.prepare('SELECT id, name FROM teams ORDER BY name'),
    db.prepare('SELECT id, name, color, object_type, description, rule FROM tags ORDER BY display_order, name'),
  ]);
  return {
    version: (v.results[0] as { version?: string } | undefined)?.version,
    properties: leerPropiedades(props.results), pipelines: leerPipelines(pipes.results, etapas.results),
    teams: teams.results,
    tags: (tags.results as Array<{ rule: string }>).map((t) => ({ ...t, rule: JSON.parse(t.rule || '{}') })),
  };
}

let ultimo: Awaited<ReturnType<typeof leerCatalogo>> | undefined;
export async function catalogoInicio(db: D1Database, version: string | null) {
  if (version && ultimo?.version === version) return { catalogo: ultimo, reutilizado: true };
  // La versión de la copia se lee en el mismo batch que el catálogo. Una edición entre
  // la consulta del usuario y esta carga nunca dejará el contenido con otra versión.
  const catalogo = await leerCatalogo(db);
  ultimo = catalogo;
  return { catalogo, reutilizado: false };
}

export class Meta {
  private props?: Property[];
  private pipes?: Pipeline[];
  private tagList?: Tag[];

  async tags(type?: string) {
    if (!this.tagList) {
      const { results } = await this.db.prepare('SELECT * FROM tags ORDER BY display_order, name').all<Tag & { rule: string }>();
      this.tagList = results.map((t) => ({ ...t, rule: (() => { try { return JSON.parse(String(t.rule ?? '{}')); } catch { return {}; } })() }));
    }
    return type ? this.tagList.filter((t) => t.object_type === type) : this.tagList;
  }
  constructor(readonly db: D1Database) {}

  async properties(type?: ObjectType) {
    if (!this.props) {
      this.props = leerPropiedades((await this.db.prepare(PROPIEDADES).all()).results);
    }
    return type ? this.props.filter((p) => p.object_type === type) : this.props;
  }

  async property(type: ObjectType, name: string) {
    return (await this.properties(type)).find((p) => p.name === name);
  }

  async pipelines() {
    if (!this.pipes) {
      const [p, s] = await this.db.batch([this.db.prepare(PIPELINES), this.db.prepare(ETAPAS)]);
      this.pipes = leerPipelines(p.results, s.results);
    }
    return this.pipes;
  }

  async pipelineOf(stageId: string) {
    return (await this.pipelines()).find((p) => p.stages.some((s) => s.id === stageId));
  }

  async stage(id: string) {
    for (const p of await this.pipelines()) {
      const s = p.stages.find((st) => st.id === id);
      if (s) return s;
    }
    return undefined;
  }
}
