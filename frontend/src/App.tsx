import { Navigate, Route, Routes } from 'react-router';
import { ErrorBoundary } from './app/ErrorBoundary';
import { HomeRedirect } from './app/HomeRedirect';
import { NotFoundMessage, NotFoundPage } from './app/NotFoundPage';
import { ProtectedRoute, PublicOnlyRoute } from './app/route-guards';
import { AuthProvider } from './features/auth/AuthProvider';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { ActivitiesPage } from './features/activities/ActivitiesPage';
import { ActivityDetailPage } from './features/activities/ActivityDetailPage';
import { CreateActivityPage } from './features/activities/CreateActivityPage';
import { EditActivityPage } from './features/activities/EditActivityPage';
import { CreateCustomerPage } from './features/customers/CreateCustomerPage';
import { CustomerDetailPage } from './features/customers/CustomerDetailPage';
import { CustomersPage } from './features/customers/CustomersPage';
import { EditCustomerPage } from './features/customers/EditCustomerPage';
import { DashboardPage } from './features/dashboard/DashboardPage';
import { CreateDealPage } from './features/deals/CreateDealPage';
import { DealDetailPage } from './features/deals/DealDetailPage';
import { DealsPage } from './features/deals/DealsPage';
import { EditDealPage } from './features/deals/EditDealPage';
import { CreateOrganizationPage } from './features/organizations/CreateOrganizationPage';
import { OrganizationLayout } from './features/organizations/OrganizationLayout';
import { OrganizationOverviewPage } from './features/organizations/OrganizationOverviewPage';
import { OrganizationsPage } from './features/organizations/OrganizationsPage';
import type { AuthClient } from './lib/auth-client';

export function App({ client }: { client: AuthClient }) {
  return (
    <ErrorBoundary>
      <AuthProvider client={client}>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/organizations" element={<OrganizationsPage />} />
            <Route path="/organizations/new" element={<CreateOrganizationPage />} />
            <Route path="/o/:slug" element={<OrganizationLayout />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<DashboardPage />} />
              <Route path="overview" element={<OrganizationOverviewPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="customers/new" element={<CreateCustomerPage />} />
              <Route path="customers/:customerId" element={<CustomerDetailPage />} />
              <Route path="customers/:customerId/edit" element={<EditCustomerPage />} />
              <Route path="deals" element={<DealsPage />} />
              <Route path="deals/new" element={<CreateDealPage />} />
              <Route path="deals/:dealId" element={<DealDetailPage />} />
              <Route path="deals/:dealId/edit" element={<EditDealPage />} />
              <Route path="activities" element={<ActivitiesPage />} />
              <Route path="activities/new" element={<CreateActivityPage />} />
              <Route path="activities/:activityId" element={<ActivityDetailPage />} />
              <Route path="activities/:activityId/edit" element={<EditActivityPage />} />
              <Route path="*" element={<NotFoundMessage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </AuthProvider>
    </ErrorBoundary>
  );
}
