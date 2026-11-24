import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Detail } from '@/components/Detail';
import { FormError, FormField } from '@/components/FormField';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { useTheme } from '@/components/theme-provider';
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
import { useUpdateProfile } from '@/hooks/queries';
import { organizationNameSchema, type OrganizationNameValues } from '@/lib/formSchemas';
import { errorMessage } from '@/lib/format';

/** A single name field with a save button. Used for a person's name and an organization's. */
export function NameForm({
  label,
  initial,
  submitLabel,
  savedMessage,
  onSave,
}: {
  label: string;
  initial: string;
  submitLabel: string;
  savedMessage: string;
  onSave: (name: string) => Promise<unknown>;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<OrganizationNameValues>({
    resolver: zodResolver(organizationNameSchema),
    defaultValues: { name: initial },
  });

  const onSubmit = form.handleSubmit(async ({ name }) => {
    setFormError(null);
    try {
      await onSave(name);
      form.reset({ name });
      toast.success(savedMessage);
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className="max-w-sm">
        <FormField
          label={label}
          autoComplete="off"
          error={form.formState.errors.name?.message}
          {...form.register('name')}
        />
      </div>
      <FormError message={formError} />
      <Button type="submit" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Saving…' : submitLabel}
      </Button>
    </form>
  );
}

/** The signed-in person's own name (editable) and email (not). */
export function ProfileCard() {
  const { user } = useCurrentUser();
  const updateProfile = useUpdateProfile();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>Your name as other people see it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <NameForm
          label="Your name"
          initial={user.full_name ?? ''}
          submitLabel="Save name"
          savedMessage="Name saved"
          onSave={(full_name) => updateProfile.mutateAsync({ full_name })}
        />
        <dl className="divide-y border-t">
          <Detail label="Email">{user.email}</Detail>
        </dl>
      </CardContent>
    </Card>
  );
}

export function AppearanceCard() {
  const { theme = 'system', setTheme } = useTheme();
  return (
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
  );
}

export function PasswordCard() {
  return (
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
  );
}

export function SessionCard() {
  const { signOut } = useAuth();
  return (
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
  );
}
