import { useState } from 'react';
import { toast } from 'sonner';
import type { CampaignPlan } from '@adnest/shared';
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
import { useDiscardCampaignPlan } from '@/hooks/queries';
import { errorMessage } from '@/lib/format';

/**
 * Discards a campaign plan that is not in Google Ads: a draft, or one waiting for approval
 * (the API rejects its request first). Shown only for those; asks before discarding.
 */
export function DiscardPlanButton({ plan }: { plan: CampaignPlan }) {
  const discard = useDiscardCampaignPlan();
  const [confirming, setConfirming] = useState(false);
  if (plan.status !== 'draft' && plan.status !== 'proposed') return null;
  const waiting = plan.status === 'proposed';
  return (
    <>
      <Button
        variant="reject"
        size="sm"
        disabled={discard.isPending}
        onClick={() => setConfirming(true)}
      >
        Discard
      </Button>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard “{plan.plan.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              {waiting
                ? 'Its request waiting for approval is rejected and the plan is removed. Nothing has been created in Google Ads.'
                : 'The plan is removed. Nothing has been created in Google Ads.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={discard.isPending}>Keep it</AlertDialogCancel>
            <AlertDialogAction
              disabled={discard.isPending}
              onClick={(event) => {
                event.preventDefault();
                discard.mutate(plan.id, {
                  onSuccess: () => {
                    setConfirming(false);
                    toast.success('Plan discarded');
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                });
              }}
            >
              {discard.isPending ? 'Discarding…' : 'Discard plan'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
