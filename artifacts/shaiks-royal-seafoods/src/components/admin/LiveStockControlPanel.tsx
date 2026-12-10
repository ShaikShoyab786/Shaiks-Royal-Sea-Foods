import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  PackageCheck,
  Sparkles,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  getGetPublicLiveStockQueryKey,
  useGetPublicLiveStock,
  useUpdateLiveStockEntry,
  useUpdateLiveStockSettings,
  type LiveStockSettings,
  type Product,
} from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";

interface LiveStockControlPanelProps {
  products: Product[];
}

export function LiveStockControlPanel({ products }: LiveStockControlPanelProps) {
  const queryClient = useQueryClient();
  const stockQuery = useGetPublicLiveStock({
    query: {
      queryKey: getGetPublicLiveStockQueryKey(),
      refetchInterval: 15_000,
    },
  });
  const updateSettings = useUpdateLiveStockSettings();
  const updateEntry = useUpdateLiveStockEntry();

  const snapshot = stockQuery.data;
  const [expanded, setExpanded] = useState(true);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [settingsDraft, setSettingsDraft] = useState<LiveStockSettings>({
    version: 1,
    enabled: true,
    advanceBookingEnabled: true,
    advanceBookingDays: 7,
    lowStockThreshold: 5,
    showAdvanceBookedCount: true,
  });

  // Keyed by `${productId}:${packOptionId}:${stockDate}`
  const [stockInputs, setStockInputs] = useState<Record<string, string>>({});
  const [capInputs, setCapInputs] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!snapshot) return;
    setSettingsDraft(snapshot.settings);
    if (!selectedDate || (selectedDate !== snapshot.todayDate && !snapshot.advanceDates.some((d) => d.date === selectedDate))) {
      setSelectedDate(snapshot.todayDate);
    }
  }, [snapshot, selectedDate]);

  const dateTabs = useMemo(() => {
    if (!snapshot) return [];
    return [
      { date: snapshot.todayDate, label: "Today", shortLabel: "Today", isToday: true },
      ...snapshot.advanceDates.map((d) => ({ ...d, isToday: false })),
    ];
  }, [snapshot]);

  const packSnapshotMap = useMemo(() => {
    const map = new Map<string, NonNullable<typeof snapshot>["items"][number]>();
    for (const item of snapshot?.items ?? []) {
      map.set(`${item.productId}:${item.packOptionId}`, item);
    }
    return map;
  }, [snapshot?.items]);

  const dateTotalBooked = useMemo(() => {
    const totals = new Map<string, number>();
    if (!snapshot) return totals;
    let todaySum = 0;
    for (const item of snapshot.items) {
      todaySum += item.todayBooked;
      for (const [dateStr, avail] of Object.entries(item.futureByDate ?? {})) {
        totals.set(dateStr, (totals.get(dateStr) ?? 0) + avail.booked);
      }
    }
    totals.set(snapshot.todayDate, todaySum);
    return totals;
  }, [snapshot]);

  const refreshLiveStock = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetPublicLiveStockQueryKey() }),
      queryClient.invalidateQueries({ queryKey: ["/api/products"] }),
    ]);
  };

  const handleToggleMaster = async (enabled: boolean) => {
    const next = { ...settingsDraft, enabled };
    setSettingsDraft(next);
    try {
      await updateSettings.mutateAsync({ data: next });
      await refreshLiveStock();
      toast.success(
        enabled
          ? "Live product stock tracking enabled on storefront"
          : "Live product stock tracking turned OFF across storefront",
      );
    } catch (error) {
      setSettingsDraft(settingsDraft);
      toast.error(error instanceof Error ? error.message : "Could not update live tracking");
    }
  };

  const handleSaveSettings = async () => {
    try {
      await updateSettings.mutateAsync({ data: settingsDraft });
      await refreshLiveStock();
      toast.success("Live stock & advance booking rules saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save settings");
    }
  };

  const handleSavePackDate = async (params: {
    productId: number;
    packOptionId: string;
    totalStock?: number | null;
    advanceMaxPerDay?: number | null;
    trackStock?: boolean;
    advanceBookingEnabled?: boolean;
  }) => {
    const activeDate = selectedDate || snapshot?.todayDate;
    if (!activeDate) return;
    const key = `${params.productId}:${params.packOptionId}:${activeDate}`;
    setSavingKey(key);
    try {
      await updateEntry.mutateAsync({
        data: {
          productId: params.productId,
          packOptionId: params.packOptionId,
          stockDate: activeDate,
          totalStock: params.totalStock,
          advanceMaxPerDay: params.advanceMaxPerDay,
          trackStock: params.trackStock,
          advanceBookingEnabled: params.advanceBookingEnabled,
        },
      });
      await refreshLiveStock();
      toast.success("Stock updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update stock");
    } finally {
      setSavingKey(null);
    }
  };

  const isTodaySelected = snapshot ? selectedDate === snapshot.todayDate : true;

  return (
    <section
      className="mb-8 rounded-2xl border border-border/70 bg-card shadow-sm overflow-hidden"
      data-testid="live-stock-control-panel"
    >
      {/* Top Header + Master ON/OFF Switch */}
      <div className="flex flex-col gap-4 border-b border-border/60 bg-gradient-to-r from-primary/[0.04] via-secondary/[0.04] to-transparent p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-lg font-bold text-primary sm:text-xl">
                Live Stock &amp; 7-Day Advance Booking
              </h2>
              <Badge
                variant={settingsDraft.enabled ? "default" : "secondary"}
                className={
                  settingsDraft.enabled
                    ? "bg-emerald-600/15 text-emerald-700 border border-emerald-600/30"
                    : "text-muted-foreground"
                }
              >
                {settingsDraft.enabled ? "Live ON" : "Paused OFF"}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              Track daily packet counts per pack size, automatically unlock up to{" "}
              {settingsDraft.advanceBookingDays} days of advance booking, and carry advance orders into tomorrow&apos;s stock.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 sm:justify-end">
          <label
            htmlFor="switch-live-stock-master"
            className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border/70 bg-background px-3.5 py-2 shadow-xs"
          >
            <span className="text-xs font-semibold uppercase tracking-wide text-primary">
              Enable Tracking
            </span>
            <Switch
              id="switch-live-stock-master"
              checked={settingsDraft.enabled}
              disabled={updateSettings.isPending}
              onCheckedChange={(checked) => void handleToggleMaster(checked)}
              data-testid="switch-live-stock-master"
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? "Collapse live stock panel" : "Expand live stock panel"}
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-5 p-4 sm:p-6">
          {/* Rules Bar */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-border/60 bg-background/60 p-3.5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto] lg:items-end">
            <label className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-card px-3 py-2 text-xs">
              <div>
                <p className="font-semibold text-primary">Advance Booking</p>
                <p className="text-[11px] text-muted-foreground">Accept future orders</p>
              </div>
              <Switch
                checked={settingsDraft.advanceBookingEnabled}
                onCheckedChange={(checked) =>
                  setSettingsDraft((s) => ({ ...s, advanceBookingEnabled: checked }))
                }
              />
            </label>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Advance Window
              </label>
              <select
                value={settingsDraft.advanceBookingDays}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    advanceBookingDays: Number(e.target.value),
                  }))
                }
                className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
              >
                {[1, 2, 3, 4, 5, 6, 7].map((days) => (
                  <option key={days} value={days}>
                    Up to {days} {days === 1 ? "day" : "days"}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Low-Stock Alert (&le; packs)
              </label>
              <Input
                type="number"
                min={1}
                max={50}
                value={settingsDraft.lowStockThreshold}
                onChange={(e) =>
                  setSettingsDraft((s) => ({
                    ...s,
                    lowStockThreshold: Math.max(1, Math.min(50, Number(e.target.value) || 5)),
                  }))
                }
                className="h-9 bg-card"
              />
            </div>

            <label className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-card px-3 py-2 text-xs">
              <div>
                <p className="font-semibold text-primary">Show Advance Count</p>
                <p className="text-[11px] text-muted-foreground">e.g. &quot;30 already booked&quot;</p>
              </div>
              <Switch
                checked={settingsDraft.showAdvanceBookedCount}
                onCheckedChange={(checked) =>
                  setSettingsDraft((s) => ({ ...s, showAdvanceBookedCount: checked }))
                }
              />
            </label>

            <Button
              type="button"
              size="sm"
              onClick={() => void handleSaveSettings()}
              disabled={updateSettings.isPending}
              className="h-9 gap-1.5"
            >
              {updateSettings.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              Save Rules
            </Button>
          </div>

          {/* Date Tabs */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5 text-secondary" />
                Select Date to Manage Stock &amp; See Advance Bookings
              </p>
              {snapshot && (
                <span className="text-[11px] text-muted-foreground">
                  IST Date: {snapshot.todayDate}
                </span>
              )}
            </div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {dateTabs.map((tab) => {
                const active = selectedDate === tab.date;
                const totalBooked = dateTotalBooked.get(tab.date) ?? 0;
                return (
                  <button
                    key={tab.date}
                    type="button"
                    onClick={() => setSelectedDate(tab.date)}
                    className={`flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-sm"
                        : "border-border/70 bg-background text-foreground hover:border-primary/40"
                    }`}
                  >
                    <span>{tab.shortLabel}</span>
                    {totalBooked > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          active
                            ? "bg-primary-foreground/20 text-primary-foreground"
                            : "bg-amber-500/15 text-amber-700"
                        }`}
                      >
                        {totalBooked} booked
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Product Pack Rows */}
          {stockQuery.isLoading ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              Loading live stock counts...
            </div>
          ) : products.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              Add a product below to configure per-pack stock tracking.
            </div>
          ) : (
            <div className="space-y-3">
              {products.map((product) => {
                const packs = product.packOptions ?? [];
                return (
                  <div
                    key={product.id}
                    className="rounded-xl border border-border/60 bg-background/40 p-3.5 sm:p-4"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <PackageCheck className="h-4 w-4 text-secondary" />
                        <h3 className="font-serif text-base font-bold text-primary">
                          {product.name}
                        </h3>
                        {!product.inStock && (
                          <Badge variant="destructive" className="text-[10px]">
                            Master Out of Stock
                          </Badge>
                        )}
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {packs.length} {packs.length === 1 ? "pack size" : "pack sizes"}
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {packs.map((pack) => {
                        const itemSnap = packSnapshotMap.get(`${product.id}:${pack.id}`);
                        const dayAvail = isTodaySelected
                          ? {
                              totalStock: itemSnap?.todayTotalStock ?? null,
                              booked: itemSnap?.todayBooked ?? 0,
                              remaining: itemSnap?.todayRemaining ?? null,
                            }
                          : (itemSnap?.futureByDate?.[selectedDate] ?? {
                              totalStock: null,
                              booked: 0,
                              remaining: null,
                            });

                        const cellKey = `${product.id}:${pack.id}:${selectedDate}`;
                        const totalValue =
                          stockInputs[cellKey] ??
                          (dayAvail.totalStock != null ? String(dayAvail.totalStock) : "");
                        const capValue =
                          capInputs[`${product.id}:${pack.id}`] ??
                          (pack.advanceMaxPerDay != null ? String(pack.advanceMaxPerDay) : "");

                        const isTracked = pack.trackStock ?? false;
                        const isAdvEnabled = pack.advanceBookingEnabled ?? true;
                        const parsedTotal =
                          totalValue.trim() === "" ? null : Math.max(0, Math.trunc(Number(totalValue)));
                        const liveRemaining =
                          parsedTotal != null
                            ? Math.max(0, parsedTotal - dayAvail.booked)
                            : dayAvail.remaining;

                        return (
                          <div
                            key={pack.id}
                            className="grid grid-cols-1 gap-3 rounded-lg border border-border/50 bg-card p-3 lg:grid-cols-[170px_130px_140px_1fr_auto] lg:items-center"
                          >
                            {/* Pack Name & Track Switch */}
                            <div className="flex items-center justify-between gap-2 lg:block">
                              <div>
                                <p className="text-sm font-semibold text-primary">{pack.label}</p>
                                <p className="text-[11px] text-muted-foreground">
                                  ₹{pack.price} · {pack.weightGrams}g
                                </p>
                              </div>
                              <label className="flex items-center gap-1.5 text-xs lg:mt-1.5">
                                <Switch
                                  checked={isTracked}
                                  onCheckedChange={(checked) =>
                                    void handleSavePackDate({
                                      productId: product.id,
                                      packOptionId: pack.id,
                                      trackStock: checked,
                                    })
                                  }
                                />
                                <span className="text-[11px] font-medium text-muted-foreground">
                                  Track stock
                                </span>
                              </label>
                            </div>

                            {/* Booked & Remaining */}
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="rounded-md bg-secondary/10 px-2 py-1 font-medium text-secondary">
                                Booked: <strong>{dayAvail.booked}</strong>
                              </span>
                              {isTracked ? (
                                liveRemaining === null ? (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-1 font-medium text-emerald-700">
                                    <Sparkles className="h-3 w-3" /> Open Adv
                                  </span>
                                ) : liveRemaining === 0 ? (
                                  <span className="rounded-md bg-destructive/10 px-2 py-1 font-semibold text-destructive">
                                    0 left
                                  </span>
                                ) : liveRemaining <= settingsDraft.lowStockThreshold ? (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 font-semibold text-amber-800">
                                    <Flame className="h-3 w-3" /> {liveRemaining} left
                                  </span>
                                ) : (
                                  <span className="rounded-md bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-700">
                                    {liveRemaining} left
                                  </span>
                                )
                              ) : (
                                <span className="text-[11px] text-muted-foreground">Unlimited</span>
                              )}
                            </div>

                            {/* Total Catch / Stock Input */}
                            <div className="space-y-1">
                              <label className="block text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                {isTodaySelected ? "Today Total Catch" : "Day Total Stock"}
                              </label>
                              <Input
                                type="number"
                                min={0}
                                step={1}
                                disabled={!isTracked}
                                placeholder={isTodaySelected ? "e.g. 30" : "Auto / Open"}
                                value={totalValue}
                                onChange={(e) =>
                                  setStockInputs((prev) => ({
                                    ...prev,
                                    [cellKey]: e.target.value,
                                  }))
                                }
                                className="h-9"
                                data-testid={`input-stock-${product.id}-${pack.id}`}
                              />
                            </div>

                            {/* Advance Booking Toggle & Cap */}
                            <div className="flex flex-wrap items-center gap-3">
                              <label className="flex items-center gap-1.5 text-xs">
                                <Switch
                                  checked={isAdvEnabled}
                                  disabled={!isTracked}
                                  onCheckedChange={(checked) =>
                                    void handleSavePackDate({
                                      productId: product.id,
                                      packOptionId: pack.id,
                                      advanceBookingEnabled: checked,
                                    })
                                  }
                                />
                                <span className="text-[11px] text-muted-foreground">
                                  Advance OK
                                </span>
                              </label>
                              <Input
                                type="number"
                                min={1}
                                step={1}
                                disabled={!isTracked || !isAdvEnabled}
                                placeholder="Adv cap (∞)"
                                value={capValue}
                                onChange={(e) =>
                                  setCapInputs((prev) => ({
                                    ...prev,
                                    [`${product.id}:${pack.id}`]: e.target.value,
                                  }))
                                }
                                className="h-9 w-28 text-xs"
                              />
                            </div>

                            {/* Save Button */}
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={!isTracked || savingKey === cellKey}
                              onClick={() =>
                                void handleSavePackDate({
                                  productId: product.id,
                                  packOptionId: pack.id,
                                  totalStock:
                                    totalValue.trim() === ""
                                      ? null
                                      : Math.max(0, Math.trunc(Number(totalValue))),
                                  advanceMaxPerDay:
                                    capValue.trim() === ""
                                      ? null
                                      : Math.max(1, Math.trunc(Number(capValue))),
                                })
                              }
                              className="h-9 border-primary/30 text-primary hover:bg-primary/10"
                              data-testid={`button-save-stock-${product.id}-${pack.id}`}
                            >
                              {savingKey === cellKey ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                "Save"
                              )}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
