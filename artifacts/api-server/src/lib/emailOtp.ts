import { ReplitConnectors } from "@replit/connectors-sdk";

export class EmailDeliveryError extends Error {
  constructor(message = "Email provider request failed") {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

type SendGridVerifiedSender = {
  from_email?: string;
  verified?: boolean;
};

async function getVerifiedSender(connectors: ReplitConnectors): Promise<string> {
  const configuredSender = process.env.OTP_FROM_EMAIL?.trim();
  if (configuredSender) return configuredSender;

  const response = await connectors.proxy("sendgrid", "/v3/verified_senders", {
    method: "GET",
  });
  if (!response.ok) {
    throw new EmailDeliveryError("Could not load the verified SendGrid sender");
  }

  const body = await response.json() as { results?: SendGridVerifiedSender[] };
  const sender = body.results?.find((item) => item.verified && item.from_email)?.from_email;
  if (!sender) {
    throw new EmailDeliveryError("Verify a sender address in SendGrid before sending customer OTPs");
  }
  return sender;
}

export async function sendOtpEmail(email: string, otp: string): Promise<void> {
  const connectors = new ReplitConnectors();
  const text = `Your verification code is ${otp}. It expires in 10 minutes. Do not share this code with anyone.`;
  const html = `
    <div style="background:#081826;padding:32px 16px;font-family:Arial,sans-serif;color:#f5f1e8">
      <div style="max-width:520px;margin:0 auto;background:#10243a;border:1px solid #3b4650;border-radius:16px;padding:32px">
        <p style="margin:0 0 8px;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase">Shaik's Royal Sea Foods</p>
        <h1 style="margin:0 0 16px;font-size:26px;color:#ffffff">Your login code</h1>
        <p style="margin:0 0 24px;color:#c7ced6;line-height:1.6">Use this one-time code to securely continue to your account.</p>
        <div style="background:#081826;border:1px solid #d4af37;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#d4af37">${otp}</div>
        <p style="margin:24px 0 0;color:#9aa5b1;font-size:13px;line-height:1.5">This code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p>
      </div>
    </div>
  `;

  let response: Response;
  try {
    const senderEmail = await getVerifiedSender(connectors);
    response = await connectors.proxy("sendgrid", "/v3/mail/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personalizations: [{
          to: [{ email }],
          subject: "Your Shaik's Royal Sea Foods login code",
        }],
        from: {
          email: senderEmail,
          name: "Shaik's Royal Sea Foods",
        },
        content: [
          { type: "text/plain", value: text },
          { type: "text/html", value: html },
        ],
      }),
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    throw new EmailDeliveryError("Email service is temporarily unavailable");
  }

  if (!response.ok) {
    throw new EmailDeliveryError(`Email provider returned status ${response.status}`);
  }
}

export async function sendDeliveryOtpEmail(
  email: string,
  otp: string,
  orderId: number,
): Promise<void> {
  const connectors = new ReplitConnectors();
  const text = `Your delivery confirmation code for order #${orderId} is ${otp}. It expires in 10 minutes. Give this code to the delivery executive only when your order arrives.`;
  const html = `
    <div style="background:#081826;padding:32px 16px;font-family:Arial,sans-serif;color:#f5f1e8">
      <div style="max-width:520px;margin:0 auto;background:#10243a;border:1px solid #3b4650;border-radius:16px;padding:32px">
        <p style="margin:0 0 8px;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase">Shaik's Royal Sea Foods</p>
        <h1 style="margin:0 0 16px;font-size:26px;color:#ffffff">Confirm your delivery</h1>
        <p style="margin:0 0 16px;color:#c7ced6;line-height:1.6">Use this one-time code to confirm receipt of order #${orderId}.</p>
        <div style="background:#081826;border:1px solid #d4af37;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#d4af37">${otp}</div>
        <p style="margin:24px 0 0;color:#9aa5b1;font-size:13px;line-height:1.5">This code expires in 10 minutes. Share it with the delivery executive only after you have received your order.</p>
      </div>
    </div>
  `;

  let response: Response;
  try {
    const senderEmail = await getVerifiedSender(connectors);
    response = await connectors.proxy("sendgrid", "/v3/mail/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        personalizations: [{
          to: [{ email }],
          subject: `Delivery confirmation code for order #${orderId}`,
        }],
        from: {
          email: senderEmail,
          name: "Shaik's Royal Sea Foods",
        },
        content: [
          { type: "text/plain", value: text },
          { type: "text/html", value: html },
        ],
      }),
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    throw new EmailDeliveryError("Email service is temporarily unavailable");
  }

  if (!response.ok) {
    throw new EmailDeliveryError(`Email provider returned status ${response.status}`);
  }
}