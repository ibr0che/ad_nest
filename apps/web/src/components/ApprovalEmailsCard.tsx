import { toast } from 'sonner';
import { useCurrentUser } from '@/auth/AuthContext';
import { DataState } from '@/components/states';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApprovalEmails, useUpdateApprovalEmails } from '@/hooks/queries';
import { errorMessage, formatDateTime } from '@/lib/format';

/**
 * The daily email to the organization's owners when changes are waiting for their approval.
 * Every plan has it; owners switch it on or off. Whether it can be sent at all is the API's
 * to say (`configured`).
 */
export function ApprovalEmailsCard() {
  const me = useCurrentUser();
  const status = useApprovalEmails();
  const save = useUpdateApprovalEmails();
  const canEdit = me.user.org_role === 'owner';
  return (
    <Card className="p-5">
      <CardHeader className="px-0 pt-0">
        <CardTitle>Approval emails</CardTitle>
      </CardHeader>
      <CardContent className="px-0">
        <DataState query={status}>
          {(data) => (
            <div className="space-y-3 text-sm">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={data.enabled}
                  disabled={!canEdit || save.isPending}
                  onChange={(event) =>
                    save.mutate(
                      { enabled: event.target.checked },
                      {
                        onSuccess: (saved) =>
                          toast.success(
                            saved.enabled ? 'Approval emails are on' : 'Approval emails are off',
                          ),
                        onError: (error) => toast.error(errorMessage(error)),
                      },
                    )
                  }
                />
                <span>
                  Email the owners when changes are waiting for approval
                  <span className="block text-muted-foreground">
                    At most one email a day, only when something new is waiting. It lists the
                    changes and links to the Campaigns page; nothing is approved by email.
                  </span>
                </span>
              </label>
              {data.configured ? (
                <p className="text-muted-foreground">
                  {data.last_sent_at
                    ? `Last sent ${formatDateTime(data.last_sent_at)}.`
                    : 'None sent yet.'}
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Emails are not set up on this server yet, so none are sent for now.
                </p>
              )}
              {canEdit ? null : (
                <p className="text-muted-foreground">Only owners can change this.</p>
              )}
            </div>
          )}
        </DataState>
      </CardContent>
    </Card>
  );
}
