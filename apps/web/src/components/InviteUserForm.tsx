import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { Organization } from '@adnest/shared';
import { FormError, FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { inviteSchema, type InviteValues } from '@/lib/formSchemas';
import { errorMessage } from '@/lib/format';

export type InviteSubmission = { email: string; full_name?: string; organization_id?: string };

/**
 * Invites someone by email. Pass `organizations` to let the inviter choose where
 * the person goes (admins); leave it out to invite into the caller's own organization.
 */
export function InviteUserForm({
  organizations,
  onInvite,
}: {
  organizations?: Organization[];
  onInvite: (values: InviteSubmission) => Promise<unknown>;
}) {
  const needsOrganization = organizations !== undefined;
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { email: '', fullName: '', organizationId: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    if (needsOrganization && !values.organizationId) {
      form.setError('organizationId', { message: 'Choose an organization' });
      return;
    }
    try {
      await onInvite({
        email: values.email,
        ...(values.fullName ? { full_name: values.fullName } : {}),
        ...(needsOrganization ? { organization_id: values.organizationId } : {}),
      });
      toast.success(`Invitation sent to ${values.email}`);
      form.reset();
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Email"
          type="email"
          autoComplete="off"
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <FormField
          label="Name (optional)"
          autoComplete="off"
          error={form.formState.errors.fullName?.message}
          {...form.register('fullName')}
        />
      </div>
      {needsOrganization ? (
        <div className="space-y-2">
          <Label id="invite-organization-label">Organization</Label>
          <Controller
            control={form.control}
            name="organizationId"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger
                  className="w-full sm:w-72"
                  aria-labelledby="invite-organization-label"
                  aria-invalid={form.formState.errors.organizationId ? true : undefined}
                >
                  <SelectValue placeholder="Choose an organization" />
                </SelectTrigger>
                <SelectContent>
                  {organizations.map((organization) => (
                    <SelectItem key={organization.id} value={organization.id}>
                      {organization.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {form.formState.errors.organizationId ? (
            <p className="text-sm text-destructive">
              {form.formState.errors.organizationId.message}
            </p>
          ) : null}
        </div>
      ) : null}
      <FormError message={formError} />
      <Button type="submit" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Sending…' : 'Send invitation'}
      </Button>
    </form>
  );
}
