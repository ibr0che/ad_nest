import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { FormError, FormField, FormSuccess } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  emailOnlySchema,
  passwordLoginSchema,
  type EmailOnlyValues,
  type PasswordLoginValues,
} from '@/lib/formSchemas';
import { supabase } from '@/lib/supabase';

function PasswordForm() {
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<PasswordLoginValues>({
    resolver: zodResolver(passwordLoginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    const { error } = await supabase.auth.signInWithPassword(values);
    // On success the auth listener updates the session and the route guard redirects.
    if (error) {
      setFormError(
        error.status === 400
          ? 'That email and password do not match an active account.'
          : error.message,
      );
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={form.formState.errors.email?.message}
        {...form.register('email')}
      />
      <FormField
        label="Password"
        type="password"
        autoComplete="current-password"
        error={form.formState.errors.password?.message}
        {...form.register('password')}
      />
      <FormError message={formError} />
      <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-center text-sm">
        <Link to="/forgot-password" className="text-muted-foreground underline underline-offset-4">
          Forgot your password?
        </Link>
      </p>
    </form>
  );
}

function MagicLinkForm() {
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<EmailOnlyValues>({
    resolver: zodResolver(emailOnlySchema),
    defaultValues: { email: '' },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setFormError(null);
    setSentTo(null);
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        // New accounts go through /signup, which collects the organization name.
        // A magic link only signs in an existing account.
        shouldCreateUser: false,
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error?.status === 429) {
      setFormError('Too many attempts. Wait a minute and try again.');
      return;
    }
    if (error && (error.status === undefined || error.status === 0 || error.status >= 500)) {
      setFormError('The email could not be sent. Check your connection and try again.');
      return;
    }
    // Same message whether or not the account exists, so emails cannot be probed.
    setSentTo(email);
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={form.formState.errors.email?.message}
        {...form.register('email')}
      />
      <FormError message={formError} />
      <FormSuccess
        message={
          sentTo
            ? `If ${sentTo} has an account, a sign-in link is on its way. Check your inbox.`
            : null
        }
      />
      <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
        {form.formState.isSubmitting ? 'Sending…' : 'Email me a sign-in link'}
      </Button>
    </form>
  );
}

export function LoginPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-xl">
          Sign in
        </CardTitle>
        <CardDescription>Use your password or get a one-time link by email.</CardDescription>
      </CardHeader>
      <CardContent>
        <Tabs defaultValue="password">
          <TabsList className="mb-4 grid w-full grid-cols-2">
            <TabsTrigger value="password">Password</TabsTrigger>
            <TabsTrigger value="magic-link">Magic link</TabsTrigger>
          </TabsList>
          <TabsContent value="password">
            <PasswordForm />
          </TabsContent>
          <TabsContent value="magic-link">
            <MagicLinkForm />
          </TabsContent>
        </Tabs>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          New to AdNest?{' '}
          <Link to="/signup" className="underline underline-offset-4">
            Create an account
          </Link>
        </p>
      </CardContent>
    </Card>
  );
}
