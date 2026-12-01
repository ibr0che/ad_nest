import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { FormError, FormField, FormSuccess } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { newPasswordSchema, type NewPasswordValues } from '@/lib/formSchemas';
import { supabase } from '@/lib/supabase';

/**
 * Sets a new password for the signed-in user. Used by password reset and by Settings.
 *
 * When the Supabase project asks for reauthentication before a password change ("Secure
 * password change"), Supabase refuses the first try with `reauthentication_needed`; the form
 * then has Supabase email a code (the Reauthentication email) and sends it as the `nonce`
 * with the next try.
 */
export function NewPasswordForm({
  submitLabel,
  onDone,
}: {
  submitLabel: string;
  onDone: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [codeSent, setCodeSent] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const form = useForm<NewPasswordValues>({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: '', confirm: '' },
  });

  async function sendCode() {
    setSending(true);
    setFormError(null);
    setCodeError(undefined);
    const { error } = await supabase.auth.reauthenticate();
    setSending(false);
    if (error) {
      setFormError(error.message);
      return;
    }
    setNeedsCode(true);
    setCodeSent(
      'We emailed you a code to confirm it is you. Enter it below to save your password.',
    );
  }

  const onSubmit = form.handleSubmit(async ({ password }) => {
    setFormError(null);
    setCodeError(undefined);
    const nonce = code.trim();
    if (needsCode && !nonce) {
      setCodeError('Enter the code from your email');
      return;
    }
    const { error } = await supabase.auth.updateUser(
      needsCode ? { password, nonce } : { password },
    );
    if (error) {
      if (error.code === 'reauthentication_needed') {
        await sendCode();
        return;
      }
      if (error.code === 'reauthentication_not_valid') {
        setCodeError('That code is wrong or has expired. Send a new one and try again.');
        return;
      }
      setFormError(error.message);
      return;
    }
    form.reset();
    setNeedsCode(false);
    setCodeSent(null);
    setCode('');
    onDone();
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormField
        label="New password"
        type="password"
        autoComplete="new-password"
        error={form.formState.errors.password?.message}
        {...form.register('password')}
      />
      <FormField
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        error={form.formState.errors.confirm?.message}
        {...form.register('confirm')}
      />
      {needsCode ? (
        <>
          <FormSuccess message={codeSent} />
          <div className="max-w-48">
            <FormField
              label="Code from your email"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              error={codeError}
              onChange={(event) => setCode(event.target.value)}
            />
          </div>
        </>
      ) : null}
      <FormError message={formError} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={form.formState.isSubmitting || sending}>
          {form.formState.isSubmitting ? 'Saving…' : submitLabel}
        </Button>
        {needsCode ? (
          <Button
            type="button"
            variant="outline"
            disabled={sending}
            onClick={() => void sendCode()}
          >
            {sending ? 'Sending…' : 'Send a new code'}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
