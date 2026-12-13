import { useLanguage } from '../../i18n/LanguageContext.js';
import { formatTimestamp } from '../../lib/timestamps.js';
import type { Language } from '../../i18n/language.js';

export interface TimestampProps {
  readonly value: unknown;
  /** IANA timezone used for the readable value. */
  readonly timeZone: string;
}

const LOCALES: Record<Language, string> = {
  fa: 'fa-IR',
  en: 'en-US',
};

/**
 * Human-readable timestamp with the exact stored value preserved next to it.
 * Absent, explicit-null and unexpected values stay distinct. The readable
 * value follows the active language; the stored instant never does.
 */
export function Timestamp({ value, timeZone }: TimestampProps) {
  const { language, t } = useLanguage();

  if (value === undefined) {
    return <span className="text-muted-foreground">{t('common.notRecorded')}</span>;
  }
  if (value === null) {
    return (
      <span className="text-muted-foreground">{t('common.explicitlyNull')}</span>
    );
  }
  if (typeof value !== 'string') {
    return (
      <span className="text-muted-foreground">
        {t('common.unexpectedValue')}
      </span>
    );
  }
  return (
    <span>
      <time dateTime={value} title={value}>
        {formatTimestamp(value, timeZone, LOCALES[language])}
      </time>{' '}
      <span className="break-all font-mono text-[11px] text-muted-foreground">
        {value}
      </span>
    </span>
  );
}
