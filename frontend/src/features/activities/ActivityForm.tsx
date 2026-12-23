import { zodResolver } from '@hookform/resolvers/zod';
import type { FormEvent } from 'react';
import { useController, useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { Notice } from '../../components/ui/Notice';
import { SelectField } from '../../components/ui/SelectField';
import { TextAreaField } from '../../components/ui/TextAreaField';
import { TextField } from '../../components/ui/TextField';
import {
  ACTIVITY_PRIORITIES,
  ACTIVITY_PRIORITY_LABELS,
  ACTIVITY_STATUS_LABELS,
  ACTIVITY_STATUSES,
  ACTIVITY_TYPE_LABELS,
  ACTIVITY_TYPES,
} from '../../lib/activity-options';
import { fromLocalInput, toLocalInput } from '../../lib/format-date';
import { showFormError } from '../../lib/form-errors';
import { canManageAll } from '../customers/customer-permissions';
import { CustomerPicker } from '../customers/CustomerPicker';
import { useAllContacts, useMemberLabels } from '../customers/use-customers';
import { useCustomerDeals } from '../deals/use-deals';
import type { Activity, ActivityInput } from './activities-api';
import {
  activityFormSchema,
  INCOMPLETE_DUE_TIME,
  type ActivityFormValues,
} from './activity-schemas';
import { useActivityContext } from './use-activities';

interface ActivityFormProps {
  /** Left out when adding an activity. */
  activity?: Activity;
  /** Chosen in advance when adding. */
  customerId?: string;
  dealId?: string;
  submitLabel: string;
  pendingLabel: string;
  cancelTo: string;
  /** Receives only the fields that were changed. */
  onSubmit: (changes: ActivityInput) => Promise<void>;
}

const FIELDS = [
  'title',
  'type',
  'customerId',
  'contactId',
  'dealId',
  'dueAt',
  'priority',
  'status',
  'assignedTo',
  'description',
] as const;
const OPTIONAL = ['contactId', 'dealId', 'dueAt', 'assignedTo', 'description'] as const;

const toOptions = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

export function ActivityForm({
  activity,
  customerId = '',
  dealId = '',
  submitLabel,
  pendingLabel,
  cancelTo,
  onSubmit,
}: ActivityFormProps) {
  const { role, userId } = useActivityContext();
  const members = useMemberLabels();
  const canAssign = canManageAll(role);
  const form = useForm<ActivityFormValues>({
    resolver: zodResolver(activityFormSchema),
    defaultValues: {
      title: activity?.title ?? '',
      type: activity?.type ?? 'task',
      customerId: activity?.customerId ?? customerId,
      contactId: activity?.contactId ?? '',
      dealId: activity?.dealId ?? dealId,
      dueAt: activity?.dueAt ? toLocalInput(activity.dueAt) : '',
      priority: activity?.priority ?? 'medium',
      status: activity?.status ?? 'pending',
      assignedTo: activity ? (activity.assignedTo ?? '') : userId,
      description: activity?.description ?? '',
    },
  });
  const { control } = form;
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const chosenCustomer = form.watch('customerId');
  const contacts = useAllContacts(chosenCustomer);
  const deals = useCustomerDeals(chosenCustomer);
  // Controlled, so that a choice made in advance shows as soon as its options are loaded.
  const contact = useController({ control, name: 'contactId' });
  const deal = useController({ control, name: 'dealId' });
  const assignee = useController({ control, name: 'assignedTo' });

  const save = form.handleSubmit(async (values) => {
    const isSent = (name: (typeof FIELDS)[number]): boolean => {
      // People and deals belong to one customer, so they are chosen anew with it.
      if (activity && (name === 'contactId' || name === 'dealId')) {
        return Boolean(dirtyFields[name] || dirtyFields.customerId);
      }
      // What was chosen in advance is not a change, but needed.
      const isGiven = name === 'type' || name === 'customerId' || name === 'dealId';
      if (!activity && (isGiven || (name === 'assignedTo' && canAssign))) return true;
      return Boolean(dirtyFields[name]);
    };
    const changes: ActivityInput = Object.fromEntries(
      FIELDS.filter(isSent).map((name) => [name, values[name]]),
    );
    for (const name of OPTIONAL) if (changes[name] === '') changes[name] = null;
    if (changes.dueAt) changes.dueAt = fromLocalInput(changes.dueAt);
    try {
      await onSubmit(changes);
    } catch (error) {
      showFormError(form, FIELDS, error);
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    // The browser reports a day without a time as blank, which would lose the day unnoticed.
    const due = event.currentTarget.elements.namedItem('dueAt') as HTMLInputElement;
    if (due.validity.badInput) {
      event.preventDefault();
      form.setError('dueAt', { message: INCOMPLETE_DUE_TIME }, { shouldFocus: true });
      return;
    }
    void save(event);
  };

  const choiceHint = (query: typeof contacts | typeof deals, nothing: string) => {
    if (chosenCustomer === '') return 'Choose a customer first.';
    if (query.isPending) return 'Loading…';
    return query.data?.length === 0 && nothing;
  };
  return (
    <form noValidate onSubmit={submit} className="mt-8 max-w-md space-y-5">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <TextField
        label="Title"
        autoComplete="off"
        hint="What there is to do, for example Send the revised offer."
        error={errors.title?.message}
        {...form.register('title')}
      />
      <div className="grid grid-cols-2 items-start gap-4">
        <SelectField
          label="Type"
          error={errors.type?.message}
          options={toOptions(ACTIVITY_TYPES, ACTIVITY_TYPE_LABELS)}
          {...form.register('type')}
        />
        <SelectField
          label="Priority"
          error={errors.priority?.message}
          options={toOptions(ACTIVITY_PRIORITIES, ACTIVITY_PRIORITY_LABELS)}
          {...form.register('priority')}
        />
      </div>
      <TextField
        type="datetime-local"
        label="Due (optional)"
        error={errors.dueAt?.message}
        {...form.register('dueAt')}
      />
      <CustomerPicker
        label="Customer"
        placeholder="Type to find a customer"
        value={chosenCustomer}
        error={errors.customerId?.message}
        onChange={(id) => {
          if (id === chosenCustomer) return;
          form.setValue('customerId', id, {
            shouldDirty: true,
            shouldValidate: form.formState.isSubmitted,
          });
          form.setValue('contactId', '', { shouldDirty: true });
          form.setValue('dealId', '', { shouldDirty: true });
        }}
      />
      <SelectField
        label="Contact (optional)"
        error={
          contacts.isError
            ? 'The contacts did not load. Choose the customer again to retry.'
            : errors.contactId?.message
        }
        hint={choiceHint(contacts, 'This customer has no contacts yet.')}
        options={[
          { value: '', label: 'Nobody' },
          ...(contacts.data ?? []).map(({ id, firstName, lastName, jobTitle }) => ({
            value: id,
            label: `${firstName} ${lastName}${jobTitle ? `, ${jobTitle}` : ''}`,
          })),
        ]}
        {...contact.field}
      />
      <SelectField
        label="Deal (optional)"
        error={
          deals.isError
            ? 'The deals did not load. Choose the customer again to retry.'
            : errors.dealId?.message
        }
        hint={choiceHint(deals, 'This customer has no deals yet.')}
        options={[
          { value: '', label: 'None' },
          ...(deals.data ?? []).map(({ id, title }) => ({ value: id, label: title })),
        ]}
        {...deal.field}
      />
      {canAssign && (
        <SelectField
          label="Assigned to"
          error={errors.assignedTo?.message}
          hint={members.size > 1 && 'Colleagues are shown by role and joining date.'}
          options={[
            { value: '', label: 'Nobody' },
            ...[...members].map(([value, label]) => ({ value, label })),
          ]}
          {...assignee.field}
        />
      )}
      {activity && (
        <SelectField
          label="Status"
          error={errors.status?.message}
          options={toOptions(ACTIVITY_STATUSES, ACTIVITY_STATUS_LABELS)}
          {...form.register('status')}
        />
      )}
      <TextAreaField
        label="Description (optional)"
        error={errors.description?.message}
        {...form.register('description')}
      />
      {!canAssign && !activity && (
        <p className="text-muted">This activity will be assigned to you.</p>
      )}
      <div className="flex flex-wrap gap-3 pt-1">
        <Button type="submit" pendingLabel={isSubmitting && pendingLabel}>
          {submitLabel}
        </Button>
        <Link to={cancelTo} className={buttonClass('secondary')}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
