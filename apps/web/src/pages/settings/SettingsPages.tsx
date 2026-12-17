import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useCurrentUser } from '@/auth/AuthContext';
import {
  AppearanceCard,
  NameForm,
  PasswordCard,
  SignOutRow,
  YourProfileCard,
} from '@/components/AccountCards';
import { ApprovalEmailsCard } from '@/components/ApprovalEmailsCard';
import { AutopilotCard } from '@/components/AutopilotCard';
import { BusinessProfileCard } from '@/components/BusinessProfileCard';
import { Detail } from '@/components/Detail';
import { PageHeader } from '@/components/PageHeader';
import { TeamCard } from '@/components/TeamCard';
import { SearchIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRenameOrganization } from '@/hooks/queries';
import { ConnectionsPage } from '@/pages/customer/ConnectionsPage';
import { cueFor, searchSettings } from './sections';
import { DirectoryRow, groupSections, RequireOrganization, useSections } from './SettingsLayout';

/**
 * /settings: a search, then every section this person may open, grouped, each with what it
 * is for. The search (kept in the address, so Back returns to it) also finds single controls
 * and goes straight to them.
 */
export function SettingsHome() {
  const { user } = useCurrentUser();
  const sections = useSections();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const isOwner = user.org_role === 'owner' && user.role === 'customer';
  const results = searchSettings(query, sections, isOwner);
  const setQuery = (q: string) => setParams(q ? { q } : {}, { replace: true });

  return (
    <>
      <PageHeader title="Settings" />
      <div className="mb-8 space-y-2">
        <Label htmlFor="settings-search">Find a setting</Label>
        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="settings-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Try “Google Ads”, “invite” or “password”"
            className="px-9 [&::-webkit-search-cancel-button]:hidden"
            autoComplete="off"
          />
          {query ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Clear search"
              className="absolute top-1/2 right-1 -translate-y-1/2"
              onClick={() => setQuery('')}
            >
              <XIcon aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>

      {query.trim() ? (
        <section aria-label="Search results">
          {results.length === 0 ? (
            <div className="rounded-lg border px-4 py-6 text-sm">
              <p className="font-medium">No setting matches “{query.trim()}”.</p>
              <p className="mt-1 text-muted-foreground">
                Try another word, such as “budget” or “password”, or{' '}
                <button
                  type="button"
                  className="font-medium text-brand underline-offset-4 hover:underline"
                  onClick={() => setQuery('')}
                >
                  see all settings
                </button>
                .
              </p>
            </div>
          ) : (
            <ul className="divide-y rounded-lg border bg-card">
              {results.map((result) => (
                <DirectoryRow key={result.to} {...result} />
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="space-y-8">
          {groupSections(sections).map(({ group, sections: inGroup }) => (
            <section key={group} aria-labelledby={`settings-group-${inGroup[0]!.path}`}>
              <h2
                id={`settings-group-${inGroup[0]!.path}`}
                className="mb-2 text-sm font-semibold text-muted-foreground"
              >
                {group}
              </h2>
              <ul className="divide-y rounded-lg border bg-card">
                {inGroup.map((section) => (
                  <DirectoryRow
                    key={section.path}
                    to={`/settings/${section.path}`}
                    label={section.label}
                    cue={cueFor(section, isOwner)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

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

/**
 * A section's page. Its cards lose their boxes here: Settings is the calm part of the app, so
 * each card is a group of rows under its title, set apart by a hairline rule and open space.
 */
function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="grid max-w-2xl gap-0 divide-y *:data-[slot=card]:rounded-none *:data-[slot=card]:border-0 *:data-[slot=card]:bg-transparent *:data-[slot=card]:py-8 *:data-[slot=card]:first:pt-0 [&>[data-slot=card]>[data-slot=card-content]]:px-0 [&>[data-slot=card]>[data-slot=card-header]]:px-0">
        {children}
      </div>
    </>
  );
}

export function ProfileSettingsPage() {
  return (
    <SettingsPage title="Profile">
      <YourProfileCard />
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
      <SignOutRow />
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

/** Google Ads and Shopify. The page brings its own title. */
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

export function AutopilotSettingsPage() {
  return (
    <RequireOrganization>
      <SettingsPage title="AdNest Control">
        <AutopilotCard />
        <ApprovalEmailsCard />
      </SettingsPage>
    </RequireOrganization>
  );
}
