import { useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { FormError, FormField, FormSuccess } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { signUpSchema, type SignUpValues } from '@/lib/formSchemas';
import { supabase } from '@/lib/supabase';

export function SignUpPage() {
  const [formError, setFormError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { fullName: '', organizationName: '', email: '', password: '', confirm: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null);
    setSentTo(null);
    const { data, error } = await supabase.auth.signUp({
      email: values.email,
      password: values.password,
      options: {
        // Read by the on_auth_user_created trigger, which creates the organization.
        data: { full_name: values.fullName, organization_name: values.organizationName },
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    if (error) {
      setFormError(
        error.status === 429 ? 'Too many attempts. Wait a minute and try again.' : error.message,
      );
      return;
    }
    // With email confirmation off, a session comes back and the route guard redirects.
    // With it on, there is no session until the person opens the link in the email.
    if (!data.session) setSentTo(values.email);
  });

  if (sentTo) {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h1" className="text-xl">
            Check your email
          </CardTitle>
          <CardDescription>One more step to finish creating your account.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <FormSuccess
            message={`We sent a confirmation link to ${sentTo}. Open it to activate your account. If you already have an account, sign in instead.`}
          />
          <Button asChild variant="outline" className="w-full">
            <Link to="/login">Back to sign in</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-xl">
          Create your account
        </CardTitle>
        <CardDescription>Set up AdNest for your company.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <FormField
            label="Your name"
            autoComplete="name"
            error={form.formState.errors.fullName?.message}
            {...form.register('fullName')}
          />
          <FormField
            label="Company or organization"
            autoComplete="organization"
            error={form.formState.errors.organizationName?.message}
            {...form.register('organizationName')}
          />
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
            autoComplete="new-password"
            error={form.formState.errors.password?.message}
            {...form.register('password')}
          />
          <FormField
            label="Confirm password"
            type="password"
            autoComplete="new-password"
            error={form.formState.errors.confirm?.message}
            {...form.register('confirm')}
          />
          <FormError message={formError} />
          <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
            {form.formState.isSubmitting ? 'Creating account…' : 'Create account'}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            By creating an account you agree to the{' '}
            <Link to="/terms" className="underline">
              Terms
            </Link>{' '}
            and the{' '}
            <Link to="/privacy" className="underline">
              Privacy Policy
            </Link>
            .
          </p>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link to="/login" className="underline underline-offset-4">
              Sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
