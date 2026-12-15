import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import { JsonViewer } from './JsonViewer.js';

describe('JsonViewer', () => {
  it('translates summaries and redaction markers in Persian', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <JsonViewer value={{ secret: '[REDACTED]' }} label="metadata" />
        <JsonViewer value={['a']} />
      </LanguageProvider>,
    );
    expect(screen.getByText('پنهان‌شده')).toBeInTheDocument();
    expect(screen.getByText('metadata (1 فیلد)')).toBeInTheDocument();
    expect(screen.getByText('آرایه (1 مورد)')).toBeInTheDocument();
  });
  it('renders strings, numbers, booleans and null as inert text', () => {
    const { container } = render(
      <div>
        <JsonViewer value={'<script>alert("x")</script>'} label="Payload" />
        <JsonViewer value={42} />
        <JsonViewer value={false} />
        <JsonViewer value={null} />
      </div>,
    );

    expect(screen.getByText('<script>alert("x")</script>')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('false')).toBeInTheDocument();
    expect(screen.getByText('null')).toBeInTheDocument();
  });

  it('marks exact [REDACTED] values as masked without reconstructing them', () => {
    render(<JsonViewer value="[REDACTED]" label="apiKey" />);
    expect(screen.getByText('masked')).toBeInTheDocument();
    expect(screen.getByText('[REDACTED]')).toBeInTheDocument();
  });

  it('renders nested objects with their keys and labels, open at the first level', () => {
    render(
      <JsonViewer
        value={{ username: 'synthetic', roles: ['operator'], metadata: null }}
        label="before"
      />,
    );

    expect(screen.getByText('before (3 fields)')).toBeInTheDocument();
    expect(screen.getByText('username')).toBeInTheDocument();
    expect(screen.getByText('synthetic')).toBeInTheDocument();
    expect(screen.getByText('roles')).toBeInTheDocument();
    expect(screen.getByText('Array (1 item)')).toBeInTheDocument();
    expect(screen.getByText('metadata')).toBeInTheDocument();
    expect(screen.getAllByText('null')).toHaveLength(1);
  });

  it('closes nested disclosures below the first level', () => {
    render(<JsonViewer value={{ nested: { secret: 'value' } }} />);
    const details = screen.getByText('secret').closest('details');
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
  });

  it('renders empty arrays and objects explicitly', () => {
    render(
      <div>
        <JsonViewer value={[]} />
        <JsonViewer value={{}} />
      </div>,
    );
    expect(screen.getByText('[]')).toBeInTheDocument();
    expect(screen.getByText('{}')).toBeInTheDocument();
  });

  it('uses plural summaries and the provided array label', () => {
    render(<JsonViewer value={[1, 2]} label="attempted" />);
    expect(screen.getByText('attempted (2 items)')).toBeInTheDocument();
  });

  it('shows a safe fallback for a non-JSON value', () => {
    render(<JsonViewer value={undefined} />);
    expect(
      screen.getByText('Value can no longer be displayed.'),
    ).toBeInTheDocument();
  });

  it('supports explicit expandMode all and none', () => {
    const { rerender } = render(
      <JsonViewer value={{ nested: { secret: 'value' } }} expandMode="all" />,
    );
    expect(screen.getByText('secret').closest('details')?.open).toBe(true);

    rerender(
      <JsonViewer value={{ nested: { secret: 'value' } }} expandMode="none" />,
    );
    expect(screen.getByText('nested').closest('details')?.open).toBe(false);
  });
});
