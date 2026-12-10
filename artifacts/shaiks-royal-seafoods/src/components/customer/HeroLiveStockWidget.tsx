import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  Clock,
  Flame,
  Radio,
  Sparkles,
  TicketPercent,
  ArrowRight,
  Zap,
} from "lucide-react";
import type { LiveStockSnapshot, Product, Timeslot } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatAdvanceCouponSummary } from "@/lib/liveStockUi";
import { getPacks } from "@/store/useCartStore";

interface HeroLiveStockWidgetProps {
  liveStock: LiveStockSnapshot;
  products: Product[];
  timeslots: Timeslot[];
  preferredDate: string | null;
  onSelectAdvanceDate: (date: string, label: string) => void;
  onBookNowToday: () => void;
  advanceDialogOpen: boolean;
  onOpenAdvanceDialog: (open: boolean) => void;
}

function formatHour12(hour24: number): string {
  const h = ((hour24 % 24) + 24) % 24;
  const period = h >= 12 && hour24 < 24 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:00 ${period}`;
}

export function getLastClosingHour(timeslots: Timeslot[]): number {
  const active = timeslots.filter((slot) => slot.isActive);
  if (active.length === 0) return 22;
  return Math.max(...active.map((slot) => slot.endHour));
}

function formatCountdown(msRemaining: number) {
  const totalSeconds = Math.max(0, Math.floor(msRemaining / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    hours: String(hours).padStart(2, "0"),
    minutes: String(minutes).padStart(2, "0"),
    seconds: String(seconds).padStart(2, "0"),
  };
}

export function HeroLiveStockCard({
  liveStock,
  products,
  timeslots,
  preferredDate,
  onBookNowToday,
  onOpenAdvanceDialog,
}: Omit<HeroLiveStockWidgetProps, "onSelectAdvanceDate" | "advanceDialogOpen">) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const closingHour = useMemo(() => getLastClosingHour(timeslots), [timeslots]);
  const closingMs = useMemo(() => {
    const dayStartMs = new Date(`${liveStock.todayDate}T00:00:00+05:30`).getTime();
    return dayStartMs + closingHour * 3_600_000;
  }, [liveStock.todayDate, closingHour]);

  const msRemaining = closingMs - nowMs;
  const isClosedToday = msRemaining <= 0;
  const countdown = formatCountdown(msRemaining);

  const trackedRows = useMemo(() => {
    const productById = new Map(products.map((p) => [p.id, p]));
    const rows: Array<{
      key: string;
      productName: string;
      packLabel: string;
      total: number;
      remaining: number;
      booked: number;
      advanceOpen: boolean;
      isLow: boolean;
      isSoldOut: boolean;
    }> = [];

    for (const item of liveStock.items) {
      if (!item.trackStock) continue;
      const product = productById.get(item.productId);
      if (!product || !product.inStock) continue;
      const pack = getPacks(product).find((p) => p.id === item.packOptionId);
      if (!pack) continue;
      const remaining = item.todayRemaining ?? 0;
      const total = Math.max(item.todayTotalStock ?? remaining + item.todayBooked, 1);
      rows.push({
        key: `${item.productId}:${item.packOptionId}`,
        productName: product.name,
        packLabel: pack.label,
        total,
        remaining,
        booked: item.todayBooked,
        advanceOpen: liveStock.settings.advanceBookingEnabled && item.advanceBookingEnabled,
        isLow: remaining > 0 && remaining <= liveStock.settings.lowStockThreshold,
        isSoldOut: remaining <= 0,
      });
    }
    return rows;
  }, [liveStock, products]);

  const totalRemainingToday = useMemo(
    () => trackedRows.reduce((sum, row) => sum + row.remaining, 0),
    [trackedRows],
  );

  const activeAdvanceLabel = useMemo(() => {
    if (!preferredDate || preferredDate <= liveStock.todayDate) return null;
    return liveStock.advanceDates.find((d) => d.date === preferredDate)?.shortLabel ?? preferredDate;
  }, [preferredDate, liveStock]);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-primary/35 bg-card/85 p-4 shadow-[0_18px_50px_rgba(0,0,0,0.22)] backdrop-blur-md sm:p-5"
      data-testid="hero-live-stock-card"
    >
      {/* Top shimmer accent */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 via-primary to-amber-500" />

      {/* Header + Live Beacon */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/50">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
          </span>
          <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-primary">
            Live Stock Updates
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-secondary/15 px-2.5 py-0.5 text-[10px] font-semibold text-secondary">
          <Radio className="h-3 w-3 animate-pulse" />
          {trackedRows.length > 0 ? `${totalRemainingToday} packs today` : "Fresh Batch Open"}
        </span>
      </div>

      {/* Countdown Timer Banner */}
      <div className="mt-3 rounded-xl border border-primary/20 bg-background/75 px-3.5 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary shrink-0" />
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                {isClosedToday
                  ? "Today's Same-Day Cutoff Passed"
                  : `Today's Orders Close at ${formatHour12(closingHour)}`}
              </p>
              <p className="text-xs font-semibold text-foreground">
                {isClosedToday
                  ? "Reserve tomorrow's fresh catch now!"
                  : "Same-day delivery countdown"}
              </p>
            </div>
          </div>

          {!isClosedToday && (
            <div
              className="flex items-center gap-1 font-mono text-sm font-bold text-primary sm:text-base"
              aria-label="Time remaining for today's delivery orders"
              data-testid="hero-live-countdown"
            >
              <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5">
                {countdown.hours}h
              </span>
              <span>:</span>
              <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5">
                {countdown.minutes}m
              </span>
              <span>:</span>
              <span className="rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5">
                {countdown.seconds}s
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Tracked Product Stock Meter Bars */}
      {trackedRows.length > 0 && (
        <div className="mt-3 space-y-2.5 max-h-48 overflow-y-auto pr-1">
          {trackedRows.slice(0, 4).map((row) => {
            const pct = Math.max(0, Math.min(100, Math.round((row.remaining / row.total) * 100)));
            return (
              <div key={row.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-semibold text-foreground">
                    {row.productName}{" "}
                    <span className="font-normal text-muted-foreground">({row.packLabel})</span>
                  </span>
                  {row.isSoldOut ? (
                    <span className="shrink-0 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                      {row.advanceOpen ? "Advance Open" : "Sold Out"}
                    </span>
                  ) : row.isLow ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      <Flame className="h-3 w-3" /> Only {row.remaining} left!
                    </span>
                  ) : (
                    <span className="shrink-0 font-bold text-emerald-700 dark:text-emerald-300">
                      {row.remaining} left
                    </span>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/60">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      row.isSoldOut
                        ? "bg-indigo-500/60"
                        : row.isLow
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                    }`}
                    style={{ width: `${row.isSoldOut ? 100 : Math.max(6, pct)}%` }}
                  />
                </div>
              </div>
            );
          })}
          {trackedRows.length > 4 && (
            <p className="text-[11px] text-muted-foreground text-right">
              +{trackedRows.length - 4} more tracked packs below
            </p>
          )}
        </div>
      )}

      {/* Advance Coupon Highlight + Book Now (Today) & Advance Book Buttons */}
      <div className="mt-3.5 space-y-2.5 border-t border-border/50 pt-3">
        {liveStock.settings.advanceBookingEnabled && liveStock.advanceCoupons.length > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px]">
            <span className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
              <TicketPercent className="h-3.5 w-3.5 shrink-0" />
              Advance Offer: <span className="font-mono font-bold">{liveStock.advanceCoupons[0].code}</span>
            </span>
            <span className="font-semibold text-primary">
              {formatAdvanceCouponSummary(liveStock.advanceCoupons[0])}
            </span>
          </div>
        )}

        <div className={`grid gap-2 ${liveStock.settings.advanceBookingEnabled ? "grid-cols-2" : "grid-cols-1"}`}>
          <Button
            type="button"
            disabled={isClosedToday || (trackedRows.length > 0 && totalRemainingToday <= 0)}
            onClick={onBookNowToday}
            className="w-full justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:bg-muted disabled:text-muted-foreground"
            data-testid="button-hero-card-book-now"
          >
            <Zap className="h-3.5 w-3.5 shrink-0" />
            <span>
              {isClosedToday
                ? "Today Closed"
                : trackedRows.length > 0 && totalRemainingToday <= 0
                  ? "Today Sold Out"
                  : "Book Now"}
            </span>
          </Button>

          {liveStock.settings.advanceBookingEnabled && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => onOpenAdvanceDialog(true)}
              className="w-full justify-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-2.5 text-xs font-bold text-primary hover:bg-primary hover:text-primary-foreground transition-all"
              data-testid="button-hero-card-advance-book"
            >
              <CalendarClock className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {activeAdvanceLabel ? `Adv: ${activeAdvanceLabel}` : "Advance Book"}
              </span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdvanceBookingDateModal({
  open,
  onOpenChange,
  liveStock,
  preferredDate,
  onSelectAdvanceDate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  liveStock: LiveStockSnapshot;
  preferredDate: string | null;
  onSelectAdvanceDate: (date: string, label: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-2xl border-primary/25 bg-card p-5 sm:p-6">
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2 font-serif text-2xl text-primary">
            <CalendarClock className="h-5 w-5 text-secondary" />
            Advance Booking ({liveStock.settings.advanceBookingDays}-Day Window)
          </DialogTitle>
          <DialogDescription>
            Book fresh coastal catch ahead of time for tomorrow or any upcoming day — no need to wait for today&apos;s stock to finish.
          </DialogDescription>
        </DialogHeader>

        {liveStock.advanceCoupons.length > 0 && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
            <p className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
              <Sparkles className="h-4 w-4 shrink-0" />
              Special Advance Booking Coupon{liveStock.advanceCoupons.length > 1 ? "s" : ""} Unlocked
            </p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {liveStock.advanceCoupons.map((coupon) => (
                <span
                  key={coupon.code}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-card px-2.5 py-0.5 font-mono font-bold text-primary"
                >
                  {coupon.code} · {formatAdvanceCouponSummary(coupon)}
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-72 overflow-y-auto py-1">
          {liveStock.advanceDates.map((day) => {
            const isSelected = preferredDate === day.date;
            const totalBookedForDay = liveStock.items.reduce(
              (sum, item) => sum + (item.futureByDate?.[day.date]?.booked ?? 0),
              0,
            );
            return (
              <button
                key={day.date}
                type="button"
                onClick={() => {
                  onSelectAdvanceDate(day.date, day.label);
                  onOpenChange(false);
                }}
                className={`flex items-center justify-between rounded-xl border p-3 text-left transition-all ${
                  isSelected
                    ? "border-primary bg-primary/10 ring-1 ring-primary"
                    : "border-border/70 bg-background/60 hover:border-primary/50 hover:bg-primary/5"
                }`}
                data-testid={`advance-date-option-${day.date}`}
              >
                <div>
                  <p className="text-sm font-bold text-foreground">{day.shortLabel}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {totalBookedForDay > 0
                      ? `${totalBookedForDay} packs booked`
                      : "Fresh batch open"}
                  </p>
                </div>
                {isSelected ? (
                  <Check className="h-4 w-4 text-primary shrink-0" />
                ) : (
                  <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
          {preferredDate && preferredDate > liveStock.todayDate ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onSelectAdvanceDate(liveStock.todayDate, "Today");
                onOpenChange(false);
              }}
            >
              Switch back to Today
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">
              Your selected date auto-applies at Checkout.
            </span>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
