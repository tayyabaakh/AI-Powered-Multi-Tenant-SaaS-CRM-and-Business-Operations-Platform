import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { ConfirmDelete } from '../../components/ui/ConfirmDelete';
import { Loading } from '../../components/ui/Loading';
import { Pagination } from '../../components/ui/Pagination';
import { Section } from '../../components/ui/Section';
import { ErrorState } from '../../components/ui/StateMessage';
import { formatMoment } from '../../lib/format-date';
import { useMemberLabels } from '../customers/use-customers';
import { useDealContext } from '../deals/use-deals';
import { useRefreshRecords } from '../organizations/use-refresh-records';
import { canCreateNotes, canEditNote } from './note-permissions';
import { NoteForm } from './NoteForm';
import { createNote, deleteNote, updateNote, type Note } from './notes-api';
import { useNotes } from './use-notes';

interface NotesSectionProps {
  customerId: string;
  /** On the page of a deal: only its own notes. */
  dealId?: string;
}

export function NotesSection({ customerId, dealId = '' }: NotesSectionProps) {
  const { client, organizationId, basePath: dealsPath, role, userId } = useDealContext();
  const members = useMemberLabels();
  const refresh = useRefreshRecords();
  const [page, setPage] = useState(1);
  const query = useNotes({ customerId, dealId, page });
  /** The ID of the note in the form, or `new`. */
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  // What had the focus is gone afterwards, so continue from the heading.
  const close = (done = ''): void => {
    setEditing(null);
    setMessage(done);
    heading.current?.focus();
  };
  const open = (id: string): void => {
    setEditing(id);
    setMessage('');
  };
  const isChanged = ({ createdAt, updatedAt }: Note): boolean =>
    Date.parse(updatedAt) - Date.parse(createdAt) > 1000;
  // Notes need no title, so buttons name the time instead.
  const nameOf = ({ title, createdAt }: Note): string =>
    title ? `the note ${title}` : `the note of ${formatMoment(createdAt)}`;
  const author = (id: string): string => members.get(id) ?? '';

  const content = (() => {
    if (query.isPending) return <Loading label="Loading notes…" shape="lines" />;
    if (query.isError) {
      return (
        <ErrorState
          title="The notes did not load"
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      );
    }
    const { notes, pagination } = query.data;
    if (notes.length === 0 && pagination.total > 0) {
      return (
        <p className="py-3 text-muted">
          There are no notes on this page any more.
          <button
            type="button"
            onClick={() => setPage(1)}
            className="ml-1 min-h-11 font-semibold text-pine underline underline-offset-4"
          >
            Go to the first page
          </button>
        </p>
      );
    }
    if (notes.length === 0 && editing !== 'new') {
      return (
        <p className="py-3 text-muted">
          {canCreateNotes(role)
            ? 'No notes yet. Write down what the next person should know.'
            : 'No notes yet.'}
        </p>
      );
    }
    return (
      <>
        <ul aria-busy={query.isPlaceholderData}>
          {notes.map((note) => (
            <li key={note.id} className="border-b border-line last:border-0">
              {editing === note.id ? (
                <NoteForm
                  label={`Edit ${nameOf(note)}`}
                  note={note}
                  customerId={dealId ? undefined : customerId}
                  submitLabel="Save note"
                  pendingLabel="Saving note…"
                  onCancel={() => close()}
                  onSubmit={async (changes) => {
                    if (Object.keys(changes).length > 0) {
                      await updateNote(client, organizationId, note.id, changes);
                      await refresh();
                    }
                    close('The note was saved.');
                  }}
                />
              ) : (
                <article className="py-4">
                  {note.title && <h3 className="font-bold wrap-anywhere">{note.title}</h3>}
                  <p className="max-w-prose wrap-anywhere whitespace-pre-line">{note.content}</p>
                  <p className="mt-2 text-sm wrap-anywhere text-muted">
                    {author(note.createdBy)}, {formatMoment(note.createdAt)}
                    {isChanged(note) && `, changed ${formatMoment(note.updatedAt)}`}
                    {!dealId && note.deal && (
                      <>
                        {', about '}
                        <Link to={`${dealsPath}/${note.deal.id}`} className="underline">
                          {note.deal.title}
                        </Link>
                      </>
                    )}
                  </p>
                  {canEditNote(role, userId, note) && (
                    <div className="mt-3 flex flex-wrap gap-3">
                      <Button
                        variant="secondary"
                        aria-label={`Edit ${nameOf(note)}`}
                        onClick={() => open(note.id)}
                      >
                        Edit
                      </Button>
                      <ConfirmDelete
                        label="Delete"
                        accessibleLabel={`Delete ${nameOf(note)}`}
                        question={`Delete ${nameOf(note)}?`}
                        consequence="This cannot be undone."
                        onDelete={async () => {
                          await deleteNote(client, organizationId, note.id);
                          await refresh();
                          close('The note was deleted.');
                        }}
                      />
                    </div>
                  )}
                </article>
              )}
            </li>
          ))}
        </ul>
        <Pagination label="Notes" pagination={pagination} onChange={setPage} />
      </>
    );
  })();

  return (
    <Section
      title="Notes"
      headingRef={heading}
      action={
        canCreateNotes(role) &&
        query.isSuccess &&
        editing !== 'new' && (
          <Button variant="secondary" onClick={() => open('new')}>
            Add note
          </Button>
        )
      }
    >
      <p role="status" className={message ? 'mt-2 font-semibold text-pine' : undefined}>
        {message}
      </p>
      {editing === 'new' && (
        <NoteForm
          label="Add a note"
          customerId={dealId ? undefined : customerId}
          submitLabel="Add note"
          pendingLabel="Adding note…"
          onCancel={() => close()}
          onSubmit={async (values) => {
            await createNote(client, organizationId, {
              ...values,
              customerId,
              ...(dealId && { dealId }),
            });
            await refresh();
            // Newest first, so this is where the new one is.
            setPage(1);
            close('The note was added.');
          }}
        />
      )}
      {content}
    </Section>
  );
}
