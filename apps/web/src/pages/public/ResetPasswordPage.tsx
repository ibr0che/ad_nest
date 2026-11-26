import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthContext';
import { NewPasswordForm } from '@/components/NewPasswordForm';
import { FullPageLoader } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * Landing page for password-reset emails. The link signs the user in with a
 * recovery session; they then choose a new password here.
 */
export function ResetPasswordPage() {
  const auth = useAuth();
  const navigate = useNavigate();

  if (auth.status === 'loading') return <FullPageLoader />;

  if (auth.status === 'signedOut') {
    return (
      <Card>
        <CardHeader>
          <CardTitle as="h1" className="text-xl">
            This link did not work
          </CardTitle>
          <CardDescription>
            The reset link is invalid or has expired. Request a new one to continue.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link to="/forgot-password">Request a new link</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle as="h1" className="text-xl">
          Choose a new password
        </CardTitle>
        <CardDescription>Signed in as {auth.session.user.email}.</CardDescription>
      </CardHeader>
      <CardContent>
        <NewPasswordForm
          submitLabel="Save password"
          onDone={() => {
            toast.success('Password updated');
            void navigate('/', { replace: true });
          }}
        />
      </CardContent>
    </Card>
  );
}
