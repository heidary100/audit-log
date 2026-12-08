# M4 Console Per-File Coverage (D-M4-01, 2026-12-08)

Full-source inclusion: `src/**/*.{ts,tsx}` excluding `*.test.*`, `*.spec.*`, `src/test/setup.ts`, `src/test/auth-fakes.ts` and `*.d.ts`.
Thresholds: 100% statements, branches, functions and lines globally and per file.

| File | Statements | Branches | Functions | Lines |
|---|---:|---:|---:|---:|
| `src/api/client.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/api/errors.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/api/query.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/api/types.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/App.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/AuthContext.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/AuthController.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/bootstrap.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/discovery.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/errors.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/keycloak-options.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/logout.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/return-path.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/auth/storage.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/AuthGate.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/icons.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/layout/AppShell.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/layout/FilterPanel.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/layout/Header.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/layout/PageHeader.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/layout/Sidebar.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/states/AuthFailureState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/states/EmptyState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/states/ErrorState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/states/LoadingState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/states/UnauthorizedState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/ThemeToggle.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/ui/Badge.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/ui/Button.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/components/ui/Timestamp.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/batches/BatchResultView.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/ActiveFilters.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/EventDetailView.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/EventFilterForm.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/EventTable.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/filter-fields.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/JsonViewer.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/features/events/RateLimitedState.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/hooks/useEventQuery.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/hooks/useMediaQuery.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/batch-result.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/build-guard.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/config.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/date-time.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/dev-security-headers.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/event-query-state.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/event-response.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/gateway-policy.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/timestamps.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/lib/utils.ts` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/main.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/routes/BatchesRoute.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/routes/EventDetailRoute.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/routes/EventListRoute.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/routes/NotFoundRoute.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/routes/SignInScreen.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |
| `src/theme/ThemeContext.tsx` | 100.00% | 100.00% | 100.00% | 100.00% |

Total files: 57. All listed files are at 100% in every metric.
