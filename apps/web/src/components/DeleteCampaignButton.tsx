import { useState } from 'react';
import { toast } from 'sonner';
import { SAMPLE_CAMPAIGN_SOURCE, type Campaign } from '@adnest/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useCreateApproval } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';

/**
 * Asks to delete a campaign. Like every change it only joins "Ready to approve": nothing is
 * deleted until an owner approves it there. Any member may ask. Not shown for a campaign that
 * is already removed.
 */
export function DeleteCampaignButton({ campaign }: { campaign: Campaign }) {
  const createApproval = useCreateApproval();
  const [confirming, setConfirming] = useState(false);
  if (campaign.status === 'removed') return null;
  const sample = campaign.source === SAMPLE_CAMPAIGN_SOURCE;
  return (
    <>
      <Button
        variant="reject"
        size="sm"
        aria-label={`Delete ${campaign.name}`}
        disabled={createApproval.isPending}
        onClick={() => setConfirming(true)}
      >
        Delete
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{campaign.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {sample
                ? 'This sends the deletion for approval. Once an owner approves it, this sample campaign is removed from AdNest.'
                : 'This sends the deletion for approval. Once an owner approves it, the campaign is removed from Google Ads for good: its ads stop and Google Ads never switches a removed campaign back on. To stop it for now, pause it instead.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={createApproval.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={createApproval.isPending}
              onClick={(event) => {
                event.preventDefault();
                createApproval.mutate(
                  { kind: 'campaign.remove', campaign_id: campaign.id },
                  {
                    onSuccess: () => {
                      setConfirming(false);
                      toast.success(
                        'Sent for approval: it is under “Awaiting approval” on this page',
                      );
                    },
                    onError: (error) => toast.error(errorMessage(error)),
                  },
                );
              }}
            >
              {createApproval.isPending ? 'Sending…' : 'Send deletion for approval'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
