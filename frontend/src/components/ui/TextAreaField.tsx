import type { Ref, TextareaHTMLAttributes } from 'react';
import { Field, type FieldProps } from './Field';

interface TextAreaFieldProps
  extends FieldProps, Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id'> {
  ref?: Ref<HTMLTextAreaElement>;
}

export function TextAreaField({ label, error, hint, ref, ...textarea }: TextAreaFieldProps) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(control) => (
        <textarea
          rows={4}
          {...textarea}
          {...control}
          ref={ref}
          className="w-full min-w-0 rounded-md bg-transparent px-3 py-2 text-base"
        />
      )}
    </Field>
  );
}
