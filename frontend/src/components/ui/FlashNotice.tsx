import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Notice } from './Notice';

/** What the previous page has just done. Pass it with `navigate(path, { state: flash('…') })`. */
export function FlashNotice() {
  const location = useLocation();
  const navigate = useNavigate();
  const message = (location.state as { flash?: string } | null)?.flash;
  const [shown, setShown] = useState<{ message: string; pathname: string } | null>(null);

  useEffect(() => {
    if (!message) return;
    setShown({ message, pathname: location.pathname });
    // Forget it, so that a reload or the back button does not announce it again.
    void navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [message, location.pathname, location.search, navigate]);

  if (shown?.pathname !== location.pathname) return null;
  return (
    <div className="mb-6">
      <Notice>{shown.message}</Notice>
    </div>
  );
}
