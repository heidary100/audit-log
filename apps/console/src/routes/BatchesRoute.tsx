import {
  useCallback,
  useEffect,
  useId,
  useState,
  type FormEvent,
} from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ApiError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
} from '../api/errors.js';
import { useAuth } from '../auth/AuthContext.js';
import { PageHeader } from '../components/layout/PageHeader.js';
import { AuthFailureState } from '../components/states/AuthFailureState.js';
import { EmptyState } from '../components/states/EmptyState.js';
import { ErrorState } from '../components/states/ErrorState.js';
import { LoadingState } from '../components/states/LoadingState.js';
import { UnauthorizedState } from '../components/states/UnauthorizedState.js';
import { Button } from '../components/ui/Button.js';
import { BatchResultView } from '../features/batches/BatchResultView.js';
import { RateLimitedState } from '../features/events/RateLimitedState.js';
import {
  isBatchResultResponse,
  isValidProducerId,
} from '../lib/batch-result.js';
import { isCanonicalUuid } from '../lib/event-response.js';
import type { BatchResult } from '../api/types.js';

type BatchState =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'unauthorized' }
  | { status: 'not-found' }
  | { status: 'rate-limited'; error: RateLimitedError }
  | { status: 'malformed' }
  | { status: 'error'; message: string }
  | { status: 'ready'; result: BatchResult };

const INPUT_CLASS =
  'h-9 w-full rounded-md border border-border bg-background px-2 font-mono text-sm text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

function producerError(value: string): string | undefined {
  if (value.length === 0) return 'Enter the producer identifier.';
  if (!isValidProducerId(value)) {
    return 'The producer identifier must be 1–64 lowercase letters, digits or dashes and start with a letter or digit.';
  }
  return undefined;
}

function batchError(value: string): string | undefined {
  if (value.length === 0) return 'Enter the batch UUID.';
  if (!isCanonicalUuid(value)) {
    return 'The batch identifier must be a canonical lowercase UUID.';
  }
  return undefined;
}

function BatchLookupForm({
  initialProducerId,
  initialBatchId,
}: {
  readonly initialProducerId: string;
  readonly initialBatchId: string;
}) {
  const navigate = useNavigate();
  const formId = useId();
  const [producerId, setProducerId] = useState(initialProducerId);
  const [batchId, setBatchId] = useState(initialBatchId);
  const [errors, setErrors] = useState<{
    producer?: string;
    batch?: string;
  }>({});

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: { producer?: string; batch?: string } = {};
    const producerMessage = producerError(producerId);
    const batchMessage = batchError(batchId);
    if (producerMessage !== undefined) next.producer = producerMessage;
    if (batchMessage !== undefined) next.batch = batchMessage;
    setErrors(next);
    if (producerMessage !== undefined || batchMessage !== undefined) return;
    navigate(
      `/batches/${encodeURIComponent(producerId)}/${encodeURIComponent(batchId)}`,
    );
  }

  return (
    <form
      aria-label="Batch lookup"
      className="mb-4 rounded-lg border border-border bg-card p-4"
      onSubmit={submit}
      noValidate
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${formId}-producer`}
            className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
          >
            Producer ID
          </label>
          <input
            id={`${formId}-producer`}
            type="text"
            className={INPUT_CLASS}
            value={producerId}
            placeholder="admin-console"
            aria-invalid={errors.producer !== undefined}
            aria-describedby={
              errors.producer !== undefined
                ? `${formId}-producer-error`
                : undefined
            }
            onChange={(event) => {
              setProducerId(event.target.value);
              setErrors((current) => {
                const next = { ...current };
                delete next.producer;
                return next;
              });
            }}
          />
          {errors.producer !== undefined ? (
            <p
              id={`${formId}-producer-error`}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.producer}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor={`${formId}-batch`}
            className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
          >
            Batch ID
          </label>
          <input
            id={`${formId}-batch`}
            type="text"
            className={INPUT_CLASS}
            value={batchId}
            placeholder="00000000-0000-4000-8000-000000000000"
            aria-invalid={errors.batch !== undefined}
            aria-describedby={
              errors.batch !== undefined ? `${formId}-batch-error` : undefined
            }
            onChange={(event) => {
              setBatchId(event.target.value);
              setErrors((current) => {
                const next = { ...current };
                delete next.batch;
                return next;
              });
            }}
          />
          {errors.batch !== undefined ? (
            <p
              id={`${formId}-batch-error`}
              role="alert"
              className="text-xs text-destructive"
            >
              {errors.batch}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-3">
        <Button type="submit">Look up batch</Button>
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">
        The lookup is shareable: both identifiers are encoded in the URL. Batch
        results are derived at request time; there is no batch list.
      </p>
    </form>
  );
}

/** Shareable derived batch-result lookup and presentation. */
export function BatchesRoute() {
  const { producerId, batchId } = useParams<{
    producerId: string;
    batchId: string;
  }>();
  const hasLookup = producerId !== undefined && batchId !== undefined;
  const lookup =
    producerId !== undefined &&
    batchId !== undefined &&
    isValidProducerId(producerId) &&
    isCanonicalUuid(batchId)
      ? { producerId, batchId }
      : null;

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Batch result"
        description="Read-only derived batch outcome from stored events and attributed rejections."
      />

      <BatchLookupForm
        key={`lookup-${producerId ?? ''}/${batchId ?? ''}`}
        initialProducerId={producerId ?? ''}
        initialBatchId={batchId ?? ''}
      />

      {!hasLookup ? (
        <EmptyState
          title="Look up a batch"
          description="Enter the trusted producer identifier and the canonical batch UUID to see the derived result. There is no batch list."
        />
      ) : null}

      {hasLookup && lookup === null ? (
        <ErrorState
          title="Invalid batch lookup"
          message="The producer or batch identifier in this URL is not canonical, so no request was sent to the audit API. Correct the values above and look up the batch again."
        />
      ) : null}

      {lookup !== null ? (
        <BatchResultLoader
          key={`result-${lookup.producerId}/${lookup.batchId}`}
          producerId={lookup.producerId}
          batchId={lookup.batchId}
        />
      ) : null}
    </section>
  );
}

function BatchResultLoader({
  producerId,
  batchId,
}: {
  readonly producerId: string;
  readonly batchId: string;
}) {
  const { client, logout, login, isDevelopmentBypass, dataEpoch } = useAuth();
  const [state, setState] = useState<BatchState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });

    client
      .getBatchResult(producerId, batchId, controller.signal)
      .then((value: unknown) => {
        if (controller.signal.aborted) return;
        if (!isBatchResultResponse(value)) {
          setState({ status: 'malformed' });
          return;
        }
        setState({ status: 'ready', result: value });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ForbiddenError) {
          setState({ status: 'forbidden' });
          return;
        }
        if (error instanceof UnauthorizedError) {
          setState({ status: 'unauthorized' });
          return;
        }
        if (error instanceof NotFoundError) {
          setState({ status: 'not-found' });
          return;
        }
        if (error instanceof RateLimitedError) {
          setState({ status: 'rate-limited', error });
          return;
        }
        setState({
          status: 'error',
          message:
            error instanceof ApiError
              ? error.message
              : 'Unexpected error while loading the batch result.',
        });
      });

    return () => controller.abort();
  }, [client, producerId, batchId, reloadKey, dataEpoch]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  return (
    <>
      {state.status === 'loading' ? (
        <LoadingState label="Loading batch result…" />
      ) : null}

      {state.status === 'forbidden' ? (
        <UnauthorizedState onRetry={retry} onSignOut={logout} />
      ) : null}

      {state.status === 'unauthorized' ? (
        <AuthFailureState
          isDevelopmentBypass={isDevelopmentBypass}
          onSignIn={login}
          onSignOut={logout}
        />
      ) : null}

      {state.status === 'not-found' ? (
        <EmptyState
          title="Batch not found"
          description="No stored items or attributed rejections were found for this producer and batch. Correct the identifiers above and try again."
        />
      ) : null}

      {state.status === 'rate-limited' ? (
        <RateLimitedState error={state.error} onRetry={retry} />
      ) : null}

      {state.status === 'malformed' ? (
        <ErrorState
          title="Unexpected batch response"
          message="The audit API returned a response that is not a batch result. No batch data was displayed."
          onRetry={retry}
        />
      ) : null}

      {state.status === 'error' ? (
        <ErrorState
          title="Could not load the batch result"
          message={state.message}
          onRetry={retry}
        />
      ) : null}

      {state.status === 'ready' ? (
        <BatchResultView result={state.result} />
      ) : null}
    </>
  );
}
