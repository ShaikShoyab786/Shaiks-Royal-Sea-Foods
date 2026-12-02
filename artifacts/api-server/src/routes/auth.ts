import { Router, type IRouter, type Request } from "express";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { eq, and, gt, gte, desc, asc, count, ne, lt, sql } from "drizzle-orm";
import { db, usersTable, otpsTable, savedAddressesTable } from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import { signToken } from "../lib/jwt";
import { hashPassword, isHashedPassword, verifyPassword } from "../lib/password";
import { EmailDeliveryError, sendOtpEmail } from "../lib/emailOtp";
import {
  SendOtpBody,
  SendOtpResponse,
  VerifyOtpBody,
  VerifyOtpResponse,
  AdminLoginBody,
  AdminLoginResponse,
  GetMeResponse,
  UpdateMyProfileBody,
  UpdateMyProfileResponse,
} from "@workspace/api-zod";

const router: IRouter = Router();
const OTP_EXPIRY_SECONDS = 10 * 60;
const OTP_COOLDOWN_SECONDS = 60;
const OTP_EMAIL_HOURLY_LIMIT = 5;
const OTP_IP_HOURLY_LIMIT = 20;
const OTP_MAX_VERIFY_ATTEMPTS = 5;

class OtpRateLimitError extends Error {
  constructor(public readonly message: string, public readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "OtpRateLimitError";
  }
}

function normalizeIndianPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return `91${local}`;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function hashOtp(email: string, otp: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  return createHmac("sha256", secret).update(`${email}:${otp}`).digest("hex");
}

function otpMatches(expectedHash: string, actualHash: string): boolean {
  const expected = Buffer.from(expectedHash, "hex");
  const actual = Buffer.from(actualHash, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function getRequestIp(req: Request): string {
  return req.ip || "unknown";
}

function formatOtpWait(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} second${seconds === 1 ? "" : "s"}`;
  }
  const minutes = Math.ceil(seconds / 60);
  return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
}

function serializeUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    phone: user.phone,
    name: user.name,
    firstName: user.firstName,
    lastName: user.lastName,
    defaultAddress: user.defaultAddress,
    defaultLatitude: user.defaultLatitude,
    defaultLongitude: user.defaultLongitude,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

function needsCustomerProfile(user: typeof usersTable.$inferSelect): boolean {
  return user.role === "customer" &&
    (!user.firstName?.trim() || !user.lastName?.trim() || !user.phone?.trim() || !user.defaultAddress?.trim());
}

// POST /auth/send-otp
router.post("/auth/send-otp", async (req, res): Promise<void> => {
  const parsed = SendOtpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const email = normalizeEmail(parsed.data.email);
  const { portal } = parsed.data;

  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const requestIp = getRequestIp(req);

  if (portal === "executive") {
    const [executive] = await db.select({ id: usersTable.id }).from(usersTable)
      .where(and(eq(usersTable.email, email), eq(usersTable.role, "executive"), eq(usersTable.isActive, "true")))
      .limit(1);
    if (!executive) {
      res.json(SendOtpResponse.parse({ message: "If this email is registered, a login code has been sent", expiresIn: OTP_EXPIRY_SECONDS }));
      return;
    }
  }

  const otp = randomInt(100000, 1000000).toString();

  try {
    await db.transaction(async (tx) => {
      const lockKeys = [
        `otp:email:${email}`,
        `otp:email:${email}:${portal}`,
        `otp:ip:${requestIp}`,
      ].sort();
      for (const key of lockKeys) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
      }

      const [latest] = await tx.select({ createdAt: otpsTable.createdAt }).from(otpsTable)
        .where(and(eq(otpsTable.email, email), eq(otpsTable.purpose, portal)))
        .orderBy(desc(otpsTable.createdAt)).limit(1);
      const [emailCount] = await tx.select({ total: count() }).from(otpsTable)
        .where(and(eq(otpsTable.email, email), gte(otpsTable.createdAt, hourAgo)));
      const [ipCount] = await tx.select({ total: count() }).from(otpsTable)
        .where(and(eq(otpsTable.requestIp, requestIp), gte(otpsTable.createdAt, hourAgo)));

      if (latest && now.getTime() - latest.createdAt.getTime() < OTP_COOLDOWN_SECONDS * 1000) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((latest.createdAt.getTime() + OTP_COOLDOWN_SECONDS * 1000 - now.getTime()) / 1000),
        );
        throw new OtpRateLimitError(
          `Please wait ${formatOtpWait(retryAfterSeconds)} before requesting another OTP`,
          retryAfterSeconds,
        );
      }
      if ((emailCount?.total ?? 0) >= OTP_EMAIL_HOURLY_LIMIT || (ipCount?.total ?? 0) >= OTP_IP_HOURLY_LIMIT) {
        const retryAt: Date[] = [];

        if ((emailCount?.total ?? 0) >= OTP_EMAIL_HOURLY_LIMIT) {
          const [oldestEmailRequest] = await tx.select({ createdAt: otpsTable.createdAt }).from(otpsTable)
            .where(and(eq(otpsTable.email, email), gte(otpsTable.createdAt, hourAgo)))
            .orderBy(asc(otpsTable.createdAt)).limit(1);
          if (oldestEmailRequest) {
            retryAt.push(new Date(oldestEmailRequest.createdAt.getTime() + 60 * 60 * 1000));
          }
        }

        if ((ipCount?.total ?? 0) >= OTP_IP_HOURLY_LIMIT) {
          const [oldestIpRequest] = await tx.select({ createdAt: otpsTable.createdAt }).from(otpsTable)
            .where(and(eq(otpsTable.requestIp, requestIp), gte(otpsTable.createdAt, hourAgo)))
            .orderBy(asc(otpsTable.createdAt)).limit(1);
          if (oldestIpRequest) {
            retryAt.push(new Date(oldestIpRequest.createdAt.getTime() + 60 * 60 * 1000));
          }
        }

        const retryAtMs = retryAt.length > 0
          ? Math.max(...retryAt.map((date) => date.getTime()))
          : now.getTime() + 60 * 60 * 1000;
        const retryAfterSeconds = Math.max(1, Math.ceil((retryAtMs - now.getTime()) / 1000));
        throw new OtpRateLimitError(
          `Too many OTP requests. Please try again in ${formatOtpWait(retryAfterSeconds)}`,
          retryAfterSeconds,
        );
      }

      await tx.update(otpsTable).set({ used: true })
        .where(and(
          eq(otpsTable.email, email),
          eq(otpsTable.purpose, portal),
          eq(otpsTable.used, false),
        ));
      await tx.insert(otpsTable).values({
        email,
        purpose: portal,
        code: hashOtp(email, otp),
        requestIp,
        expiresAt: new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000),
      });
      await sendOtpEmail(email, otp);
    });

    req.log.info({ portal }, "OTP email sent");
    res.json(SendOtpResponse.parse({
      message: "OTP sent successfully",
      expiresIn: OTP_EXPIRY_SECONDS,
    }));
  } catch (error) {
    if (error instanceof OtpRateLimitError) {
      if (error.retryAfterSeconds) {
        res.setHeader("Retry-After", error.retryAfterSeconds.toString());
      }
      res.status(429).json({ error: error.message });
      return;
    }
    if (error instanceof EmailDeliveryError) {
      req.log.error({ err: error, portal }, "Email OTP request failed");
      res.status(502).json({ error: error.message });
      return;
    }
    throw error;
  }
});

// POST /auth/verify-otp
router.post("/auth/verify-otp", async (req, res): Promise<void> => {
  const parsed = VerifyOtpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const email = normalizeEmail(parsed.data.email);
  const { otp, portal } = parsed.data;
  const now = new Date();

  const [otpRecord] = await db
    .select()
    .from(otpsTable)
    .where(
      and(
        eq(otpsTable.email, email),
        eq(otpsTable.purpose, portal),
        eq(otpsTable.used, false),
        gt(otpsTable.expiresAt, now)
      )
    )
    .orderBy(desc(otpsTable.createdAt))
    .limit(1);

  if (!otpRecord) {
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }
  if (otpRecord.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
    res.status(429).json({ error: "Too many verification attempts. Request a new OTP" });
    return;
  }

  const verified = otpMatches(otpRecord.code, hashOtp(email, otp));

  if (!verified) {
    const [updated] = await db.update(otpsTable)
      .set({
        attempts: sql`${otpsTable.attempts} + 1`,
        used: sql`${otpsTable.attempts} + 1 >= ${OTP_MAX_VERIFY_ATTEMPTS}`,
      })
      .where(and(
        eq(otpsTable.id, otpRecord.id),
        eq(otpsTable.used, false),
        lt(otpsTable.attempts, OTP_MAX_VERIFY_ATTEMPTS),
      ))
      .returning({ attempts: otpsTable.attempts });
    if (!updated) {
      res.status(429).json({ error: "Too many verification attempts. Request a new OTP" });
      return;
    }
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  // Check the account's portal before consuming a valid OTP. Otherwise a valid
  // code submitted on the wrong portal is burned and every retry looks expired.
  let [user] = await db.select().from(usersTable).where(eq(usersTable.email, email)).limit(1);
  if (portal === "executive") {
    if (user?.role === "customer") {
      res.status(403).json({
        error: "This email belongs to the Customer Portal. Use customer sign-in instead.",
      });
      return;
    }
    if (user?.role === "admin") {
      res.status(403).json({
        error: "This email belongs to the Admin Portal. Sign in there with your admin username and password.",
      });
      return;
    }
    if (!user || user.role !== "executive" || user.isActive !== "true") {
      res.status(403).json({
        error: user?.role === "executive"
          ? "This Field Executive account is inactive. Contact the administrator."
          : "We couldn't verify an active Field Executive account for this email. Check the email or contact the administrator.",
      });
      return;
    }
  } else if (user && user.role !== "customer") {
    const correctPortal = user.role === "admin"
      ? "Admin Portal. Sign in there with your admin username and password."
      : "Field Executive Portal. Request a new OTP there.";
    res.status(403).json({
      error: `This email belongs to the ${correctPortal}`,
    });
    return;
  }

  const [consumed] = await db.update(otpsTable)
    .set({ used: true })
    .where(and(
      eq(otpsTable.id, otpRecord.id),
      eq(otpsTable.used, false),
      lt(otpsTable.attempts, OTP_MAX_VERIFY_ATTEMPTS),
      gt(otpsTable.expiresAt, now),
    ))
    .returning({ id: otpsTable.id });
  if (!consumed) {
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  if (!user) {
    [user] = await db
      .insert(usersTable)
      .values({ email, name: "", role: "customer" })
      .returning();
  }

  // Check if this is an executive logging in (role stored in DB)
  const token = signToken({ userId: user.id, role: user.role as "customer" | "admin" | "executive", phone: user.phone ?? undefined });

  res.json(
    VerifyOtpResponse.parse({
      token,
      user: serializeUser(user),
      needsProfile: needsCustomerProfile(user),
    })
  );
});

// POST /auth/admin/login
router.post("/auth/admin/login", async (req, res): Promise<void> => {
  const parsed = AdminLoginBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const { username, password } = parsed.data;

  // Find admin user by phone (username field maps to phone for admins)
  const [user] = await db
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.phone, username), eq(usersTable.role, "admin")))
    .limit(1);

  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
  }

  if (!isHashedPassword(user.passwordHash)) {
    await db
      .update(usersTable)
      .set({ passwordHash: hashPassword(password) })
      .where(eq(usersTable.id, user.id));
  }

  const token = signToken({ userId: user.id, role: "admin" });

  res.json(
    AdminLoginResponse.parse({
      token,
      user: serializeUser(user),
      needsProfile: false,
    })
  );
});

// GET /auth/me
router.get("/auth/me", requireAuth, async (req, res): Promise<void> => {
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.userId)).limit(1);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  res.json(
    GetMeResponse.parse(serializeUser(user))
  );
});

// PATCH /auth/me — complete/update customer profile
router.patch("/auth/me", requireAuth, requireRole("customer"), async (req, res): Promise<void> => {
  const parsed = UpdateMyProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const firstName = parsed.data.firstName.trim();
  const lastName = parsed.data.lastName.trim();
  const phone = normalizeIndianPhone(parsed.data.phone);
  if (!firstName || !lastName || !phone) {
    res.status(400).json({ error: "First name, last name, and a valid Indian mobile number are required" });
    return;
  }

  const [current] = await db.select().from(usersTable).where(eq(usersTable.id, req.user!.userId)).limit(1);
  if (!current?.email) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const defaultAddress =
    parsed.data.defaultAddress?.trim() || current.defaultAddress?.trim() || "";
  if (defaultAddress.length > 0 && defaultAddress.length < 5) {
    res.status(400).json({ error: "Enter a complete delivery address" });
    return;
  }

  const latitude = parsed.data.defaultLatitude;
  const longitude = parsed.data.defaultLongitude;
  const latitudeProvided = latitude !== undefined;
  const longitudeProvided = longitude !== undefined;
  const hasCoordinatePair = typeof latitude === "number" && typeof longitude === "number";
  const hasEmptyCoordinatePair = latitude === null && longitude === null;
  if (
    latitudeProvided !== longitudeProvided ||
    (latitudeProvided && longitudeProvided && !hasCoordinatePair && !hasEmptyCoordinatePair)
  ) {
    res.status(400).json({ error: "Delivery latitude and longitude must be provided together" });
    return;
  }
  if (
    hasCoordinatePair &&
    (!Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180)
  ) {
    res.status(400).json({ error: "Enter valid delivery coordinates" });
    return;
  }

  const savedAddress = current.defaultAddress?.trim() ?? "";
  const addressChanged = savedAddress !== defaultAddress;
  if (
    addressChanged &&
    savedAddress.length >= 5 &&
    !hasCoordinatePair
  ) {
    res.status(400).json({
      error: "Confirm the updated delivery address on the map before saving it",
    });
    return;
  }

  const profile = {
    firstName,
    lastName,
    name: `${firstName} ${lastName}`,
    phone,
    defaultAddress: defaultAddress || null,
    ...(latitudeProvided && longitudeProvided
      ? { defaultLatitude: latitude, defaultLongitude: longitude }
      : addressChanged
        ? { defaultLatitude: null, defaultLongitude: null }
        : {}),
  };
  const [existingPhoneUser] = await db.select().from(usersTable)
    .where(and(eq(usersTable.phone, phone), ne(usersTable.id, current.id)))
    .limit(1);

  if (existingPhoneUser) {
    res.status(409).json({ error: "This mobile number is already linked to another account" });
    return;
  }

  const [user] = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`saved-addresses:${current.id}`}))`);
    const [updatedUser] = await tx.update(usersTable)
      .set(profile)
      .where(eq(usersTable.id, current.id))
      .returning();

    const [primaryAddress] = await tx.select().from(savedAddressesTable)
      .where(and(
        eq(savedAddressesTable.userId, current.id),
        eq(savedAddressesTable.isPrimary, true),
      ))
      .limit(1);
    if (!primaryAddress && defaultAddress) {
      await tx.insert(savedAddressesTable).values({
        userId: current.id,
        label: "Home",
        address: defaultAddress,
        latitude: hasCoordinatePair ? latitude : null,
        longitude: hasCoordinatePair ? longitude : null,
        isPrimary: true,
      });
    } else if (primaryAddress && addressChanged) {
      await tx.update(savedAddressesTable).set({
        address: defaultAddress,
        latitude: hasCoordinatePair ? latitude : null,
        longitude: hasCoordinatePair ? longitude : null,
        version: primaryAddress.version + 1,
        updatedAt: new Date(),
      }).where(eq(savedAddressesTable.id, primaryAddress.id));
    }
    return [updatedUser];
  });

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const token = signToken({ userId: user.id, role: "customer", phone: user.phone ?? undefined });
  res.json(UpdateMyProfileResponse.parse({
    token,
    user: serializeUser(user),
    needsProfile: false,
  }));
});

export default router;
