import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { TextField } from '../../components/ui/TextField';
import { showFormError } from '../../lib/form-errors';
import { contactFormSchema, type ContactFormValues } from './customer-schemas';
import type { Contact, ContactInput } from './customers-api';

interface ContactFormProps {
  /** Names the form for screen readers. */
  label: string;
  contact?: Contact;
  submitLabel: string;
  pendingLabel: string;
  onCancel: () => void;
  /** Receives only the fields that were changed. */
  onSubmit: (changes: ContactInput) => Promise<void>;
}

const FIELDS = ['firstName', 'lastName', 'jobTitle', 'email', 'phone'] as const;

export function ContactForm({
  label,
  contact,
  submitLabel,
  pendingLabel,
  onCancel,
  onSubmit,
}: ContactFormProps) {
  const form = useForm<ContactFormValues>({
    resolver: zodResolver(contactFormSchema),
    defaultValues: {
      firstName: contact?.firstName ?? '',
      lastName: contact?.lastName ?? '',
      jobTitle: contact?.jobTitle ?? '',
      email: contact?.email ?? '',
      phone: contact?.phone ?? '',
    },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;

  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(
        Object.fromEntries(
          FIELDS.filter((name) => dirtyFields[name]).map((name) => [name, values[name]]),
        ),
      );
    } catch (error) {
      showFormError(form, FIELDS, error);
    }
  });

  return (
    <form noValidate aria-label={label} onSubmit={submit} className="space-y-4 py-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          autoFocus
          label="First name"
          autoComplete="off"
          error={errors.firstName?.message}
          {...form.register('firstName')}
        />
        <TextField
          label="Last name"
          autoComplete="off"
          error={errors.lastName?.message}
          {...form.register('lastName')}
        />
      </div>
      <TextField
        label="Job title (optional)"
        autoComplete="off"
        error={errors.jobTitle?.message}
        {...form.register('jobTitle')}
      />
      <div className="grid gap-4 sm:grid-cols-2">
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
      </div>
      <div className="flex flex-wrap gap-3">
        <Button type="submit" pendingLabel={isSubmitting && pendingLabel}>
          {submitLabel}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
