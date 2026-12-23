import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Video } from '../../lib/types';

vi.mock('./watch/CommentsPanel', () => ({ default: ({ active }: { active: boolean }) => <div data-testid="comments" data-active={String(active)} /> }));
vi.mock('./watch/RelatedPanel', () => ({
  default: ({ active, video, onPick }: { active: boolean; video: Video; onPick: (v: Video) => void }) => (
    <button type="button" data-testid="related" data-active={String(active)} onClick={() => onPick({ ...video, id: 'picked' })}>suggestion</button>
  ),
}));

import DesktopCommentsPanel from './DesktopCommentsPanel';

const video = { id: 'v1', title: 'My clip' } as Video;

describe('DesktopCommentsPanel', () => {
  it('shows Comments first with a "You may like" tab beside it', () => {
    render(<DesktopCommentsPanel video={video} onClose={() => {}} onCountChange={() => {}} onPickRelated={() => {}} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Comments', 'You may like']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('comments').dataset.active).toBe('true');
    expect(screen.getByTestId('related').dataset.active).toBe('false'); // not loaded until opened
  });

  it('switching to You may like activates it, and picking a suggestion reports the video', () => {
    const onPick = vi.fn();
    render(<DesktopCommentsPanel video={video} onClose={() => {}} onCountChange={() => {}} onPickRelated={onPick} />);
    fireEvent.click(screen.getByRole('tab', { name: 'You may like' }));
    expect(screen.getByTestId('related').dataset.active).toBe('true');
    expect(screen.getByTestId('comments').dataset.active).toBe('false');
    fireEvent.click(screen.getByTestId('related'));
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'picked' }));
  });
});
