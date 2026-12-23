import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { Notice } from '../../components/ui/Notice';
import { SelectField } from '../../components/ui/SelectField';
import { TextField } from '../../components/ui/TextField';
import { showFormError } from '../../lib/form-errors';
import { STATUS_LABELS } from './customer-labels';
import { canManageAll } from './customer-permissions';
import { customerFormSchema, type CustomerFormValues } from './customer-schemas';
import { CUSTOMER_STATUSES, type Customer, type CustomerInput } from './customers-api';
import { useCustomerContext, useMemberLabels } from './use-customers';

interface CustomerFormProps {
  /** Left out when adding a customer. */
  customer?: Customer;
  submitLabel: string;
  pendingLabel: string;
  cancelTo: string;
  /** Receives only the fields that were changed. */
  onSubmit: (changes: CustomerInput) => Promise<void>;
}

const FIELDS = ['name', 'company', 'email', 'phone', 'status', 'assignedTo'] as const;

export function CustomerForm({
  customer,
  submitLabel,
  pendingLabel,
  cancelTo,
  onSubmit,
}: CustomerFormProps) {
  const { role } = useCustomerContext();
  const members = useMemberLabels();
  const canAssign = canManageAll(role);
  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: {
      name: customer?.name ?? '',
      company: customer?.company ?? '',
      email: customer?.email ?? '',
      phone: customer?.phone ?? '',
      status: customer?.status ?? 'lead',
      assignedTo: customer?.assignedTo ?? '',
    },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    const changes: CustomerInput = Object.fromEntries(
      FIELDS.filter((name) => dirtyFields[name]).map((name) => [name, values[name]]),
    );
    if (changes.assignedTo === '') changes.assignedTo = null;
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
        label="Name"
        autoComplete="off"
        hint="A person or a company."
        error={errors.name?.message}
        {...form.register('name')}
      />
      <TextField
        label="Company (optional)"
        autoComplete="off"
        error={errors.company?.message}
        {...form.register('company')}
      />
      <TextField
        type="email"
        label="Email (optional)"
        autoComplete="off"
        error={errors.email?.message}
        {...form.register('email')}
      />
      <TextField
        type="tel"
        label="Phone (optional)"
        autoComplete="off"
        error={errors.phone?.message}
        {...form.register('phone')}
      />
      <SelectField
        label="Status"
        error={errors.status?.message}
        options={CUSTOMER_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))}
        {...form.register('status')}
      />
      {canAssign && members.size > 0 && (
        <SelectField
          label="Assigned to"
          error={errors.assignedTo?.message}
          hint={
            members.size > 1 &&
            'Colleagues are shown by role and joining date. Members can edit only the customers assigned to them.'
          }
          options={[
            { value: '', label: 'Nobody' },
            ...[...members].map(([value, label]) => ({ value, label })),
          ]}
          {...form.register('assignedTo')}
        />
      )}
      {!canAssign && !customer && (
        <p className="text-muted">
          This customer will be assigned to you, so that you can edit it.
        </p>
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
