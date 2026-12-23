import { useRef, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { ConfirmDelete } from '../../components/ui/ConfirmDelete';
import { Loading } from '../../components/ui/Loading';
import { Pagination } from '../../components/ui/Pagination';
import { Section } from '../../components/ui/Section';
import { ErrorState } from '../../components/ui/StateMessage';
import { ContactForm } from './ContactForm';
import { createContact, deleteContact, updateContact, type Contact } from './customers-api';
import { useContacts, useCustomerCache, useCustomerContext } from './use-customers';

interface ContactsSectionProps {
  customerId: string;
  canEdit: boolean;
  canDelete: boolean;
}

const fullName = ({ firstName, lastName }: Contact): string => `${firstName} ${lastName}`;

export function ContactsSection({ customerId, canEdit, canDelete }: ContactsSectionProps) {
  const { client, organizationId } = useCustomerContext();
  const cache = useCustomerCache();
  const [page, setPage] = useState(1);
  const query = useContacts(customerId, page);
  /** The ID of the contact in the form, or `new`. */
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

  const content = (() => {
    if (query.isPending) return <Loading label="Loading contacts…" shape="lines" />;
    if (query.isError) {
      return (
        <ErrorState
          title="The contacts did not load"
          error={query.error}
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      );
    }
    const { contacts, pagination } = query.data;
    if (contacts.length === 0 && editing !== 'new') {
      return (
        <p className="py-3 text-muted">
          {pagination.total > 0
            ? 'There are no contacts on this page any more.'
            : canEdit
              ? 'No contacts yet. Add the people you talk to at this customer.'
              : 'No contacts yet.'}
          {pagination.total > 0 && (
            <button
              type="button"
              onClick={() => setPage(1)}
              className="ml-1 min-h-11 font-semibold text-pine underline underline-offset-4"
            >
              Go to the first page
            </button>
          )}
        </p>
      );
    }
    return (
      <>
        <ul>
          {contacts.map((contact) => (
            <li key={contact.id} className="border-b border-line last:border-0">
              {editing === contact.id ? (
                <ContactForm
                  label={`Edit ${fullName(contact)}`}
                  contact={contact}
                  submitLabel="Save contact"
                  pendingLabel="Saving contact…"
                  onCancel={() => close()}
                  onSubmit={async (changes) => {
                    if (Object.keys(changes).length > 0) {
                      await updateContact(client, organizationId, contact.id, changes);
                      await cache.contactsChanged();
                    }
                    close('The contact was saved.');
                  }}
                />
              ) : (
                <div className="py-4">
                  <div className="break-words">
                    <h3 className="font-bold">{fullName(contact)}</h3>
                    {contact.jobTitle && <p className="text-muted">{contact.jobTitle}</p>}
                    {contact.email && (
                      <p>
                        <a href={`mailto:${contact.email}`} className="text-pine underline">
                          {contact.email}
                        </a>
                      </p>
                    )}
                    {contact.phone && <p>{contact.phone}</p>}
                  </div>
                  {(canEdit || canDelete) && (
                    <div className="mt-3 flex flex-wrap gap-3">
                      {canEdit && (
                        <Button
                          variant="secondary"
                          aria-label={`Edit ${fullName(contact)}`}
                          onClick={() => open(contact.id)}
                        >
                          Edit
                        </Button>
                      )}
                      {canDelete && (
                        <ConfirmDelete
                          label="Delete"
                          accessibleLabel={`Delete ${fullName(contact)}`}
                          question={`Delete ${fullName(contact)}?`}
                          consequence="This cannot be undone."
                          onDelete={async () => {
                            await deleteContact(client, organizationId, contact.id);
                            await cache.contactsChanged();
                            close(`${fullName(contact)} was deleted.`);
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <Pagination label="Contacts" pagination={pagination} onChange={setPage} />
      </>
    );
  })();

  return (
    <Section
      title="Contacts"
      headingRef={heading}
      action={
        canEdit &&
        query.isSuccess &&
        editing !== 'new' && (
          <Button variant="secondary" onClick={() => open('new')}>
            Add contact
          </Button>
        )
      }
    >
      <p role="status" className={message ? 'mt-2 font-semibold text-pine' : undefined}>
        {message}
      </p>
      {editing === 'new' && (
        <ContactForm
          label="Add a contact"
          submitLabel="Add contact"
          pendingLabel="Adding contact…"
          onCancel={() => close()}
          onSubmit={async (values) => {
            const contact = await createContact(client, organizationId, customerId, values);
            await cache.contactsChanged();
            close(`${fullName(contact)} was added.`);
          }}
        />
      )}
      {content}
    </Section>
  );
}
