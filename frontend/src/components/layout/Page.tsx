import { useEffect, useRef, type ReactNode } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router';

interface MainProps {
  children: ReactNode;
  className?: string;
}

/**
 * The main part of a page. After a navigation inside the app it takes the focus, so that keyboard
 * and screen reader users start at the new content. After a page load it does not: the browser
 * starts at the top then, where the skip link is.
 */
export function Main({ children, className = '' }: MainProps) {
  const element = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const isGoingBack = useRef(false);
  const navigationType = useNavigationType();
  useEffect(() => {
    isGoingBack.current = navigationType === NavigationType.Pop;
  });
  useEffect(() => {
    // Going back keeps the browser's own scroll position.
    if (!isGoingBack.current) window.scrollTo(0, 0);
    const hasUsedPage = navigator.userActivation?.hasBeenActive ?? true;
    // Fields with autofocus come first.
    if (hasUsedPage && !element.current?.contains(document.activeElement)) {
      element.current?.focus({ preventScroll: true });
    }
  }, [pathname]);
  return (
    <main ref={element} id="main" tabIndex={-1} className={className}>
      {children}
    </main>
  );
}

export function SkipLink() {
  return (
    <a
      href="#main"
      className="sr-only z-10 rounded-md bg-surface font-semibold focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4 focus:py-3"
    >
      Skip to content
    </a>
  );
}

export function PageTitle({ children }: { children: string }) {
  return (
    <>
      <title>{`${children} | NexaCRM`}</title>
      <h1 className="text-[1.75rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">
        {children}
      </h1>
    </>
  );
}
