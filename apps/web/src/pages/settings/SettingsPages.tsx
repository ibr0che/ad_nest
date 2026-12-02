import type { ReactNode } from 'react';
import { useCurrentUser } from '@/auth/AuthContext';
import {
  AppearanceCard,
  EmailCard,
  NameForm,
  PasswordCard,
  ProfileCard,
  ProfilePictureCard,
  SessionCard,
} from '@/components/AccountCards';
import { ApprovalEmailsCard } from '@/components/ApprovalEmailsCard';
import { AutopilotCard } from '@/components/AutopilotCard';
import { BusinessProfileCard } from '@/components/BusinessProfileCard';
import { Detail } from '@/components/Detail';
import { PageHeader } from '@/components/PageHeader';
import { PlanUsageCard } from '@/components/PlanUsageCard';
import { TeamCard } from '@/components/TeamCard';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useRenameOrganization } from '@/hooks/queries';
import { ConnectionsPage } from '@/pages/customer/ConnectionsPage';
import { RequireOrganization } from './SettingsLayout';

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

function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="grid gap-4">{children}</div>
    </>
  );
}

export function ProfileSettingsPage() {
  return (
    <SettingsPage title="Profile">
      <ProfilePictureCard />
      <ProfileCard />
      <EmailCard />
    </SettingsPage>
  );
}

export function AppearanceSettingsPage() {
  return (
    <SettingsPage title="Appearance">
      <AppearanceCard />
    </SettingsPage>
  );
}

export function SecuritySettingsPage() {
  return (
    <SettingsPage title="Security">
      <PasswordCard />
      <SessionCard />
    </SettingsPage>
  );
}

export function OrganizationSettingsPage() {
  return (
    <RequireOrganization>
      <SettingsPage title="Organization & team">
        <OrganizationCard />
        <TeamCard />
      </SettingsPage>
    </RequireOrganization>
  );
}

/** Google Ads, Shopify and uploaded ad reports. The page brings its own title. */
export function ConnectionsSettingsPage() {
  return (
    <RequireOrganization>
      <ConnectionsPage />
    </RequireOrganization>
  );
}

export function BusinessSettingsPage() {
  return (
    <RequireOrganization>
      <SettingsPage title="Business">
        <BusinessProfileCard />
      </SettingsPage>
    </RequireOrganization>
  );
}

export function PlanSettingsPage() {
  return (
    <RequireOrganization>
      <SettingsPage title="Plan & billing">
        <PlanUsageCard />
      </SettingsPage>
    </RequireOrganization>
  );
}

export function AutopilotSettingsPage() {
  return (
    <RequireOrganization>
      <SettingsPage title="Autopilot">
        <AutopilotCard />
        <ApprovalEmailsCard />
      </SettingsPage>
    </RequireOrganization>
  );
}
