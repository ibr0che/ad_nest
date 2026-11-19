import { MegaphoneIcon, ShoppingBagIcon, type LucideIcon } from 'lucide-react';
import { useCurrentUser } from '@/auth/AuthContext';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type ConnectionOption = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
};

/**
 * The accounts an organization will be able to link. These are placeholders:
 * nothing can be connected yet, and nothing is stored when the page is used.
 */
export const CONNECTION_OPTIONS: ConnectionOption[] = [
  {
    id: 'google-ads',
    name: 'Google Ads',
    description: 'Link your ad account so campaigns, spend and results can be managed here.',
    icon: MegaphoneIcon,
  },
  {
    id: 'shopify',
    name: 'Shopify',
    description: 'Link your store so products and orders can inform your advertising.',
    icon: ShoppingBagIcon,
  },
];

export function ConnectionsPage() {
  const { user } = useCurrentUser();
  const isOwner = user.org_role === 'owner';

  return (
    <>
      <PageHeader
        title="Connections"
        description="The accounts your organization links to AdNest."
      />
      <div className="grid max-w-2xl gap-4">
        {CONNECTION_OPTIONS.map(({ id, name, description, icon: Icon }) => (
          <Card key={id}>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <Icon className="size-5 text-muted-foreground" aria-hidden />
                  {name}
                </CardTitle>
                <Badge variant="secondary">Not connected</Badge>
              </div>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Button variant="outline" disabled aria-label={`Connect ${name}`}>
                Connect
              </Button>
              <p className="text-sm text-muted-foreground">Coming soon</p>
            </CardContent>
          </Card>
        ))}
        <p className="text-sm text-muted-foreground">
          {isOwner
            ? 'Connecting accounts is not available yet. When it is, you will be able to link them here as an owner.'
            : 'Connecting accounts is not available yet. When it is, only an owner of your organization will be able to link them.'}
        </p>
      </div>
    </>
  );
}
