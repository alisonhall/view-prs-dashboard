/**
 * AuthorsViewMode - the Authors view's `One author` / `Compare` switch,
 * above the view's parts: One author shows them (`one`), Compare shows
 * the comparison (`compare`). The choice is kept in this browser.
 * Opening a person (openAuthor: a name in the comparison, the PR table,
 * Review stats) goes back to One author, to show them.
 *
 * @module components/AuthorsViewMode
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Chip, ChipGroup } from './ui/Chip';
import { StatsSkipControls } from './StatsSkipControls';
import { OPEN_AUTHOR_EVENT } from '../state/useOpenAuthor';

export type AuthorsMode = 'one' | 'compare';
export const AUTHORS_MODE_STORAGE_KEY = 'view-prs.authors-mode';

const readMode = (): AuthorsMode => {
  try {
    return window.localStorage.getItem(AUTHORS_MODE_STORAGE_KEY) === 'compare' ? 'compare' : 'one';
  } catch {
    return 'one';
  }
};

export function AuthorsViewMode({ one, compare }: { one: ReactNode; compare: ReactNode }) {
  const [mode, setMode] = useState<AuthorsMode>(readMode);
  const choose = (next: AuthorsMode) => {
    setMode(next);
    try {
      window.localStorage.setItem(AUTHORS_MODE_STORAGE_KEY, next);
    } catch {
      // Not kept: the choice applies until a reload.
    }
  };

  useEffect(() => {
    const showOne = () => choose('one');
    window.addEventListener(OPEN_AUTHOR_EVENT, showOne);
    return () => window.removeEventListener(OPEN_AUTHOR_EVENT, showOne);
  }, []);

  return (
    <>
      <div className="authors-mode">
        <ChipGroup label="Show">
          <Chip pressed={mode === 'one'} onClick={() => choose('one')}>
            One author
          </Chip>
          <Chip pressed={mode === 'compare'} onClick={() => choose('compare')}>
            Compare authors
          </Chip>
        </ChipGroup>
        <StatsSkipControls idPrefix="authors" />
      </div>
      {mode === 'compare' ? compare : one}
    </>
  );
}
