import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { AccountLayout } from '../../components/layout/AccountLayout';
import { PageTitle } from '../../components/layout/Page';
import { Button } from '../../components/ui/Button';
import { buttonClass } from '../../components/ui/button-class';
import { Notice } from '../../components/ui/Notice';
import { TextField } from '../../components/ui/TextField';
import { describeError, getFieldErrors, hasErrorCode } from '../../lib/describe-error';
import { useAuth } from '../auth/auth-context';
import {
  createOrganizationSchema,
  toSlug,
  type CreateOrganizationValues,
} from './organization-schemas';
import { createOrganization } from './organizations-api';
import { ORGANIZATIONS_KEY } from './use-organizations';

export function CreateOrganizationPage() {
  const { client } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const form = useForm<CreateOrganizationValues>({
    resolver: zodResolver(createOrganizationSchema),
    defaultValues: { name: '', slug: '' },
  });
  const { errors, isSubmitting, isSubmitted } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const { organization } = await createOrganization(client, values);
      // The layout looks the organization up in this list. A failure is shown and retried there.
      await queryClient.invalidateQueries({ queryKey: ORGANIZATIONS_KEY, refetchType: 'none' });
      await navigate(`/o/${organization.slug}/dashboard`);
    } catch (error) {
      if (hasErrorCode(error, 'ORG_SLUG_ALREADY_EXISTS')) {
        const message = 'Another organization uses this address. Choose a different one.';
        form.setError('slug', { message }, { shouldFocus: true });
        return;
      }
      const fieldErrors = getFieldErrors(error);
      const fields = (['name', 'slug'] as const).filter((name) => fieldErrors[name]);
      for (const name of fields) form.setError(name, { message: fieldErrors[name] });
      if (fields.length === 0) form.setError('root', { message: describeError(error) });
    }
  });

  return (
    <AccountLayout>
      <PageTitle>Create an organization</PageTitle>
      <p className="mt-2 max-w-prose text-muted">
        You will be its owner. Its customers, deals and team stay separate from your other
        organizations.
      </p>
      <form noValidate onSubmit={onSubmit} className="mt-8 max-w-md space-y-5">
        {errors.root && <Notice tone="error">{errors.root.message}</Notice>}
        <TextField
          label="Organization name"
          autoComplete="organization"
          error={errors.name?.message}
          {...form.register('name', {
            onChange: (event: { target: { value: string } }) => {
              // Follows the name until someone edits the address.
              if (!form.getFieldState('slug').isTouched) {
                form.setValue('slug', toSlug(event.target.value), { shouldValidate: isSubmitted });
              }
            },
          })}
        />
        <TextField
          label="Address"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          error={errors.slug?.message}
          hint={`Your team opens it at ${window.location.host}/o/ followed by this.`}
          {...form.register('slug')}
        />
        <div className="flex flex-wrap gap-3 pt-1">
          <Button type="submit" pendingLabel={isSubmitting && 'Creating organization…'}>
            Create organization
          </Button>
          <Link to="/organizations" className={buttonClass('secondary')}>
            Cancel
          </Link>
        </div>
      </form>
    </AccountLayout>
  );
}
