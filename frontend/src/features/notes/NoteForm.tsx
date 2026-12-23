import { zodResolver } from '@hookform/resolvers/zod';
import { useController, useForm } from 'react-hook-form';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { SelectField } from '../../components/ui/SelectField';
import { TextAreaField } from '../../components/ui/TextAreaField';
import { TextField } from '../../components/ui/TextField';
import { showFormError } from '../../lib/form-errors';
import { useCustomerDeals } from '../deals/use-deals';
import { noteFormSchema, type NoteFormValues } from './note-schemas';
import type { Note, NoteInput } from './notes-api';

interface NoteFormProps {
  /** Names the form for screen readers. */
  label: string;
  note?: Note;
  /** To choose one of its deals. Left out on the page of a deal. */
  customerId?: string;
  submitLabel: string;
  pendingLabel: string;
  onCancel: () => void;
  /** Receives only the fields that were changed. */
  onSubmit: (changes: NoteInput) => Promise<void>;
}

const FIELDS = ['title', 'content', 'dealId'] as const;

export function NoteForm({
  label,
  note,
  customerId = '',
  submitLabel,
  pendingLabel,
  onCancel,
  onSubmit,
}: NoteFormProps) {
  const form = useForm<NoteFormValues>({
    resolver: zodResolver(noteFormSchema),
    defaultValues: {
      title: note?.title ?? '',
      content: note?.content ?? '',
      dealId: note?.dealId ?? '',
    },
  });
  const { errors, isSubmitting, dirtyFields } = form.formState;
  const deals = useCustomerDeals(customerId);
  const deal = useController({ control: form.control, name: 'dealId' });

  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit({
        ...(dirtyFields.title && { title: values.title || null }),
        ...(dirtyFields.content && { content: values.content }),
        ...(dirtyFields.dealId && { dealId: values.dealId || null }),
      });
    } catch (error) {
      showFormError(form, FIELDS, error);
    }
  });

  return (
    <form noValidate aria-label={label} onSubmit={submit} className="space-y-4 py-4">
      {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      <TextAreaField
        autoFocus
        label="Note"
        rows={5}
        error={errors.content?.message}
        {...form.register('content')}
      />
      <TextField
        label="Title (optional)"
        autoComplete="off"
        error={errors.title?.message}
        {...form.register('title')}
      />
      {deals.data && deals.data.length > 0 && (
        <SelectField
          label="Deal (optional)"
          error={errors.dealId?.message}
          options={[
            { value: '', label: 'None' },
            ...deals.data.map(({ id, title }) => ({ value: id, label: title })),
          ]}
          {...deal.field}
        />
      )}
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
