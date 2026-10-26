import { Router, type IRouter } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  db,
  savedAddressesTable,
  usersTable,
} from "@workspace/db";
import {
  CreateSavedAddressBody,
  CreateSavedAddressResponse,
  ListSavedAddressesResponse,
  UpdateSavedAddressBody,
  UpdateSavedAddressParams,
  UpdateSavedAddressResponse,
  SetPrimarySavedAddressParams,
  SetPrimarySavedAddressResponse,
  DeleteSavedAddressParams,
  DeleteSavedAddressResponse,
} from "@workspace/api-zod";
import { requireAuth, requireRole } from "../middlewares/auth";

const router: IRouter = Router();

function serializeAddress(address: typeof savedAddressesTable.$inferSelect) {
  return {
    id: address.id,
    label: address.label,
    address: address.address,
    latitude: address.latitude,
    longitude: address.longitude,
    isPrimary: address.isPrimary,
    version: address.version,
    createdAt: address.createdAt.toISOString(),
    updatedAt: address.updatedAt.toISOString(),
  };
}

function validatedLocation(input: {
  address: string;
  latitude: number;
  longitude: number;
}) {
  const address = input.address.trim();
  return address.length >= 10 &&
    address.length <= 500 &&
    Number.isFinite(input.latitude) &&
    input.latitude >= -90 &&
    input.latitude <= 90 &&
    Number.isFinite(input.longitude) &&
    input.longitude >= -180 &&
    input.longitude <= 180;
}

type AddressTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockAddressBook(userId: number, tx: AddressTransaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`saved-addresses:${userId}`}))`);
}

function parseAddressId(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function syncPrimaryProfile(
  tx: AddressTransaction,
  userId: number,
  address: typeof savedAddressesTable.$inferSelect | null,
) {
  await tx.update(usersTable).set({
    defaultAddress: address?.address ?? null,
    defaultLatitude: address?.latitude ?? null,
    defaultLongitude: address?.longitude ?? null,
  }).where(eq(usersTable.id, userId));
}

router.get("/addresses", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const rows = await db.select().from(savedAddressesTable)
    .where(eq(savedAddressesTable.userId, req.user!.userId))
    .orderBy(desc(savedAddressesTable.isPrimary), asc(savedAddressesTable.createdAt), asc(savedAddressesTable.id));
  res.json(ListSavedAddressesResponse.parse(rows.map(serializeAddress)));
});

router.post("/addresses", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const parsed = CreateSavedAddressBody.safeParse(req.body);
  if (!parsed.success || !validatedLocation(parsed.data)) {
    res.status(400).json({ error: "Choose a label and confirm the matching address and pin on the map" });
    return;
  }

  const userId = req.user!.userId;
  const addressText = parsed.data.address.trim();
  const saved = await db.transaction(async (tx) => {
    await lockAddressBook(userId, tx);
    const addresses = await tx.select().from(savedAddressesTable)
      .where(eq(savedAddressesTable.userId, userId));
    const makePrimary = parsed.data.isPrimary === true || addresses.length === 0;
    if (makePrimary) {
      await tx.update(savedAddressesTable)
        .set({ isPrimary: false })
        .where(eq(savedAddressesTable.userId, userId));
    }
    const [address] = await tx.insert(savedAddressesTable).values({
      userId,
      label: parsed.data.label,
      address: addressText,
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      isPrimary: makePrimary,
    }).returning();
    if (makePrimary) await syncPrimaryProfile(tx, userId, address);
    return address;
  });

  res.status(201).json(CreateSavedAddressResponse.parse(serializeAddress(saved)));
});

router.patch("/addresses/:id", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const params = UpdateSavedAddressParams.safeParse(req.params);
  const parsed = UpdateSavedAddressBody.safeParse(req.body);
  if (!params.success || !parsed.success || !validatedLocation(parsed.data)) {
    res.status(400).json({ error: "Choose a label and confirm the matching address and pin on the map" });
    return;
  }

  const userId = req.user!.userId;
  const result = await db.transaction(async (tx) => {
    await lockAddressBook(userId, tx);
    const [current] = await tx.select().from(savedAddressesTable)
      .where(and(eq(savedAddressesTable.id, params.data.id), eq(savedAddressesTable.userId, userId)))
      .limit(1);
    if (!current) return null;

    const addressChanged = current.address !== parsed.data.address.trim() ||
      current.latitude !== parsed.data.latitude ||
      current.longitude !== parsed.data.longitude;
    const promoteToPrimary = parsed.data.isPrimary === true && !current.isPrimary;
    if (promoteToPrimary) {
      await tx.update(savedAddressesTable)
        .set({ isPrimary: false })
        .where(eq(savedAddressesTable.userId, userId));
    }
    const [updated] = await tx.update(savedAddressesTable).set({
      label: parsed.data.label,
      address: parsed.data.address.trim(),
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      isPrimary: current.isPrimary || parsed.data.isPrimary === true,
      version: addressChanged ? current.version + 1 : current.version,
      updatedAt: new Date(),
    }).where(eq(savedAddressesTable.id, current.id)).returning();
    if (current.isPrimary || promoteToPrimary) await syncPrimaryProfile(tx, userId, updated);
    return updated;
  });

  if (!result) {
    res.status(404).json({ error: "Saved address not found" });
    return;
  }
  res.json(UpdateSavedAddressResponse.parse(serializeAddress(result)));
});

router.post("/addresses/:id/primary", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const params = SetPrimarySavedAddressParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const userId = req.user!.userId;
  const primary = await db.transaction(async (tx) => {
    await lockAddressBook(userId, tx);
    const [target] = await tx.select().from(savedAddressesTable)
      .where(and(eq(savedAddressesTable.id, params.data.id), eq(savedAddressesTable.userId, userId)))
      .limit(1);
    if (!target) return null;
    await tx.update(savedAddressesTable)
      .set({ isPrimary: false })
      .where(eq(savedAddressesTable.userId, userId));
    const [updated] = await tx.update(savedAddressesTable)
      .set({ isPrimary: true })
      .where(eq(savedAddressesTable.id, target.id))
      .returning();
    await syncPrimaryProfile(tx, userId, updated);
    return updated;
  });

  if (!primary) {
    res.status(404).json({ error: "Saved address not found" });
    return;
  }
  res.json(SetPrimarySavedAddressResponse.parse(serializeAddress(primary)));
});

router.delete("/addresses/:id", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const params = DeleteSavedAddressParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const userId = req.user!.userId;
  const deleted = await db.transaction(async (tx) => {
    await lockAddressBook(userId, tx);
    const [current] = await tx.select().from(savedAddressesTable)
      .where(and(eq(savedAddressesTable.id, params.data.id), eq(savedAddressesTable.userId, userId)))
      .limit(1);
    if (!current) return false;
    await tx.delete(savedAddressesTable).where(eq(savedAddressesTable.id, current.id));
    if (current.isPrimary) {
      const [next] = await tx.select().from(savedAddressesTable)
        .where(eq(savedAddressesTable.userId, userId))
        .orderBy(asc(savedAddressesTable.createdAt), asc(savedAddressesTable.id))
        .limit(1);
      if (next) {
        const [promoted] = await tx.update(savedAddressesTable)
          .set({ isPrimary: true })
          .where(eq(savedAddressesTable.id, next.id))
          .returning();
        await syncPrimaryProfile(tx, userId, promoted);
      } else {
        await syncPrimaryProfile(tx, userId, null);
      }
    }
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: "Saved address not found" });
    return;
  }
  res.status(204).json(DeleteSavedAddressResponse.parse(undefined));
});

export default router;
