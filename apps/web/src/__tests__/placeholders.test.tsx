import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { APPROVAL_STEPS, ApprovalsPage } from '@/pages/customer/ApprovalsPage';
import { CAMPAIGN_DETAILS, CampaignsPage } from '@/pages/customer/CampaignsPage';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const owner: MeResponse = {
  user: {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    organization_id: ORG_ID,
    email: 'me@example.com',
    full_name: 'Me Myself',
    role: 'customer',
    org_role: 'owner',
    disabled_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  organization: { id: ORG_ID, name: 'Org A', created_at: '2026-01-01T00:00:00.000Z' },
};
const member: MeResponse = { ...owner, user: { ...owner.user, org_role: 'member' } };

const renderAs = (as: MeResponse, ui: React.ReactNode) =>
  render(
    <MemoryRouter>
      <CurrentUserContext.Provider value={as}>{ui}</CurrentUserContext.Provider>
    </MemoryRouter>,
  );

describe('CampaignsPage placeholder', () => {
  it('says there are no campaigns yet and points to Connections', () => {
    renderAs(owner, <CampaignsPage />);

    expect(screen.getByText('No campaigns yet')).toBeInTheDocument();
    expect(screen.getByText(/not available yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View connections' })).toHaveAttribute(
      'href',
      '/app/connections',
    );
    for (const { label } of CAMPAIGN_DETAILS) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });
});

describe('ApprovalsPage placeholder', () => {
  it('says there is nothing to approve and explains the steps', () => {
    renderAs(owner, <ApprovalsPage />);

    expect(screen.getByText('Nothing to approve')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(APPROVAL_STEPS.length);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('tells an owner and a member who will be able to decide', () => {
    const { unmount } = renderAs(owner, <ApprovalsPage />);
    expect(screen.getByText(/As an owner, you will be able/)).toBeInTheDocument();
    unmount();

    renderAs(member, <ApprovalsPage />);
    expect(screen.getByText(/Only an owner of your organization/)).toBeInTheDocument();
  });
});
