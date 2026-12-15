import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { AuditEvent, StoredEvent } from '../../api/types.js';
import { EventDetailView } from './EventDetailView.js';

const BATCH_ID = '99999999-9999-4999-8999-999999999999';

const fullEvent: AuditEvent = {
  schemaVersion: '1.0',
  eventId: '11111111-1111-4111-8111-111111111111',
  occurredAt: '2026-12-05T09:50:00.000Z',
  source: { product: 'admin-console', environment: 'production' },
  category: 'ENTITY',
  action: 'UPDATE',
  outcome: 'SUCCESS',
  actor: {
    type: 'USER',
    id: 'actor-1',
    identifier: 'j.doe',
    displayName: 'J Doe',
  },
  entity: { type: 'user', id: 'entity-1', label: 'Synthetic User' },
  change: {
    before: { status: 'active' },
    after: { status: 'disabled', apiKey: '[REDACTED]' },
  },
  error: { code: 'E_SYNTHETIC', message: 'Synthetic failure' },
  context: { requestId: 'request-1' },
  metadata: { origin: 'test' },
  batch: { batchId: BATCH_ID, sequence: 0, total: 2 },
};

function stored(overrides: Partial<StoredEvent> = {}): StoredEvent {
  return {
    receivedAt: '2026-12-05T09:50:00.311Z',
    producerId: 'admin-console',
    redactionApplied: true,
    redactedPaths: ['/change/after/apiKey'],
    event: fullEvent,
    ...overrides,
  };
}

function renderView(value: StoredEvent, timeZone?: string) {
  return render(
    <MemoryRouter>
      <EventDetailView stored={value} {...(timeZone !== undefined ? { timeZone } : {})} />
    </MemoryRouter>,
  );
}

describe('EventDetailView', () => {
  it('presents the envelope, classification and every populated section', () => {
    renderView(stored(), 'UTC');

    expect(
      screen.getByRole('region', { name: 'Stored envelope' }),
    ).toBeInTheDocument();
    expect(screen.getByText(fullEvent.eventId)).toBeInTheDocument();
    expect(screen.getByText('2026-12-05T09:50:00.311Z')).toBeInTheDocument();
    expect(screen.getAllByText('admin-console')).toHaveLength(2);
    expect(screen.getByText('Redaction applied')).toBeInTheDocument();
    expect(screen.getByText('/change/after/apiKey')).toBeInTheDocument();
    expect(
      screen.getByText(/Sensitive payload values were masked before storage/i).closest('section'),
    ).toHaveAttribute('aria-labelledby', 'event-redaction-banner');

    expect(screen.getByText('1.0')).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.getByText('ENTITY')).toBeInTheDocument();
    expect(screen.getByText('UPDATE')).toBeInTheDocument();
    expect(screen.getByText('SUCCESS')).toBeInTheDocument();

    expect(screen.getByText('USER')).toBeInTheDocument();
    expect(screen.getByText('actor-1')).toBeInTheDocument();
    expect(screen.getByText('j.doe')).toBeInTheDocument();
    expect(screen.getByText('J Doe')).toBeInTheDocument();
    expect(screen.getByText('user')).toBeInTheDocument();
    expect(screen.getByText('entity-1')).toBeInTheDocument();
    expect(screen.getByText('Synthetic User')).toBeInTheDocument();

    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('After')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText('disabled')).toBeInTheDocument();
    expect(screen.getAllByText('masked').length).toBeGreaterThanOrEqual(1);

    expect(screen.getByText('E_SYNTHETIC')).toBeInTheDocument();
    expect(screen.getByText('Synthetic failure')).toBeInTheDocument();
    expect(screen.getByText('request-1')).toBeInTheDocument();
    expect(screen.getByText('test')).toBeInTheDocument();

    const link = screen.getByRole('link', {
      name: 'Open the derived batch result',
    });
    expect(link).toHaveAttribute(
      'href',
      `/batches/admin-console/${BATCH_ID}`,
    );
    expect(screen.getByText('0')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();

    const classification = screen.getByRole('region', {
      name: 'Classification',
    });
    const actor = screen.getByRole('region', { name: 'Actor' });
    expect(
      classification.compareDocumentPosition(actor) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('renders explicit fallbacks for a legacy minimal stored event', () => {
    const legacy: StoredEvent = {
      receivedAt: '2026-12-05T09:50:00.311Z',
      producerId: 'legacy-producer',
      redactionApplied: false,
      redactedPaths: [],
      event: {
        schemaVersion: '1.0',
        eventId: '22222222-2222-4222-8222-222222222222',
      } as AuditEvent,
    };
    renderView(legacy);

    expect(screen.getByText('No redaction applied')).toBeInTheDocument();
    expect(screen.getByText('No values were masked in this event.')).toBeInTheDocument();
    expect(
      screen.getByText(/Payload values were not masked/),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The actor was not recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The entity was not recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No change was recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The error was not recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The context was not recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The metadata was not recorded for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('This event is not part of a batch.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open the derived batch result' }),
    ).toBeNull();
    expect(screen.getAllByText('Not recorded').length).toBeGreaterThan(0);
  });

  it('states null values explicitly instead of treating them as absent', () => {
    renderView(
      stored({
        event: {
          ...fullEvent,
          actor: null,
          entity: null,
          change: null,
          error: null,
          context: null,
          metadata: null,
          batch: null,
        } as unknown as AuditEvent,
        redactionApplied: true,
        redactedPaths: [],
      }),
      'UTC',
    );

    expect(
      screen.getByText('The actor is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The entity is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The change is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The error is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The context is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The metadata is explicitly null for this event.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('This event is not part of a batch.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('No redacted paths were returned.'),
    ).toBeInTheDocument();
  });

  it('handles unexpected but JSON-safe optional shapes without crashing', () => {
    renderView(
      stored({
        event: {
          schemaVersion: { version: 1 },
          eventId: '33333333-3333-4333-8333-333333333333',
          occurredAt: 42,
          source: 'source-as-string',
          category: { future: true },
          action: false,
          outcome: 'PARTIAL',
          actor: { type: false, id: 7, identifier: 9, displayName: 0 },
          entity: 'entity-as-string',
          change: 'not-an-object',
          error: [],
          context: 'plain context string',
          metadata: {},
          batch: 'batch-as-string',
        } as unknown as AuditEvent,
      }),
      'UTC',
    );

    expect(screen.getAllByText('Unexpected value').length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('false').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('PARTIAL')).toBeInTheDocument();
    expect(
      screen.getByText('The entity has an unexpected shape.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The error has an unexpected shape.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The batch reference has an unexpected shape.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('The change has an unexpected shape.'),
    ).toBeInTheDocument();
    expect(screen.getByText('plain context string')).toBeInTheDocument();
    expect(screen.getByText('{}')).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open the derived batch result' }),
    ).toBeNull();
  });

  it('handles an unexpected actor shape and error message variants', () => {
    const { rerender } = renderView(
      stored({
        event: {
          ...fullEvent,
          actor: 'actor-as-string',
          error: { code: 'E_NULL_MESSAGE', message: null },
        } as unknown as AuditEvent,
      }),
      'UTC',
    );
    expect(
      screen.getByText('The actor has an unexpected shape.'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Error' })).getByText(
        'Explicitly null',
      ),
    ).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({
            event: {
              ...fullEvent,
              actor: { type: 'USER' },
              error: { code: 'E_ODD_MESSAGE', message: 42 },
            } as unknown as AuditEvent,
          })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(
      within(screen.getByRole('region', { name: 'Error' })).getByText(
        'Unexpected value',
      ),
    ).toBeInTheDocument();
  });

  it('does not use an internal batch id or invent a batch link', () => {
    renderView(
      stored({
        event: {
          ...fullEvent,
          entity: { type: 'user', id: null, label: 42, name: 'ignored-name' },
          batch: { id: 'internal-only' },
        } as unknown as AuditEvent,
      }),
      'UTC',
    );
    expect(
      screen.queryByRole('link', { name: 'Open the derived batch result' }),
    ).toBeNull();
    expect(screen.queryByText('internal-only')).toBeNull();
    expect(screen.queryByText('ignored-name')).toBeNull();
    expect(screen.queryByText('Entity label')).toBeNull();
    expect(
      screen.getByText(
        'No usable batch reference was returned, so no batch link is offered.',
      ),
    ).toBeInTheDocument();
  });

  it('marks a redacted actor identifier and handles absent identifiers', () => {
    const { rerender } = renderView(
      stored({
        event: {
          ...fullEvent,
          actor: { type: 'USER', id: 'actor-1', identifier: '[REDACTED]' },
        },
      }),
      'UTC',
    );
    const actorRegion = screen.getByRole('region', { name: 'Actor' });
    expect(within(actorRegion).getByText('masked')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({ event: { ...fullEvent, actor: { type: 'USER' } } })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(within(actorRegion).getAllByText('Not recorded').length).toBeGreaterThanOrEqual(1);

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({
            event: {
              ...fullEvent,
              actor: {
                type: 'USER',
                identifier: null,
              } as unknown as NonNullable<AuditEvent['actor']>,
            },
          })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(
      within(screen.getByRole('region', { name: 'Actor' })).getByText(
        'Explicitly null',
      ),
    ).toBeInTheDocument();
  });

  it('shows an error code without inventing a missing message', () => {
    renderView(
      stored({
        event: { ...fullEvent, error: { code: 'E_NO_MESSAGE' } },
      }),
      'UTC',
    );
    expect(screen.getByText('E_NO_MESSAGE')).toBeInTheDocument();
    expect(screen.getByText('No message provided')).toBeInTheDocument();
  });

  it('renders an attempted-only change without inventing before/after', () => {
    renderView(
      stored({
        event: {
          ...fullEvent,
          change: { attempted: { action: 'delete' } },
        },
      }),
      'UTC',
    );
    expect(screen.getByText('Attempted')).toBeInTheDocument();
    expect(screen.queryByText('Before')).toBeNull();
    expect(screen.queryByText('After')).toBeNull();
    expect(screen.getByText('delete')).toBeInTheDocument();
  });

  it('states when a change object has no snapshots', () => {
    renderView(
      stored({ event: { ...fullEvent, change: {} } }),
      'UTC',
    );
    expect(
      screen.getByText(
        'A change object was returned without before, after or attempted values.',
      ),
    ).toBeInTheDocument();
  });

  it('does not render a batch link for a non-canonical batch ID', () => {
    renderView(
      stored({
        event: {
          ...fullEvent,
          batch: { batchId: 'not-a-uuid', sequence: 1, total: 2 },
        } as unknown as AuditEvent,
      }),
      'UTC',
    );
    expect(
      screen.queryByRole('link', { name: 'Open the derived batch result' }),
    ).toBeNull();
    expect(screen.getByText('not-a-uuid')).toBeInTheDocument();
  });

  it('uses neutral styling for FAILURE and unknown event outcomes', () => {
    const { rerender } = renderView(
      stored({ event: { ...fullEvent, outcome: 'FAILURE' } }),
      'UTC',
    );
    expect(screen.getByText('FAILURE')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({ event: { ...fullEvent, outcome: 'SOMETHING_NEW' } })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(screen.getByText('SOMETHING_NEW')).toBeInTheDocument();
  });

  it('handles absent, null and non-string received timestamps', () => {
    const envelope = (): HTMLElement =>
      screen.getByRole('region', { name: 'Stored envelope' });

    const { rerender } = renderView(
      stored({ receivedAt: undefined as unknown as string }),
      'UTC',
    );
    expect(within(envelope()).getByText('Not recorded')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({ receivedAt: null as unknown as string })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(within(envelope()).getByText('Explicitly null')).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({ receivedAt: null as unknown as string })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(
      within(screen.getByRole('region', { name: 'Stored envelope' })).getByText(
        'Explicitly null',
      ),
    ).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <EventDetailView
          stored={stored({ receivedAt: 42 as unknown as string })}
          timeZone="UTC"
        />
      </MemoryRouter>,
    );
    expect(within(envelope()).getByText('Unexpected value')).toBeInTheDocument();
  });

  it('handles a non-object event payload without crashing', () => {
    renderView(
      stored({ event: [] as unknown as AuditEvent }),
      'UTC',
    );
    expect(
      screen.getByRole('region', { name: 'Stored envelope' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Not recorded').length).toBeGreaterThan(0);
  });

  it('uses the browser timezone when none is injected', () => {
    renderView(stored());
    expect(screen.getByText(fullEvent.eventId)).toBeInTheDocument();
  });

  it('expands and collapses change and JSON sections via toolbar actions', () => {
    renderView(
      stored({
        event: {
          ...fullEvent,
          change: { before: { nested: { a: 1 } }, after: { nested: { a: 2 } } },
          context: { nested: { trace: 't1' } },
        },
      }),
      'UTC',
    );

    const expandButtons = screen.getAllByRole('button', { name: 'Expand all' });
    const collapseButtons = screen.getAllByRole('button', { name: 'Collapse all' });
    for (const button of expandButtons) fireEvent.click(button);
    expect(screen.getByText('t1').closest('details')?.open).toBe(true);

    for (const button of collapseButtons) fireEvent.click(button);
    expect(screen.getByText('t1').closest('details')?.open).toBe(false);
  });
});
