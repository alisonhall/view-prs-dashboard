import { Suspense, lazy, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { usePrData } from '../../state/PrDataContext';
import { usePrArchive, WithArchivedRows } from '../../state/PrArchiveContext';
import { reviewStatsReachesArchive } from '../../helpers/pr-archive.helpers';
import { useTableArchiveSections } from '../../state/useTableArchiveSections';
import { type TabPanelId, useHasTabPanelBeenVisible, useIsTabPanelVisible } from '../../state/useIsTabPanelVisible';
import { useMultiSelectDropdownClosing } from '../../state/useMultiSelectDropdownClosing';
import { AuthorInsightsProvider } from '../AuthorInsightsProvider';
import { NeedsAttentionProvider } from '../NeedsAttentionProvider';
import { PrInsightsDisplayProvider } from '../PrInsightsDisplayProvider';
import { PrTableApp } from '../PrTableApp';
import { ReviewConversationsUiStateProvider } from '../ReviewConversationsUiStateProvider';
import { ReviewStatsProvider } from '../ReviewStatsProvider';
import { Snackbar } from '../Snackbar';
import { DataViewHeader } from '../filter-bar/DataViewHeader';
import { SettingsDrawer } from '../settings/SettingsDrawer';
import { ToolsDrawer } from '../settings/ToolsDrawer';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { ViewHeading } from '../ui/ViewHeading';
import { AppHeader } from './AppHeader';
import { AutoUpdatePausedBanner } from './AutoUpdatePausedBanner';
import { ReturnToViewBanner } from './ReturnToViewBanner';
import { ErrorNotice } from './ErrorNotice';
import { StoredPrRepoNamesProvider } from '../../state/RowRepoNamesContext';
import { OpenAuthorListener } from '../../state/useOpenAuthor';

// The Review stats and Authors views aren't visible on load, so their code
// loads the first time each is shown (the Settings drawer splits its own
// sections). LazyView gates them on useHasTabPanelBeenVisible, not
// useIsTabPanelVisible: once shown they stay mounted, since several hold
// local UI state (the stats sort, the selected author's drafts) a remount
// would reset.
const ReviewStatsControls = lazy(() =>
  import('../ReviewStatsControls').then((m) => ({ default: m.ReviewStatsControls })),
);
const ReviewStatsContent = lazy(() =>
  import('../ReviewStatsContent').then((m) => ({ default: m.ReviewStatsContent })),
);
const AuthorInsightsSelector = lazy(() =>
  import('../AuthorInsightsSelector').then((m) => ({ default: m.AuthorInsightsSelector })),
);
const AuthorInsightsHeader = lazy(() =>
  import('../AuthorInsightsHeader').then((m) => ({ default: m.AuthorInsightsHeader })),
);
const AuthorWaitingSection = lazy(() =>
  import('../AuthorWaitingSection').then((m) => ({ default: m.AuthorWaitingSection })),
);
const AuthorsViewMode = lazy(() => import('../AuthorsViewMode').then((m) => ({ default: m.AuthorsViewMode })));
const AuthorCompareView = lazy(() => import('../AuthorCompareView').then((m) => ({ default: m.AuthorCompareView })));
const AuthorWrittenCommentsSection = lazy(() =>
  import('../AuthorWrittenCommentsSection').then((m) => ({ default: m.AuthorWrittenCommentsSection })),
);
const AuthorStatsSection = lazy(() =>
  import('../AuthorStatsSection').then((m) => ({ default: m.AuthorStatsSection })),
);
const AuthorInsightsCommentsSection = lazy(() =>
  import('../AuthorInsightsCommentsSection').then((m) => ({ default: m.AuthorInsightsCommentsSection })),
);
const AuthorInsightsNotesSection = lazy(() =>
  import('../AuthorInsightsNotesSection').then((m) => ({ default: m.AuthorInsightsNotesSection })),
);
const AuthorCreatedPrsSection = lazy(() =>
  import('../AuthorCreatedPrsSection').then((m) => ({ default: m.AuthorCreatedPrsSection })),
);

// The Auto update paused banner sticks to the top of the window while it
// shows; its height goes in --sticky-top on <html>, so the section headers
// and the docked pane stick just below it rather than under it. Set
// directly, so the shell doesn't re-render.
function useStickyTopFrom(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const root = document.documentElement;
    const apply = () => root.style.setProperty('--sticky-top', `${Math.round(element.getBoundingClientRect().height)}px`);
    apply();
    if (typeof ResizeObserver !== 'function') return () => root.style.removeProperty('--sticky-top');
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--sticky-top');
    };
  }, [ref]);
}

// One view, hidden unless its tab is selected. Its own component so a tab
// switch re-renders only the panels, not what's in them. A view that
// throws (or whose code fails to load) shows a notice in its place; the
// header and the other views carry on.
function TabPanel({ id, labelledBy, children }: { id: TabPanelId; labelledBy: string; children: ReactNode }) {
  const isVisible = useIsTabPanelVisible(id);
  return (
    <section id={id} className="data-tab-panel" role="tabpanel" aria-labelledby={labelledBy} hidden={!isVisible}>
      <ErrorBoundary fallback={(error) => <ErrorNotice title="This view couldn't be shown." error={error} />}>
        {children}
      </ErrorBoundary>
    </section>
  );
}

// Review stats and Authors: nothing until the view is first shown, then
// its parts (and their code) load together and stay mounted.
function LazyView({ id, children }: { id: TabPanelId; children: ReactNode }) {
  const hasBeenVisible = useHasTabPanelBeenVisible(id);
  if (!hasBeenVisible) return null;
  return <Suspense fallback={null}>{children}</Suspense>;
}

// The PR table, once PrDataProvider has rendered its first payload. Its own
// component so only it (not the whole shell) follows the PR-data Context.
function PrTable() {
  const { hasRenderedPrData } = usePrData();
  if (!hasRenderedPrData) return null;
  return (
    <NeedsAttentionProvider>
      <PrInsightsDisplayProvider>
        <ReviewConversationsUiStateProvider>
          <PrTableApp />
        </ReviewConversationsUiStateProvider>
      </PrInsightsDisplayProvider>
    </NeedsAttentionProvider>
  );
}

/**
 * The page: the snackbar, the app header and the auto-update-paused banner,
 * the three views (the header's tabs choose which shows), and the Settings
 * drawer. Mount inside the app's Providers (react-app.tsx), including
 * FilterOptionsProvider, SettingsDrawerProvider and TabStateProvider.
 *
 * It reads no Context itself (the parts that do are their own components),
 * so it renders once and the elements below keep their identity: a tab
 * switch or a filter edit doesn't re-render the PR table. Review stats and
 * Authors each have one Provider for all their parts (they used to be
 * separate portals, each with its own).
 */
// The table's archived PRs: those of the Closed and Merged sections whose
// "Show older" was pressed, and all of them while the search or PR number
// field has something in it (useTableArchiveSections).
function TableArchiveScope({ children }: { children: ReactNode }) {
  const sections = useTableArchiveSections();
  return (
    <WithArchivedRows include={sections.size > 0} sections={sections}>
      {children}
    </WithArchivedRows>
  );
}

// Review stats' archived PRs: when its dates reach back past the newest
// one (or it has no start date).
function ReviewStatsArchiveScope({ children }: { children: ReactNode }) {
  const { statsViewState } = usePrData();
  const { summary } = usePrArchive();
  return <WithArchivedRows include={reviewStatsReachesArchive(summary, statsViewState?.startDate)}>{children}</WithArchivedRows>;
}

export function AppShell() {
  // Outside clicks close the filter dropdowns.
  useMultiSelectDropdownClosing();
  const bannerRootRef = useRef<HTMLDivElement>(null);
  useStickyTopFrom(bannerRootRef);

  return (
    <>
      {/* Snackbar renders the whole #error-snackbar element. */}
      <div id="error-snackbar-root">
        <Snackbar />
      </div>
      {/* Opens a person on the Authors view from wherever they're shown. */}
      <OpenAuthorListener />
      <div id="app-header-root">
        <AppHeader />
      </div>
      {/* Its own element at the top level, so it can stay stuck to the top
          of the window while you scroll (styles/shell.css). */}
      <div id="app-banner-root" className="app-banner-root" ref={bannerRootRef}>
        <ReturnToViewBanner />
        <AuthorInsightsProvider>
          <AutoUpdatePausedBanner />
        </AuthorInsightsProvider>
      </div>

      <div className="data-tabs" id="data-tabs">
        <TabPanel id="tab-panel-pr-data" labelledBy="tab-pr-data">
          <TableArchiveScope>
            <DataViewHeader />
            <div id="pr-sections" role="region" aria-label="Pull requests">
              <PrTable />
            </div>
          </TableArchiveScope>
        </TabPanel>

        <TabPanel id="tab-panel-review-stats" labelledBy="tab-review-stats">
          <LazyView id="tab-panel-review-stats">
            <ReviewStatsArchiveScope>
            <ReviewStatsProvider>
            <StoredPrRepoNamesProvider>
              <div id="pr-stats">
                <ViewHeading
                  title="Review stats"
                  description="How each reviewer has reviewed other people's PRs - comments, approvals and how risky those were - from the stored PRs in the dates below."
                />
                <div id="stats-controls-root" role="group" aria-label="Review statistics controls">
                  <ReviewStatsControls />
                </div>
                <div id="stats-content-root" role="region" aria-label="Review statistics">
                  <ReviewStatsContent />
                </div>
              </div>
            </StoredPrRepoNamesProvider>
            </ReviewStatsProvider>
            </ReviewStatsArchiveScope>
          </LazyView>
        </TabPanel>

        <TabPanel id="tab-panel-author-insights" labelledBy="tab-author-insights">
          <LazyView id="tab-panel-author-insights">
            {/* The selected author's data; AuthorInsightsDraftsProvider,
                above the shell, keeps unsaved comments. Authors covers
                every PR, archived ones included. */}
            <WithArchivedRows include>
            <AuthorInsightsProvider>
            <StoredPrRepoNamesProvider>
              <div id="author-insights">
                <ViewHeading
                  title="Authors"
                  description="One author at a time, or several compared side by side: what their open PRs are waiting on, how their PRs go through review and how they review others, the comments they've written, your comments about them, your notes on their PRs, and the PRs they've opened."
                />
                <AuthorsViewMode
                  compare={<AuthorCompareView />}
                  one={
                    <>
                      <div id="author-insights-selector-root">
                        <AuthorInsightsSelector />
                      </div>
                      <div id="author-insights-header-root" role="region" aria-label="Selected author">
                        <AuthorInsightsHeader />
                      </div>
                      <div id="author-insights-waiting-root" role="region" aria-label="Author's waiting PRs">
                        <AuthorWaitingSection />
                      </div>
                      <div id="author-insights-stats-root" role="region" aria-label="Author's stats">
                        <AuthorStatsSection />
                      </div>
                      <div id="author-insights-written-comments-root" role="region" aria-label="Author's comments on PRs">
                        <AuthorWrittenCommentsSection />
                      </div>
                      <div id="author-insights-content-root" role="region" aria-label="Author comments">
                        <AuthorInsightsCommentsSection />
                      </div>
                      <div id="author-insights-notes-root" role="region" aria-label="Author's PR notes">
                        <AuthorInsightsNotesSection />
                      </div>
                      <div id="author-insights-created-prs-root" role="region" aria-label="Author's created PRs">
                        <AuthorCreatedPrsSection />
                      </div>
                    </>
                  }
                />
              </div>
            </StoredPrRepoNamesProvider>
            </AuthorInsightsProvider>
            </WithArchivedRows>
          </LazyView>
        </TabPanel>
      </div>

      <div id="settings-drawer-root">
        <ToolsDrawer />
        {/* Export works from the table's rows, older ones shown included. */}
        <TableArchiveScope>
          <SettingsDrawer />
        </TableArchiveScope>
      </div>
    </>
  );
}
