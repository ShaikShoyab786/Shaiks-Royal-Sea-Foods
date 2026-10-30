import { ReplitConnectors } from "@replit/connectors-sdk";

const SENDER_NAME = "Shaik's Royal Sea Foods";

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

export type OtpEmailProvider = "sendgrid" | "resend";
type EmailConnector = Pick<ReplitConnectors, "proxy">;
type EmailContent = {
  subject: string;
  text: string;
  html: string;
};

export function resolveOtpEmailProvider(): OtpEmailProvider {
  // Published deployments must remain on SendGrid, even if a shared or
  // accidentally configured provider value asks for Resend.
  if (process.env.REPLIT_DEPLOYMENT === "1" || process.env.NODE_ENV === "production") {
    return "sendgrid";
  }

  return process.env.OTP_EMAIL_PROVIDER?.trim().toLowerCase() === "resend"
    ? "resend"
    : "sendgrid";
}

async function getVerifiedSender(connectors: EmailConnector): Promise<string> {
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

async function sendWithSendGrid(
  email: string,
  message: EmailContent,
  connectors: EmailConnector,
): Promise<void> {
  const senderEmail = await getVerifiedSender(connectors);
  const response = await connectors.proxy("sendgrid", "/v3/mail/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      personalizations: [{
        to: [{ email }],
        subject: message.subject,
      }],
      from: {
        email: senderEmail,
        name: SENDER_NAME,
      },
      content: [
        { type: "text/plain", value: message.text },
        { type: "text/html", value: message.html },
      ],
    }),
  });

  if (!response.ok) {
    throw new EmailDeliveryError(`SendGrid returned status ${response.status}`);
  }
}

async function sendWithResend(
  email: string,
  message: EmailContent,
  connectors: EmailConnector,
): Promise<void> {
  const senderEmail = process.env.RESEND_FROM_EMAIL?.trim();
  if (!senderEmail) {
    throw new EmailDeliveryError("RESEND_FROM_EMAIL is required when Resend is selected");
  }

  const response = await connectors.proxy("resend", "/emails", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      from: `${SENDER_NAME} <${senderEmail}>`,
      to: email,
      subject: message.subject,
      text: message.text,
      html: message.html,
    }),
  });

  if (!response.ok) {
    throw new EmailDeliveryError(`Resend returned status ${response.status}`);
  }
}

async function sendEmail(
  email: string,
  message: EmailContent,
  connectors: EmailConnector,
): Promise<void> {
  const provider = resolveOtpEmailProvider();
  try {
    if (provider === "resend") {
      await sendWithResend(email, message, connectors);
    } else {
      await sendWithSendGrid(email, message, connectors);
    }
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    const providerName = provider === "resend" ? "Resend" : "SendGrid";
    throw new EmailDeliveryError(`${providerName} email service is temporarily unavailable`);
  }
}

export async function sendOtpEmail(
  email: string,
  otp: string,
  connectors: EmailConnector = new ReplitConnectors(),
): Promise<void> {
  const text = `Your verification code is ${otp}. It expires in 10 minutes. Do not share this code with anyone.`;
  const html = `
    <div style="background:#081826;padding:32px 16px;font-family:Arial,sans-serif;color:#f5f1e8">
      <div style="max-width:520px;margin:0 auto;background:#10243a;border:1px solid #3b4650;border-radius:16px;padding:32px">
        <p style="margin:0 0 8px;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase">${SENDER_NAME}</p>
        <h1 style="margin:0 0 16px;font-size:26px;color:#ffffff">Your login code</h1>
        <p style="margin:0 0 24px;color:#c7ced6;line-height:1.6">Use this one-time code to securely continue to your account.</p>
        <div style="background:#081826;border:1px solid #d4af37;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#d4af37">${otp}</div>
        <p style="margin:24px 0 0;color:#9aa5b1;font-size:13px;line-height:1.5">This code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p>
      </div>
    </div>
  `;

  await sendEmail(email, {
    subject: "Your Shaik's Royal Sea Foods login code",
    text,
    html,
  }, connectors);
}

export async function sendDeliveryOtpEmail(
  email: string,
  otp: string,
  orderId: number,
  connectors: EmailConnector = new ReplitConnectors(),
): Promise<void> {
  const text = `Your delivery confirmation code for order #${orderId} is ${otp}. It expires in 10 minutes. Give this code to the delivery executive only when your order arrives.`;
  const html = `
    <div style="background:#081826;padding:32px 16px;font-family:Arial,sans-serif;color:#f5f1e8">
      <div style="max-width:520px;margin:0 auto;background:#10243a;border:1px solid #3b4650;border-radius:16px;padding:32px">
        <p style="margin:0 0 8px;color:#d4af37;font-size:13px;letter-spacing:2px;text-transform:uppercase">${SENDER_NAME}</p>
        <h1 style="margin:0 0 16px;font-size:26px;color:#ffffff">Confirm your delivery</h1>
        <p style="margin:0 0 16px;color:#c7ced6;line-height:1.6">Use this one-time code to confirm receipt of order #${orderId}.</p>
        <div style="background:#081826;border:1px solid #d4af37;border-radius:12px;padding:18px;text-align:center;font-size:34px;font-weight:700;letter-spacing:10px;color:#d4af37">${otp}</div>
        <p style="margin:24px 0 0;color:#9aa5b1;font-size:13px;line-height:1.5">This code expires in 10 minutes. Share it with the delivery executive only after you have received your order.</p>
      </div>
    </div>
  `;

  await sendEmail(email, {
    subject: `Delivery confirmation code for order #${orderId}`,
    text,
    html,
  }, connectors);
}