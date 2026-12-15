import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { BatchResult } from '../../api/types.js';
import { BatchResultView } from './BatchResultView.js';

function result(overrides: Partial<BatchResult> = {}): BatchResult {
  return {
    producerId: 'admin-console',
    batchId: '99999999-9999-4999-8999-999999999999',
    status: 'COMPLETE',
    declaredTotal: 2,
    observedCount: 2,
    succeededCount: 1,
    failedCount: 1,
    missingCount: 0,
    overallOutcome: 'PARTIAL',
    integrityIssues: [],
    firstOccurredAt: '2026-12-05T09:00:00.000Z',
    lastOccurredAt: '2026-12-05T09:10:00.000Z',
    firstReceivedAt: '2026-12-05T09:00:01.000Z',
    lastReceivedAt: '2026-12-05T09:10:01.000Z',
    ...overrides,
  };
}

function renderView(value: BatchResult, timeZone?: string) {
  return render(
    <BatchResultView
      result={value}
      {...(timeZone !== undefined ? { timeZone } : {})}
    />,
  );
}

describe('BatchResultView', () => {
  it('presents a complete partial batch with counts, outcome and timestamps', () => {
    renderView(result(), 'UTC');

    expect(screen.getByText('COMPLETE')).toBeInTheDocument();
    expect(screen.getByText('PARTIAL')).toBeInTheDocument();
    expect(screen.getAllByText('admin-console').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(result().batchId)).toBeInTheDocument();
    expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('No integrity issue was reported.')).toBeInTheDocument();
    expect(screen.getAllByText(/Dec 5, 2026/).length).toBe(4);
    expect(screen.getByText('2026-12-05T09:00:00.000Z')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows SUCCESS and FAILURE outcomes with their own variants', () => {
    const { rerender } = renderView(
      result({ overallOutcome: 'SUCCESS' }),
      'UTC',
    );
    expect(screen.getByText('SUCCESS')).toBeInTheDocument();

    rerender(<BatchResultView result={result({ overallOutcome: 'FAILURE' })} timeZone="UTC" />);
    expect(screen.getByText('FAILURE')).toBeInTheDocument();
  });

  it('does not show an outcome for in-progress and incomplete batches', () => {
    const { rerender } = renderView(
      result({
        status: 'IN_PROGRESS',
        observedCount: 1,
        succeededCount: 1,
        failedCount: 0,
        missingCount: 1,
        overallOutcome: null,
      }),
      'UTC',
    );
    expect(screen.getByText('IN_PROGRESS')).toBeInTheDocument();
    expect(
      screen.getByText(/not defined for a batch that is still in progress/),
    ).toBeInTheDocument();

    rerender(
      <BatchResultView
        result={result({
          status: 'INCOMPLETE',
          observedCount: 1,
          succeededCount: 0,
          failedCount: 1,
          missingCount: 1,
          overallOutcome: null,
        })}
        timeZone="UTC"
      />,
    );
    expect(screen.getByText('INCOMPLETE')).toBeInTheDocument();
  });

  it('suppresses the outcome for an integrity error and lists issues in order', () => {
    renderView(
      result({
        status: 'INTEGRITY_ERROR',
        declaredTotal: null,
        missingCount: null,
        overallOutcome: null,
        integrityIssues: [
          {
            code: 'DUPLICATE_SEQUENCE',
            count: 2,
            detail: 'Two stored items claimed sequence 0.',
          },
          { code: 'FUTURE_CODE', count: 1 },
          { count: 3 } as unknown as BatchResult['integrityIssues'][number],
          'future-issue-string' as unknown as BatchResult['integrityIssues'][number],
        ],
      }),
      'UTC',
    );

    expect(screen.getByText('INTEGRITY_ERROR')).toBeInTheDocument();
    expect(
      screen.getByText(/suppressed by the integrity issues below/),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Not determined').length).toBe(2);
    expect(screen.getByText('DUPLICATE_SEQUENCE')).toBeInTheDocument();
    expect(screen.getByText('Two stored items claimed sequence 0.')).toBeInTheDocument();
    expect(screen.getByText('FUTURE_CODE (unrecognized)')).toBeInTheDocument();
    expect(screen.getAllByText('Unrecognized integrity issue').length).toBe(2);
    const issues = screen.getByRole('region', { name: 'Integrity issues' });
    const items = within(issues).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('DUPLICATE_SEQUENCE');
    expect(items[1]).toHaveTextContent('FUTURE_CODE');
    expect(items[2]).toHaveTextContent('Unrecognized integrity issue');
    expect(items[3]).toHaveTextContent('Unrecognized integrity issue');
  });

  it('handles an unknown status and an unknown complete outcome neutrally', () => {
    const { rerender } = renderView(
      result({
        status: 'FUTURE_STATUS',
        overallOutcome: null,
      }),
      'UTC',
    );
    expect(screen.getByText('FUTURE_STATUS')).toBeInTheDocument();
    expect(
      screen.getByText(/not shown for an unrecognized status/),
    ).toBeInTheDocument();

    rerender(
      <BatchResultView
        result={result({ overallOutcome: 'FUTURE_OUTCOME' })}
        timeZone="UTC"
      />,
    );
    expect(screen.getByText('FUTURE_OUTCOME')).toBeInTheDocument();
  });

  it('does not treat Object.prototype keys as known statuses', () => {
    renderView(result({ status: 'constructor' }), 'UTC');
    expect(screen.getByText('constructor')).toBeInTheDocument();
    expect(
      screen.getByText(/not recognized by this console version/),
    ).toBeInTheDocument();
  });

  it('handles a non-string complete outcome without inferring a result', () => {
    renderView(
      result({ overallOutcome: 42 as unknown as BatchResult['overallOutcome'] }),
      'UTC',
    );
    expect(
      screen.getByText('The returned overall outcome has an unexpected shape.'),
    ).toBeInTheDocument();
  });

  it('states when a complete batch has no overall outcome', () => {
    renderView(result({ overallOutcome: null }), 'UTC');
    expect(
      screen.getByText(
        'The API did not return an overall outcome for this complete batch.',
      ),
    ).toBeInTheDocument();
  });

  it('shows safe count fallbacks and the consistency warning', () => {
    renderView(
      result({
        declaredTotal: undefined as unknown as number,
        observedCount: Number.NaN,
        succeededCount: '1' as unknown as number,
        failedCount: null as unknown as number,
        missingCount: null,
      }),
      'UTC',
    );

    const counts = screen.getByRole('region', { name: 'Counts' });
    expect(within(counts).getAllByText('Unexpected value').length).toBe(3);
    expect(within(counts).getAllByText('Not determined').length).toBe(2);
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Observed, succeeded and failed counts are not all non-null integers.',
    );
    expect(
      screen.getByText(/Values are displayed as returned/),
    ).toBeInTheDocument();
  });

  it('shows explicit timestamp fallbacks and an unexpected timestamp value', () => {
    const value = result({
      firstOccurredAt: null,
      firstReceivedAt: 42 as unknown as string,
      lastReceivedAt: null,
    });
    delete value.lastOccurredAt;
    renderView(value, 'UTC');

    const timestamps = screen.getByRole('region', { name: 'Timestamps' });
    expect(within(timestamps).getAllByText('Explicitly null').length).toBe(2);
    expect(within(timestamps).getByText('Not recorded')).toBeInTheDocument();
    expect(within(timestamps).getByText('Unexpected value')).toBeInTheDocument();
  });

  it('warns when an integrity-error batch returns no issues', () => {
    renderView(
      result({
        status: 'INTEGRITY_ERROR',
        overallOutcome: null,
        integrityIssues: [],
      }),
      'UTC',
    );
    expect(screen.getByText('No integrity issue was reported.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'must return at least one integrity issue',
    );
  });

  it('does not infer identity from unexpected identifier shapes', () => {
    renderView(
      result({
        producerId: 42 as unknown as string,
        batchId: '',
      }),
      'UTC',
    );
    expect(screen.getAllByText('Unexpected value').length).toBe(2);
  });

  it('uses the browser timezone when none is injected', () => {
    renderView(result());
    expect(screen.getByText(result().batchId)).toBeInTheDocument();
  });

  it('renders partition bar strictly from returned counts and omits it when denominator is zero', () => {
    const { rerender } = renderView(
      result({
        declaredTotal: 5,
        observedCount: 2,
        succeededCount: 1,
        failedCount: 1,
        missingCount: 3,
      }),
      'UTC',
    );
    expect(screen.getByTestId('batch-partition-bar')).toBeInTheDocument();

    rerender(
      <BatchResultView
        result={result({
          status: 'COMPLETE',
          declaredTotal: 0,
          observedCount: 0,
          succeededCount: 0,
          failedCount: 0,
          missingCount: 0,
          overallOutcome: 'SUCCESS',
        })}
        timeZone="UTC"
      />,
    );
    expect(screen.queryByTestId('batch-partition-bar')).toBeNull();
  });
});
