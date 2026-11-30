import { useRef, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { useAuth, useCurrentUser } from '@/auth/AuthContext';
import { Avatar } from '@/components/Avatar';
import { Detail } from '@/components/Detail';
import { FormError, FormField } from '@/components/FormField';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { useTheme } from '@/components/theme-provider';
import { ColorThemePicker, THEME_OPTIONS } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useRemoveAvatar, useSetAvatar, useUpdateProfile } from '@/hooks/queries';
import { AvatarPictureError, shrinkPicture } from '@/lib/avatar';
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
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <p className="text-sm font-medium">Mode</p>
          <Select value={theme} onValueChange={setTheme}>
            <SelectTrigger className="w-48" aria-label="Mode">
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
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">Theme</p>
          <ColorThemePicker />
        </div>
      </CardContent>
    </Card>
  );
}

export function PasswordCard() {
  return (
    <Card>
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

export function SessionCard() {
  const { signOut } = useAuth();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Session</CardTitle>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={() => void signOut()}>
          Sign out
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * The signed-in person's picture: upload, change or remove. The picture is cropped to the
 * middle square and shrunk in the browser (lib/avatar.ts) before it is sent.
 */
export function ProfilePictureCard() {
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
    <Card>
      <CardHeader>
        <CardTitle>Profile picture</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-5">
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
      </CardContent>
    </Card>
  );
}
