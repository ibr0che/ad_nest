import type { ReactNode } from 'react';
import { useTheme } from '@/components/theme-provider';
import { toast } from 'sonner';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { PageHeader } from '@/components/PageHeader';
import { TeamCard } from '@/components/TeamCard';
import { THEME_OPTIONS } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right font-medium">{children}</dd>
    </div>
  );
}

export function SettingsPage() {
  const { signOut } = useAuth();
  const { user, organization } = useCurrentUser();
  const { theme = 'system', setTheme } = useTheme();

  return (
    <>
      <PageHeader title="Settings" description="Your profile, team, appearance and sign-in." />
      <div className="grid max-w-2xl gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>Contact your administrator to change these details.</CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="divide-y">
              <Detail label="Name">{user.full_name ?? '—'}</Detail>
              <Detail label="Email">{user.email}</Detail>
              <Detail label="Organization">{organization?.name ?? '—'}</Detail>
            </dl>
          </CardContent>
        </Card>

        {organization ? <TeamCard /> : null}

        <Card>
          <CardHeader>
            <CardTitle>Appearance</CardTitle>
            <CardDescription>Choose light or dark, or follow your device.</CardDescription>
          </CardHeader>
          <CardContent>
            <Select value={theme} onValueChange={setTheme}>
              <SelectTrigger className="w-48" aria-label="Theme">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {THEME_OPTIONS.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Password</CardTitle>
            <CardDescription>Set a new password for signing in.</CardDescription>
          </CardHeader>
          <CardContent>
            <NewPasswordForm
              submitLabel="Update password"
              onDone={() => toast.success('Password updated')}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Session</CardTitle>
            <CardDescription>Sign out of AdNest on this browser.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => void signOut()}>
              Sign out
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
