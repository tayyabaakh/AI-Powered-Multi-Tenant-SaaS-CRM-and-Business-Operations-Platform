import { Component, type ReactNode } from 'react';
import { Button } from '../components/ui/Button';
import { StateMessage } from '../components/ui/StateMessage';

/** The last resort for a bug while rendering, instead of an empty page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { hasFailed: boolean }> {
  override state = { hasFailed: false };

  static getDerivedStateFromError(): { hasFailed: boolean } {
    return { hasFailed: true };
  }

  override render(): ReactNode {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <div className="mx-auto max-w-3xl px-5 py-10">
        <StateMessage
          role="alert"
          title="NexaCRM stopped working"
          action={<Button onClick={() => window.location.reload()}>Reload the page</Button>}
        >
          Changes you had not saved are lost. If this happens again, tell your administrator what
          you were doing.
        </StateMessage>
      </div>
    );
  }
}
