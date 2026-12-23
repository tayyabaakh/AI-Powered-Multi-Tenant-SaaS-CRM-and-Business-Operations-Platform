import { Link } from 'react-router';
import { Main, SkipLink } from '../components/layout/Page';
import { buttonClass } from '../components/ui/button-class';
import { Logo } from '../components/ui/Logo';
import { StateMessage } from '../components/ui/StateMessage';

export function NotFoundMessage() {
  return (
    <>
      <title>Page not found | NexaCRM</title>
      <StateMessage
        title="This page does not exist"
        action={
          <Link to="/" className={buttonClass('primary')}>
            Go to the start page
          </Link>
        }
      >
        Check the address, or start again from the beginning.
      </StateMessage>
    </>
  );
}

/** For everyone, signed in or not. */
export function NotFoundPage() {
  return (
    <div className="min-h-dvh">
      <SkipLink />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex min-h-17 max-w-3xl items-center px-5 text-pine">
          <Logo />
        </div>
      </header>
      <Main className="mx-auto max-w-3xl px-5 py-10">
        <NotFoundMessage />
      </Main>
    </div>
  );
}
