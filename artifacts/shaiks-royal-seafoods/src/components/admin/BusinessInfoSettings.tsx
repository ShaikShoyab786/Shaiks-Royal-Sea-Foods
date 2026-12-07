import { useEffect, useState } from "react";
import { useGetContent, useUpdateContent } from "@workspace/api-client-react";
import { toast } from "sonner";
import { CheckCircle, Loader2, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthStore } from "@/store/useAuthStore";
import {
  DEFAULT_BUSINESS_INFO,
  normalizeBusinessInfo,
  type BusinessInfo,
} from "@/lib/businessInfo";

export function BusinessInfoSettings() {
  const { token } = useAuthStore();
  const { data, isLoading, isError, refetch } =
    useGetContent<unknown>("business_info");
  const update = useUpdateContent<BusinessInfo>("business_info");
  const [draft, setDraft] = useState<BusinessInfo>(DEFAULT_BUSINESS_INFO);

  useEffect(() => {
    if (data) setDraft(normalizeBusinessInfo(data));
  }, [data]);

  const updatePhone = (index: number, value: string) => {
    setDraft((cur) => ({
      ...cur,
      supportPhones: cur.supportPhones.map((phone, i) =>
        i === index ? value : phone,
      ),
    }));
  };

  const addPhone = () => {
    setDraft((cur) => {
      if (cur.supportPhones.length >= 5) return cur;
      return { ...cur, supportPhones: [...cur.supportPhones, ""] };
    });
  };

  const removePhone = (index: number) => {
    setDraft((cur) => {
      if (cur.supportPhones.length <= 1) return cur;
      return {
        ...cur,
        supportPhones: cur.supportPhones.filter((_, i) => i !== index),
      };
    });
  };

  const save = async () => {
    const cleanedPhones = draft.supportPhones
      .map((phone) => phone.trim())
      .filter(Boolean);
    if (cleanedPhones.length === 0) {
      toast.error("Keep at least one support phone number.");
      return;
    }
    const payload: BusinessInfo = {
      ...draft,
      businessName: draft.businessName.trim(),
      operationalAddress: draft.operationalAddress.trim(),
      supportEmail: draft.supportEmail.trim(),
      supportPhones: cleanedPhones,
      supportHours: draft.supportHours.trim(),
      refundTimelineText: draft.refundTimelineText.trim(),
      damageReportWindowHours: Number(draft.damageReportWindowHours) || 2,
    };
    try {
      await update.mutateAsync({ value: payload, token: token || "" });
      setDraft(payload);
      toast.success("Business contact & policy details saved");
    } catch (error: any) {
      toast.error(
        error?.data?.error ||
          error?.message ||
          "Could not save business contact details",
      );
    }
  };

  if (isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }

  if (isError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <span>Business details could not be loaded.</span>
        <Button type="button" variant="outline" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="business-info-settings">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="biz-name" className="text-xs text-muted-foreground">
            Registered / Legal Business Name
          </Label>
          <Input
            id="biz-name"
            value={draft.businessName}
            maxLength={120}
            onChange={(e) =>
              setDraft((cur) => ({ ...cur, businessName: e.target.value }))
            }
            className="bg-background"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="biz-email" className="text-xs text-muted-foreground">
            Public Support Email
          </Label>
          <Input
            id="biz-email"
            type="email"
            value={draft.supportEmail}
            maxLength={254}
            onChange={(e) =>
              setDraft((cur) => ({ ...cur, supportEmail: e.target.value }))
            }
            className="bg-background"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="biz-address" className="text-xs text-muted-foreground">
          Operational Address (displayed on Contact, Terms &amp; Privacy pages)
        </Label>
        <Textarea
          id="biz-address"
          rows={2}
          maxLength={500}
          value={draft.operationalAddress}
          onChange={(e) =>
            setDraft((cur) => ({ ...cur, operationalAddress: e.target.value }))
          }
          className="bg-background resize-none"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-muted-foreground">
            Support Phone / WhatsApp Numbers (remove or add numbers anytime)
          </Label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addPhone}
            disabled={draft.supportPhones.length >= 5}
            className="h-8 gap-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" /> Add phone
          </Button>
        </div>
        <div className="space-y-2">
          {draft.supportPhones.map((phone, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                value={phone}
                maxLength={16}
                placeholder="9908352959"
                onChange={(e) => updatePhone(index, e.target.value)}
                className="bg-background font-mono max-w-xs"
              />
              {draft.supportPhones.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removePhone(index)}
                  aria-label={`Remove phone ${index + 1}`}
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="biz-hours" className="text-xs text-muted-foreground">
            Support Hours
          </Label>
          <Input
            id="biz-hours"
            value={draft.supportHours}
            maxLength={120}
            onChange={(e) =>
              setDraft((cur) => ({ ...cur, supportHours: e.target.value }))
            }
            className="bg-background"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="biz-refund" className="text-xs text-muted-foreground">
            Refund Credit Timeline
          </Label>
          <Input
            id="biz-refund"
            value={draft.refundTimelineText}
            maxLength={120}
            onChange={(e) =>
              setDraft((cur) => ({
                ...cur,
                refundTimelineText: e.target.value,
              }))
            }
            className="bg-background"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="biz-damage-hrs" className="text-xs text-muted-foreground">
            Damage Report Window (hours)
          </Label>
          <Input
            id="biz-damage-hrs"
            type="number"
            min={1}
            max={48}
            value={draft.damageReportWindowHours}
            onChange={(e) =>
              setDraft((cur) => ({
                ...cur,
                damageReportWindowHours: Math.max(
                  1,
                  Math.min(48, Number(e.target.value) || 2),
                ),
              }))
            }
            className="bg-background font-mono"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setDraft(DEFAULT_BUSINESS_INFO);
            toast.info("Defaults restored. Click Save to apply.");
          }}
          disabled={update.isPending}
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" /> Restore defaults
        </Button>
        <Button
          type="button"
          onClick={() => void save()}
          disabled={update.isPending}
          className="gap-2 rounded-full"
          data-testid="button-save-business-info"
        >
          {update.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CheckCircle className="h-4 w-4" />
          )}
          {update.isPending ? "Saving…" : "Save contact & policy info"}
        </Button>
      </div>
    </div>
  );
}
