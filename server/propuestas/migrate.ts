import { sql } from "drizzle-orm";
import { db } from "../db";

// DDL idempotente (mismo criterio que serviceDesk/migrate.ts: no se usa drizzle-kit push).
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS propuestas (
     id serial PRIMARY KEY,
     oportunidad_id integer NOT NULL REFERENCES oportunidades(id) ON DELETE CASCADE,
     titulo text NOT NULL, token text NOT NULL UNIQUE, activa boolean NOT NULL DEFAULT true,
     creada_por integer REFERENCES users(id) ON DELETE SET NULL,
     created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS idx_propuestas_oportunidad ON propuestas(oportunidad_id)`,
  `CREATE TABLE IF NOT EXISTS propuesta_versiones (
     id serial PRIMARY KEY,
     propuesta_id integer NOT NULL REFERENCES propuestas(id) ON DELETE CASCADE,
     numero integer NOT NULL, token text NOT NULL UNIQUE,
     filename text NOT NULL, mime text NOT NULL, size integer NOT NULL, data bytea NOT NULL,
     nota text NOT NULL DEFAULT '', retirada boolean NOT NULL DEFAULT false,
     creada_por integer REFERENCES users(id) ON DELETE SET NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT propuesta_versiones_numero UNIQUE (propuesta_id, numero))`,
];

export async function ensurePropuestasSchema(): Promise<void> {
  for (const stmt of STATEMENTS) await db.execute(sql.raw(stmt));
}
