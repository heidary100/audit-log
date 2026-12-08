import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FilterPanel } from './FilterPanel.js';

describe('FilterPanel', () => {
  it('renders the filters inline on desktop', () => {
    render(
      <FilterPanel isDesktop>
        <p>Filter fields</p>
      </FilterPanel>,
    );
    expect(screen.getByText('Filter fields')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
  });

  it('opens on a narrow viewport, moves focus in, closes on Escape and restores focus', () => {
    render(
      <FilterPanel isDesktop={false}>
        <p>Filter fields</p>
      </FilterPanel>,
    );
    const trigger = screen.getByRole('button', { name: 'Filters' });
    const panel = screen.getByLabelText('Event filters panel');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();
    expect(panel).toHaveFocus();

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();
    expect(trigger).toHaveFocus();
  });

  it('closes again from the trigger and ignores unrelated keys', () => {
    render(
      <FilterPanel isDesktop={false}>
        <p>Filter fields</p>
      </FilterPanel>,
    );
    const trigger = screen.getByRole('button', { name: 'Filters' });
    const panel = screen.getByLabelText('Event filters panel');

    fireEvent.click(trigger);
    fireEvent.keyDown(panel, { key: 'Tab' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
