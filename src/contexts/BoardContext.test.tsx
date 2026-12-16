import { render, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardProvider, useSelectedBoard } from './BoardContext';
import { TeamContext } from './TeamContext';

const query = vi.hoisted(() => ({ data: undefined as any, isLoading: true }));
vi.mock('@/hooks/useBoards', () => ({ useBoards: () => query }));
const seen: (string | null)[] = [];
function Consumer() {
  seen.push(useSelectedBoard().selectedBoardId);
  return null;
}
function tree(teamId = 'lefil') {
  return <TeamContext.Provider value={{ selectedTeamId: teamId } as any}><BoardProvider><Consumer /></BoardProvider></TeamContext.Provider>;
}
beforeEach(() => {
  localStorage.clear(); seen.length = 0;
  query.data = undefined; query.isLoading = true;
});
afterEach(cleanup);
describe('board selection before children fetch', () => {
  it('does not expose a persisted board before accessible boards are loaded', () => {
    localStorage.setItem('selectedBoardId', 'old-team-board');
    render(tree());
    expect(seen).toEqual([null]);
  });
  it('never exposes a board from another team, even on the first render', () => {
    localStorage.setItem('selectedBoardId', 'old-team-board');
    query.data = [{ id: 'lefil-board', team_id: 'lefil' }]; query.isLoading = false;
    render(tree());
    expect(seen).not.toContain('old-team-board');
    expect(seen.at(-1)).toBe('lefil-board');
  });
  it('preserves an accessible saved selection', () => {
    localStorage.setItem('selectedBoardId', 'second');
    query.data = [{ id: 'first', team_id: 'lefil' }, { id: 'second', team_id: 'lefil' }]; query.isLoading = false;
    render(tree());
    expect(seen.every(id => id === 'second')).toBe(true);
  });
  it('does not expose previous-team rows during a team switch', () => {
    query.data = [{ id: 'first', team_id: 'lefil' }]; query.isLoading = false;
    const view = render(tree()); seen.length = 0;
    view.rerender(tree('other-team'));
    expect(seen).not.toContain('first');
  });
});
