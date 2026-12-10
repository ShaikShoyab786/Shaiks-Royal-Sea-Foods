import { useEffect, useMemo, useState } from "react";
import { CheckCircle, Eye, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useGetContent, useUpdateContent } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAuthStore } from "@/store/useAuthStore";
import {
  DEFAULT_CUSTOMER_MESSAGE_CATALOG,
  resolveCustomerMessage,
  type CustomerMessageCatalog,
} from "@/lib/customerMessages";

const CATEGORIES = ["Orders", "Checkout validation", "Delivery", "Coupons", "Live Stock & Scarcity"] as const;

function mergeCatalog(value: unknown): CustomerMessageCatalog {
  const stored = value as Partial<CustomerMessageCatalog> | null;
  const storedMessages = Array.isArray(stored?.messages) ? stored.messages : [];
  const byId = new Map(storedMessages.map((message) => [message.id, message]));
  return {
    version: 1,
    messages: DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.map((defaultMessage) => ({
      ...defaultMessage,
      ...(byId.get(defaultMessage.id) ?? {}),
    })),
  };
}

function samplePreview(id: string) {
  return {
    distance: "7.2",
    fee: "65",
    maxDistance: "30",
    minimum: "500",
    remaining: id.startsWith("stock_") ? "20" : "200",
    booked: "30",
    days: "7",
    code: "ADVANCE10",
    savings: "75",
  };
}

export function CustomerMessageSettings() {
  const { token } = useAuthStore();
  const { data, isLoading, isError, refetch } = useGetContent<unknown>("customer_messages");
  const update = useUpdateContent<CustomerMessageCatalog>("customer_messages");
  const [draft, setDraft] = useState<CustomerMessageCatalog>(DEFAULT_CUSTOMER_MESSAGE_CATALOG);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("Orders");

  useEffect(() => {
    if (data) setDraft(mergeCatalog(data));
  }, [data]);

  const visibleMessages = useMemo(
    () => draft.messages.filter((message) => message.category === category),
    [draft.messages, category],
  );

  const updateMessage = (id: string, patch: Partial<CustomerMessageCatalog["messages"][number]>) => {
    setDraft((current) => ({
      ...current,
      messages: current.messages.map((message) => message.id === id ? { ...message, ...patch } : message),
    }));
  };

  const restoreMessage = (id: string) => {
    const defaultMessage = DEFAULT_CUSTOMER_MESSAGE_CATALOG.messages.find((message) => message.id === id);
    if (defaultMessage) updateMessage(id, defaultMessage);
  };

  const save = async () => {
    try {
      await update.mutateAsync({ value: draft, token: token || "" });
      toast.success("Customer messages saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save customer messages");
    }
  };

  if (isLoading) {
    return <div className="space-y-3"><Skeleton className="h-12 w-full" /><Skeleton className="h-32 w-full" /></div>;
  }

  if (isError) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <span>Messages could not be loaded. No saved message was changed.</span>
        <Button type="button" variant="outline" onClick={() => void refetch()}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid="customer-message-settings">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5" role="tablist" aria-label="Message category">
        {CATEGORIES.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={category === item}
            onClick={() => setCategory(item)}
            className={`rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${
              category === item ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-background/50 hover:border-primary/40"
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="space-y-4">
        {visibleMessages.map((message) => (
          <section key={message.id} className="space-y-3 rounded-xl border border-border/60 bg-background/40 p-4" data-testid={`customer-message-${message.id}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{message.label}</h3>
                <p className="text-xs text-muted-foreground">Shown to customers in {message.category.toLowerCase()}.</p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <span>{message.active ? "Active" : "Using default"}</span>
                <Switch
                  checked={message.active}
                  onCheckedChange={(checked) => updateMessage(message.id, { active: checked })}
                  aria-label={`Activate ${message.label}`}
                />
              </label>
            </div>
            <Textarea
              value={message.content}
              maxLength={500}
              rows={2}
              onChange={(event) => updateMessage(message.id, { content: event.target.value })}
              aria-label={`Message text: ${message.label}`}
              data-testid={`input-customer-message-${message.id}`}
            />
            {message.id === "coupon_minimum" && (
              <p className="text-xs text-muted-foreground">
                Keep <code>{"{{minimum}}"}</code> and <code>{"{{remaining}}"}</code> in the text. They are filled with the coupon’s real minimum and the customer’s remaining amount.
              </p>
            )}
            {(message.id === "delivery_available" ||
              message.id === "delivery_unavailable" ||
              message.id === "coupon_applied" ||
              message.id === "stock_available" ||
              message.id === "stock_low" ||
              message.id === "stock_with_advance" ||
              message.id === "advance_booking_banner") && (
              <p className="text-xs text-muted-foreground">
                Available placeholders:{" "}
                {message.id === "delivery_available" ? (
                  <><code>{"{{distance}}"}</code>, <code>{"{{fee}}"}</code></>
                ) : message.id === "delivery_unavailable" ? (
                  <code>{"{{maxDistance}}"}</code>
                ) : message.id === "coupon_applied" ? (
                  <code>{"{{savings}}"}</code>
                ) : message.id === "stock_available" || message.id === "stock_low" ? (
                  <code>{"{{remaining}}"}</code>
                ) : message.id === "stock_with_advance" ? (
                  <><code>{"{{remaining}}"}</code>, <code>{"{{booked}}"}</code></>
                ) : (
                  <><code>{"{{days}}"}</code>, <code>{"{{code}}"}</code></>
                )}.
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/50 bg-card/50 p-3">
              <p className="min-w-0 flex-1 text-sm">
                <span className="mr-2 inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Eye className="h-3.5 w-3.5" /> Preview</span>
                {resolveCustomerMessage({ version: 1, messages: draft.messages }, message.id, samplePreview(message.id))}
              </p>
              <Button type="button" variant="ghost" size="sm" onClick={() => restoreMessage(message.id)}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Restore default
              </Button>
            </div>
          </section>
        ))}
      </div>

      <div className="flex justify-end border-t border-border/60 pt-4">
        <Button type="button" onClick={() => void save()} disabled={update.isPending} className="gap-2" data-testid="button-save-customer-messages">
          {update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle className="h-4 w-4" />}
          {update.isPending ? "Saving…" : "Save messages"}
        </Button>
      </div>
    </div>
  );
}
