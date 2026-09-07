const MSG91_BASE_URL = "https://control.msg91.com/api/v5/otp";
const REQUEST_TIMEOUT_MS = 10_000;

type Msg91Response = {
  type?: string;
  message?: string;
};

export class Msg91ConfigurationError extends Error {
  constructor() {
    super("SMS service is not configured");
    this.name = "Msg91ConfigurationError";
  }
}

export class Msg91ServiceError extends Error {
  constructor(message = "SMS provider request failed") {
    super(message);
    this.name = "Msg91ServiceError";
  }
}

function getConfig(): { authKey: string; templateId: string } {
  const authKey = process.env.MSG91_AUTH_KEY?.trim();
  const templateId = process.env.MSG91_TEMPLATE_ID?.trim();

  if (!authKey || !templateId) {
    throw new Msg91ConfigurationError();
  }

  return { authKey, templateId };
}

async function parseResponse(response: Response): Promise<Msg91Response> {
  const raw = await response.text();
  if (!raw.trim()) return {};

  try {
    return JSON.parse(raw) as Msg91Response;
  } catch {
    return { message: raw.slice(0, 200) };
  }
}

async function msg91Fetch(url: URL, init?: RequestInit): Promise<{ response: Response; data: Msg91Response }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const data = await parseResponse(response);
    return { response, data };
  } catch (error) {
    if (error instanceof Msg91ServiceError) throw error;
    throw new Msg91ServiceError("SMS provider is temporarily unavailable");
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendMsg91Otp(mobile: string): Promise<void> {
  const { authKey, templateId } = getConfig();
  const url = new URL(MSG91_BASE_URL);
  url.searchParams.set("template_id", templateId);
  url.searchParams.set("mobile", mobile);
  url.searchParams.set("authkey", authKey);

  const { response, data } = await msg91Fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });

  if (!response.ok || data.type?.toLowerCase() !== "success") {
    throw new Msg91ServiceError("MSG91 rejected the OTP request");
  }
}

export async function verifyMsg91Otp(mobile: string, otp: string): Promise<boolean> {
  const { authKey } = getConfig();
  const url = new URL(`${MSG91_BASE_URL}/verify`);
  url.searchParams.set("otp", otp);
  url.searchParams.set("mobile", mobile);

  const { response, data } = await msg91Fetch(url, {
    method: "GET",
    headers: { authkey: authKey },
  });

  if (!response.ok && response.status !== 400) {
    throw new Msg91ServiceError("MSG91 verification request failed");
  }

  return data.type?.toLowerCase() === "success";
}