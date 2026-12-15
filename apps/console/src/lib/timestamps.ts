/**
 * Human-readable timestamp formatting for the read-only console.
 *
 * The exact stored value is always shown by the caller next to the formatted
 * value, so a formatting failure returns the raw value rather than hiding it.
 */

/** The browser's resolved IANA timezone name. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Format an RFC 3339 instant in the given timezone. Uses the Solar Hijri
 * (`persian`) calendar explicitly for Persian locales and Gregorian for
 * English. Invalid instants and unknown timezone names return the raw input
 * for verification.
 */
export function formatTimestamp(
  utcIso: string,
  timeZone: string,
  locale = 'en-US',
): string {
  const instant = new Date(utcIso);
  if (Number.isNaN(instant.getTime())) return utcIso;
  try {
    return new Intl.DateTimeFormat(locale, {
      calendar: locale.startsWith('fa') ? 'persian' : 'gregory',
      timeZone,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    }).format(instant);
  } catch {
    return utcIso;
  }
}
