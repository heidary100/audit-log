import { Link } from 'react-router-dom';
import { PageHeader } from '../components/layout/PageHeader.js';
import { EmptyState } from '../components/states/EmptyState.js';

export function NotFoundRoute() {
  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader title="Not found" description="The requested page does not exist." />
      <EmptyState
        title="Nothing here"
        description="The page you were looking for is not part of the console."
        action={
          <Link
            to="/events"
            className="text-sm font-medium text-primary underline-offset-2 hover:underline"
          >
            Go to audit events
          </Link>
        }
      />
    </section>
  );
}
