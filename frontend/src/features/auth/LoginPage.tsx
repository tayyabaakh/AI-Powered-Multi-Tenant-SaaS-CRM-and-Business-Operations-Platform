import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useLocation } from 'react-router';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { PasswordField } from '../../components/ui/PasswordField';
import { TextField } from '../../components/ui/TextField';
import { describeError, hasErrorCode } from '../../lib/describe-error';
import { useAuth } from './auth-context';
import { AuthLayout } from './AuthLayout';
import { loginSchema, type LoginValues } from './auth-schemas';

export function LoginPage() {
  const { client, state, signOut, hasSignOutFailed } = useAuth();
  const location = useLocation();
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  // PublicOnlyRoute leaves this page as soon as the client reports that someone is signed in.
  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await client.login(values);
    } catch (error) {
      const isWrong = hasErrorCode(error, 'INVALID_CREDENTIALS');
      form.setError('root', {
        message: isWrong
          ? 'That email and password do not match an active account. Check both, then try again.'
          : describeError(error),
      });
      if (isWrong) form.setFocus('password', { shouldSelect: true });
    }
  });

  return (
    <AuthLayout title="Sign in">
      <div className="mt-6 space-y-3 empty:hidden">
        {state.status === 'signedOut' && state.expired && (
          <Notice>Your session has ended. Sign in to continue where you left off.</Notice>
        )}
        {hasSignOutFailed && (
          <Notice
            tone="error"
            action={
              <Button variant="secondary" onClick={() => void signOut()}>
                Sign out again
              </Button>
            }
          >
            You are signed out in this tab, but NexaCRM could not end the session. Anyone using this
            browser could still open it.
          </Notice>
        )}
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
      </div>
      <form noValidate onSubmit={onSubmit} className="mt-6 space-y-5">
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          inputMode="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" pendingLabel={isSubmitting && 'Signing in…'} className="w-full">
          Sign in
        </Button>
      </form>
      <p className="mt-6 text-muted">
        New to NexaCRM?{' '}
        <Link
          to="/register"
          state={location.state}
          className="font-semibold text-pine underline underline-offset-4"
        >
          Create an account
        </Link>
      </p>
    </AuthLayout>
  );
}
