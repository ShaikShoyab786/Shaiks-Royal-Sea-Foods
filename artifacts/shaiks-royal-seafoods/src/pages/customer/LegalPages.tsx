import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useGetContent } from "@workspace/api-client-react";
import { normalizeDeliverySettings } from "@workspace/delivery";
import { Navbar } from "@/components/Navbar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  formatPhoneDisplay,
  toTelHref,
  toWhatsAppUrl,
  useBusinessInfo,
} from "@/lib/businessInfo";
import {
  ArrowLeft,
  Clock,
  FileText,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCcw,
  ShieldCheck,
  Truck,
} from "lucide-react";

const POLICY_NAV = [
  { href: "/terms", label: "Terms & Conditions", icon: FileText },
  { href: "/privacy", label: "Privacy Policy", icon: ShieldCheck },
  { href: "/refund-policy", label: "Cancellation & Refund", icon: RefreshCcw },
  { href: "/shipping-policy", label: "Shipping & Delivery", icon: Truck },
  { href: "/contact", label: "Contact Us", icon: Phone },
] as const;

function PolicyShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const [location] = useLocation();
  const info = useBusinessInfo();

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />

      <main className="container mx-auto max-w-4xl flex-1 px-4 py-10 sm:py-12">
        <Link
          href="/"
          className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Home
        </Link>

        <nav
          aria-label="Policy navigation"
          className="mb-8 flex flex-wrap gap-2"
        >
          {POLICY_NAV.map((item) => {
            const Icon = item.icon;
            const active = location === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/60 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="mb-6">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            {info.businessName}
          </p>
          <h1 className="font-serif text-3xl font-bold text-foreground sm:text-4xl">
            {title}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {subtitle} · Effective December 2026
          </p>
        </div>

        <Card className="border-border/60 bg-card">
          <CardContent className="space-y-6 p-6 sm:p-8 text-sm leading-relaxed text-foreground/90">
            {children}
          </CardContent>
        </Card>

        <div className="mt-6 rounded-xl border border-border/50 bg-secondary/15 p-5 text-xs text-muted-foreground">
          <p className="font-semibold text-foreground">{info.businessName}</p>
          <p className="mt-1">{info.operationalAddress}</p>
          <p className="mt-1">
            Support Email:{" "}
            <a
              href={`mailto:${info.supportEmail}`}
              className="text-primary underline underline-offset-4"
            >
              {info.supportEmail}
            </a>{" "}
            · Phone:{" "}
            {info.supportPhones.map((phone, index) => (
              <span key={phone}>
                {index > 0 ? ", " : ""}
                <a
                  href={toTelHref(phone)}
                  className="text-primary underline underline-offset-4"
                >
                  {formatPhoneDisplay(phone)}
                </a>
              </span>
            ))}
          </p>
        </div>
      </main>
    </div>
  );
}

function Section({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-serif text-lg font-bold text-foreground">{heading}</h2>
      <div className="space-y-2 text-muted-foreground">{children}</div>
    </section>
  );
}

export function TermsPage() {
  const info = useBusinessInfo();

  return (
    <PolicyShell
      title="Terms & Conditions"
      subtitle={`Rules and conditions governing purchases on ${info.businessName}`}
    >
      <Section heading="1. Business Overview">
        <p>
          Welcome to <strong>{info.businessName}</strong> ({" "}
          <a href="https://shaiksroyalseafoods.shop" className="text-primary underline">
            https://shaiksroyalseafoods.shop
          </a>{" "}
          ), operated from {info.operationalAddress}. By accessing our website
          or placing an order, you agree to these Terms &amp; Conditions.
        </p>
      </Section>

      <Section heading="2. Accounts & OTP Authentication">
        <p>
          Customers sign in using verified email one-time passcodes (OTPs). You
          are responsible for keeping your account details accurate, providing a
          reachable Indian mobile number, and pinning your delivery address
          accurately on Google Maps before checkout.
        </p>
      </Section>

      <Section heading="3. Products, Pricing & Availability">
        <p>
          All seafood products are offered in stated pack weights and quantities
          and are subject to daily catch and cold-chain stock availability.
          Prices are displayed in Indian Rupees (INR / ₹). Road delivery fees
          and applicable coupon discounts are shown transparently prior to
          order confirmation.
        </p>
      </Section>

      <Section heading="4. Order Acceptance, Packing & Delivery">
        <p>
          Orders move from <strong>Pending</strong> to{" "}
          <strong>Confirmed</strong> after store review, and then to{" "}
          <strong>Packed</strong> once accepted by a delivery executive for your
          chosen time slot. We reserve the right to reject or cancel an order in
          case of stock unavailability, extreme weather, or serviceability
          constraints, in which case any online payment is refunded in full.
        </p>
      </Section>

      <Section heading="5. Payments">
        <p>
          We support Cash on Delivery (COD) and authorized online payment
          methods (such as UPI via Razorpay, as enabled at checkout). Online
          transactions are processed through PCI-DSS compliant payment partners;{" "}
          {info.businessName} does not store your UPI PIN, bank login, or card
          CVV details.
        </p>
      </Section>

      <Section heading="6. Cancellations & Refunds">
        <p>
          Cancellations and refunds are governed by our{" "}
          <Link href="/refund-policy" className="text-primary underline">
            Cancellation &amp; Refund Policy
          </Link>
          . Orders can be cancelled before packing; once packed, cancellations
          are not permitted due to the perishable cold-chain nature of seafood.
        </p>
      </Section>

      <Section heading="7. Governing Law & Support">
        <p>
          These Terms are governed by the laws of India, with courts in
          Vijayawada, Andhra Pradesh having jurisdiction. For assistance, reach
          us at{" "}
          <a href={`mailto:${info.supportEmail}`} className="text-primary underline">
            {info.supportEmail}
          </a>{" "}
          or via our{" "}
          <Link href="/contact" className="text-primary underline">
            Contact Us
          </Link>{" "}
          page.
        </p>
      </Section>
    </PolicyShell>
  );
}

export function PrivacyPage() {
  const info = useBusinessInfo();

  return (
    <PolicyShell
      title="Privacy Policy"
      subtitle={`How ${info.businessName} collects, uses, and protects your information`}
    >
      <Section heading="1. Information We Collect">
        <p>When you use {info.businessName}, we collect only the information needed to fulfill orders safely:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>Account details:</strong> Name, email address (for OTP login and receipts), and mobile number.</li>
          <li><strong>Delivery details:</strong> Saved street addresses, recipient name (if ordering for someone else), and map latitude/longitude coordinates.</li>
          <li><strong>Order &amp; support records:</strong> Items ordered, selected delivery slots, delivery verification status, and notification preferences.</li>
        </ul>
      </Section>

      <Section heading="2. How We Use Your Information">
        <p>Your information is used strictly to:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Authenticate your sign-in securely using one-time email passcodes.</li>
          <li>Calculate accurate driving road distances and delivery fees using Google Maps / Routes API.</li>
          <li>Assign delivery executives, send order status alerts, and verify doorstep delivery with a one-time delivery code.</li>
          <li>Process payments and refunds securely through our payment gateway partners.</li>
        </ul>
      </Section>

      <Section heading="3. Payment Data Security">
        <p>
          Online payments (UPI and supported digital methods) are handled
          directly by Razorpay over encrypted connections.{" "}
          {info.businessName} never sees or stores your UPI PIN, bank credentials,
          or sensitive payment secrets.
        </p>
      </Section>

      <Section heading="4. Data Sharing">
        <p>
          We do <strong>not</strong> sell or rent customer information to third
          parties. Necessary order details (recipient name, phone, delivery
          address, and map coordinates) are shared with our authorized delivery
          executive solely to deliver your order, and technical requests may pass
          through trusted infrastructure providers (database hosting, email
          delivery, Google Maps, and payment processing).
        </p>
      </Section>

      <Section heading="5. Cookies & Local Storage">
        <p>
          We use essential browser storage and HTTP-only session tokens to keep
          you signed in, preserve your shopping cart, and support installable app
          (PWA) notifications.
        </p>
      </Section>

      <Section heading="6. Your Rights & Contact">
        <p>
          You can update or delete your saved addresses directly in your Account
          page. To request account support or data deletion, email{" "}
          <a href={`mailto:${info.supportEmail}`} className="text-primary underline">
            {info.supportEmail}
          </a>{" "}
          or contact us at {info.operationalAddress}.
        </p>
      </Section>
    </PolicyShell>
  );
}

export function RefundPolicyPage() {
  const info = useBusinessInfo();

  return (
    <PolicyShell
      title="Cancellation & Refund Policy"
      subtitle="Clear rules for cancellations, refunds, and quality claims"
    >
      <Section heading="1. Order Cancellation Window">
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <strong>Before Packing (Pending or Confirmed):</strong> Customers can
            cancel anytime directly from <strong>My Orders</strong> or the{" "}
            <strong>Order Tracking</strong> page.
          </li>
          <li>
            <strong>After Packing (Packed / Out for Delivery):</strong> Because
            seafood is flash-frozen and packed in temperature-controlled cold-chain
            boxes for immediate dispatch, orders <strong>cannot be cancelled</strong>{" "}
            once packed by our delivery executive.
          </li>
        </ul>
      </Section>

      <Section heading="2. Refund Timeline for Prepaid / Online Orders">
        <p>
          If you cancel an eligible prepaid order before it is packed—or if your
          order cannot be accepted by the store—a <strong>100% full refund</strong>{" "}
          will be initiated automatically to your original payment method (UPI /
          source account) and typically reflects within{" "}
          <strong>{info.refundTimelineText}</strong>, depending on your bank or
          UPI provider.
        </p>
      </Section>

      <Section heading="3. Damaged, Wrong, or Quality Issues">
        <p>
          Customer satisfaction and food safety come first. If you receive a
          damaged box, wrong item, or quality issue upon delivery, please report
          it within <strong>{info.damageReportWindowHours} hours of delivery</strong>{" "}
          with clear photos or short video via WhatsApp or phone at{" "}
          {info.supportPhones.map((phone, index) => (
            <span key={phone}>
              {index > 0 ? " / " : ""}
              <a href={toTelHref(phone)} className="text-primary underline">
                {formatPhoneDisplay(phone)}
              </a>
            </span>
          ))}{" "}
          or email{" "}
          <a href={`mailto:${info.supportEmail}`} className="text-primary underline">
            {info.supportEmail}
          </a>{" "}
          for a quick replacement or refund review.
        </p>
      </Section>

      <Section heading="4. Cash on Delivery (COD) Orders">
        <p>
          For COD orders cancelled before packing, no payment has been collected
          and no refund is needed.
        </p>
      </Section>
    </PolicyShell>
  );
}

export function ShippingPolicyPage() {
  const info = useBusinessInfo();
  const { data: deliveryData } = useGetContent<unknown>("delivery_settings");
  const deliverySettings = normalizeDeliverySettings(deliveryData);

  return (
    <PolicyShell
      title="Shipping & Delivery Policy"
      subtitle="Cold-chain delivery coverage, slots, and distance-based pricing"
    >
      <Section heading="1. Cold-Chain Packaging & Handling">
        <p>
          Every seafood order is hygienically cleaned, flash-frozen at -18°C,
          and packed in insulated boxes with cold packs to protect freshness from{" "}
          <strong>{deliverySettings.hubName}</strong> ({info.operationalAddress})
          right to your doorstep.
        </p>
      </Section>

      <Section heading="2. Delivery Service Area">
        <p>
          We currently deliver up to{" "}
          <strong>{deliverySettings.maxDistanceKm} km</strong> by driving road
          distance from our dispatch hub ({deliverySettings.hubAddress}). Road
          distance is verified live at checkout using your confirmed map pin.
          Locations beyond {deliverySettings.maxDistanceKm} km are notified
          before placing an order.
        </p>
      </Section>

      <Section heading="3. Delivery Fees">
        <p>
          Delivery fees are calculated progressively based on verified road
          distance from our hub:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {deliverySettings.slabs.map((slab, index) => {
            const prevUpper =
              index === 0 ? 0 : (deliverySettings.slabs[index - 1]?.upToKm ?? 0);
            const fromKm = index === 0 ? 0 : Math.round((prevUpper + 0.1) * 10) / 10;
            const upperLabel =
              slab.upToKm === null
                ? `${deliverySettings.maxDistanceKm} km`
                : `${slab.upToKm} km`;
            return (
              <li key={index}>
                <strong>
                  {fromKm} – {upperLabel}:
                </strong>{" "}
                ₹{slab.ratePerKm} / km
              </li>
            );
          })}
        </ul>
      </Section>

      <Section heading="4. Delivery Slots & Doorstep Verification">
        <p>
          You can choose available same-day or next-day delivery time slots during
          checkout. To ensure safe handoff, customers receive a private 6-digit
          delivery code on their Order Tracking page and email to share with the
          delivery executive at handover.
        </p>
      </Section>
    </PolicyShell>
  );
}

export function ContactPage() {
  const info = useBusinessInfo();
  const primaryPhone = info.supportPhones[0] ?? "9908998659";

  return (
    <PolicyShell
      title="Contact Us"
      subtitle="Reach our team for order help, bulk events, or payment inquiries"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-border/60 bg-background/60 p-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <MapPin className="h-4 w-4 text-primary" /> Operational Address
          </p>
          <p className="text-muted-foreground leading-relaxed">
            <strong>{info.businessName}</strong>
            <br />
            {info.operationalAddress}
          </p>
        </div>

        <div className="rounded-xl border border-border/60 bg-background/60 p-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Clock className="h-4 w-4 text-primary" /> Support Hours
          </p>
          <p className="text-muted-foreground">{info.supportHours}</p>
          <p className="text-xs text-muted-foreground">
            Report damaged or wrong items within{" "}
            <strong>{info.damageReportWindowHours} hours</strong> of delivery.
          </p>
        </div>

        <div className="rounded-xl border border-border/60 bg-background/60 p-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Mail className="h-4 w-4 text-primary" /> Email Support
          </p>
          <p>
            <a
              href={`mailto:${info.supportEmail}`}
              className="font-medium text-primary underline underline-offset-4"
            >
              {info.supportEmail}
            </a>
          </p>
          <p className="text-xs text-muted-foreground">
            For order help, refund status, and customer privacy requests.
          </p>
        </div>

        <div className="rounded-xl border border-border/60 bg-background/60 p-4 space-y-2">
          <p className="flex items-center gap-2 font-semibold text-foreground">
            <Phone className="h-4 w-4 text-primary" /> Phone &amp; WhatsApp
          </p>
          <div className="space-y-1">
            {info.supportPhones.map((phone) => (
              <p key={phone}>
                <a
                  href={toTelHref(phone)}
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {formatPhoneDisplay(phone)}
                </a>
              </p>
            ))}
          </div>
          <div className="pt-2">
            <a
              href={toWhatsAppUrl(
                primaryPhone,
                `Hi ${info.businessName}, I need help with an order.`,
              )}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button size="sm" className="gap-2 rounded-full">
                <MessageCircle className="h-4 w-4" /> Message on WhatsApp
              </Button>
            </a>
          </div>
        </div>
      </div>
    </PolicyShell>
  );
}
