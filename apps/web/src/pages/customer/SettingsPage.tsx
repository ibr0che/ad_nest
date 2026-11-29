import { useCurrentUser } from '@/auth/AuthContext';
import {
  AppearanceCard,
  NameForm,
  PasswordCard,
  ProfileCard,
  SessionCard,
} from '@/components/AccountCards';
import { AutopilotCard } from '@/components/AutopilotCard';
import { BusinessProfileCard } from '@/components/BusinessProfileCard';
import { Detail } from '@/components/Detail';
import { PageHeader } from '@/components/PageHeader';
import { PlanUsageCard } from '@/components/PlanUsageCard';
import { TeamCard } from '@/components/TeamCard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useRenameOrganization } from '@/hooks/queries';

/** The organization's name: owners can change it, members only see it. */
export function OrganizationCard() {
  const { user, organization } = useCurrentUser();
  const rename = useRenameOrganization();
  if (!organization) return null;
  const isOwner = user.org_role === 'owner';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Organization</CardTitle>
      </CardHeader>
      <CardContent>
        {isOwner ? (
          <NameForm
            // A new key resets the form if the name changes elsewhere.
            key={organization.name}
            label="Organization name"
            initial={organization.name}
            submitLabel="Save organization name"
            savedMessage="Organization renamed"
            onSave={(name) => rename.mutateAsync({ name })}
          />
        ) : (
          <>
            <dl className="divide-y">
              <Detail label="Name">{organization.name}</Detail>
            </dl>
            <p className="mt-3 text-sm text-muted-foreground">
              Only an owner of your organization can change its name.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const { organization } = useCurrentUser();

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid max-w-2xl gap-4">
        <ProfileCard />
        <OrganizationCard />
        {organization ? <BusinessProfileCard /> : null}
        {organization ? <TeamCard /> : null}
        {organization ? <PlanUsageCard /> : null}
        {organization ? <AutopilotCard /> : null}
        <AppearanceCard />
        <PasswordCard />
        <SessionCard />
      </div>
    </>
  );
}
