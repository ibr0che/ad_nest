import { Navigate, Outlet } from 'react-router';
import type { MeResponse } from '@adnest/shared';
import { useCurrentUser } from './AuthContext';

/** An owner whose organization has not finished the business setup tutorial. */
export function needsBusinessSetup({ user, organization }: MeResponse): boolean {
  return (
    user.role === 'customer' &&
    user.org_role === 'owner' &&
    organization !== null &&
    organization.business_setup_completed_at === null
  );
}

/** Sends such an owner from every /app page to the tutorial at /welcome. */
export function RequireBusinessSetup() {
  const me = useCurrentUser();
  return needsBusinessSetup(me) ? <Navigate to="/welcome" replace /> : <Outlet />;
}
