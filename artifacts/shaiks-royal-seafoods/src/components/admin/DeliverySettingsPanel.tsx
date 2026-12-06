import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_DELIVERY_SETTINGS,
  calcDeliveryCharge,
  normalizeDeliverySettings,
  validateDeliverySettings,
  type DeliverySettings,
} from "@workspace/delivery";
import { useGetContent, useUpdateContent } from "@workspace/api-client-react";
import { toast } from "sonner";
import {
  Calculator,
  CheckCircle,
  Loader2,
  MapPin,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { MapPicker } from "@/components/MapPicker";
import { useAuthStore } from "@/store/useAuthStore";

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function slabRangeLabel(settings: DeliverySettings, index: number): string {
  const prevUpper = index === 0 ? 0 : (settings.slabs[index - 1]?.upToKm ?? 0);
  const fromKm = index === 0 ? 0 : roundOneDecimal(prevUpper + 0.1);
  const current = settings.slabs[index];
  if (current?.upToKm === null) {
    return `${fromKm} – ${settings.maxDistanceKm} km (max)`;
  }
  return `From ${fromKm} km`;
}

export function DeliverySettingsPanel() {
  const { token } = useAuthStore();
  const { data, isLoading, isError, refetch } =
    useGetContent<unknown>("delivery_settings");
  const update = useUpdateContent<DeliverySettings>("delivery_settings");
  const [draft, setDraft] = useState<DeliverySettings>(DEFAULT_DELIVERY_SETTINGS);
  const [previewKmInput, setPreviewKmInput] = useState<string>("12");

  useEffect(() => {
    if (data) {
      setDraft(normalizeDeliverySettings(data));
    }
  }, [data]);

  const validation = useMemo(() => validateDeliverySettings(draft), [draft]);

  const previewResult = useMemo(() => {
    const km = Number(previewKmInput);
    if (!Number.isFinite(km) || km < 0) {
      return { valid: false, label: "Enter a non-negative distance" };
    }
    if (!validation.ok) {
      return { valid: false, label: "Fix slab settings above to preview fee" };
    }
    if (km > validation.data.maxDistanceKm) {
      return {
        valid: false,
        label: `Outside range (> ${validation.data.maxDistanceKm} km)`,
      };
    }
    const fee = calcDeliveryCharge(km, validation.data);
    return { valid: true, label: `₹${fee}` };
  }, [previewKmInput, validation]);

  const handleHubPinChange = (lat: number, lng: number, resolvedAddress?: string) => {
    setDraft((current) => ({
      ...current,
      hubLatitude: lat,
      hubLongitude: lng,
      ...(resolvedAddress?.trim() ? { hubAddress: resolvedAddress.trim() } : {}),
    }));
  };

  const updateSlab = (index: number, patch: { upToKm?: number | null; ratePerKm?: number }) => {
    setDraft((current) => ({
      ...current,
      slabs: current.slabs.map((slab, idx) =>
        idx === index ? { ...slab, ...patch } : slab,
      ),
    }));
  };

  const addSlab = () => {
    setDraft((current) => {
      if (current.slabs.length >= 10) return current;
      const lastIndex = current.slabs.length - 1;
      const prevUpper = lastIndex === 0 ? 0 : (current.slabs[lastIndex - 1]?.upToKm ?? 0);
      const suggestedUpper = roundOneDecimal(
        Math.min(current.maxDistanceKm - 1, prevUpper + 5),
      );
      if (suggestedUpper <= prevUpper || suggestedUpper >= current.maxDistanceKm) {
        toast.error("Increase Max delivery radius before adding another slab.");
        return current;
      }
      const lastSlab = current.slabs[lastIndex];
      const nextSlabs = [
        ...current.slabs.slice(0, lastIndex),
        { upToKm: suggestedUpper, ratePerKm: lastSlab.ratePerKm },
        lastSlab,
      ];
      return { ...current, slabs: nextSlabs };
    });
  };

  const removeSlab = (index: number) => {
    setDraft((current) => {
      if (current.slabs.length <= 1 || index === current.slabs.length - 1) {
        return current;
      }
      return {
        ...current,
        slabs: current.slabs.filter((_, idx) => idx !== index),
      };
    });
  };

  const restoreDefaults = () => {
    setDraft(DEFAULT_DELIVERY_SETTINGS);
    toast.info("Restored default hub & slab settings. Click Save to apply.");
  };

  const save = async () => {
    if (!validation.ok) {
      toast.error(validation.error);
      return;
    }
    try {
      await update.mutateAsync({
        value: validation.data,
        token: token || "",
      });
      setDraft(validation.data);
      toast.success("Delivery hub & pricing settings saved");
    } catch (error: any) {
      toast.error(
        error?.data?.error ||
          error?.message ||
          "Could not save delivery settings",
      );
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <span>Delivery settings could not be loaded.</span>
        <Button type="button" variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="delivery-settings-panel">
      {/* 1. Hub Location */}
      <section className="space-y-4 rounded-xl border border-border/60 bg-background/40 p-4 sm:p-5">
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div>
            <h3 className="font-semibold text-base">Hub Location</h3>
            <p className="text-xs text-muted-foreground">
              Road distance and delivery fees are calculated from this hub. Pick a point on the map or enter coordinates directly.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="hub-name" className="text-xs text-muted-foreground">
              Hub Name
            </Label>
            <Input
              id="hub-name"
              data-testid="input-hub-name"
              value={draft.hubName}
              maxLength={100}
              onChange={(e) =>
                setDraft((cur) => ({ ...cur, hubName: e.target.value }))
              }
              placeholder="Kanuru Hub"
              className="bg-background"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hub-address" className="text-xs text-muted-foreground">
              Hub Address
            </Label>
            <Input
              id="hub-address"
              data-testid="input-hub-address"
              value={draft.hubAddress}
              maxLength={500}
              onChange={(e) =>
                setDraft((cur) => ({ ...cur, hubAddress: e.target.value }))
              }
              placeholder="Sri Keerthi Function Hall, Kanuru, Vijayawada"
              className="bg-background"
            />
          </div>
        </div>

        <MapPicker
          lat={draft.hubLatitude}
          lng={draft.hubLongitude}
          onChange={handleHubPinChange}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="hub-lat" className="text-xs text-muted-foreground">
              Hub Latitude
            </Label>
            <Input
              id="hub-lat"
              data-testid="input-hub-lat"
              type="number"
              step="any"
              value={Number.isFinite(draft.hubLatitude) ? draft.hubLatitude : ""}
              onChange={(e) =>
                setDraft((cur) => ({
                  ...cur,
                  hubLatitude: e.target.value === "" ? Number.NaN : e.target.valueAsNumber,
                }))
              }
              className="bg-background font-mono"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hub-lng" className="text-xs text-muted-foreground">
              Hub Longitude
            </Label>
            <Input
              id="hub-lng"
              data-testid="input-hub-lng"
              type="number"
              step="any"
              value={Number.isFinite(draft.hubLongitude) ? draft.hubLongitude : ""}
              onChange={(e) =>
                setDraft((cur) => ({
                  ...cur,
                  hubLongitude: e.target.value === "" ? Number.NaN : e.target.valueAsNumber,
                }))
              }
              className="bg-background font-mono"
            />
          </div>
        </div>
      </section>

      {/* 2. Max Delivery Radius */}
      <section className="space-y-3 rounded-xl border border-border/60 bg-background/40 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <h3 className="font-semibold text-base">Maximum Delivery Radius</h3>
            <p className="text-xs text-muted-foreground">
              Orders farther than this road distance are blocked with your &ldquo;Delivery unavailable&rdquo; customer message (e.g., 30 km, 35 km, 40 km).
            </p>
          </div>
          <div className="w-full sm:w-44 space-y-1.5 shrink-0">
            <Label htmlFor="max-distance-km" className="text-xs text-muted-foreground">
              Max Radius (km)
            </Label>
            <Input
              id="max-distance-km"
              data-testid="input-max-distance-km"
              type="number"
              min={1}
              max={200}
              step="0.5"
              value={Number.isFinite(draft.maxDistanceKm) ? draft.maxDistanceKm : ""}
              onChange={(e) =>
                setDraft((cur) => ({
                  ...cur,
                  maxDistanceKm: e.target.value === "" ? Number.NaN : e.target.valueAsNumber,
                }))
              }
              className="bg-background font-mono"
            />
          </div>
        </div>
      </section>

      {/* 3. Progressive Fare Slabs */}
      <section className="space-y-4 rounded-xl border border-border/60 bg-background/40 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-base">Progressive Distance Fare Slabs</h3>
            <p className="text-xs text-muted-foreground">
              Each slab applies only to the km within its band, then totals are summed and rounded to whole rupees.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addSlab}
            disabled={draft.slabs.length >= 10}
            className="gap-1.5"
            data-testid="button-add-fare-slab"
          >
            <Plus className="h-4 w-4" /> Add slab
          </Button>
        </div>

        <div className="space-y-3">
          {draft.slabs.map((slab, index) => {
            const isLast = index === draft.slabs.length - 1;
            return (
              <div
                key={index}
                data-testid={`delivery-slab-${index}`}
                className="grid grid-cols-1 gap-3 rounded-lg border border-border/60 bg-card/60 p-3 sm:grid-cols-[1fr_140px_140px_auto] sm:items-end"
              >
                <div>
                  <p className="text-xs font-medium text-muted-foreground">
                    Slab {index + 1}
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {slabRangeLabel(draft, index)}
                  </p>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Up to (km)
                  </Label>
                  {isLast ? (
                    <Input
                      value={`${Number.isFinite(draft.maxDistanceKm) ? draft.maxDistanceKm : "—"} km (Max)`}
                      disabled
                      className="bg-secondary/40 font-mono text-xs"
                    />
                  ) : (
                    <Input
                      type="number"
                      step="0.5"
                      min={0.1}
                      value={slab.upToKm !== null && Number.isFinite(slab.upToKm) ? slab.upToKm : ""}
                      data-testid={`input-slab-upto-${index}`}
                      onChange={(e) =>
                        updateSlab(index, {
                          upToKm: e.target.value === "" ? Number.NaN : e.target.valueAsNumber,
                        })
                      }
                      className="bg-background font-mono"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Fare (₹ / km)
                  </Label>
                  <Input
                    type="number"
                    step="0.5"
                    min={0}
                    max={1000}
                    value={Number.isFinite(slab.ratePerKm) ? slab.ratePerKm : ""}
                    data-testid={`input-slab-rate-${index}`}
                    onChange={(e) =>
                      updateSlab(index, {
                        ratePerKm: e.target.value === "" ? Number.NaN : e.target.valueAsNumber,
                      })
                    }
                    className="bg-background font-mono"
                  />
                </div>

                <div className="flex justify-end">
                  {!isLast && draft.slabs.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => removeSlab(index)}
                      aria-label={`Remove slab ${index + 1}`}
                      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : (
                    <div className="hidden h-9 w-9 sm:block" />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {!validation.ok && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {validation.error}
          </p>
        )}
      </section>

      {/* 4. Live Fee Preview */}
      <section className="space-y-3 rounded-xl border border-primary/20 bg-primary/5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calculator className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Live Fee Preview</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[3, 5, 8, 10, 12, 15, 25, 30].map((sampleKm) => (
              <Button
                key={sampleKm}
                type="button"
                variant={previewKmInput === String(sampleKm) ? "default" : "outline"}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => setPreviewKmInput(String(sampleKm))}
              >
                {sampleKm} km
              </Button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-32">
            <Input
              type="number"
              min={0}
              step="0.1"
              value={previewKmInput}
              onChange={(e) => setPreviewKmInput(e.target.value)}
              aria-label="Test distance in km"
              className="bg-background font-mono h-9"
            />
          </div>
          <span className="text-xs text-muted-foreground">km road distance →</span>
          <span
            data-testid="delivery-fee-preview-output"
            className={`text-sm font-bold ${previewResult.valid ? "text-primary" : "text-destructive"}`}
          >
            {previewResult.label}
          </span>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={restoreDefaults}
          disabled={update.isPending}
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" /> Restore defaults
        </Button>
        <Button
          type="button"
          onClick={() => void save()}
          disabled={update.isPending || !validation.ok}
          className="gap-2 rounded-full"
          data-testid="button-save-delivery-settings"
        >
          {update.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CheckCircle className="h-4 w-4" />
          )}
          {update.isPending ? "Saving…" : "Save delivery settings"}
        </Button>
      </div>
    </div>
  );
}
