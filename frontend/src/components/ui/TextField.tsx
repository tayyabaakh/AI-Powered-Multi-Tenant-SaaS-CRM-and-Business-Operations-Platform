import type { InputHTMLAttributes, ReactNode, Ref } from 'react';
import { Field, type FieldProps } from './Field';

interface TextFieldProps
  extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'prefix'> {
  /** Shown inside the field, for example a button that reveals a password. */
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function TextField({ label, error, hint, trailing, ref, ...input }: TextFieldProps) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(control) => (
        <>
          <input
            {...input}
            {...control}
            ref={ref}
            className="min-h-11 w-full min-w-0 rounded-md bg-transparent px-3 text-base"
          />
          {trailing}
        </>
      )}
    </Field>
  );
}
