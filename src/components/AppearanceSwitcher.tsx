import classnames from 'classnames';
import { Moon, MoonStar, Smartphone, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useModeContext } from '../context/ModeContext';
import { ModePreference } from '../types/theme';
import styles from './AppearanceSwitcher.module.scss';

interface AppearanceSwitcherProps {
  className?: string;
}

const APPEARANCE_OPTIONS: { value: ModePreference; Icon: typeof Sun }[] = [
  { value: 'system', Icon: Smartphone },
  { value: 'light', Icon: Sun },
  { value: 'dark', Icon: Moon },
];

// A single menu row whose icons switch the appearance with one tap.
const AppearanceSwitcher = (props: AppearanceSwitcherProps) => {
  const { className } = props;
  const { t } = useTranslation();
  const preference = useModeContext((state) => state.preference);
  const setPreference = useModeContext((state) => state.setPreference);

  return (
    <div className={className}>
      <MoonStar className={styles.icon} size={18} strokeWidth={2} />
      <span>{t('settings.theme.title')}</span>
      <div
        role="group"
        aria-label={t('settings.theme.title')}
        className={styles.options}
      >
        {APPEARANCE_OPTIONS.map(({ value, Icon }) => (
          <button
            key={value}
            type="button"
            title={t(`settings.theme.${value}`)}
            aria-label={t(`settings.theme.${value}`)}
            aria-pressed={preference === value}
            className={classnames(styles.option, {
              [styles.selected]: preference === value,
            })}
            onClick={() => setPreference(value)}
          >
            <Icon size={16} strokeWidth={2} />
          </button>
        ))}
      </div>
    </div>
  );
};

export { AppearanceSwitcher };
