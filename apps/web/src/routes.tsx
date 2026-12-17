import type { ComponentType } from 'react';
import { Navigate, type RouteObject } from 'react-router';
import {
  PublicOnly,
  RequireAuth,
  RequireRole,
  RoleHomeRedirect,
  VisitorsOnly,
} from '@/auth/guards';
import { OAUTH_AUTHORIZE_PATH } from '@/auth/paths';
import { RequireBusinessSetup } from '@/auth/RequireBusinessSetup';
import { AdminLayout } from '@/layouts/AdminLayout';
import { CustomerLayout } from '@/layouts/CustomerLayout';
import { CenteredCard, PublicLayout } from '@/layouts/PublicLayout';
import { ActivityPage } from '@/pages/customer/ActivityPage';
import { AdsAndProductsPage, OldApprovalsRedirect } from '@/pages/customer/AdsAndProductsPage';
import { OverviewPage, OverviewSummary } from '@/pages/customer/OverviewPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { AuthCallbackPage } from '@/pages/public/AuthCallbackPage';
import { ForgotPasswordPage } from '@/pages/public/ForgotPasswordPage';
import { LoginPage } from '@/pages/public/LoginPage';
import { ResetPasswordPage } from '@/pages/public/ResetPasswordPage';
import { SignUpPage } from '@/pages/public/SignUpPage';
import {
  OldConnectionsRedirect,
  OldSettingsRedirect,
  SettingsLayout,
} from '@/pages/settings/SettingsLayout';
// Types only: the pages themselves load on demand.
import type * as SettingsPages from '@/pages/settings/SettingsPages';

/** Loads a page's code the first time its route is opened. */
function page<Name extends string>(
  load: () => Promise<Record<Name, ComponentType>>,
  name: Name,
): () => Promise<{ Component: ComponentType }> {
  return async () => ({ Component: (await load())[name] });
}

// The Overview's Performance and Insights views (charts, research), loaded on first use.
// CustomerLayout fetches them in the background once the opening page is in, so a click does
// not wait. Campaigns and Activity stay in the main code: split the same way, their first
// visit measured 15-70 ms slower (2026-12-16), even with the code already fetched.
const customerViews = () => import('@/pages/customer/OverviewViews');

/** One Settings section, from the module that holds them all. */
const settings = <Name extends keyof typeof SettingsPages>(name: Name) =>
  page(() => import('@/pages/settings/SettingsPages'), name);

export const routes: RouteObject[] = [
  {
    element: <PublicLayout />,
    children: [
      {
        element: <CenteredCard />,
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
        // The landing page. Someone signed in is sent on to /home instead.
        element: <VisitorsOnly />,
        children: [
          { path: '/', lazy: page(() => import('@/pages/public/LandingPage'), 'LandingPage') },
        ],
      },
      // The pricing page was removed (the owner, 2026-11-30); old links land on the home page.
      { path: '/pricing', element: <Navigate to="/" replace /> },
      // Open to everyone, signed in or not.
      { path: '/about', lazy: page(() => import('@/pages/public/AboutPage'), 'AboutPage') },
      { path: '/privacy', lazy: page(() => import('@/pages/public/PrivacyPage'), 'PrivacyPage') },
      {
        path: '/data-deletion',
        lazy: page(() => import('@/pages/public/DataDeletionPage'), 'DataDeletionPage'),
      },
      { path: '/terms', lazy: page(() => import('@/pages/public/TermsPage'), 'TermsPage') },
      { path: '/contact', lazy: page(() => import('@/pages/public/ContactPage'), 'ContactPage') },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      { path: '/home', element: <RoleHomeRedirect /> },
      {
        // Where Zapier sends the browser to ask "may I connect?". Signed in, any role, outside
        // the app's frame; a signed-out visitor signs in and comes back with the query intact.
        path: OAUTH_AUTHORIZE_PATH,
        lazy: page(() => import('@/pages/public/OAuthAuthorizePage'), 'OAuthAuthorizePage'),
      },
      {
        // Settings, for customers and admins: its own page with its own navigation. The
        // sections load on demand (the Autopilot and team cards are only needed here).
        path: '/settings',
        element: <SettingsLayout />,
        children: [
          { index: true, lazy: settings('SettingsHome') },
          { path: 'profile', lazy: settings('ProfileSettingsPage') },
          { path: 'appearance', lazy: settings('AppearanceSettingsPage') },
          { path: 'security', lazy: settings('SecuritySettingsPage') },
          { path: 'organization', lazy: settings('OrganizationSettingsPage') },
          { path: 'connections', lazy: settings('ConnectionsSettingsPage') },
          { path: 'business', lazy: settings('BusinessSettingsPage') },
          { path: 'autopilot', lazy: settings('AutopilotSettingsPage') },
          { path: '*', element: <Navigate to="/settings" replace /> },
        ],
      },
      {
        element: <RequireRole role="customer" />,
        children: [
          {
            // The business setup tutorial, outside the app's frame. Owners whose organization
            // has not finished it are sent here from every /app page; anyone else goes to /app.
            path: '/welcome',
            lazy: page(() => import('@/pages/onboarding/BusinessSetupPage'), 'BusinessSetupPage'),
          },
          {
            element: <RequireBusinessSetup />,
            children: [
              {
                path: '/app',
                element: <CustomerLayout />,
                children: [
                  {
                    // The Overview's three views, each at its own address.
                    element: <OverviewPage />,
                    children: [
                      { index: true, element: <OverviewSummary /> },
                      // Charts and research load with their view, not with the Summary.
                      {
                        path: 'performance',
                        lazy: page(customerViews, 'OverviewPerformance'),
                      },
                      { path: 'insights', lazy: page(customerViews, 'OverviewInsights') },
                    ],
                  },
                  // Campaigns, and approving changes to them. The products list is not shown any
                  // more; its old address arrives here.
                  { path: 'campaigns', element: <AdsAndProductsPage /> },
                  { path: 'products', element: <Navigate to="/app/campaigns" replace /> },
                  // Connections is a Settings section now; old links still arrive.
                  { path: 'connections', element: <OldConnectionsRedirect /> },
                  // The AI chat (and the short-lived Pulse page) are gone: the AI's actions are on
                  // the Campaigns page. Old links arrive there.
                  { path: 'assistant', element: <Navigate to="/app/campaigns" replace /> },
                  { path: 'pulse', element: <Navigate to="/app/campaigns" replace /> },
                  // Approvals are decided on the Campaigns page now; old links still arrive.
                  { path: 'approvals', element: <OldApprovalsRedirect /> },
                  { path: 'activity', element: <ActivityPage /> },
                  // Settings has its own page now (/settings); old links still arrive.
                  { path: 'settings', element: <OldSettingsRedirect /> },
                ],
              },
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
              {
                path: 'organizations',
                lazy: page(() => import('@/pages/admin/OrganizationsPage'), 'OrganizationsPage'),
              },
              {
                // One organization and its people, opened from the list.
                path: 'organizations/:id',
                lazy: page(() => import('@/pages/admin/OrganizationPage'), 'OrganizationPage'),
              },
              {
                path: 'organizations/:id/plan',
                lazy: page(
                  () => import('@/pages/admin/OrganizationPlanPage'),
                  'OrganizationPlanPage',
                ),
              },
              // People are listed under their organization now; old links still arrive.
              { path: 'users', element: <Navigate to="/admin/organizations" replace /> },
              {
                path: 'audit-log',
                lazy: page(() => import('@/pages/admin/AuditLogPage'), 'AuditLogPage'),
              },
              {
                path: 'billing',
                lazy: page(() => import('@/pages/admin/BillingPage'), 'BillingPage'),
              },
              {
                path: 'ai-usage',
                lazy: page(() => import('@/pages/admin/AiUsagePage'), 'AiUsagePage'),
              },
              { path: 'settings', element: <OldSettingsRedirect /> },
            ],
          },
        ],
      },
    ],
  },
];
