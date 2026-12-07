import { createHmac, timingSafeEqual } from "node:crypto";

const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class RazorpayError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = "RazorpayError";
    this.statusCode = statusCode;
  }
}

export function getRazorpayCredentials(): {
  keyId: string;
  keySecret: string;
} | null {
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret };
}

export function isRazorpayConfigured(): boolean {
  return getRazorpayCredentials() !== null;
}

export function getRazorpayMode(): "live" | "test" | "unconfigured" {
  const creds = getRazorpayCredentials();
  if (!creds) return "unconfigured";
  return creds.keyId.startsWith("rzp_live_") ? "live" : "test";
}

function authHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

export async function createRazorpayOrder(
  input: {
    amountPaise: number;
    receipt: string;
    notes?: Record<string, string>;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}> {
  const creds = getRazorpayCredentials();
  if (!creds) {
    throw new RazorpayError("Online payment is not configured on the server.", 503);
  }
  if (!Number.isInteger(input.amountPaise) || input.amountPaise < 100) {
    throw new RazorpayError("Minimum online payment amount is ₹1.00 (100 paise).", 400);
  }

  let response: Response;
  try {
    response = await fetchImpl(`${RAZORPAY_API_BASE}/orders`, {
      method: "POST",
      headers: {
        Authorization: authHeader(creds.keyId, creds.keySecret),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: input.amountPaise,
        currency: "INR",
        receipt: input.receipt.slice(0, 40),
        notes: input.notes ?? {},
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new RazorpayError("Could not reach Razorpay payment gateway. Please try again.", 502);
  }

  if (response.status === 401 || response.status === 403) {
    throw new RazorpayError("Razorpay authentication failed. Check API credentials.", 401);
  }

  const data = (await response.json().catch(() => null)) as
    | { id?: string; amount?: number; currency?: string; receipt?: string; status?: string; error?: { description?: string } }
    | null;

  if (!response.ok || !data?.id) {
    throw new RazorpayError(
      data?.error?.description || `Razorpay order creation failed (${response.status}).`,
      response.status >= 400 && response.status < 500 ? response.status : 502,
    );
  }

  return {
    id: data.id,
    amount: Number(data.amount ?? input.amountPaise),
    currency: data.currency || "INR",
    receipt: data.receipt || input.receipt,
    status: data.status || "created",
  };
}

function safeHexEqual(expectedHex: string, receivedHex: string): boolean {
  const expected = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
  const received = Buffer.from(receivedHex.trim().toLowerCase(), "utf8");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function verifyRazorpayPaymentSignature(input: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret?: string;
}): boolean {
  const secret = input.keySecret ?? process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!secret || !input.razorpayOrderId || !input.razorpayPaymentId || !input.razorpaySignature) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(`${input.razorpayOrderId}|${input.razorpayPaymentId}`)
    .digest("hex");
  return safeHexEqual(expected, input.razorpaySignature);
}

export function verifyRazorpayWebhookSignature(input: {
  rawBody: string | Buffer;
  signature: string;
  webhookSecret?: string;
}): boolean {
  const secret = input.webhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (!secret || !input.signature) return false;
  const expected = createHmac("sha256", secret)
    .update(input.rawBody)
    .digest("hex");
  return safeHexEqual(expected, input.signature);
}

export async function refundRazorpayPayment(
  input: {
    paymentId: string;
    amountPaise?: number;
    notes?: Record<string, string>;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{
  id: string;
  status: string;
  amount: number;
}> {
  const creds = getRazorpayCredentials();
  if (!creds) {
    throw new RazorpayError("Razorpay credentials are not configured.", 503);
  }
  if (!input.paymentId) {
    throw new RazorpayError("Missing Razorpay payment ID for refund.", 400);
  }

  let response: Response;
  try {
    response = await fetchImpl(
      `${RAZORPAY_API_BASE}/payments/${encodeURIComponent(input.paymentId)}/refund`,
      {
        method: "POST",
        headers: {
          Authorization: authHeader(creds.keyId, creds.keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...(input.amountPaise ? { amount: input.amountPaise } : {}),
          speed: "normal",
          notes: input.notes ?? {},
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    throw new RazorpayError("Could not connect to Razorpay refund API.", 502);
  }

  const data = (await response.json().catch(() => null)) as
    | { id?: string; status?: string; amount?: number; error?: { description?: string } }
    | null;

  if (!response.ok || !data?.id) {
    throw new RazorpayError(
      data?.error?.description || `Razorpay refund failed (${response.status}).`,
      response.status >= 400 && response.status < 500 ? response.status : 502,
    );
  }

  return {
    id: data.id,
    status: data.status || "processed",
    amount: Number(data.amount ?? input.amountPaise ?? 0),
  };
}

export async function fetchRazorpayOrderPayments(
  razorpayOrderId: string,
  fetchImpl: FetchLike = fetch,
): Promise<Array<{ id: string; status: string; amount: number; method?: string }>> {
  const creds = getRazorpayCredentials();
  if (!creds) {
    throw new RazorpayError("Razorpay credentials are not configured.", 503);
  }
  if (!razorpayOrderId) {
    throw new RazorpayError("Missing Razorpay order ID.", 400);
  }

  let response: Response;
  try {
    response = await fetchImpl(
      `${RAZORPAY_API_BASE}/orders/${encodeURIComponent(razorpayOrderId)}/payments`,
      {
        method: "GET",
        headers: {
          Authorization: authHeader(creds.keyId, creds.keySecret),
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    throw new RazorpayError("Could not reach Razorpay to verify payment status.", 502);
  }

  if (response.status === 401 || response.status === 403) {
    throw new RazorpayError("Razorpay authentication failed. Check API credentials.", 401);
  }

  const data = (await response.json().catch(() => null)) as
    | {
        items?: Array<{ id?: string; status?: string; amount?: number; method?: string }>;
        error?: { description?: string };
      }
    | null;

  if (!response.ok || !Array.isArray(data?.items)) {
    throw new RazorpayError(
      data?.error?.description || `Could not fetch payment status (${response.status}).`,
      response.status >= 400 && response.status < 500 ? response.status : 502,
    );
  }

  return data.items
    .filter((item): item is { id: string; status: string; amount?: number; method?: string } =>
      Boolean(item?.id && item?.status),
    )
    .map((item) => ({
      id: item.id,
      status: item.status,
      amount: Number(item.amount ?? 0),
      method: item.method,
    }));
}
