import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useLocation } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { PasswordField } from '../../components/ui/PasswordField';
import { TextField } from '../../components/ui/TextField';
import { describeError, getFieldErrors, hasErrorCode } from '../../lib/describe-error';
import { useAuth } from './auth-context';
import { AuthLayout } from './AuthLayout';
import { PASSWORD_RULES, registerSchema, type RegisterValues } from './auth-schemas';

function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
      {PASSWORD_RULES.map(({ label, test }) => {
        const isMet = test(password);
        return (
          <li key={label} className={isMet ? 'font-medium text-pine' : undefined}>
            <span aria-hidden="true" className="inline-block w-5">
              {isMet ? '✓' : '○'}
            </span>
            {label}
            {isMet && <span className="sr-only"> (done)</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function RegisterPage() {
  const { client } = useAuth();
  const location = useLocation();
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const password = useWatch({ control: form.control, name: 'password' });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await client.register(values);
    } catch (error) {
      if (hasErrorCode(error, 'EMAIL_ALREADY_EXISTS')) {
        const message = 'An account with this email already exists. Sign in instead.';
        form.setError('email', { message }, { shouldFocus: true });
        return;
      }
      const fieldErrors = getFieldErrors(error);
      const fields = (['name', 'email', 'password'] as const).filter((name) => fieldErrors[name]);
      for (const name of fields) form.setError(name, { message: fieldErrors[name] });
      if (fields.length === 0) form.setError('root', { message: describeError(error) });
    }
  });

  return (
    <AuthLayout title="Create your account">
      <div className="mt-6 empty:hidden">
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      </div>
      <form noValidate onSubmit={onSubmit} className="mt-6 space-y-5">
        <TextField
          label="Your name"
          autoComplete="name"
          error={errors.name?.message}
          {...form.register('name')}
        />
        <TextField
          label="Work email"
          type="email"
          autoComplete="username"
          inputMode="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          error={errors.password?.message}
          hint={<PasswordRules password={password} />}
          {...form.register('password')}
        />
        <Button type="submit" pendingLabel={isSubmitting && 'Creating account…'} className="w-full">
          Create account
        </Button>
      </form>
      <p className="mt-6 text-muted">
        Already have an account?{' '}
        <Link
          to="/login"
          state={location.state}
          className="font-semibold text-pine underline underline-offset-4"
        >
          Sign in
        </Link>
      </p>
    </AuthLayout>
  );
}
