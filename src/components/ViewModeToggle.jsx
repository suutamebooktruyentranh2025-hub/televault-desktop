import { useI18n } from '../context/I18nContext';
import { IconGridView, IconListView } from './DriveIcons';
import { TooltipButton } from './TooltipButton';

export function ViewModeToggle({ viewMode, onToggle }) {
  const { t } = useI18n();
  const isList = viewMode === 'list';
  const Icon = isList ? IconGridView : IconListView;
  const label = isList ? t('viewGrid') : t('viewList');

  return (
    <TooltipButton
      type="button"
      tooltip={label}
      aria-label={label}
      onClick={() => onToggle()}
      className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[var(--gd-primary)]/30 bg-[var(--gd-primary-light)] text-[var(--gd-primary)] transition-colors hover:bg-[var(--gd-primary)]/20"
    >
      <Icon className="h-4 w-4" />
    </TooltipButton>
  );
}
