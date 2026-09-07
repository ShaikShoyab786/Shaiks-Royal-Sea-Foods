import { Router, type IRouter, type Request } from "express";
import { eq, and, gt, gte, desc, count, or } from "drizzle-orm";
import { db, usersTable, otpsTable } from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";
import { signToken } from "../lib/jwt";
import {
  Msg91ConfigurationError,
  Msg91ServiceError,
  sendMsg91Otp,
  verifyMsg91Otp,
} from "../lib/msg91";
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
const OTP_PHONE_HOURLY_LIMIT = 5;
const OTP_IP_HOURLY_LIMIT = 20;
const OTP_MAX_VERIFY_ATTEMPTS = 5;

function normalizeIndianPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  const local = digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(local)) return null;
  return `91${local}`;
}

function getRequestIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const firstForwarded = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0];
  return firstForwarded?.trim() || req.ip || "unknown";
}

function serializeUser(user: typeof usersTable.$inferSelect) {
  return {
    id: user.id,
    phone: user.phone,
    name: user.name,
    firstName: user.firstName,
    lastName: user.lastName,
    defaultAddress: user.defaultAddress,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

function needsCustomerProfile(user: typeof usersTable.$inferSelect): boolean {
  return user.role === "customer" &&
    (!user.firstName?.trim() || !user.lastName?.trim() || !user.defaultAddress?.trim());
}

// POST /auth/send-otp
router.post("/auth/send-otp", async (req, res): Promise<void> => {
  const parsed = SendOtpBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const phone = normalizeIndianPhone(parsed.data.phone);
  if (!phone) {
    res.status(400).json({ error: "Enter a valid Indian mobile number" });
    return;
  }

  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const requestIp = getRequestIp(req);

  const [[latest], [phoneCount], [ipCount]] = await Promise.all([
    db.select({ createdAt: otpsTable.createdAt }).from(otpsTable)
      .where(eq(otpsTable.phone, phone)).orderBy(desc(otpsTable.createdAt)).limit(1),
    db.select({ total: count() }).from(otpsTable)
      .where(and(eq(otpsTable.phone, phone), gte(otpsTable.createdAt, hourAgo))),
    db.select({ total: count() }).from(otpsTable)
      .where(and(eq(otpsTable.requestIp, requestIp), gte(otpsTable.createdAt, hourAgo))),
  ]);

  if (latest && now.getTime() - latest.createdAt.getTime() < OTP_COOLDOWN_SECONDS * 1000) {
    res.status(429).json({ error: "Please wait before requesting another OTP" });
    return;
  }
  if ((phoneCount?.total ?? 0) >= OTP_PHONE_HOURLY_LIMIT || (ipCount?.total ?? 0) >= OTP_IP_HOURLY_LIMIT) {
    res.status(429).json({ error: "Too many OTP requests. Please try again later" });
    return;
  }

  try {
    await sendMsg91Otp(phone);
    await db.update(otpsTable).set({ used: true })
      .where(and(eq(otpsTable.phone, phone), eq(otpsTable.used, false)));
    await db.insert(otpsTable).values({
      phone,
      code: "msg91-managed",
      requestIp,
      expiresAt: new Date(now.getTime() + OTP_EXPIRY_SECONDS * 1000),
    });

    req.log.info("OTP sent through MSG91");
    res.json(SendOtpResponse.parse({
      message: "OTP sent successfully",
      expiresIn: OTP_EXPIRY_SECONDS,
    }));
  } catch (error) {
    if (error instanceof Msg91ConfigurationError) {
      req.log.error("MSG91 is not configured");
      res.status(503).json({ error: "SMS service is not configured" });
      return;
    }
    if (error instanceof Msg91ServiceError) {
      req.log.error({ err: error }, "MSG91 OTP request failed");
      res.status(502).json({ error: "Could not send OTP. Please try again" });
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

  const phone = normalizeIndianPhone(parsed.data.phone);
  const { otp } = parsed.data;
  if (!phone) {
    res.status(400).json({ error: "Enter a valid Indian mobile number" });
    return;
  }
  const now = new Date();

  const [otpRecord] = await db
    .select()
    .from(otpsTable)
    .where(
      and(
        eq(otpsTable.phone, phone),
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

  let verified = false;
  try {
    verified = await verifyMsg91Otp(phone, otp);
  } catch (error) {
    if (error instanceof Msg91ConfigurationError) {
      res.status(503).json({ error: "SMS service is not configured" });
      return;
    }
    req.log.error({ err: error }, "MSG91 OTP verification failed");
    res.status(502).json({ error: "Could not verify OTP. Please try again" });
    return;
  }

  if (!verified) {
    const attempts = otpRecord.attempts + 1;
    await db.update(otpsTable)
      .set({ attempts, used: attempts >= OTP_MAX_VERIFY_ATTEMPTS })
      .where(eq(otpsTable.id, otpRecord.id));
    res.status(401).json({ error: "Invalid or expired OTP" });
    return;
  }

  await db.update(otpsTable).set({ used: true }).where(eq(otpsTable.id, otpRecord.id));

  // Find or create user
  let [user] = await db.select().from(usersTable)
    .where(or(eq(usersTable.phone, phone), eq(usersTable.phone, `+${phone}`))).limit(1);
  if (!user) {
    [user] = await db
      .insert(usersTable)
      .values({ phone, name: "", role: "customer" })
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

  if (!user || user.passwordHash !== password) {
    res.status(401).json({ error: "Invalid credentials" });
    return;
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
  const defaultAddress = parsed.data.defaultAddress.trim();
  if (!firstName || !lastName || defaultAddress.length < 5) {
    res.status(400).json({ error: "First name, last name and a valid address are required" });
    return;
  }

  const [user] = await db.update(usersTable)
    .set({
      firstName,
      lastName,
      name: `${firstName} ${lastName}`,
      defaultAddress,
    })
    .where(eq(usersTable.id, req.user!.userId))
    .returning();

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json(UpdateMyProfileResponse.parse(serializeUser(user)));
});

export default router;
