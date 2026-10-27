import {
  getListMyNotificationsQueryKey,
  UserRole,
  useListMyNotifications,
} from "@workspace/api-client-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ExecutivePortalHeader } from "@/components/ExecutivePortalHeader";
import { useRequireAuth } from "@/hooks/useAuthGuard";
import { UserRound } from "lucide-react";

export default function ExecutiveAccountPage() {
  const { user } = useRequireAuth([UserRole.executive]);
  const { data: notificationSummary } = useListMyNotifications({
    query: {
      queryKey: getListMyNotificationsQueryKey(),
      enabled: Boolean(user),
      refetchInterval: 12_000,
    },
  });
  const unreadCount = notificationSummary?.unreadCount ?? 0;

  return (
    <div className="min-h-screen bg-background">
      <ExecutivePortalHeader active="account" unreadCount={unreadCount} name={user?.name} />
      <main className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6 lg:p-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Field Portal</p>
          <h1 className="mt-1 font-serif text-3xl font-bold">My Account</h1>
          <p className="mt-2 text-sm text-muted-foreground">Your executive account details.</p>
        </div>
        <Card className="border-border/60">
          <CardHeader className="border-b border-border/50">
            <CardTitle className="flex items-center gap-2 font-serif text-lg">
              <UserRound className="h-5 w-5 text-primary" />
              Account details
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-5 p-5 sm:grid-cols-2">
            <AccountDetail label="Name" value={user?.name} />
            <AccountDetail label="Role" value="Delivery executive" />
            <AccountDetail label="Email" value={user?.email} />
            <AccountDetail label="Mobile number" value={user?.phone} />
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

function AccountDetail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 break-words font-medium">{value || "Not provided"}</p>
    </div>
  );
}
