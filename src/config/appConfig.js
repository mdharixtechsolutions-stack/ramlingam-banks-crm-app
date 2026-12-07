/**
 * Pledge360 - Frontend Application Constants & Configuration
 * Standardized constants for branding, routes, LTV safety limits, and API settings.
 */

export const APP_CONFIG = {
  name: 'Pledge360',
  brandTitle: 'Pledge360 - Gold Finance & Pledge Management',
  brandTagline: 'Authorized Gold Loan & Pledge Management ERP',
  version: '2.0.0',
  defaultTheme: 'light',
  apiBaseUrl: '/api',
  requestTimeoutMs: 15000,
  storageKeys: {
    authToken: 'pledge360_auth_token',
    rememberPrefs: 'pledge360_remember_pref',
    activeTheme: 'pledge360_theme_preference'
  },
  goldLoan: {
    statutorySafeLtvPercent: 75,
    maxPermissibleLtvPercent: 90,
    minPermissibleLtvPercent: 50,
    govtAuditInterestCapAnnual: 12.00,
    defaultMonthlyInterestRate: 1.50,
    defaultTenureMonths: 12
  },
  routes: {
    dashboard: 'dashboard',
    customer: 'customer',
    entry: 'entry',
    actionList: 'action_list',
    pendingList: 'pending_list',
    reports: 'reports',
    accounts: 'accounts',
    masters: 'masters',
    staff: 'staff',
    settings: 'settings',
    billing: 'billing',
    billingCounter: 'billing_counter'
  }
};

export default APP_CONFIG;
