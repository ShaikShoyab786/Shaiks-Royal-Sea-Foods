import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

for (const candidate of [
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "..", "..", ".env"),
]) {
  if (existsSync(candidate) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(candidate);
    break;
  }
}

const { Client } = pg;
const migrationsDir = dirname(fileURLToPath(import.meta.url));
const client = new Client({ connectionString: process.env.DATABASE_URL });
const lockName = "shaiks-royal-seafoods-db-migrations";
const migrationsTable = "app_meta.migrations";

await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(hashtext($1))", [lockName]);
  await client.query("CREATE SCHEMA IF NOT EXISTS app_meta");
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${migrationsTable} (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const { rows: [legacyTable] } = await client.query(
    "SELECT to_regclass('public.app_migrations')::text AS name",
  );
  if (legacyTable?.name) {
    await client.query(`
      INSERT INTO ${migrationsTable} (name, applied_at)
      SELECT name, applied_at FROM public.app_migrations
      ON CONFLICT (name) DO NOTHING
    `);
    await client.query("DROP TABLE public.app_migrations");
  }

  const files = (await readdir(migrationsDir))
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort();

  for (const file of files) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM ${migrationsTable} WHERE name = $1`,
      [file],
    );
    if (rowCount) continue;

    const migration = await readFile(join(migrationsDir, file), "utf8");
    await client.query("BEGIN");
    try {
      await client.query(migration);
      await client.query(`INSERT INTO ${migrationsTable} (name) VALUES ($1)`, [file]);
      await client.query("COMMIT");
      console.log(`Applied migration ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockName]).catch(() => {});
  await client.end();
}