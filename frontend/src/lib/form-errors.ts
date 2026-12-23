import type { FieldValues, Path, UseFormReturn } from 'react-hook-form';
import { describeError, getFieldErrors } from './describe-error';

/** Shows an API error at the fields it is about, or above the form if it is about none. */
export function showFormError<T extends FieldValues>(
  form: UseFormReturn<T>,
  fields: ReadonlyArray<Path<T>>,
  error: unknown,
): void {
  const fieldErrors = getFieldErrors(error);
  const wrong = fields.filter((name) => fieldErrors[name]);
  wrong.forEach((name, index) =>
    form.setError(name, { message: fieldErrors[name] }, { shouldFocus: index === 0 }),
  );
  if (wrong.length === 0) form.setError('root', { message: describeError(error) });
}
