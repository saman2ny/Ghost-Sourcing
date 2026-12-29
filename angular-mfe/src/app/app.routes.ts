/**
 * ============================================================================
 * Shell Route Table — Lazy-Loaded Micro-Frontends (`app.routes.ts`)
 * ============================================================================
 * SYNTAX: `loadComponent: () => import('@mfe/...').then(...)` splits each
 * Micro-Frontend into an independent JavaScript chunk loaded on demand.
 * BUSINESS LOGIC:
 * - Super Admin (`/super-admin`, `/organizations`, `/feature-matrix`,
 *   `/requests`, `/direct-candidates`, `/leads`)
 * - Candidate Portal (`/candidate`, `/candidate/usage`)
 * - Organization Admin (`/candidates`, `/naukri/*`, `/indeed/*`, `/shine/*`,
 *   `/markets`, `/cv-builder`, `/interviews`, `/insights`, `/billing`, `/logs`)
 * ============================================================================
 */

import { Routes } from '@angular/router';

export const APP_ROUTES: Routes = [
  { path: '', redirectTo: 'naukri', pathMatch: 'full' },
  {
    path: 'super-admin',
    data: { section: 'analytics' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/organizations',
    data: { section: 'institutes' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/feature-matrix',
    data: { section: 'matrix' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/requests',
    data: { section: 'requests' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/direct-candidates',
    data: { section: 'individuals' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/leads',
    data: { section: 'leads' },
    loadComponent: () => import('@mfe/father').then((m) => m.FatherMfeComponent),
  },
  {
    path: 'super-admin/employers',
    loadComponent: () => import('./employer/super-admin-employers.component').then((m) => m.SuperAdminEmployersComponent),
  },
  {
    path: 'employer',
    data: { section: 'talent' },
    loadComponent: () => import('./employer/employer-console.component').then((m) => m.EmployerConsoleComponent),
  },
  {
    path: 'employer/jobs',
    data: { section: 'jobs' },
    loadComponent: () => import('./employer/employer-console.component').then((m) => m.EmployerConsoleComponent),
  },
  {
    path: 'employer/interviews',
    data: { section: 'interviews' },
    loadComponent: () => import('./employer/employer-console.component').then((m) => m.EmployerConsoleComponent),
  },
  {
    path: 'employer/assessments',
    data: { section: 'assessments' },
    loadComponent: () => import('./employer/employer-console.component').then((m) => m.EmployerConsoleComponent),
  },
  {
    path: 'employer/careers',
    data: { section: 'careers' },
    loadComponent: () => import('./employer/employer-console.component').then((m) => m.EmployerConsoleComponent),
  },
  {
    path: 'shortlist/:token',
    loadComponent: () => import('./employer/public-shortlist.component').then((m) => m.PublicShortlistComponent),
  },
  {
    path: 'assess/:token',
    loadComponent: () => import('./screening/public-assessment.component').then((m) => m.PublicAssessmentComponent),
  },
  {
    path: 'company/:slug/careers',
    loadComponent: () => import('./employer/company-careers.component').then((m) => m.CompanyCareersComponent),
  },
  {
    path: 'importer',
    loadComponent: () => import('./importer/hiring-importer.component').then((m) => m.HiringImporterComponent),
  },
  {
    path: 'concierge',
    loadComponent: () => import('./concierge/concierge-console.component').then((m) => m.ConciergeConsoleComponent),
  },
  {
    path: 'error',
    loadComponent: () => import('./shared/error-page.component').then((m) => m.ErrorPageComponent),
  },
  { path: 'father', redirectTo: 'super-admin', pathMatch: 'full' },
  {
    path: 'candidate',
    data: { section: 'dashboard' },
    loadComponent: () => import('@mfe/personal').then((m) => m.PersonalMfeComponent),
  },
  {
    path: 'candidate/usage',
    data: { section: 'usage' },
    loadComponent: () => import('@mfe/personal').then((m) => m.PersonalMfeComponent),
  },
  { path: 'personal', redirectTo: 'candidate', pathMatch: 'full' },
  {
    path: 'candidates',
    loadComponent: () => import('@mfe/candidates').then((m) => m.CandidatesMfeComponent),
  },
  {
    path: 'naukri',
    data: { tab: 'queue' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'naukri/onboarding',
    data: { tab: 'signup' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'naukri/invite',
    data: { tab: 'invite' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.NaukriMfeComponent),
  },
  {
    path: 'indeed',
    data: { channel: 'copilot', tab: 'queue' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  {
    path: 'indeed/invite',
    data: { channel: 'copilot', tab: 'invite' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  {
    path: 'indeed/onboarding',
    data: { channel: 'copilot', tab: 'onboarding' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  {
    path: 'shine',
    data: { channel: 'fasttrack', tab: 'queue' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  {
    path: 'shine/invite',
    data: { channel: 'fasttrack', tab: 'invite' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  {
    path: 'shine/onboarding',
    data: { channel: 'fasttrack', tab: 'onboarding' },
    loadComponent: () => import('@mfe/auto-apply').then((m) => m.IndeedShineMfeComponent),
  },
  { path: 'naukri/signup', redirectTo: 'naukri/onboarding', pathMatch: 'full' },
  { path: 'autopilot', redirectTo: 'naukri', pathMatch: 'full' },
  { path: 'autopilot/onboarding', redirectTo: 'naukri/onboarding', pathMatch: 'full' },
  { path: 'autopilot/invite', redirectTo: 'naukri/invite', pathMatch: 'full' },
  { path: 'auto-apply', redirectTo: 'naukri', pathMatch: 'full' },
  { path: 'copilot', redirectTo: 'indeed', pathMatch: 'full' },
  { path: 'copilot/onboarding', redirectTo: 'indeed/onboarding', pathMatch: 'full' },
  { path: 'copilot/invite', redirectTo: 'indeed/invite', pathMatch: 'full' },
  { path: 'fasttrack', redirectTo: 'shine', pathMatch: 'full' },
  { path: 'fasttrack/onboarding', redirectTo: 'shine/onboarding', pathMatch: 'full' },
  { path: 'fasttrack/invite', redirectTo: 'shine/invite', pathMatch: 'full' },
  { path: 'global', redirectTo: 'markets', pathMatch: 'full' },
  { path: 'ats-jobs', redirectTo: 'markets', pathMatch: 'full' },
  {
    path: 'markets',
    loadComponent: () => import('@mfe/talent-markets').then((m) => m.TalentMarketsMfeComponent),
  },
  {
    path: 'markets/:hub',
    loadComponent: () => import('@mfe/talent-markets').then((m) => m.TalentMarketsMfeComponent),
  },
  {
    path: 'swipe',
    loadComponent: () => import('./swipe/swipe-deck.component').then((m) => m.SwipeDeckComponent),
  },
  {
    path: 'super-admin/realpay',
    loadComponent: () => import('./admin/realpay-overview.component').then((m) => m.AdminRealpayOverviewComponent),
  },
  {
    path: 'matches',
    loadComponent: () => import('./matches/matches-hub.component').then((m) => m.MatchesHubComponent),
  },
  {
    path: 'employer/matches',
    loadComponent: () => import('./matches/matches-hub.component').then((m) => m.MatchesHubComponent),
  },
  {
    path: 'recruiter/swipe',
    loadComponent: () => import('./matches/matches-hub.component').then((m) => m.MatchesHubComponent),
  },
  {
    path: 'recruiter/matches',
    loadComponent: () => import('./matches/matches-hub.component').then((m) => m.MatchesHubComponent),
  },
  {
    path: 'cv-builder',
    loadComponent: () => import('@mfe/cv-studio').then((m) => m.CvStudioMfeComponent),
  },
  {
    path: 'l1-screening',
    loadComponent: () => import('./screening/l1-screening.component').then((m) => m.L1ScreeningComponent),
  },
  {
    path: 'insights',
    loadComponent: () => import('@mfe/insights').then((m) => m.InsightsMfeComponent),
  },
  {
    path: 'interviews',
    loadComponent: () => import('@mfe/interviews').then((m) => m.InterviewsMfeComponent),
  },
  {
    path: 'logs',
    loadComponent: () => import('@mfe/logs').then((m) => m.LogsMfeComponent),
  },
  {
    path: 'batches',
    data: { module: 'batches' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'prep',
    data: { module: 'prep' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'billing',
    data: { module: 'billing' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'offers',
    data: { module: 'offers' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'team',
    data: { module: 'team' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'alerts',
    data: { module: 'alerts' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: 'branding',
    data: { module: 'branding' },
    loadComponent: () => import('@mfe/business').then((m) => m.BusinessHubMfeComponent),
  },
  {
    path: '**',
    loadComponent: () => import('./shared/error-page.component').then((m) => m.ErrorPageComponent),
  },
];
