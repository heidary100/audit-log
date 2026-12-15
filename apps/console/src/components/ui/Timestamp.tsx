import { useLanguage } from '../../i18n/LanguageContext.js';
import type { Language } from '../../i18n/language.js';
import { formatTimestamp } from '../../lib/timestamps.js';
import { LtrToken } from './LtrToken.js';

export interface TimestampProps {
  readonly value: unknown;
  /** IANA timezone used for the readable value. */
  readonly timeZone: string;
  /** Stacked compact presentation for dense data tables. */
  readonly compact?: boolean;
}

const LOCALES: Record<Language, string> = {
  fa: 'fa-IR',
  en: 'en-US',
};

/**
 * Human-readable timestamp with the exact stored value preserved next to it.
 * Absent, explicit-null and unexpected values stay distinct. The readable
 * value follows the active language (Persian Solar Hijri in `fa`, Gregorian
 * in `en`); the stored RFC 3339 UTC instant never changes.
 */
export function Timestamp({ value, timeZone, compact = false }: TimestampProps) {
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

  const formatted = formatTimestamp(value, timeZone, LOCALES[language]);

  if (compact) {
    return (
      <div className="flex flex-col gap-0.5">
        <time
          dateTime={value}
          title={value}
          className="whitespace-nowrap text-xs font-medium text-foreground tabular-nums"
        >
          {formatted}
        </time>
        <LtrToken className="whitespace-nowrap text-[10.5px] text-muted-foreground">
          {value}
        </LtrToken>
      </div>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <time dateTime={value} title={value} className="tabular-nums">
        {formatted}
      </time>
      <LtrToken className="break-all text-[11px] text-muted-foreground">
        {value}
      </LtrToken>
    </span>
  );
}
