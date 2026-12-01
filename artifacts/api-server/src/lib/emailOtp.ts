const SENDER_NAME = "Shaik's Royal Sea Foods";
const RESEND_API_URL = "https://api.resend.com/emails";

export class EmailDeliveryError extends Error {
  constructor(message = "Email provider request failed") {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type EmailContent = {
  subject: string;
  text: string;
  html: string;
};

async function sendWithResend(
  email: string,
  message: EmailContent,
  fetchImpl: FetchLike,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new EmailDeliveryError("RESEND_API_KEY is required to send emails via Resend");
  }

  const senderEmail = process.env.RESEND_FROM_EMAIL?.trim();
  if (!senderEmail) {
    throw new EmailDeliveryError("RESEND_FROM_EMAIL is required when Resend is selected");
  }

  const response = await fetchImpl(RESEND_API_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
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
  fetchImpl: FetchLike,
): Promise<void> {
  try {
    await sendWithResend(email, message, fetchImpl);
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    throw new EmailDeliveryError("Resend email service is temporarily unavailable");
  }
}

export async function sendOtpEmail(
  email: string,
  otp: string,
  fetchImpl: FetchLike = fetch,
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
  }, fetchImpl);
}

export async function sendDeliveryOtpEmail(
  email: string,
  otp: string,
  orderId: number,
  fetchImpl: FetchLike = fetch,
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
  }, fetchImpl);
}
