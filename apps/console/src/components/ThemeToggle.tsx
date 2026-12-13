import { useTranslation } from '../i18n/LanguageContext.js';
import { useTheme } from '../theme/ThemeContext.js';
import { MoonIcon, SunIcon } from './icons.js';
import { Button } from './ui/Button.js';

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const { t } = useTranslation();
  const isDark = theme === 'dark';
  const label = isDark ? t('theme.toLight') : t('theme.toDark');

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
    >
      {isDark ? <SunIcon /> : <MoonIcon />}
    </Button>
  );
}
