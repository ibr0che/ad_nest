import { ClipboardListIcon, LayoutTemplateIcon, LightbulbIcon } from '@/components/icons';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AdIdeasPanel } from './AdIdeasPanel';
import { CampaignPlansPanel } from './CampaignPlansPanel';
import { LandingPagesPanel } from './LandingPagesPanel';

/** The Create page's tabs, in order; the first is shown when none is named. */
export const CREATE_VIEWS = ['ideas', 'pages', 'plans'] as const;
export type CreateView = (typeof CREATE_VIEWS)[number];

const isCreateView = (value: string | null): value is CreateView =>
  CREATE_VIEWS.includes(value as CreateView);

/** The address of one of the Create page's tabs. */
export const createPath = (view: CreateView = 'ideas') =>
  view === 'ideas' ? '/app/create' : `/app/create?view=${view}`;

/**
 * Everything AdNest drafts for the business, on one page: new ads for its campaigns, landing
 * pages for its products, and new Search campaigns (the plans it writes are listed on the
 * Campaigns page). The tab is kept in the address
 * (`?view=pages`, `?view=plans`) so a link can open any of them.
 */
export function CreatePage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('view');
  const view: CreateView = isCreateView(asked) ? asked : 'ideas';

  return (
    <>
      <PageHeader title="Create" />
      <Tabs
        value={view}
        onValueChange={(next) =>
          setParams(next === 'ideas' ? {} : { view: next }, { replace: true })
        }
        className="gap-4"
      >
        {/* Scrolls sideways on its own when the tabs do not fit, instead of widening the page. */}
        <TabsList className="h-auto max-w-full justify-start overflow-x-auto rounded-full p-1 [scrollbar-width:none] group-data-horizontal/tabs:h-auto *:shrink-0">
          <TabsTrigger value="ideas" className="gap-2 rounded-full px-4 py-1.5">
            <LightbulbIcon aria-hidden />
            Ad ideas
          </TabsTrigger>
          <TabsTrigger value="pages" className="gap-2 rounded-full px-4 py-1.5">
            <LayoutTemplateIcon aria-hidden />
            Landing pages
          </TabsTrigger>
          <TabsTrigger value="plans" className="gap-2 rounded-full px-4 py-1.5">
            <ClipboardListIcon aria-hidden />
            New campaign
          </TabsTrigger>
        </TabsList>
        <TabsContent value="ideas" className="text-base">
          <AdIdeasPanel />
        </TabsContent>
        <TabsContent value="pages" className="text-base">
          <LandingPagesPanel />
        </TabsContent>
        <TabsContent value="plans" className="text-base">
          <CampaignPlansPanel />
        </TabsContent>
      </Tabs>
    </>
  );
}
