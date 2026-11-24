import { Navigate, type RouteObject } from 'react-router';
import { PublicOnly, RequireAuth, RequireRole, RoleHomeRedirect } from '@/auth/guards';
import { AdminLayout } from '@/layouts/AdminLayout';
import { CustomerLayout } from '@/layouts/CustomerLayout';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AdminSettingsPage } from '@/pages/admin/AdminSettingsPage';
import { AuditLogPage } from '@/pages/admin/AuditLogPage';
import { OrganizationsPage } from '@/pages/admin/OrganizationsPage';
import { UsersPage } from '@/pages/admin/UsersPage';
import { ActivityPage } from '@/pages/customer/ActivityPage';
import { ApprovalsPage } from '@/pages/customer/ApprovalsPage';
import { BudgetPage } from '@/pages/customer/BudgetPage';
import { CampaignsPage } from '@/pages/customer/CampaignsPage';
import { ConnectionsPage } from '@/pages/customer/ConnectionsPage';
import { OverviewPage } from '@/pages/customer/OverviewPage';
import { ProductsPage } from '@/pages/customer/ProductsPage';
import { SettingsPage } from '@/pages/customer/SettingsPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { AuthCallbackPage } from '@/pages/public/AuthCallbackPage';
import { ForgotPasswordPage } from '@/pages/public/ForgotPasswordPage';
import { LoginPage } from '@/pages/public/LoginPage';
import { ResetPasswordPage } from '@/pages/public/ResetPasswordPage';
import { SignUpPage } from '@/pages/public/SignUpPage';

export const routes: RouteObject[] = [
  {
    element: <PublicLayout />,
    children: [
      {
        // Signed-in users are redirected away from these.
        element: <PublicOnly />,
        children: [
          { path: '/login', element: <LoginPage /> },
          { path: '/signup', element: <SignUpPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
        ],
      },
      // These establish or use a session, so they must work while signed in.
      { path: '/auth/callback', element: <AuthCallbackPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', element: <RoleHomeRedirect /> },
      {
        element: <RequireRole role="customer" />,
        children: [
          {
            path: '/app',
            element: <CustomerLayout />,
            children: [
              { index: true, element: <OverviewPage /> },
              { path: 'campaigns', element: <CampaignsPage /> },
              { path: 'budget', element: <BudgetPage /> },
              { path: 'products', element: <ProductsPage /> },
              { path: 'connections', element: <ConnectionsPage /> },
              { path: 'approvals', element: <ApprovalsPage /> },
              { path: 'activity', element: <ActivityPage /> },
              { path: 'settings', element: <SettingsPage /> },
            ],
          },
        ],
      },
      {
        element: <RequireRole role="admin" />,
        children: [
          {
            path: '/admin',
            element: <AdminLayout />,
            children: [
              { index: true, element: <Navigate to="/admin/organizations" replace /> },
              { path: 'organizations', element: <OrganizationsPage /> },
              { path: 'users', element: <UsersPage /> },
              { path: 'audit-log', element: <AuditLogPage /> },
              { path: 'settings', element: <AdminSettingsPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];
