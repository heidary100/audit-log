import { useId } from 'react';
import { useLanguage } from '../i18n/LanguageContext.js';
import { isLanguage } from '../i18n/language.js';

const SELECT_CLASS =
  'h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Accessible language switcher. The label is visible to assistive technology
 * and the option text keeps the language names in their own script. Selecting
 * a language updates `<html lang dir>`, the layout direction and the persisted
 * local choice through the provider.
 */
export function LanguageSwitcher() {
  const { language, setLanguage, t } = useLanguage();
  const id = useId();

  return (
    <div className="flex items-center">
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
