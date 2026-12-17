import { useEffect, useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Avatar } from '@/components/Avatar';
import { Detail } from '@/components/Detail';
import { FormError, FormField, FormSuccess } from '@/components/FormField';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { useSavedNote } from '@/components/SavedNote';
import { useTheme } from '@/components/theme-provider';
import { THEME_OPTIONS } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { useRemoveAvatar, useSetAvatar, useUpdateProfile } from '@/hooks/queries';
import { AvatarPictureError, shrinkPicture } from '@/lib/avatar';
import {
  emailOnlySchema,
  organizationNameSchema,
  type EmailOnlyValues,
  type OrganizationNameValues,
} from '@/lib/formSchemas';
import { supabase } from '@/lib/supabase';
import { errorMessage } from '@/lib/format';
import { cn } from '@/lib/utils';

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
  const saved = useSavedNote();
  const form = useForm<OrganizationNameValues>({
    resolver: zodResolver(organizationNameSchema),
    defaultValues: { name: initial },
  });

  const onSubmit = form.handleSubmit(async ({ name }) => {
    setFormError(null);
    try {
      await onSave(name);
      form.reset({ name });
      saved.flash(savedMessage);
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
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" className="press" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting ? 'Saving…' : submitLabel}
        </Button>
        {saved.note}
      </div>
    </form>
  );
}

/** The signed-in person's own name. */
export function ProfileName() {
  const { user } = useCurrentUser();
  const updateProfile = useUpdateProfile();

  return (
    <NameForm
      label="Your name"
      initial={user.full_name ?? ''}
      submitLabel="Save name"
      savedMessage="Name saved"
      onSave={(full_name) => updateProfile.mutateAsync({ full_name })}
    />
  );
}

/** Picture, name and email in one card: the whole Profile page. */
export function YourProfileCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your profile</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <ProfilePicture />
        <Separator />
        <ProfileName />
        <Separator />
        <EmailSection />
      </CardContent>
    </Card>
  );
}

/**
 * The signed-in person's email address and a form to change it. Supabase sends the Change
 * email address email (to both addresses when "Secure email change" is on); the address
 * changes only once the link is opened, and a database trigger then copies it to the profile.
 * While a change waits, Supabase's user carries `new_email`.
 */
export function EmailSection() {
  const { user } = useCurrentUser();
  const [changing, setChanging] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<EmailOnlyValues>({
    resolver: zodResolver(emailOnlySchema),
    defaultValues: { email: '' },
  });

  useEffect(() => {
    let current = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (current) setPending(data.user?.new_email ?? null);
    });
    return () => {
      current = false;
    };
  }, []);

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setFormError(null);
    if (email.trim().toLowerCase() === user.email.toLowerCase()) {
      form.setError('email', { message: 'That is already your email address' });
      return;
    }
    const { data, error } = await supabase.auth.updateUser(
      { email },
      { emailRedirectTo: `${window.location.origin}/auth/callback` },
    );
    if (error) {
      setFormError(error.message);
      return;
    }
    setPending(data.user?.new_email ?? email);
    form.reset();
    setChanging(false);
    toast.success('Check your email to confirm the change');
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <dl className="min-w-0 flex-1">
          <Detail label="Email">{user.email}</Detail>
        </dl>
        {changing ? null : (
          <Button type="button" variant="outline" size="sm" onClick={() => setChanging(true)}>
            Change
          </Button>
        )}
      </div>
      <FormSuccess
        message={
          pending
            ? `Waiting for you to confirm ${pending}. Open the link in the email we sent; until then you keep signing in with ${user.email}.`
            : null
        }
      />
      {changing ? (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <div className="max-w-sm">
            <FormField
              label="New email address"
              type="email"
              autoComplete="email"
              error={form.formState.errors.email?.message}
              {...form.register('email')}
            />
          </div>
          <FormError message={formError} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? 'Sending…' : 'Change email'}
            </Button>
            <Button type="button" variant="outline" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

export function AppearanceCard() {
  const { theme = 'system', setTheme } = useTheme();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Appearance</CardTitle>
      </CardHeader>
      <CardContent>
        <div role="radiogroup" aria-label="Mode" className="grid max-w-md grid-cols-3 gap-3">
          {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={theme === value}
              onClick={() => setTheme(value)}
              className={cn(
                'flex flex-col items-center gap-2 rounded-lg border px-3 py-4 text-sm font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                theme === value
                  ? 'border-brand bg-accent text-brand'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon className="size-6" aria-hidden />
              {label}
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export function PasswordCard() {
  return (
    <Card id="password">
      <CardHeader>
        <CardTitle>Password</CardTitle>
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

/** Sign out, as a plain row under the password card. */
export function SignOutRow() {
  const { signOut } = useAuth();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-6 py-4 text-sm">
      <span className="font-medium">Sign out of AdNest on this device</span>
      <Button variant="outline" onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}

/**
 * The signed-in person's picture: upload, change or remove. The picture is cropped to the
 * middle square and shrunk in the browser (lib/avatar.ts) before it is sent.
 */
export function ProfilePicture() {
  const { user } = useCurrentUser();
  const setAvatar = useSetAvatar();
  const removeAvatar = useRemoveAvatar();
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = setAvatar.isPending || removeAvatar.isPending;
  const name = user.full_name ?? user.email;

  async function upload(file: File) {
    setError(null);
    try {
      await setAvatar.mutateAsync(await shrinkPicture(file));
      toast.success('Picture saved');
    } catch (failure) {
      setError(failure instanceof AvatarPictureError ? failure.message : errorMessage(failure));
    }
  }

  async function remove() {
    setError(null);
    try {
      await removeAvatar.mutateAsync();
      toast.success('Picture removed');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-5">
      <Avatar name={name} path={user.avatar_path} className="size-20 text-2xl" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => picker.current?.click()}>
            {setAvatar.isPending
              ? 'Uploading…'
              : user.avatar_path
                ? 'Change picture'
                : 'Upload picture'}
          </Button>
          {user.avatar_path ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void remove()}>
              {removeAvatar.isPending ? 'Removing…' : 'Remove'}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">
          PNG, JPEG or WebP. The middle of the picture is used, cropped to a square.
        </p>
        <FormError message={error} />
      </div>
      <input
        ref={picker}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label="Profile picture file"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Cleared so picking the same file again still counts as a change.
          event.target.value = '';
          if (file) void upload(file);
        }}
      />
    </div>
  );
}
