import { useI18n } from '../context/I18nContext';
import { IconFolder } from './DriveIcons';
import { TooltipButton } from './TooltipButton';

export function FolderSearchToggle({ foldersOnly, onChange }) {
  const { t } = useI18n();
  return (
    <TooltipButton
      tooltip={t('searchFoldersOnly')}
      aria-pressed={foldersOnly}
      onClick={() => onChange(!foldersOnly)}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-transparent px-1.5 text-xs font-medium text-[var(--gd-text-secondary)] hover:bg-[var(--gd-hover)] aria-pressed:border-[var(--gd-primary)] aria-pressed:bg-[var(--gd-selected)] aria-pressed:text-[var(--gd-primary)]"
    >
      <IconFolder className="h-4 w-4" />
      <span className="hidden @[390px]:inline">{t('searchFoldersOnly')}</span>
    </TooltipButton>
  );
}
