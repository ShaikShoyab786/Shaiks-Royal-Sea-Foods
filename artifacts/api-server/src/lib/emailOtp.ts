import { ReplitConnectors } from "@replit/connectors-sdk";

export class EmailDeliveryError extends Error {
  constructor(message = "Email provider request failed") {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export async function sendOtpEmail(email: string, otp: string): Promise<void> {
  const connectors = new ReplitConnectors();
  const from = process.env.OTP_FROM_EMAIL?.trim()
    || "Shaik's Royal Sea Foods <onboarding@resend.dev>";

  let response: Response;
  try {
    response = await connectors.proxy("resend", "/emails", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Your Shaik's Royal Sea Foods login code",
        text: `Your verification code is ${otp}. It expires in 10 minutes. Do not share this code with anyone.`,
        html: `
          <div style="background:#081826;padding:32px 16px;font-family:Arial,sans-serif;color:#f5f1e8">
            <div style="max-width:520px;margin:0 auto;background:#10243a;border:1px solid #3b4650;border-radius:16px;padding:32px">
              <p style="margin:0 0 8px;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase">Shaik's Royal Sea Foods</p>
              <h1 style="margin:0 0 16px;font-size:26px;color:#ffffff">Your login code</h1>
              <p style="margin:0 0 24px;color:#c7ced6;line-height:1.6">Use this one-time code to securely continue to your account.</p>
              <div style="background:#081826;border:1px solid #d4af37;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#d4af37">${otp}</div>
              <p style="margin:24px 0 0;color:#9aa5b1;font-size:13px;line-height:1.5">This code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p>
            </div>
          </div>
        `,
      }),
    });
  } catch {
    throw new EmailDeliveryError("Email service is temporarily unavailable");
  }

  if (!response.ok) {
    if (response.status === 403) {
      throw new EmailDeliveryError(
        "Resend only allows the account owner with its test sender. Verify a sending domain and set OTP_FROM_EMAIL before sending customer OTPs.",
      );
    }
    throw new EmailDeliveryError(`Email provider returned status ${response.status}`);
  }
}