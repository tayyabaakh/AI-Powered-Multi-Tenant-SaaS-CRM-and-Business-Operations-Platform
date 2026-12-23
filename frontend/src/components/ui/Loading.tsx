import { useEffect, useState } from 'react';

const bar = 'rounded-sm bg-line motion-safe:animate-pulse';
const box = 'rounded-md border border-line bg-surface';

function Rows({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) => (
    <div key={index} className="flex items-center gap-8 border-b border-line py-4 last:border-0">
      <div className={`h-4 flex-1 ${bar}`} />
      <div className={`h-4 w-20 ${bar}`} />
      <div className={`hidden h-4 w-28 md:block ${bar}`} />
    </div>
  ));
}

/** Roughly what will appear, so that the page does not jump when it does. */
const SHAPES = {
  list: (
    <div className={`${box} px-4`}>
      <Rows count={6} />
    </div>
  ),
  record: (
    <>
      <div className={`h-8 w-64 max-w-full ${bar}`} />
      <div className={`mt-3 h-4 w-40 ${bar}`} />
      <div className="mt-10 grid gap-6 lg:grid-cols-2">
        {[0, 1].map((column) => (
          <div key={column} className={`${box} px-6 py-3`}>
            <Rows count={5} />
          </div>
        ))}
      </div>
    </>
  ),
  lines: <Rows count={3} />,
};

interface LoadingProps {
  label: string;
  /** Without a shape: the label itself, for places that may show anything. */
  shape?: keyof typeof SHAPES;
}

/** Appears only after a moment, so that fast answers do not make the page flicker. */
export function Loading({ label, shape }: LoadingProps) {
  const [isVisible, setIsVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsVisible(true), 200);
    return () => clearTimeout(timer);
  }, []);
  if (shape) {
    return (
      <div>
        <p role="status" className="sr-only">
          {isVisible && label}
        </p>
        {isVisible && <div aria-hidden="true">{SHAPES[shape]}</div>}
      </div>
    );
  }
  return (
    <div role="status" className="flex items-center gap-3 py-6 text-muted">
      {isVisible && (
        <>
          <span
            aria-hidden="true"
            className="size-4 rounded-full border-2 border-line-strong border-t-transparent motion-safe:animate-spin"
          />
          {label}
        </>
      )}
    </div>
  );
}
