import { Router, type IRouter } from "express";
import { eq, isNull } from "drizzle-orm";
import { db, productsTable, type ProductPackOption } from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import type { MediaStorageService } from "./storage";
import { ObjectStorageService } from "../lib/objectStorage";
import { deleteIfStoredMediaIsUnreferenced } from "../lib/mediaCleanup";
import {
  ListProductsResponse,
  GetProductParams,
  GetProductResponse,
  CreateProductBody,
  CreateProductResponse,
  UpdateProductParams,
  UpdateProductBody,
  UpdateProductResponse,
  DeleteProductParams,
} from "@workspace/api-zod";

export function createProductsRouter(
  mediaStorage: MediaStorageService = new ObjectStorageService(),
): IRouter {
const router: IRouter = Router();

const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const isMoneyAmount = (value: number) =>
  Number.isFinite(value) && value >= 0 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-7;

function serializePackOptions(options: ProductPackOption[] | null | undefined): ProductPackOption[] {
  return (options ?? []).map((option) => {
    const regularPrice = option.regularPrice ?? option.price;
    const offerPrice = option.offerPrice ?? option.price;
    const discountEnabled = option.discountEnabled ?? false;
    return {
      ...option,
      regularPrice,
      offerPrice,
      discountEnabled,
      trackStock: option.trackStock ?? false,
      advanceBookingEnabled: option.advanceBookingEnabled ?? true,
      advanceMaxPerDay: option.advanceMaxPerDay ?? null,
      price: discountEnabled ? offerPrice : regularPrice,
    };
  });
}

function validateAndNormalizePackOptions(options: ProductPackOption[]): ProductPackOption[] {
  return options.map((option, index) => {
    const regularPrice = option.regularPrice ?? option.price;
    const offerPrice = option.offerPrice ?? option.price;
    const discountEnabled = option.discountEnabled ?? false;
    const packName = option.label.trim() || `Pack ${index + 1}`;

    if (!isMoneyAmount(regularPrice) || regularPrice <= 0) {
      throw new Error(`${packName}: regular price must be greater than ₹0 and use at most two decimal places`);
    }
    if (!isMoneyAmount(offerPrice)) {
      throw new Error(`${packName}: offer price must be a non-negative amount with at most two decimal places`);
    }
    if (discountEnabled && (offerPrice <= 0 || offerPrice >= regularPrice)) {
      throw new Error(`${packName}: an enabled offer price must be greater than ₹0 and lower than the regular price`);
    }

    const normalizedRegularPrice = roundMoney(regularPrice);
    const normalizedOfferPrice = roundMoney(offerPrice);
    return {
      ...option,
      label: option.label.trim(),
      regularPrice: normalizedRegularPrice,
      offerPrice: normalizedOfferPrice,
      discountEnabled,
      trackStock: Boolean(option.trackStock),
      advanceBookingEnabled: option.advanceBookingEnabled ?? true,
      advanceMaxPerDay:
        option.advanceMaxPerDay !== undefined && option.advanceMaxPerDay !== null
          ? Math.max(1, Math.trunc(option.advanceMaxPerDay))
          : null,
      price: discountEnabled ? normalizedOfferPrice : normalizedRegularPrice,
    };
  });
}

function serializeProduct(product: typeof productsTable.$inferSelect) {
  return {
    ...product,
    imageUrl: product.imageUrl ?? null,
    additionalImageUrls: product.additionalImageUrls ?? [],
    highlights: product.highlights ?? [],
    quickViewEnabled: product.quickViewEnabled ?? true,
    packOptions: serializePackOptions(product.packOptions),
    createdAt: product.createdAt.toISOString(),
  };
}

// GET /products
router.get("/products", async (_req, res): Promise<void> => {
  const products = await db
    .select()
    .from(productsTable)
    .where(isNull(productsTable.archivedAt))
    .orderBy(productsTable.id);
  res.json(
    ListProductsResponse.parse(
      products.map(serializeProduct)
    )
  );
});

// GET /products/:id
router.get("/products/:id", async (req, res): Promise<void> => {
  const params = GetProductParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [product] = await db.select().from(productsTable).where(eq(productsTable.id, params.data.id)).limit(1);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  res.json(
    GetProductResponse.parse(serializeProduct(product))
  );
});

// POST /products (admin)
router.post("/products", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const parsed = CreateProductBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  let packOptions: ProductPackOption[];
  try {
    packOptions = validateAndNormalizePackOptions(parsed.data.packOptions);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Invalid pack pricing" });
    return;
  }
  const firstPack = packOptions[0];
  const [product] = await db.insert(productsTable).values({
    ...parsed.data,
    packOptions,
    additionalImageUrls: parsed.data.additionalImageUrls ?? [],
    highlights: parsed.data.highlights ?? [],
    quickViewEnabled: parsed.data.quickViewEnabled ?? true,
    weightKg: firstPack.weightGrams / 1000,
    pricePerKg: firstPack.price / (firstPack.weightGrams / 1000),
  }).returning();
  res.status(201).json(
    CreateProductResponse.parse(serializeProduct(product))
  );
});

// PATCH /products/:id (admin)
router.patch("/products/:id", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const params = UpdateProductParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const parsed = UpdateProductBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  let packOptions: ProductPackOption[] | undefined;
  if (parsed.data.packOptions) {
    try {
      packOptions = validateAndNormalizePackOptions(parsed.data.packOptions);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Invalid pack pricing" });
      return;
    }
  }
  const firstPack = packOptions?.[0];
  const values = firstPack
    ? {
        ...parsed.data,
        packOptions,
        weightKg: firstPack.weightGrams / 1000,
        pricePerKg: firstPack.price / (firstPack.weightGrams / 1000),
      }
    : parsed.data;
  const [previous] = await db
    .select({
      imageUrl: productsTable.imageUrl,
      additionalImageUrls: productsTable.additionalImageUrls,
    })
    .from(productsTable)
    .where(eq(productsTable.id, params.data.id))
    .limit(1);
  const [product] = await db
    .update(productsTable)
    .set(values)
    .where(eq(productsTable.id, params.data.id))
    .returning();
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  const previousUrls = [
    previous?.imageUrl,
    ...(previous?.additionalImageUrls ?? []),
  ].filter((url): url is string => Boolean(url));
  const currentUrls = new Set([product.imageUrl, ...product.additionalImageUrls].filter((url): url is string => Boolean(url)));
  for (const mediaUrl of new Set(previousUrls)) {
    if (currentUrls.has(mediaUrl)) continue;
    try {
      await deleteIfStoredMediaIsUnreferenced(mediaUrl, mediaStorage);
    } catch (error) {
      req.log.warn({ err: error, mediaUrl }, "Could not clean up replaced product image");
    }
  }
  res.json(
    UpdateProductResponse.parse(serializeProduct(product))
  );
});

// DELETE /products/:id (admin)
router.delete("/products/:id", requireAuth, requireRole("admin"), async (req, res): Promise<void> => {
  const params = DeleteProductParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const [product] = await db
    .update(productsTable)
    .set({ archivedAt: new Date(), inStock: false })
    .where(eq(productsTable.id, params.data.id))
    .returning();
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return;
  }
  res.sendStatus(204);
});

return router;
}

export default createProductsRouter();
