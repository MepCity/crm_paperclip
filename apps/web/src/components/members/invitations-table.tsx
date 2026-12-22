"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { type ActionState, initialActionState, type ReportError } from "@/lib/action";
import { type MemberRole, translatedRoleLabel } from "./roles";

export type InvitationRow = {
  id: string;
  email: string;
  role: MemberRole;
  expiresAt: string;
};

export type RevokeInvitationAction = (
  invitationId: string,
  previous: ActionState,
  formData: FormData,
) => Promise<ActionState>;

export function InvitationsTable({
  invitations,
  onRevoke,
}: {
  invitations: readonly InvitationRow[];
  onRevoke: RevokeInvitationAction;
}) {
  const t = useUiTranslations();
  const [error, setError] = useState<string | null>(null);

  return (
    <Card className="mt-8">
      <CardHeader>
        <CardTitle>{t("access.members.pendingInvitations")}</CardTitle>
      </CardHeader>
      <CardContent>
        {error ? (
          <div className="mb-4">
            <Alert variant="danger">{error}</Alert>
          </div>
        ) : null}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("access.common.email")}</TableHead>
              <TableHead>{t("access.common.role")}</TableHead>
              <TableHead>{t("access.members.expires")}</TableHead>
              <TableHead>{t("access.common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={4} emptyMessage={t("access.members.noInvitations")}>
            {invitations.map((invitation) => (
              <InvitationRowView
                key={invitation.id}
                invitation={invitation}
                onRevoke={onRevoke}
                report={setError}
              />
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function InvitationRowView({
  invitation,
  onRevoke,
  report,
}: {
  invitation: InvitationRow;
  onRevoke: RevokeInvitationAction;
  report: ReportError;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const [pending, setPending] = useState(false);

  return (
    <TableRow>
      <TableCell>{invitation.email}</TableCell>
      <TableCell>
        <Badge>{translatedRoleLabel(invitation.role, t)}</Badge>
      </TableCell>
      <TableCell>{invitation.expiresAt}</TableCell>
      <TableCell>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("access.members.revokeEmail", { email: invitation.email })}
          isPending={pending}
          onPress={() => {
            setPending(true);
            report(null);
            void onRevoke(invitation.id, initialActionState, new FormData()).then(
              (result) => {
                setPending(false);
                if (result.status === "error") {
                  report(result.message);
                  return;
                }
                router.refresh();
              },
              () => {
                setPending(false);
                report(t("access.members.revokeError"));
              },
            );
          }}
        >
          {t("access.members.revoke")}
        </Button>
      </TableCell>
    </TableRow>
  );
}
