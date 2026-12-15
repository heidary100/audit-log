import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import { Timestamp } from './Timestamp.js';

describe('Timestamp', () => {
  it('renders a readable value and preserves the exact stored value', () => {
    render(
      <Timestamp value="2026-12-05T09:50:00.000Z" timeZone="UTC" />,
    );
    const time = screen.getByText(/Dec 5, 2026/);
    expect(time).toHaveAttribute('dateTime', '2026-12-05T09:50:00.000Z');
    expect(time).toHaveAttribute('title', '2026-12-05T09:50:00.000Z');
    expect(screen.getByText('2026-12-05T09:50:00.000Z')).toBeInTheDocument();
  });

  it('formats the readable value in Persian while keeping the stored instant', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <Timestamp value="2026-12-05T09:50:00.000Z" timeZone="UTC" />
      </LanguageProvider>,
    );
    expect(screen.getByText(/۱۴ آذر ۱۴۰۵/)).toBeInTheDocument();
    expect(screen.getByText('2026-12-05T09:50:00.000Z')).toBeInTheDocument();
  });

  it('supports compact stacked table rendering with LTR UTC preservation', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <Timestamp value="2026-12-05T09:50:00.000Z" timeZone="UTC" compact />
      </LanguageProvider>,
    );
    expect(screen.getByText(/۱۴ آذر ۱۴۰۵/)).toBeInTheDocument();
    const utc = screen.getByText('2026-12-05T09:50:00.000Z');
    expect(utc).toHaveAttribute('dir', 'ltr');
  });

  it('keeps absent, null and unexpected values distinct', () => {
    const { rerender } = render(<Timestamp value={undefined} timeZone="UTC" />);
    expect(screen.getByText('Not recorded')).toBeInTheDocument();

    rerender(<Timestamp value={null} timeZone="UTC" />);
    expect(screen.getByText('Explicitly null')).toBeInTheDocument();

    rerender(<Timestamp value={42} timeZone="UTC" />);
    expect(screen.getByText('Unexpected value')).toBeInTheDocument();
  });
});
