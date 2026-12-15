import { Moon, Sun } from 'lucide-react';
import { useTranslation } from '../i18n/LanguageContext.js';
import { useTheme } from '../theme/ThemeContext.js';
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
      {isDark ? <Sun width={18} height={18} aria-hidden="true" /> : <Moon width={18} height={18} aria-hidden="true" />}
    </Button>
  );
}
