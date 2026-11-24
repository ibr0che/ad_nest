import { AppearanceCard, PasswordCard, ProfileCard, SessionCard } from '@/components/AccountCards';
import { PageHeader } from '@/components/PageHeader';

export function AdminSettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Your profile, appearance and sign-in." />
      <div className="grid max-w-2xl gap-4">
        <ProfileCard />
        <AppearanceCard />
        <PasswordCard />
        <SessionCard />
      </div>
    </>
  );
}
