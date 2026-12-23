import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { Notice } from '../../components/ui/Notice';
import { SelectField } from '../../components/ui/SelectField';
import { TextAreaField } from '../../components/ui/TextAreaField';
import { TextField } from '../../components/ui/TextField';
import {
  DEAL_CURRENCIES,
  DEAL_STAGE_LABELS,
  DEAL_STAGES,
  isClosedStage,
  STAGE_PROBABILITY,
} from '../../lib/deal-pipeline';
import { today } from '../../lib/format-date';
import { showFormError } from '../../lib/form-errors';
import { canManageAll } from '../customers/customer-permissions';
import { CustomerPicker } from '../customers/CustomerPicker';
import type { Contact } from '../customers/customers-api';
import { useAllContacts, useMemberLabels } from '../customers/use-customers';
import { canMoveDeal } from './deal-permissions';
import { dealFormSchema, type DealFormValues } from './deal-schemas';
import type { Deal, DealInput } from './deals-api';
import { useDealContext } from './use-deals';

interface DealFormProps {
  /** Left out when creating a deal. */
  deal?: Deal;
  /** Chosen in advance when creating. */
  customerId?: string;
  submitLabel: string;
  pendingLabel: string;
  cancelTo: string;
  /** Receives only the fields that were changed. */
  onSubmit: (changes: DealInput) => Promise<void>;
}

const FIELDS = [
  'title',
  'customerId',
  'contactId',
  'description',
  'value',
  'currency',
  'stage',
  'probability',
  'expectedCloseDate',
  'actualCloseDate',
  'assignedTo',
] as const;
const OPTIONAL = ['contactId', 'description', 'expectedCloseDate', 'assignedTo'] as const;

export function DealForm({
  deal,
  customerId = '',
  submitLabel,
  pendingLabel,
  cancelTo,
  onSubmit,
}: DealFormProps) {
  const { role, userId } = useDealContext();
  const members = useMemberLabels();
  const canAssign = canManageAll(role);
  const canMove = !deal || canMoveDeal(role, userId, deal);
  const form = useForm<DealFormValues>({
    resolver: zodResolver(dealFormSchema),
    defaultValues: {
      title: deal?.title ?? '',
      customerId: deal?.customerId ?? customerId,
      contactId: deal?.contactId ?? '',
      description: deal?.description ?? '',
      value: deal?.value ?? '',
      currency: deal?.currency ?? DEAL_CURRENCIES[0],
      stage: deal?.stage ?? 'lead',
      probability: String(deal?.probability ?? STAGE_PROBABILITY.lead),
      expectedCloseDate: deal?.expectedCloseDate ?? '',
      actualCloseDate: deal?.actualCloseDate ?? '',
      assignedTo: deal?.assignedTo ?? '',
    },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const [stage, chosenCustomer] = form.watch(['stage', 'customerId']);
  const isClosed = isClosedStage(stage);
  const contacts = useAllContacts(chosenCustomer);

  // Until the others are loaded, the present contact is the only choice.
  const present = deal?.contact && deal.customerId === chosenCustomer ? [deal.contact] : [];
  const contactChoices: Array<Pick<Contact, 'id' | 'firstName' | 'lastName'> & Partial<Contact>> =
    contacts.data ?? present;

  const submit = form.handleSubmit(async (values) => {
    const isSent = (name: (typeof FIELDS)[number]): boolean => {
      // The API works out what follows from the stage, so name it only where it has a choice.
      if (name === 'probability')
        return !isClosed && Boolean(dirtyFields.probability || dirtyFields.stage);
      if (name === 'actualCloseDate')
        return isClosed && Boolean(dirtyFields.actualCloseDate || dirtyFields.stage);
      if (name === 'contactId')
        return Boolean(dirtyFields.contactId || (deal && dirtyFields.customerId));
      // A customer that was chosen in advance is not a change, but needed.
      return Boolean(dirtyFields[name]) || (!deal && name === 'customerId');
    };
    const { probability, ...text } = values;
    const changes: DealInput = Object.fromEntries(
      FIELDS.filter(isSent).map((name) => [
        name,
        name === 'probability' ? Number(probability) : text[name],
      ]),
    );
    for (const name of OPTIONAL) if (changes[name] === '') changes[name] = null;
    try {
      await onSubmit(changes);
    } catch (error) {
      showFormError(form, FIELDS, error);
    }
  });

  return (
    <form noValidate onSubmit={submit} className="mt-8 max-w-md space-y-5">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <TextField
        label="Title"
        autoComplete="off"
        hint="What the sale is about, for example Annual contract."
        error={errors.title?.message}
        {...form.register('title')}
      />
      <CustomerPicker
        label="Customer"
        placeholder="Type to find a customer"
        value={chosenCustomer}
        error={errors.customerId?.message}
        hint={
          deal &&
          chosenCustomer !== deal.customerId &&
          'The activities and notes of this deal move to the new customer too.'
        }
        onChange={(id) => {
          if (id === chosenCustomer) return;
          form.setValue('customerId', id, {
            shouldDirty: true,
            shouldValidate: form.formState.isSubmitted,
          });
          // People belong to one customer.
          form.setValue('contactId', '', { shouldDirty: true });
        }}
      />
      <SelectField
        label="Contact (optional)"
        error={
          contacts.isError
            ? 'The contacts did not load. Choose the customer again to retry.'
            : errors.contactId?.message
        }
        hint={
          chosenCustomer === ''
            ? 'Choose a customer first.'
            : contacts.data?.length === 0 && 'This customer has no contacts yet.'
        }
        options={[
          { value: '', label: 'Nobody' },
          ...contactChoices.map(({ id, firstName, lastName, jobTitle }) => ({
            value: id,
            label: `${firstName} ${lastName}${jobTitle ? `, ${jobTitle}` : ''}`,
          })),
        ]}
        {...form.register('contactId')}
      />
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-start gap-4">
        <TextField
          label="Value"
          inputMode="decimal"
          autoComplete="off"
          error={errors.value?.message}
          {...form.register('value')}
        />
        <SelectField
          label="Currency"
          error={errors.currency?.message}
          options={[...new Set([...(deal ? [deal.currency] : []), ...DEAL_CURRENCIES])].map(
            (value) => ({ value, label: value }),
          )}
          {...form.register('currency')}
        />
      </div>
      {canMove ? (
        <SelectField
          label="Stage"
          error={errors.stage?.message}
          options={DEAL_STAGES.map((value) => ({ value, label: DEAL_STAGE_LABELS[value] }))}
          {...form.register('stage', {
            onChange: () => {
              const next = form.getValues('stage');
              form.setValue('probability', String(STAGE_PROBABILITY[next]), { shouldDirty: true });
              if (isClosedStage(next) && !form.getValues('actualCloseDate')) {
                form.setValue('actualCloseDate', today(), { shouldDirty: true });
              }
            },
          })}
        />
      ) : (
        <p className="text-muted">
          The stage is {DEAL_STAGE_LABELS[stage]}. Your role cannot reopen this deal.
        </p>
      )}
      {isClosed ? (
        <TextField
          type="date"
          label="Closed on"
          max={today()}
          hint={`The probability of ${DEAL_STAGE_LABELS[stage]} is always ${STAGE_PROBABILITY[stage]}%.`}
          error={errors.actualCloseDate?.message}
          {...form.register('actualCloseDate')}
        />
      ) : (
        <TextField
          label="Probability in percent"
          inputMode="numeric"
          autoComplete="off"
          hint="How likely the sale is. Changing the stage suggests a usual value."
          error={errors.probability?.message}
          {...form.register('probability')}
        />
      )}
      <TextField
        type="date"
        label="Expected close date (optional)"
        error={errors.expectedCloseDate?.message}
        {...form.register('expectedCloseDate')}
      />
      <TextAreaField
        label="Description (optional)"
        error={errors.description?.message}
        {...form.register('description')}
      />
      {canAssign && members.size > 0 && (
        <SelectField
          label="Assigned to"
          error={errors.assignedTo?.message}
          hint={
            members.size > 1 &&
            'Colleagues are shown by role and joining date. Members can edit only the deals assigned to them.'
          }
          options={[
            { value: '', label: 'Nobody' },
            ...[...members].map(([value, label]) => ({ value, label })),
          ]}
          {...form.register('assignedTo')}
        />
      )}
      {!canAssign && !deal && (
        <p className="text-muted">This deal will be assigned to you, so that you can edit it.</p>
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
