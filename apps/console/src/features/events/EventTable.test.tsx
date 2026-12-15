import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { StoredEvent } from '../../api/types.js';
import { LanguageProvider } from '../../i18n/LanguageContext.js';
import { EventTable } from './EventTable.js';

const event: StoredEvent = {
  receivedAt: '2026-12-05T09:50:00.311Z',
  producerId: 'admin-console',
  redactionApplied: false,
  redactedPaths: [],
  event: {
    schemaVersion: '1.0',
    eventId: '11111111-1111-4111-8111-111111111111',
    occurredAt: '2026-12-05T09:50:00.000Z',
    source: { product: 'admin-console', environment: 'development' },
    category: 'ENTITY',
    action: 'UPDATE',
    outcome: 'FUTURE_OUTCOME',
    actor: {
      type: 'USER',
      id: 'actor-id-1',
      identifier: 'must-not-appear-in-list',
    },
    entity: { type: 'user', id: 'entity-id-1', label: 'Synthetic User' },
  },
};

describe('EventTable', () => {
  it('renders a semantic table with actor type/ID and never the identifier', () => {
    render(
      <MemoryRouter>
        <EventTable items={[event]} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Actor type')).toBeInTheDocument();
    expect(screen.getByText('USER')).toBeInTheDocument();
    expect(screen.getByText('actor-id-1')).toBeInTheDocument();
    expect(screen.queryByText('must-not-appear-in-list')).toBeNull();
    expect(screen.getByText('FUTURE_OUTCOME')).toBeInTheDocument();
    expect(screen.getByText('user · entity-id-1')).toBeInTheDocument();
    expect(screen.getByText('admin-console / development')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: event.event.eventId })).toHaveAttribute(
      'href',
      `/events/${event.event.eventId}`,
    );
  });

  it('renders the entity type alone when its ID is null or absent', () => {
    const nullId: StoredEvent = {
      ...event,
      event: {
        ...event.event,
        eventId: '88888888-8888-4888-8888-888888888888',
        entity: { type: 'user', id: null },
      },
    };
    const absentId: StoredEvent = {
      ...event,
      event: {
        ...event.event,
        eventId: '99999999-9999-4999-8999-999999999999',
        entity: { type: 'user' },
      },
    };
    render(
      <MemoryRouter>
        <EventTable items={[nullId, absentId]} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('user')).toHaveLength(2);
  });

  it('renders a fallback for legacy rows with a missing or partial source', () => {
    const legacy = (eventId: string, source: unknown): StoredEvent =>
      ({
        ...event,
        event: {
          schemaVersion: '1.0',
          eventId,
          occurredAt: '2026-12-05T09:50:00.000Z',
          ...(source === undefined ? {} : { source }),
          category: 'ENTITY',
          action: 'UPDATE',
          outcome: 'SUCCESS',
        },
      }) as unknown as StoredEvent;

    render(
      <MemoryRouter>
        <EventTable
          items={[
            legacy('33333333-3333-4333-8333-333333333333', null),
            legacy('44444444-4444-4444-8444-444444444444', { product: 42 }),
            legacy('55555555-5555-4555-8555-555555555555', { product: 'x' }),
            legacy('66666666-6666-4666-8666-666666666666', 'not-an-object'),
            legacy('77777777-7777-4777-8777-777777777777', undefined),
          ]}
        />
      </MemoryRouter>,
    );

    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row).toHaveTextContent('—');
    }
  });

  it('uses explicit fallbacks for absent actor/entity data', () => {
    const eventWithoutActor = { ...event.event };
    delete eventWithoutActor.actor;
    const withoutDetails: StoredEvent = {
      ...event,
      event: {
        ...eventWithoutActor,
        entity: null,
        eventId: '22222222-2222-4222-8222-222222222222',
      },
    };
    render(
      <MemoryRouter>
        <EventTable items={[withoutDetails]} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
  });

  it('renders Solar Hijri timestamps in Persian mode and outcome icons for SUCCESS/FAILURE', () => {
    const failedEvent: StoredEvent = {
      ...event,
      event: {
        ...event.event,
        eventId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        outcome: 'FAILURE',
      },
    };
    const succeededEvent: StoredEvent = {
      ...event,
      event: {
        ...event.event,
        eventId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        outcome: 'SUCCESS',
      },
    };
    render(
      <LanguageProvider initialLanguage="fa">
        <MemoryRouter>
          <EventTable items={[succeededEvent, failedEvent]} timeZone="UTC" />
        </MemoryRouter>
      </LanguageProvider>,
    );
    expect(screen.getAllByText(/۱۴ آذر ۱۴۰۵/)).toHaveLength(2);
    expect(screen.getByText('SUCCESS')).toBeInTheDocument();
    expect(screen.getByText('FAILURE')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'کپی شناسه رویداد' }),
    ).toHaveLength(2);
  });
});
