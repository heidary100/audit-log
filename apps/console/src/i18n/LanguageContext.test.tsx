import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '../auth/AuthContext.js';
import { AppShell } from '../components/layout/AppShell.js';
import { LanguageSwitcher } from '../components/LanguageSwitcher.js';
import { EventDetailRoute } from '../routes/EventDetailRoute.js';
import { BatchesRoute } from '../routes/BatchesRoute.js';
import { ThemeProvider } from '../theme/ThemeContext.js';
import {
  LanguageProvider,
  createTranslator,
  useLanguage,
} from './LanguageContext.js';
import { LANGUAGE_STORAGE_KEY } from './language.js';

function ShellHarness() {
  return (
    <LanguageProvider initialLanguage="fa">
      <ThemeProvider initialTheme="light">
        <AuthProvider forceDevelopmentBypass>
          <MemoryRouter initialEntries={['/events']}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="events" element={<div>Route content</div>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ThemeProvider>
    </LanguageProvider>
  );
}

describe('translation runtime', () => {
  it('interpolates values and provides localized Persian and English brand names', () => {
    const english = createTranslator('en');
    expect(english('rateLimit.waitSeconds', { seconds: 5 })).toBe(
      'The audit API asked this browser to wait. You can retry in 5 seconds.',
    );
    // A missing interpolation value keeps the placeholder rather than printing
    // "undefined".
    expect(english('rateLimit.waitSeconds', {})).toBe(
      'The audit API asked this browser to wait. You can retry in {seconds} seconds.',
    );
    expect(english('brand.name')).toBe('Admin Audit Logging');
    expect(createTranslator('fa')('brand.name')).toBe(
      'کنسول گزارش‌های حسابرسی',
    );
  });

  it('defaults to Persian/RTL for a production build', () => {
    render(
      <LanguageProvider environment={{ VITE_BUILD_TARGET: 'production' }}>
        <LanguageSwitcher />
      </LanguageProvider>,
    );

    expect(document.documentElement.lang).toBe('fa');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.title).toBe('کنسول گزارش‌های حسابرسی');
    expect(screen.getByLabelText('زبان')).toHaveValue('fa');
  });

  it('renders the Persian shell and RTL layout, then switches to English/LTR', () => {
    render(<ShellHarness />);

    expect(document.documentElement.lang).toBe('fa');
    expect(document.documentElement.dir).toBe('rtl');
    expect(
      screen.getByText('مشاهده فقط‌خواندنی گزارش‌های حسابرسی'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'رویدادهای حسابرسی' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'پرش به محتوای اصلی' })).toHaveClass(
      'focus:start-3',
    );
    expect(screen.getByRole('navigation', { name: 'منوی اصلی' })).toHaveClass(
      'md:border-e',
    );
    expect(screen.getByRole('button', { name: 'خروج' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'تغییر به پوسته تیره' }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('زبان'), {
      target: { value: 'en' },
    });

    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.title).toBe('Admin Audit Logging');
    expect(screen.getByText('Read-only audit console')).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Audit Events' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Switch to dark theme' }),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('en');
  });

  it('persists the explicit choice across a remount', () => {
    const view = render(
      <LanguageProvider environment={{}}>
        <LanguageSwitcher />
      </LanguageProvider>,
    );
    expect(screen.getByLabelText('Language')).toHaveValue('en');

    fireEvent.change(screen.getByLabelText('Language'), {
      target: { value: 'fa' },
    });
    expect(window.localStorage.getItem(LANGUAGE_STORAGE_KEY)).toBe('fa');

    view.unmount();
    render(
      <LanguageProvider environment={{}}>
        <LanguageSwitcher />
      </LanguageProvider>,
    );
    expect(screen.getByLabelText('زبان')).toHaveValue('fa');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('uses the English fallback when rendered without a provider', () => {
    render(<LanguageSwitcher />);
    const select = screen.getByLabelText('Language');
    expect(select).toHaveValue('en');

    // An unsupported value is ignored, and the provider-less fallback cannot
    // switch language.
    fireEvent.change(select, { target: { value: 'de' } });
    fireEvent.change(select, { target: { value: 'fa' } });
    expect(select).toHaveValue('en');
    expect(document.documentElement.lang).toBe('');
  });

  it('exposes the active language through useLanguage', () => {
    function Probe() {
      const { language, direction } = useLanguage();
      return (
        <span data-testid="probe">
          {language}/{direction}
        </span>
      );
    }

    render(
      <LanguageProvider initialLanguage="fa">
        <Probe />
      </LanguageProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('fa/rtl');
  });
});

describe('translated routes', () => {
  it('renders the Persian event-detail route strings', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <MemoryRouter initialEntries={['/events/not-a-uuid']}>
          <Routes>
            <Route path="events/:eventId" element={<EventDetailRoute />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    );

    expect(
      screen.getByRole('heading', { name: 'جزئیات رویداد' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'شناسه رویداد نامعتبر است' }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'بازگشت به فهرست رویدادها →' }).length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('renders the Persian batch lookup route strings', () => {
    render(
      <LanguageProvider initialLanguage="fa">
        <MemoryRouter initialEntries={['/batches']}>
          <Routes>
            <Route path="batches" element={<BatchesRoute />} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    );

    expect(
      screen.getByRole('heading', { name: 'نتیجه دسته‌ها' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('شناسه تولیدکننده')).toBeInTheDocument();
    expect(screen.getByLabelText('شناسه دسته')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'استعلام یک دسته' }),
    ).toBeInTheDocument();
  });
});
