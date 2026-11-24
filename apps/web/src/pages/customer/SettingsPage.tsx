import { useCurrentUser } from '@/auth/AuthContext';
import {
  AppearanceCard,
  NameForm,
  PasswordCard,
  ProfileCard,
  SessionCard,
} from '@/components/AccountCards';
import { Detail } from '@/components/Detail';
import { PageHeader } from '@/components/PageHeader';
import { TeamCard } from '@/components/TeamCard';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
        <CardDescription>
          {isOwner
            ? 'The name of your workspace.'
            : 'Only an owner of your organization can change its name.'}
        </CardDescription>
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
          <dl className="divide-y">
            <Detail label="Name">{organization.name}</Detail>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const { organization } = useCurrentUser();

  return (
    <>
      <PageHeader
        title="Settings"
        description="Your profile, organization, team, appearance and sign-in."
      />
      <div className="grid max-w-2xl gap-4">
        <ProfileCard />
        <OrganizationCard />
        {organization ? <TeamCard /> : null}
        <AppearanceCard />
        <PasswordCard />
        <SessionCard />
      </div>
    </>
  );
}
