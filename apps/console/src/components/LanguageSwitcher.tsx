import { Languages } from 'lucide-react';
import { useId } from 'react';
import { useLanguage } from '../i18n/LanguageContext.js';
import { isLanguage } from '../i18n/language.js';

const SELECT_CLASS =
  'h-8 cursor-pointer rounded-lg border border-border bg-surface-elevated pe-2 ps-7 text-xs font-medium text-foreground shadow-2xs outline-none transition-colors hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Accessible language switcher. Keeps a native `<select>` for full keyboard
 * and screen-reader parity while updating `<html lang dir>` and persistence.
 */
export function LanguageSwitcher() {
  const { language, setLanguage, t } = useLanguage();
  const id = useId();

  return (
    <div className="relative flex items-center">
      <Languages
        width={14}
        height={14}
        aria-hidden="true"
        className="pointer-events-none absolute start-2 text-muted-foreground"
      />
      <label htmlFor={id} className="sr-only">
        {t('language.label')}
      </label>
      <select
        id={id}
        value={language}
        className={SELECT_CLASS}
        onChange={(event) => {
          if (isLanguage(event.target.value)) {
            setLanguage(event.target.value);
          }
        }}
      >
        <option value="fa">{t('language.fa')}</option>
        <option value="en">{t('language.en')}</option>
      </select>
    </div>
  );
}
