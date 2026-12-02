import { randomBytes, scryptSync } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

for (const candidate of [
  path.resolve(process.cwd(), ".env"),
  path.resolve(process.cwd(), "..", ".env"),
  path.resolve(process.cwd(), "..", "..", ".env"),
]) {
  if (existsSync(candidate) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(candidate);
    break;
  }
}

import { eq } from "drizzle-orm";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

async function main() {
  const username = (process.argv[2] || process.env.ADMIN_USERNAME || "").trim();
  const password = process.argv[3] || process.env.ADMIN_PASSWORD || "";

  if (!username || !password) {
    console.error("Usage: pnpm run admin:update -- <username> <password>");
    process.exit(1);
  }
  if (password.length < 8) {
    console.error("Password must be at least 8 characters long.");
    process.exit(1);
  }

  const { db, pool, usersTable } = await import("./index");
  const passwordHash = hashPassword(password);

  const [existingAdmin] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.role, "admin"))
    .limit(1);

  if (existingAdmin) {
    await db
      .update(usersTable)
      .set({ phone: username, passwordHash })
      .where(eq(usersTable.id, existingAdmin.id));
    console.log(`Updated admin account (id=${existingAdmin.id}) with username="${username}" and hashed password.`);
  } else {
    await db.insert(usersTable).values({
      phone: username,
      name: "Admin",
      role: "admin",
      passwordHash,
      isActive: "true",
    });
    console.log(`Created admin account with username="${username}" and hashed password.`);
  }

  await pool.end();
}

main().catch((err) => {
  console.error("Failed to update admin credentials:", err);
  process.exit(1);
});
