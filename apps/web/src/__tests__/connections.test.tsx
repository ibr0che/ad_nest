import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MeResponse } from '@adnest/shared';
import { CurrentUserContext } from '@/auth/AuthContext';
import { CONNECTION_OPTIONS, ConnectionsPage } from '@/pages/customer/ConnectionsPage';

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

const renderAs = (as: MeResponse) =>
  render(
    <CurrentUserContext.Provider value={as}>
      <ConnectionsPage />
    </CurrentUserContext.Provider>,
  );

describe('ConnectionsPage', () => {
  it('lists every option as not connected, with a disabled Connect button', () => {
    renderAs(owner);

    expect(CONNECTION_OPTIONS.map((option) => option.name)).toEqual(['Google Ads', 'Shopify']);
    for (const { name } of CONNECTION_OPTIONS) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: `Connect ${name}` })).toBeDisabled();
    }
    expect(screen.getAllByText('Not connected')).toHaveLength(CONNECTION_OPTIONS.length);
    expect(screen.getAllByText('Coming soon')).toHaveLength(CONNECTION_OPTIONS.length);
  });

  it('tells an owner and a member who will be able to connect accounts', () => {
    const { unmount } = renderAs(owner);
    expect(screen.getByText(/link them here as an owner/)).toBeInTheDocument();
    unmount();

    renderAs(member);
    expect(screen.getByText(/only an owner of your organization/)).toBeInTheDocument();
  });
});
