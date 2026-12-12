import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';
import { goals } from '../data/goals';
import { sampleMatch } from '../services/sampleMatches';
import { DEFAULT_ONBOARDING_DRAFT } from '../types';

vi.mock('../services/firebase', async importOriginal => ({
  ...await importOriginal<typeof import('../services/firebase')>(),
  previewMode: true,
}));

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => { vi.restoreAllMocks(); });

describe('guest preview', () => {
  it('supports all six pathways and respects filters and skipped profiles', () => {
    goals.forEach((goal,i) => {
      const draft = {...DEFAULT_ONBOARDING_DRAFT, goalsText:goal.example, connectionPreferences:[goal.pref]};
      const result = sampleMatch(draft,[]);
      expect(result?.userId).toBe('sample-'+i);
      expect(sampleMatch(draft,[result!.userId])?.userId).not.toBe(result?.userId);
      expect(sampleMatch(draft,[],{country:'Norway'})).toBeNull();
    });
  });

  it('continues from a goal to matching, practice chat and a completed check-in without network access', async () => {
    const requests = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected live request'));
    render(<App/>);
    const click = (name:RegExp) => fireEvent.click(screen.getByRole('button',{name}));
    click(/study partner/i);
    expect(screen.getByLabelText('Your goal')).toHaveValue(goals[0].example);
    click(/continue/i);
    fireEvent.change(screen.getByLabelText('Name'),{target:{value:'Alex'}});
    fireEvent.change(screen.getByLabelText('Age'),{target:{value:'21'}});
    fireEvent.change(screen.getByLabelText('Gender'),{target:{value:'prefer_not_to_say'}});
    fireEvent.change(screen.getByLabelText('Role'),{target:{value:'student'}});
    click(/continue/i);
    click(/find my person/i);
    await screen.findByText('Anika', {}, {timeout:3000});
    click(/try a practice chat/i);
    fireEvent.change(screen.getByLabelText('Message'),{target:{value:'Hello there!'}});
    click(/send practice message/i);
    expect(screen.getByText('Hello there!')).toBeVisible();
    click(/set a shared weekly goal/i);
    click(/^set weekly goal/i);
    click(/in progress/i);
    fireEvent.change(screen.getByLabelText('Progress'),{target:{value:'completed'}});
    click(/post check-in/i);
    expect(screen.getByRole('button',{name:/completed/i})).toBeVisible();
    click(/close chat/i);
    click(/discover someone else/i);
    await waitFor(()=>expect(screen.queryByText('Anika')).not.toBeInTheDocument());
    await screen.findByRole('button',{name:/show skipped again/i});
    click(/show skipped again/i);
    await screen.findByText('Anika');
    expect(requests).not.toHaveBeenCalled();
  });

  it('protects the minimum age and keeps the goal when navigating back', () => {
    render(<App/>);
    fireEvent.click(screen.getByText('Co-founder'));
    fireEvent.click(screen.getByText('Continue'));
    const age = screen.getByLabelText('Age');
    fireEvent.change(age,{target:{value:'12'}});
    expect(age).toBeInvalid();
    fireEvent.click(screen.getByText('Back'));
    expect(screen.getByLabelText('Your goal')).toHaveValue(goals[1].example);
  });
});
