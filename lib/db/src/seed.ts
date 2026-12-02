import { randomBytes, scryptSync } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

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

import { and, count, eq } from "drizzle-orm";

async function seed() {
  const { db, pool, productsTable, timeslotsTable, usersTable } = await import("./index");

  const adminUsername = (process.env.ADMIN_USERNAME || "admin").trim();
  const adminPassword = process.env.ADMIN_PASSWORD || "admin123";

  const [existingAdmin] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(and(eq(usersTable.role, "admin"), eq(usersTable.phone, adminUsername)))
    .limit(1);

  if (!existingAdmin) {
    await db.insert(usersTable).values({
      phone: adminUsername,
      name: "Admin",
      role: "admin",
      passwordHash: hashPassword(adminPassword),
      isActive: "true",
    });
    console.log(`Seeded admin account: username="${adminUsername}"`);
  } else {
    console.log(`Admin account already exists: username="${adminUsername}"`);
  }

  const [{ total: timeslotCount }] = await db
    .select({ total: count() })
    .from(timeslotsTable);

  if (timeslotCount === 0) {
    await db.insert(timeslotsTable).values([
      { label: "Morning 7am – 11am", startHour: 7, endHour: 11, isActive: true, maxOrders: 50 },
      { label: "Afternoon 3pm – 6pm", startHour: 15, endHour: 18, isActive: true, maxOrders: 50 },
    ]);
    console.log("Seeded 2 default delivery timeslots");
  }

  const [{ total: productCount }] = await db
    .select({ total: count() })
    .from(productsTable);

  if (productCount === 0) {
    await db.insert(productsTable).values([
      {
        name: "Frozen White Prawns",
        description:
          "Export-quality peeled and deveined white prawns, flash-frozen at -18°C to lock in natural sweetness and firm texture.",
        imageUrl: "/images/white-prawns.jpg",
        additionalImageUrls: [],
        highlights: [
          "Export Quality",
          "Peeled & Deveined",
          "Flash Frozen at -18°C",
          "Ready to Cook",
        ],
        quickViewEnabled: true,
        pricePerKg: 450,
        weightKg: 1.0,
        packOptions: [
          { id: "500g", label: "500g Pack", weightGrams: 500, price: 240, regularPrice: 240, discountEnabled: false },
          { id: "1kg", label: "1 kg Pack", weightGrams: 1000, price: 450, regularPrice: 450, discountEnabled: false },
        ],
        inStock: true,
        category: "prawns",
      },
      {
        name: "Frozen Tiger Prawns",
        description:
          "Jumbo coastal tiger prawns cleaned under strict hygienic standards and blast-frozen for restaurant-grade flavour at home.",
        imageUrl: "/images/tiger-prawns.jpg",
        additionalImageUrls: [],
        highlights: [
          "Jumbo Tiger Prawns",
          "Hygienically Cleaned",
          "Flash Frozen at -18°C",
          "No Preservatives",
        ],
        quickViewEnabled: true,
        pricePerKg: 650,
        weightKg: 1.0,
        packOptions: [
          { id: "500g", label: "500g Pack", weightGrams: 500, price: 340, regularPrice: 340, discountEnabled: false },
          { id: "1kg", label: "1 kg Pack", weightGrams: 1000, price: 650, regularPrice: 650, discountEnabled: false },
        ],
        inStock: true,
        category: "prawns",
      },
      {
        name: "Apollo Fish Steak",
        description:
          "Tender, boneless Apollo fish cuts prepared for curries, grills, and crispy fries — zero waste and ready to cook.",
        imageUrl: "/images/apollo-fish.jpg",
        additionalImageUrls: [],
        highlights: [
          "Boneless Cuts",
          "Export Grade",
          "Flash Frozen at -18°C",
          "Zero Preservatives",
        ],
        quickViewEnabled: true,
        pricePerKg: 380,
        weightKg: 1.0,
        packOptions: [
          { id: "500g", label: "500g Pack", weightGrams: 500, price: 200, regularPrice: 200, discountEnabled: false },
          { id: "1kg", label: "1 kg Pack", weightGrams: 1000, price: 380, regularPrice: 380, discountEnabled: false },
        ],
        inStock: true,
        category: "fish",
      },
    ]);
    console.log("Seeded 3 initial seafood products");
  }

  await pool.end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
