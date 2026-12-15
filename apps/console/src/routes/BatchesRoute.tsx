import { Search } from 'lucide-react';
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
  useTranslation,
  type Translate,
} from '../i18n/LanguageContext.js';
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
  'h-9 w-full rounded-lg border border-input bg-card px-2.5 font-mono text-xs text-foreground shadow-2xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring';

function producerError(value: string, t: Translate): string | undefined {
  if (value.length === 0) return t('batches.producerRequired');
  if (!isValidProducerId(value)) {
    return t('batches.producerInvalid');
  }
  return undefined;
}

function batchError(value: string, t: Translate): string | undefined {
  if (value.length === 0) return t('batches.batchRequired');
  if (!isCanonicalUuid(value)) {
    return t('batches.batchInvalid');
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
  const { t } = useTranslation();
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
    const producerMessage = producerError(producerId, t);
    const batchMessage = batchError(batchId, t);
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
      aria-label={t('batches.formLabel')}
      className="mb-5 rounded-xl border border-border bg-card p-5 shadow-2xs"
      onSubmit={submit}
      noValidate
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${formId}-producer`}
            className="text-xs font-medium text-muted-foreground"
          >
            {t('batches.producerLabel')}
          </label>
          <input
            id={`${formId}-producer`}
            type="text"
            dir="ltr"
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
              className="text-xs font-medium text-destructive"
            >
              {errors.producer}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${formId}-batch`}
            className="text-xs font-medium text-muted-foreground"
          >
            {t('batches.batchLabel')}
          </label>
          <input
            id={`${formId}-batch`}
            type="text"
            dir="ltr"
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
              className="text-xs font-medium text-destructive"
            >
              {errors.batch}
            </p>
          ) : null}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3.5">
        <p className="max-w-xl text-[11px] leading-relaxed text-muted-foreground">
          {t('batches.shareNote')}
        </p>
        <Button type="submit">
          <Search width={14} height={14} aria-hidden="true" />
          <span>{t('batches.submit')}</span>
        </Button>
      </div>
    </form>
  );
}

/** Shareable derived batch-result lookup and presentation. */
export function BatchesRoute() {
  const { producerId, batchId } = useParams<{
    producerId: string;
    batchId: string;
  }>();
  const { t } = useTranslation();
  const hasLookup = producerId !== undefined && batchId !== undefined;
  const lookup =
    producerId !== undefined &&
    batchId !== undefined &&
    isValidProducerId(producerId) &&
    isCanonicalUuid(batchId)
      ? { producerId, batchId }
      : null;

  return (
    <section className="mx-auto max-w-5xl">
      <PageHeader
        title={t('batches.title')}
        description={t('batches.description')}
      />

      <BatchLookupForm
        key={`lookup-${producerId ?? ''}/${batchId ?? ''}`}
        initialProducerId={producerId ?? ''}
        initialBatchId={batchId ?? ''}
      />

      {!hasLookup ? (
        <EmptyState
          title={t('batches.emptyTitle')}
          description={t('batches.emptyDescription')}
        />
      ) : null}

      {hasLookup && lookup === null ? (
        <ErrorState
          title={t('batches.invalidTitle')}
          message={t('batches.invalidMessage')}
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
  const { t } = useTranslation();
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
              : t('batches.unexpectedError'),
        });
      });

    return () => controller.abort();
  }, [client, producerId, batchId, reloadKey, dataEpoch, t]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  return (
    <>
      {state.status === 'loading' ? (
        <LoadingState label={t('batches.loading')} variant="batch" />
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
          title={t('batches.notFoundTitle')}
          description={t('batches.notFoundDescription')}
        />
      ) : null}

      {state.status === 'rate-limited' ? (
        <RateLimitedState error={state.error} onRetry={retry} />
      ) : null}

      {state.status === 'malformed' ? (
        <ErrorState
          title={t('batches.malformedTitle')}
          message={t('batches.malformedMessage')}
          onRetry={retry}
        />
      ) : null}

      {state.status === 'error' ? (
        <ErrorState
          title={t('batches.errorTitle')}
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
