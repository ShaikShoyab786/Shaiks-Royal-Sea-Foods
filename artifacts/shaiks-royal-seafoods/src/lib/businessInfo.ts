import { useMemo } from "react";
import { useGetContent } from "@workspace/api-client-react";

export interface BusinessInfo {
  version: 1;
  businessName: string;
  operationalAddress: string;
  supportEmail: string;
  supportPhones: string[];
  supportHours: string;
  refundTimelineText: string;
  damageReportWindowHours: number;
}

export const DEFAULT_BUSINESS_INFO: BusinessInfo = {
  version: 1,
  businessName: "Shaik's Royal Sea Foods",
  operationalAddress:
    "Sri Keerthi Function Hall, 80 Feet Road, Kanuru, Vijayawada, Andhra Pradesh – 520007",
  supportEmail: "support@shaiksroyalseafoods.shop",
  supportPhones: ["9908998659", "9908352959"],
  supportHours: "Daily, 7:00 AM – 8:00 PM IST",
  refundTimelineText: "5–7 business days",
  damageReportWindowHours: 2,
};

export function normalizeBusinessInfo(input: unknown): BusinessInfo {
  if (!input || typeof input !== "object") return DEFAULT_BUSINESS_INFO;
  const raw = input as Partial<BusinessInfo>;
  const phones = Array.isArray(raw.supportPhones)
    ? raw.supportPhones
        .filter((phone): phone is string => typeof phone === "string" && phone.trim().length >= 10)
        .map((phone) => phone.trim())
    : [];

  return {
    version: 1,
    businessName:
      typeof raw.businessName === "string" && raw.businessName.trim().length >= 2
        ? raw.businessName.trim()
        : DEFAULT_BUSINESS_INFO.businessName,
    operationalAddress:
      typeof raw.operationalAddress === "string" && raw.operationalAddress.trim().length >= 10
        ? raw.operationalAddress.trim()
        : DEFAULT_BUSINESS_INFO.operationalAddress,
    supportEmail:
      typeof raw.supportEmail === "string" && raw.supportEmail.includes("@")
        ? raw.supportEmail.trim()
        : DEFAULT_BUSINESS_INFO.supportEmail,
    supportPhones: phones.length > 0 ? phones : DEFAULT_BUSINESS_INFO.supportPhones,
    supportHours:
      typeof raw.supportHours === "string" && raw.supportHours.trim().length >= 3
        ? raw.supportHours.trim()
        : DEFAULT_BUSINESS_INFO.supportHours,
    refundTimelineText:
      typeof raw.refundTimelineText === "string" && raw.refundTimelineText.trim().length >= 3
        ? raw.refundTimelineText.trim()
        : DEFAULT_BUSINESS_INFO.refundTimelineText,
    damageReportWindowHours:
      typeof raw.damageReportWindowHours === "number" &&
      Number.isInteger(raw.damageReportWindowHours) &&
      raw.damageReportWindowHours >= 1 &&
      raw.damageReportWindowHours <= 48
        ? raw.damageReportWindowHours
        : DEFAULT_BUSINESS_INFO.damageReportWindowHours,
  };
}

export function useBusinessInfo(): BusinessInfo {
  const { data } = useGetContent<unknown>("business_info");
  return useMemo(() => normalizeBusinessInfo(data), [data]);
}

function digitsOnly(phone: string): string {
  return phone.replace(/\D/g, "");
}

function normalizeTenDigits(phone: string): string {
  const digits = digitsOnly(phone);
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}

export function formatPhoneDisplay(phone: string): string {
  const ten = normalizeTenDigits(phone);
  if (ten.length === 10) {
    return `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
  }
  return phone;
}

export function toTelHref(phone: string): string {
  const ten = normalizeTenDigits(phone);
  return ten.length === 10 ? `tel:+91${ten}` : `tel:+${digitsOnly(phone)}`;
}

export function toWhatsAppUrl(phone: string, text?: string): string {
  const ten = normalizeTenDigits(phone);
  const full = ten.length === 10 ? `91${ten}` : digitsOnly(phone);
  return text
    ? `https://wa.me/${full}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${full}`;
}
