import { memo, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { vaultSearchEntry } from '../utils/folderNavigation';
import { shouldPaginateListing } from '../utils/listingPagination';
import { useFolderHistory } from '../hooks/useFolderHistory';
import { TooltipButton } from './TooltipButton';
import { ViewModeToggle } from './ViewModeToggle';
import { formatDate, formatSize } from '../utils/format';
import { formatFolderSummary } from '../utils/folderSummary';
import { sanitizeFolderPath } from '../utils/pathUtils';
import { useI18n } from '../context/I18nContext';
import { DEFAULT_TRASH_FOLDER, isTrashPath } from '../constants/vaultConstants';
import {
  buildDragPayload,
  isValidDropTarget,
  isMoveDragEvent,
  parseMovePayload,
  TELEVAULT_MOVE_MIME,
} from '../utils/dragDropMove';
import { ContextMenu } from './ContextMenu';
import { DriveSelectionBar } from './DriveSelectionBar';
import { useCoverThumbnail } from '../hooks/useCoverThumbnail';
import {
  applyConditionalTruncationTitle,
  formatCoverFormatsBadge,
  isPreviewableImageName,
} from '../utils/coverUrl';
import {
  fileTypeIcon,
  IconChevronRight,
  IconDeleteForever,
  IconVersions,
  IconDownload,
  IconDuplicate,
  IconFolder,
  IconFolderGrid,
  IconLabel,
  IconMoveTo,
  IconMoreVert,
  IconNewFolder,
  IconOpen,
  IconPreview,
  IconRename,
  IconRestore,
  IconSaveAs,
  IconTrash,
  IconUploadFile,
  IconUploadFolder,
} from './DriveIcons';

const menuIconClass = 'h-5 w-5';

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']);

function isEditableTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function fileExt(name) {
  return name.includes('.') ? name.split('.').pop()?.toLowerCase() : '';
}

function openMenu(setMenu, e, items, anchor = null) {
  setMenu({
    x: e.clientX,
    y: e.clientY,
    anchor,
    items,
  });
}

function formatFolderItemCount(folder, t) {
  if (!folder) return null;
  const folderCount = folder.folderCount ?? 0;
  const fileCount = folder.fileCount ?? 0;
  const totalFiles = folder.totalFiles ?? fileCount;

  if (folderCount === 0 && fileCount === 0 && totalFiles === 0) {
    return t('folderItemCountEmpty');
  }

  const parts = [];
  if (folderCount > 0) {
    parts.push(t('folderCountLabel', { n: folderCount }));
  }
  if (fileCount > 0) {
    parts.push(t('fileCountLabel', { n: fileCount }));
  } else if (totalFiles > 0) {
    parts.push(`(${t('fileCountLabel', { n: totalFiles })})`);
  }

  return parts.join(', ');
}

function formatFolderTooltip(folder, t) {
  if (!folder) return '';
  const folderCount = folder.folderCount ?? 0;
  const totalFolders = folder.totalFolders ?? folderCount;
  const fileCount = folder.fileCount ?? 0;
  const totalFiles = folder.totalFiles ?? fileCount;

  return `${folder.name}\n${t('folderItemCountDetail', {
    folderCount,
    totalFolders,
    fileCount,
    totalFiles,
  })}`;
}

const EMPTY_SET = new Set();
// A shared browser can unmount while showing search results. Its history lives
// until the account session ends, independently of the rendered DOM.
const tabPositions = new WeakMap();
const ROW_HEIGHT = 60;
const OVERSCAN = 10;

function ListSpacer({ rows }) {
  if (rows <= 0) return null;
  return (
    <tr aria-hidden="true">
      <td colSpan={5} style={{ height: rows * ROW_HEIGHT, padding: 0 }} />
    </tr>
  );
}

export function BrowserScreen({
  folders,
  files,
  currentFolderCounts,
  loading,
  emptyText = null,
  viewMode,
  sortField,
  sortDirection,
  trashFolder,
  currentFolder,
  browseScope = 'folders',
  vaultId = 'personal',
  revealFileRef,
  pagination,
  onChangePage,
  folderHistory,
  active = true,
  historyActive = false,
  duplicatesActive = false,
  vaultSearch,
  searchDraft,
  onHistoryNavigate,
  selectedIds = EMPTY_SET,
  selectedFolders = EMPTY_SET,
  onOpenFolder,
  onToggleSort,
  onToggleViewMode,
  onToggleSelect,
  onToggleFolderSelect,
  onOpenFile,
  onRenameFile,
  onRenameFolder,
  onMoveFile,
  onMoveFolder,
  onMoveEntriesDirect = null,
  onFolderTags,
  onTrashFile,
  onTrashFolder,
  onRestoreFile,
  onRestoreFolder,
  onDeleteForeverFile,
  onDeleteForeverFolder,
  onDownload,
  onVersions,
  onDownloadFolder,
  onSaveAs,
  onPreview,
  onUploadFiles,
  onUploadFolder,
  onCreateFolder,
  selectionCount = 0,
  canDownloadSelection = false,
  onClearSelection,
  onDownloadSelected,
  onMoveSelected,
  onTrashSelected,
  onRestoreSelected,
  onDeleteForeverSelected,
  onApplyItemSelection,
  onSelectAll,
  readonly = false,
  canUpload = !readonly,
  deleteForeverBusy = false,
  deleteForeverTargetKeys = [],
  onOpenDuplicates,
  hideToolbar = false,
}) {
  const delete_forever_target_set = new Set(deleteForeverTargetKeys);
  const { t } = useI18n();
  const folderSummary = formatFolderSummary({
    folders,
    files,
    paginated: pagination?.pages > 1,
    counts: currentFolderCounts,
    t,
  });
  const trash_root = trashFolder || DEFAULT_TRASH_FOLDER;
  const isTrash = isTrashPath(currentFolder, trash_root);
  const empty = !loading && folders.length === 0 && files.length === 0;
  const [menu, setMenu] = useState(null);
  const [dragTargetFolder, setDragTargetFolder] = useState(null);
  const [draggingItemKey, setDraggingItemKey] = useState(null);
  const activeDragRef = useRef(null);

  const INITIAL_VISIBLE_COUNT = 100;
  const [visibleFileCount, setVisibleFileCount] = useState(INITIAL_VISIBLE_COUNT);
  const [visibleFolderCount, setVisibleFolderCount] = useState(INITIAL_VISIBLE_COUNT);

  const scrollContainer = useRef(null);
  const returnPositions = useRef(new Map());
  const listingKey = JSON.stringify([vaultId, currentFolder, browseScope, viewMode, sortField, sortDirection, pagination?.page]);
  useLayoutEffect(() => {
    const saved = tabPositions.get(folderHistory);
    if (saved?.key === listingKey && !returnPositions.current.has(listingKey)) {
      returnPositions.current.set(listingKey, saved);
    }
  }, [folderHistory, listingKey]);
  const rememberScroll = useFolderHistory({
    history: folderHistory,
    active: historyActive,
    entry: vaultSearch ? vaultSearchEntry(vaultSearch, viewMode, currentFolder)
      : duplicatesActive ? { id: 'duplicates' } : {
      id: JSON.stringify([browseScope, currentFolder]),
      searchDraft,
      folder: currentFolder, scope: browseScope, field: sortField, direction: sortDirection, viewMode,
      ...(pagination ? { page: pagination.page } : {}),
    },
    restore(entry) {
      onClearSelection?.();
      if (entry.id === 'vault-search') {
        if (viewMode !== entry.viewMode) onToggleViewMode();
        onHistoryNavigate(entry);
        return;
      }
      if (entry.id === 'duplicates') {
        onOpenDuplicates();
        return;
      }
      const key = JSON.stringify([vaultId, entry.folder, entry.scope, entry.viewMode, entry.field, entry.direction,
        shouldPaginateListing(entry.viewMode, entry.scope) ? entry.page : undefined]);
      returnPositions.current.set(key, {
        top: entry.top ?? 0, path: '', index: -1, offset: null,
        folderCount: entry.folderCount ?? INITIAL_VISIBLE_COUNT,
        fileCount: entry.fileCount ?? INITIAL_VISIBLE_COUNT,
      });
      if (viewMode !== entry.viewMode) onToggleViewMode();
      onHistoryNavigate(entry);
    },
  });
  const [windowStart, setWindowStart] = useState({ key: listingKey, row: 0 });
  const [viewportRows, setViewportRows] = useState(20);
  const rowCount = folders.length + files.length;
  const hasRows = rowCount > 0;
  // Mount the saved window immediately, before the browser paints the parent.
  const firstRow = windowStart.key === listingKey
    ? windowStart.row
    : Math.floor((returnPositions.current.get(listingKey)?.top ?? 0) / ROW_HEIGHT);
  const startRow = Math.max(0, Math.min(firstRow, rowCount - viewportRows) - OVERSCAN);
  const endRow = Math.min(rowCount, startRow + viewportRows + OVERSCAN * 2);

  function updateWindow(top) {
    const row = Math.floor(top / ROW_HEIGHT);
    setWindowStart((prev) => prev.key === listingKey && prev.row === row ? prev : { key: listingKey, row });
  }

  useLayoutEffect(() => {
    const container = scrollContainer.current;
    if (viewMode !== 'list' || !container) return;
    if (!returnPositions.current.has(listingKey)) updateWindow(container.scrollTop);
    const measure = () => {
      setViewportRows(Math.ceil(container.clientHeight / ROW_HEIGHT) + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [listingKey, hasRows, viewMode]);

  useImperativeHandle(revealFileRef, () => (messageId) => {
    const container = scrollContainer.current;
    if (!container) return;
    const target = container.querySelector(`#vault-file-${messageId}`);
    if (target) {
      target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    const index = files.findIndex((file) => file.messageId === messageId);
    if (index < 0) return;
    if (viewMode === 'list') {
      container.scrollTop = (folders.length + index) * ROW_HEIGHT;
      updateWindow(container.scrollTop);
    } else {
      setVisibleFileCount((count) => Math.max(count, index + 1));
      requestAnimationFrame(() => container.querySelector(`#vault-file-${messageId}`)?.scrollIntoView({ block: 'nearest' }));
    }
  }, [files, folders.length, viewMode, listingKey]);

  function openFolder(name, path) {
    const container = scrollContainer.current;
    if (container) {
      const target = viewMode === 'grid' && container.querySelector(`[data-folder-path="${CSS.escape(path)}"]`);
      returnPositions.current.set(listingKey, {
        path,
        top: container.scrollTop,
        index: folders.findIndex((folder) => folder.path ? folder.path === path : folder.name === name),
        offset: target ? target.getBoundingClientRect().top - container.getBoundingClientRect().top : null,
        folderCount: visibleFolderCount,
        fileCount: visibleFileCount,
      });
    }
    onOpenFolder(name, path);
  }

  useLayoutEffect(() => {
    const saved = returnPositions.current.get(listingKey);
    setVisibleFileCount(saved?.fileCount ?? INITIAL_VISIBLE_COUNT);
    setVisibleFolderCount(saved?.folderCount ?? INITIAL_VISIBLE_COUNT);
  }, [listingKey]);

  useLayoutEffect(() => {
    const container = scrollContainer.current;
    const saved = returnPositions.current.get(listingKey);
    if (!container || !saved || loading) return;
    const index = folders.findIndex((folder) =>
      (folder.path || sanitizeFolderPath(`${currentFolder}${folder.name}/`)) === saved.path);
    if (viewMode === 'list') {
      const movedRows = index >= 0 && saved.index >= 0 ? index - saved.index : 0;
      container.scrollTop = saved.top + movedRows * ROW_HEIGHT;
      updateWindow(container.scrollTop);
      returnPositions.current.delete(listingKey);
      return;
    }
    // Render the saved grid page before measuring the card.
    const required = Math.max(saved.folderCount, index + 1);
    if (visibleFolderCount < required || visibleFileCount < saved.fileCount) {
      setVisibleFolderCount(required);
      setVisibleFileCount(saved.fileCount);
      return;
    }
    const target = container.querySelector(`[data-folder-path="${CSS.escape(saved.path)}"]`);
    if (target && saved.offset !== null) {
      container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - saved.offset;
    } else {
      container.scrollTop = saved.top;
    }
    returnPositions.current.delete(listingKey);
  }, [listingKey, loading, folders, currentFolder, visibleFolderCount, visibleFileCount, viewMode]);

  const handleListScroll = (e) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    if (active && !loading && e.currentTarget === scrollContainer.current) {
      if (folderHistory) tabPositions.set(folderHistory, {
        key: listingKey, top: scrollTop, folderCount: visibleFolderCount, fileCount: visibleFileCount,
        path: '', index: -1, offset: null,
      });
      if (historyActive) rememberScroll?.({ top: scrollTop, folderCount: visibleFolderCount, fileCount: visibleFileCount });
    }
    if (viewMode === 'list') {
      if (e.currentTarget === scrollContainer.current) updateWindow(scrollTop);
      return;
    }
    if (scrollHeight - scrollTop - clientHeight < 400) {
      setVisibleFileCount((prev) => (prev < files.length ? Math.min(prev + 100, files.length) : prev));
      setVisibleFolderCount((prev) => (prev < folders.length ? Math.min(prev + 100, folders.length) : prev));
    }
  };

  const visibleFolders = viewMode === 'grid'
    ? folders.slice(0, visibleFolderCount)
    : folders.slice(startRow, endRow);
  const visibleFiles = viewMode === 'grid'
    ? files.slice(0, visibleFileCount)
    : files.slice(Math.max(0, startRow - folders.length), Math.max(0, endRow - folders.length));

  const orderedKeys = useMemo(() => [
    ...folders.map((folder) => `folder:${folder.path || sanitizeFolderPath(`${currentFolder}${folder.name}/`)}`),
    ...files.map((file) => `file:${file.messageId}`),
  ], [folders, files, currentFolder]);

  // Keep fresh state in a ref so memoized grid/table rows never act on stale loading or selection closures
  const latestInteractionRef = useRef({
    loading,
    readonly,
    isTrash,
    currentFolder,
    selectedIds,
    selectedFolders,
    orderedKeys,
    onApplyItemSelection,
  });
  latestInteractionRef.current = {
    loading,
    readonly,
    isTrash,
    currentFolder,
    selectedIds,
    selectedFolders,
    orderedKeys,
    onApplyItemSelection,
  };

  function createDragGhost(count, label) {
    const badge = document.createElement('div');
    badge.style.position = 'fixed';
    badge.style.top = '-1000px';
    badge.style.left = '-1000px';
    badge.style.zIndex = '99999';
    badge.style.pointerEvents = 'none';
    badge.style.background = '#2563eb';
    badge.style.color = '#ffffff';
    badge.style.padding = '6px 14px';
    badge.style.borderRadius = '20px';
    badge.style.fontSize = '12px';
    badge.style.fontWeight = '600';
    badge.style.boxShadow = '0 4px 14px rgba(0,0,0,0.3)';
    badge.style.display = 'flex';
    badge.style.alignItems = 'center';
    badge.style.gap = '6px';
    badge.textContent = count > 1 ? t('dragItemCount', { count }) : `📄 ${label}`;
    document.body.appendChild(badge);
    return badge;
  }

  function handleItemDragStart(e, itemType, item) {
    const {
      readonly: curReadonly,
      isTrash: curIsTrash,
      currentFolder: curFolder,
      selectedIds: curSelectedIds,
      selectedFolders: curSelectedFolders,
    } = latestInteractionRef.current;
    if (curReadonly || curIsTrash) return;

    const folderPath = item.path || `${curFolder}${item.name}/`;
    const payload = buildDragPayload({
      itemType,
      file: itemType === 'file' ? item : undefined,
      folderName: itemType === 'folder' ? item.name : undefined,
      currentFolder: itemType === 'folder' && item.path ? item.path.slice(0, item.path.lastIndexOf('/', item.path.length - 2) + 1) || '/' : curFolder,
      selectedIds: curSelectedIds,
      selectedFolders: curSelectedFolders,
    });

    activeDragRef.current = payload;
    const itemKey =
      itemType === 'file'
        ? `file:${item.messageId}`
        : `folder:${folderPath}`;
    setDraggingItemKey(itemKey);

    e.dataTransfer.setData(
      TELEVAULT_MOVE_MIME,
      JSON.stringify({
        messageIds: payload.messageIds,
        folders: payload.folders,
      }),
    );
    e.dataTransfer.effectAllowed = 'move';

    if (e.dataTransfer.setDragImage) {
      const ghost = createDragGhost(payload.totalCount, payload.label);
      e.dataTransfer.setDragImage(ghost, 20, 20);
      setTimeout(() => {
        if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
      }, 0);
    }
  }

  function handleItemDragEnd() {
    activeDragRef.current = null;
    setDraggingItemKey(null);
    setDragTargetFolder(null);
  }

  function handleFolderDragOver(e, folderName, folderPath = null) {
    if (readonly || isTrash) return;
    if (!isMoveDragEvent(e)) return;

    const targetPath = folderPath || `${currentFolder}${folderName}/`;
    const payload = activeDragRef.current;
    if (payload && !isValidDropTarget(targetPath, payload)) {
      e.dataTransfer.dropEffect = 'none';
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dragTargetFolder !== targetPath) {
      setDragTargetFolder(targetPath);
    }
  }

  function handleFolderDragLeave(e, folderName, folderPath = null) {
    const targetPath = folderPath || `${currentFolder}${folderName}/`;
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragTargetFolder((current) => (current === targetPath ? null : current));
    }
  }

  function handleFolderDrop(e, folderName, folderPath = null) {
    if (readonly || isTrash) return;
    if (!isMoveDragEvent(e)) return;

    e.preventDefault();
    e.stopPropagation();
    setDragTargetFolder(null);

    const targetPath = folderPath || `${currentFolder}${folderName}/`;
    const payload = activeDragRef.current || parseMovePayload(e);
    activeDragRef.current = null;
    setDraggingItemKey(null);

    if (!payload || !isValidDropTarget(targetPath, payload)) return;

    const { messageIds = [], folders = [] } = payload;
    if (!messageIds.length && !folders.length) return;

    void onMoveEntriesDirect?.(messageIds, folders, targetPath);
  }

  function handleItemMouseDown(e) {
    if (isEditableTarget(e.target)) return;
  }

  function handleItemClick(e, key) {
    const { orderedKeys: curOrderedKeys, onApplyItemSelection: applySelection } = latestInteractionRef.current;
    const additive = e.ctrlKey || e.metaKey;
    const range = e.shiftKey;
    const modifiers = { additive, range };

    if (additive || range) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      applySelection(key, modifiers, curOrderedKeys);
      return;
    }

    applySelection(key, { additive: false, range: false }, curOrderedKeys);
  }

  function handleOpen(openFn) {
    if (latestInteractionRef.current.loading) return;
    openFn();
  }

  useEffect(() => {
    if (!active) return;
    function onKeyDown(e) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'a') return;
      if (isEditableTarget(e.target)) return;
      if (loading || empty) return;

      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      onSelectAll();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, loading, empty, onSelectAll]);

  function showEmptyMenu(e) {
    if (!canUpload || isTrash) return;
    const items = [];
    if (onCreateFolder) {
      items.push({
        label: t('newFolder'),
        icon: <IconNewFolder className={menuIconClass} />,
        action: onCreateFolder,
      });
    }
    if (items.length > 0 && (onUploadFiles || onUploadFolder)) {
      items.push({ separator: true });
    }
    if (onUploadFiles) {
      items.push({
        label: t('uploadFile'),
        icon: <IconUploadFile className={menuIconClass} />,
        action: onUploadFiles,
      });
    }
    if (onUploadFolder) {
      items.push({
        label: t('uploadFolder'),
        icon: <IconUploadFolder className={menuIconClass} />,
        action: onUploadFolder,
      });
    }
    if (items.length === 0) return;
    e.preventDefault();
    openMenu(setMenu, e, items);
  }

  function showFileMenu(e, file, anchor = null) {
    e.preventDefault();
    e.stopPropagation();
    
    if (readonly) {
      openMenu(setMenu, e, [
        {
          label: t('download'),
          icon: <IconDownload className={menuIconClass} />,
          action: () => onDownload(file),
        }
      ], anchor);
      return;
    }

    const items = isTrash
      ? [
          {
            label: t('restore'),
            icon: <IconRestore className={menuIconClass} />,
            action: () => onRestoreFile(file),
          },
          {
            label: t('deleteForever'),
            icon: <IconDeleteForever className={menuIconClass} />,
            action: () => onDeleteForeverFile(file),
            danger: true,
          },
        ]
      : [
          {
            label: t('download'),
            icon: <IconDownload className={menuIconClass} />,
            action: () => onDownload(file),
          },
          ...(onVersions ? [{
            label: t('versionsHistory'),
            icon: <IconVersions />,
            action: () => onVersions(file),
          }] : []),
          {
            label: t('rename'),
            icon: <IconRename className={menuIconClass} />,
            action: () => onRenameFile(file),
          },
          {
            label: t('move'),
            icon: <IconMoveTo className={menuIconClass} />,
            action: () => onMoveFile(file),
          },
          {
            label: t('trash'),
            icon: <IconTrash className={menuIconClass} />,
            action: () => onTrashFile(file),
            danger: true,
          },
        ];
    openMenu(setMenu, e, items, anchor);
  }

  function showFolderMenu(e, name, anchor = null, explicitPath = null) {
    e.preventDefault();
    e.stopPropagation();
    const folderPath = explicitPath || `${currentFolder}${name}/`;

    if (readonly) {
      // For folders in readonly mode, we might only allow opening (which is handled by click).
      // If there's a download folder function, we could show it, but for now just don't show the context menu.
      if (onDownloadFolder) {
        openMenu(setMenu, e, [
          {
            label: t('download'),
            icon: <IconDownload className={menuIconClass} />,
            action: () => onDownloadFolder(name, folderPath),
          }
        ], anchor);
      }
      return;
    }

    const items = isTrash
      ? [
          {
            label: t('open'),
            icon: <IconOpen className={menuIconClass} />,
            action: () => openFolder(name, folderPath),
          },
          {
            label: t('restore'),
            icon: <IconRestore className={menuIconClass} />,
            action: () => onRestoreFolder(name, folderPath),
          },
          {
            label: t('deleteForever'),
            icon: <IconDeleteForever className={menuIconClass} />,
            action: () => onDeleteForeverFolder(name, folderPath),
            danger: true,
          },
        ]
      : [
          {
            label: t('download'),
            icon: <IconDownload className={menuIconClass} />,
            action: () => onDownloadFolder(name, folderPath),
          },
          {
            label: t('rename'),
            icon: <IconRename className={menuIconClass} />,
            action: () => onRenameFolder(name, folderPath),
          },
          {
            label: t('move'),
            icon: <IconMoveTo className={menuIconClass} />,
            action: () => onMoveFolder(name, folderPath),
          },
          {
            label: t('addTags'),
            icon: <IconLabel className={menuIconClass} />,
            action: () => onFolderTags(name, folderPath),
          },
          {
            label: t('trash'),
            icon: <IconTrash className={menuIconClass} />,
            action: () => onTrashFolder(name, folderPath),
            danger: true,
          },
        ];
    openMenu(setMenu, e, items, anchor);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" onContextMenu={showEmptyMenu}>
      {!hideToolbar && (
        <div className="flex items-center justify-between gap-3 px-4 py-2">
          {selectionCount > 0 ? (
            <DriveSelectionBar
              count={selectionCount}
              isTrash={isTrash}
              canDownload={canDownloadSelection}
              onClear={onClearSelection}
              onDownload={() => void onDownloadSelected()}
              onMove={readonly ? undefined : () => void onMoveSelected()}
              onTrash={readonly ? undefined : () => void onTrashSelected()}
              onRestore={readonly || deleteForeverBusy ? undefined : () => void onRestoreSelected()}
              onDeleteForever={
                readonly || deleteForeverBusy ? undefined : () => void onDeleteForeverSelected()
              }
              readonly={readonly}
              deleteForeverBusy={deleteForeverBusy}
            />
          ) : (
            <div
              className="flex items-center gap-2 text-xs font-medium text-[var(--gd-text-secondary)] select-none"
              title={folderSummary.tooltip}
            >
              <span>{folderSummary.text}</span>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {!readonly && !isTrash && onOpenDuplicates && (
              <>
                <TooltipButton
                  type="button"
                  onClick={onOpenDuplicates}
                  tooltip={t('navDuplicates')}
                  tooltipClassName="sm:hidden"
                  className="flex items-center gap-1.5 rounded-full border border-[var(--gd-border)] px-3 py-1 text-xs font-medium text-[var(--gd-text-secondary)] transition-colors hover:border-[var(--gd-primary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)]"
                >
                  <IconDuplicate className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">{t('navDuplicates')}</span>
                </TooltipButton>
                <div className="mx-0.5 h-4 w-[1px] bg-[var(--gd-border)]" />
              </>
            )}
            <ViewModeToggle viewMode={viewMode} onToggle={onToggleViewMode} />
          </div>
        </div>
      )}

      {loading && folders.length === 0 && files.length === 0 ? (
        <div className="flex flex-1 items-center justify-center text-sm text-[var(--gd-text-secondary)]">
          {t('loading')}
        </div>
      ) : empty ? (
        isTrash && !emptyText ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[var(--gd-text-secondary)] p-8">
            <div className="h-14 w-14 rounded-2xl bg-[var(--gd-surface-elevated)] border border-[var(--gd-border)] flex items-center justify-center">
              <IconTrash className="h-7 w-7 opacity-75" />
            </div>
            <p className="text-base font-medium text-[var(--gd-text)]">{t('emptyTrash')}</p>
            <p className="max-w-sm text-center text-xs text-[var(--gd-text-secondary)]">{t('emptyTrashHint')}</p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[var(--gd-text-secondary)]">
            <IconFolder className="h-16 w-16 opacity-80" />
            <p className="text-base">{emptyText || t('emptyFolder')}</p>
            {!emptyText && <p className="max-w-sm text-center text-sm">{canUpload ? t('emptyFolderHint') : t('emptyFolderReadonlyHint')}</p>}
          </div>
        )
      ) : (
        <>
          {loading && (
            <div className="h-0.5 w-full overflow-hidden bg-transparent shrink-0">
              <div className="h-full w-1/3 bg-[var(--gd-primary)] animate-pulse rounded-full" />
            </div>
          )}
          {viewMode === 'grid' ? (
            <div key={listingKey} ref={scrollContainer} onScroll={handleListScroll} className="min-h-0 flex-1 overflow-auto px-4 pt-3 pb-5">
              <div className="gd-grid gd-grid--vault">
          {visibleFolders.map((folder) => {
            const folderPath = folder.path || sanitizeFolderPath(`${currentFolder}${folder.name}/`);
            return (
              <FolderGridCard
                active={active}
                key={folder.path || folder.name}
                folder={folder}
                name={folder.name}
                path={folderPath}
                vaultId={vaultId}
                browseScope={browseScope}
                selected={selectedFolders?.has(folderPath)}
                hasSelection={selectionCount > 0}
                readonly={readonly}
                isTrash={isTrash}
                draggable={!readonly && !isTrash}
                onDragStart={(e) => handleItemDragStart(e, 'folder', folder)}
                onDragEnd={handleItemDragEnd}
                onDragOver={(e) => handleFolderDragOver(e, folder.name, folderPath)}
                onDragLeave={(e) => handleFolderDragLeave(e, folder.name, folderPath)}
                onDrop={(e) => handleFolderDrop(e, folder.name, folderPath)}
                isDropTarget={dragTargetFolder === folderPath}
                isDragging={draggingItemKey === `folder:${folderPath}`}
                onMouseDown={handleItemMouseDown}
                onClick={(e) => handleItemClick(e, `folder:${folderPath}`)}
                onDoubleClick={() => handleOpen(() => openFolder(folder.name, folderPath))}
                onOpenDirect={() => handleOpen(() => openFolder(folder.name, folderPath))}
                onToggleFolderSelect={() => onToggleFolderSelect(folder.name, folderPath)}
                onContextMenu={(e) => showFolderMenu(e, folder.name, null, folderPath)}
                onMenu={
                  readonly || isTrash
                    ? undefined
                    : (e) => showFolderMenu(e, folder.name, e.currentTarget, folderPath)
                }
                onManageTags={
                  readonly || isTrash || !onFolderTags
                    ? undefined
                    : () => onFolderTags(folder.name, folderPath)
                }
                onDownloadFolder={
                  isTrash || !onDownloadFolder
                    ? undefined
                    : () => onDownloadFolder(folder.name, folderPath)
                }
                onRestore={readonly || !isTrash ? undefined : () => onRestoreFolder(folder.name, folderPath)}
                onDeleteForever={
                  readonly || !isTrash ? undefined : () => onDeleteForeverFolder(folder.name, folderPath)
                }
                actionsDisabled={deleteForeverBusy && isTrash}
                actionsBusy={
                  isTrash &&
                  delete_forever_target_set.has(folderPath)
                }
              />
            );
          })}
          {visibleFolderCount < folders.length && (
            <div className="col-span-full py-2 text-center">
              <button
                type="button"
                onClick={() => setVisibleFolderCount((prev) => Math.min(prev + 100, folders.length))}
                className="rounded-lg px-4 py-1.5 bg-[var(--gd-surface-elevated)] hover:bg-[var(--gd-surface)] border border-[var(--gd-border)] text-xs font-medium text-[var(--gd-text)] shadow-xs transition-colors cursor-pointer"
              >
                {t('loadMoreFolders', { remaining: folders.length - visibleFolderCount })}
              </button>
            </div>
          )}
          {visibleFiles.map((file) => (
            <FileGridCard
              active={active}
              key={file.messageId}
              file={file}
              vaultId={vaultId}
              currentFolder={currentFolder}
              selected={selectedIds?.has(file.messageId)}
              draggable={!readonly && !isTrash}
              isTrash={isTrash}
              onDragStart={(e) => handleItemDragStart(e, 'file', file)}
              onDragEnd={handleItemDragEnd}
              isDragging={draggingItemKey === `file:${file.messageId}`}
              onMouseDown={handleItemMouseDown}
              onClick={(e) => handleItemClick(e, `file:${file.messageId}`)}
              onDoubleClick={() => handleOpen(() => onOpenFile(file))}
              onContextMenu={(e) => showFileMenu(e, file)}
              onMenu={
                readonly || isTrash
                  ? undefined
                  : (e) => showFileMenu(e, file, e.currentTarget)
              }
              onRestore={readonly || !isTrash ? undefined : () => onRestoreFile(file)}
              onDeleteForever={
                readonly || !isTrash ? undefined : () => onDeleteForeverFile(file)
              }
              actionsDisabled={deleteForeverBusy && isTrash}
              actionsBusy={isTrash && delete_forever_target_set.has(`file:${file.messageId}`)}
            />
          ))}
          {visibleFileCount < files.length && (
            <div className="col-span-full py-4 text-center">
              <button
                type="button"
                onClick={() => setVisibleFileCount((prev) => Math.min(prev + 200, files.length))}
                className="rounded-lg px-4 py-2 bg-[var(--gd-surface-elevated)] hover:bg-[var(--gd-surface)] border border-[var(--gd-border)] text-xs font-medium text-[var(--gd-text)] shadow-xs transition-colors cursor-pointer"
              >
                {t('loadMoreFiles', { remaining: files.length - visibleFileCount })}
              </button>
            </div>
          )}
              </div>
        </div>
      ) : (
        <div key={listingKey} ref={scrollContainer} onScroll={handleListScroll} className={`min-h-0 flex-1 overflow-auto [overflow-anchor:none] px-2 pb-4 ${selectionCount > 0 ? 'gd-list-has-selection' : ''}`}>
          <table className="w-full table-fixed border-collapse text-sm">
            <thead>
              <tr className="bg-[var(--gd-surface-elevated)] text-left text-xs font-medium text-[var(--gd-text-secondary)]">
                <th className="w-12 px-3 py-2" />
                <th className="px-3 py-2">
                  <SortHeader
                    active={sortField === 'name'}
                    direction={sortDirection}
                    onClick={() => onToggleSort('name')}
                    label={t('colName')}
                  >
                    {t('colName')}
                  </SortHeader>
                </th>
                <th className="hidden w-52 px-3 py-2 md:table-cell whitespace-nowrap">
                  <SortHeader
                    active={sortField === 'mtime'}
                    direction={sortDirection}
                    onClick={() => onToggleSort('mtime')}
                    label={t('colModified')}
                  >
                    {t('colModified')}
                  </SortHeader>
                </th>
                <th className="hidden w-28 px-3 py-2 sm:table-cell whitespace-nowrap">
                  <SortHeader
                    active={sortField === 'size'}
                    direction={sortDirection}
                    onClick={() => onToggleSort('size')}
                    label={t('colSize')}
                  >
                    {t('colSize')}
                  </SortHeader>
                </th>
                <th className="w-36 px-2 py-2" aria-hidden />
              </tr>
            </thead>
            <tbody>
              <ListSpacer rows={startRow} />
              {visibleFolders.map((folder) => {
                const folderPath = folder.path || sanitizeFolderPath(`${currentFolder}${folder.name}/`);
                return (
                  <FolderTableRow
                    active={active}
                    key={folder.path || folder.name}
                    folder={folder}
                    folderPath={folderPath}
                    selected={selectedFolders?.has(folderPath)}
                    isDropTarget={dragTargetFolder === folderPath}
                    isDragging={draggingItemKey === `folder:${folderPath}`}
                    countText={formatFolderItemCount(folder, t)}
                    tooltipText={formatFolderTooltip(folder, t) || folder.path}
                    readonly={readonly}
                    isTrash={isTrash}
                    deleteForeverBusy={deleteForeverBusy}
                    actionsBusy={isTrash && delete_forever_target_set.has(folderPath)}
                    onDragStart={(e) => handleItemDragStart(e, 'folder', folder)}
                    onDragEnd={handleItemDragEnd}
                    onDragOver={(e) => handleFolderDragOver(e, folder.name, folderPath)}
                    onDragLeave={(e) => handleFolderDragLeave(e, folder.name, folderPath)}
                    onDrop={(e) => handleFolderDrop(e, folder.name, folderPath)}
                    onMouseDown={handleItemMouseDown}
                    onClick={(e) => handleItemClick(e, `folder:${folderPath}`)}
                    onDoubleClick={() => handleOpen(() => openFolder(folder.name, folderPath))}
                    onContextMenu={(e) => showFolderMenu(e, folder.name, null, folderPath)}
                    onToggleFolderSelect={() => onToggleFolderSelect(folder.name, folderPath)}
                    onRenameFolder={() => onRenameFolder(folder.name, folderPath)}
                    onRestoreFolder={() => onRestoreFolder(folder.name, folderPath)}
                    onDeleteForeverFolder={() => onDeleteForeverFolder(folder.name, folderPath)}
                    onShowFolderMenu={(e) => showFolderMenu(e, folder.name, e.currentTarget, folderPath)}
                  />
                );
              })}
              {visibleFiles.map((file) => (
                <FileTableRow
                  active={active}
                  key={file.messageId}
                  file={file}
                  currentFolder={currentFolder}
                  selected={selectedIds?.has(file.messageId)}
                  isDragging={draggingItemKey === `file:${file.messageId}`}
                  readonly={readonly}
                  isTrash={isTrash}
                  deleteForeverBusy={deleteForeverBusy}
                  actionsBusy={isTrash && delete_forever_target_set.has(`file:${file.messageId}`)}
                  onDragStart={(e) => handleItemDragStart(e, 'file', file)}
                  onDragEnd={handleItemDragEnd}
                  onMouseDown={handleItemMouseDown}
                  onClick={(e) => handleItemClick(e, `file:${file.messageId}`)}
                  onDoubleClick={() => handleOpen(() => onOpenFile(file))}
                  onContextMenu={(e) => showFileMenu(e, file)}
                  onToggleSelect={() => onToggleSelect(file.messageId)}
                  onDownload={() => onDownload(file)}
                  onRenameFile={() => onRenameFile(file)}
                  onRestoreFile={() => onRestoreFile(file)}
                  onDeleteForeverFile={() => onDeleteForeverFile(file)}
                  onShowFileMenu={(e) => showFileMenu(e, file, e.currentTarget)}
                />
              ))}
              <ListSpacer rows={rowCount - endRow} />
            </tbody>
          </table>
        </div>
      )}
      </>
      )}

      {pagination?.pages > 1 && (
        <ListingPager pagination={pagination} onChange={onChangePage} loading={loading} />
      )}

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          anchor={menu.anchor}
          items={menu.items}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

function ListingPager({ pagination, onChange, loading }) {
  const { t } = useI18n();
  const { page, size, total, pages } = pagination;
  const start = (page - 1) * size + 1;
  const end = Math.min(page * size, total);
  const buttonClass = 'inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-[var(--gd-hover)] disabled:opacity-30 disabled:cursor-default cursor-pointer';

  return (
    <nav className="flex shrink-0 items-center justify-end gap-2 bg-[var(--gd-surface)] px-4 py-1.5 text-xs text-[var(--gd-text-secondary)] tabular-nums">
      <span className="mr-auto" aria-live="polite">{t('dashboardPaginationRange', { start, end, total })}</span>
      <TooltipButton
        tooltip={t('vaultSearchPrevious')}
        className={buttonClass}
        disabled={loading || page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <IconChevronRight className="h-4 w-4 rotate-180" />
      </TooltipButton>
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = event.currentTarget.elements.page.valueAsNumber;
          if (Number.isInteger(next) && next !== page && next >= 1 && next <= pages) onChange(next);
        }}
      >
        <input
          key={page}
          name="page"
          type="number"
          min={1}
          max={pages}
          defaultValue={page}
          aria-label={t('vaultSearchPage', { page })}
          disabled={loading}
          onBlur={(event) => { event.currentTarget.value = String(page); }}
          className="h-7 w-14 rounded-md border border-[var(--gd-border)] bg-[var(--gd-surface-elevated)] text-center text-[var(--gd-text)] focus:border-[var(--gd-primary)]"
        />
        <span>/ {pages}</span>
      </form>
      <TooltipButton
        tooltip={t('vaultSearchNext')}
        className={buttonClass}
        disabled={loading || page >= pages}
        onClick={() => onChange(page + 1)}
      >
        <IconChevronRight className="h-4 w-4" />
      </TooltipButton>
    </nav>
  );
}

function SortHeader({ active, direction, onClick, label, children }) {
  const { t } = useI18n();
  const columnTitle = label || (typeof children === 'string' ? children : '');

  const tooltipText = active
    ? (direction === 'asc' ? t('sortHeaderTooltipAsc') : t('sortHeaderTooltipDesc'))
    : t('sortHeaderTooltipDefault', { column: columnTitle });

  return (
    <div className="relative group/sort inline-block">
      <TooltipButton
        type="button"
        tooltip={tooltipText}
        aria-label={columnTitle}
        onClick={onClick}
        className={`inline-flex items-center gap-1.5 py-1 px-2 -mx-2 rounded-md font-medium text-xs transition-all duration-150 cursor-pointer select-none ${
          active
            ? 'text-[var(--gd-primary)] font-semibold bg-[var(--gd-primary-light)]/40 hover:bg-[var(--gd-primary-light)]/70'
            : 'text-[var(--gd-text-secondary)] hover:text-[var(--gd-text)] hover:bg-[var(--gd-hover)]'
        }`}
      >
        <span>{children}</span>
        {active ? (
          <span className="shrink-0 transition-transform duration-200" aria-hidden="true">
            {direction === 'asc' ? (
              <svg className="h-3.5 w-3.5 text-[var(--gd-primary)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            ) : (
              <svg className="h-3.5 w-3.5 text-[var(--gd-primary)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 5v14M19 12l-7 7-7-7" />
              </svg>
            )}
          </span>
        ) : (
          <span className="shrink-0 opacity-0 group-hover/sort:opacity-50 transition-opacity duration-150 text-[var(--gd-text-secondary)]" aria-hidden="true">
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M7 15l5 5 5-5M7 9l5-5 5 5" />
            </svg>
          </span>
        )}
      </TooltipButton>
    </div>
  );
}

function GridCardActions({ isTrash, onMenu, onRestore, onDeleteForever, actionsDisabled, actionsBusy }) {
  const { t } = useI18n();
  if (isTrash ? !onRestore && !onDeleteForever : !onMenu) return null;
  return (
    <div
      className="absolute right-1.5 top-1.5 z-10 flex items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      {isTrash ? (
        <div className="rounded-lg bg-[var(--gd-surface)]/92 backdrop-blur-xs px-1 py-0.5 shadow-sm border border-[var(--gd-border)]/60">
          <GridTrashActions
            onRestore={onRestore}
            onDeleteForever={onDeleteForever}
            disabled={actionsDisabled}
            busy={actionsBusy}
          />
        </div>
      ) : (
        <TooltipButton
          type="button"
          tooltip={t('moreActions')}
          aria-label={t('moreActions')}
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e);
          }}
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/55 text-white backdrop-blur-xs opacity-0 group-hover/card:opacity-100 group-[.selected]/card:opacity-100 focus-visible:opacity-100 hover:bg-black/75 transition-opacity cursor-pointer shadow-sm"
        >
          <IconMoreVert className="h-4 w-4" />
        </TooltipButton>
      )}
    </div>
  );
}

const GridTrashActions = memo(function GridTrashActions({ onRestore, onDeleteForever, disabled = false, busy = false }) {
  const { t } = useI18n();
  if (!onRestore && !onDeleteForever) return null;
  return (
    <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
      {onRestore && (
        <TooltipButton
          type="button"
          className="gd-row-action"
          tooltip={t('restore')}
          disabled={disabled || busy}
          onClick={(e) => {
            e.stopPropagation();
            onRestore();
          }}
        >
          <IconRestore className="h-5 w-5" />
        </TooltipButton>
      )}
      {onDeleteForever && (
        <TooltipButton
          type="button"
          className="gd-row-action"
          tooltip={t('deleteForever')}
          disabled={disabled || busy}
          onClick={(e) => {
            e.stopPropagation();
            onDeleteForever();
          }}
        >
          {busy ? (
            <span
              className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent"
              role="status"
              aria-label={t('deleteForeverProgress')}
            />
          ) : (
            <IconDeleteForever className="h-5 w-5" />
          )}
        </TooltipButton>
      )}
    </div>
  );
});

const FolderTableRow = memo(function FolderTableRow({
  folder,
  folderPath,
  selected,
  isDropTarget,
  isDragging,
  countText,
  tooltipText,
  readonly,
  isTrash,
  deleteForeverBusy,
  actionsBusy,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onMouseDown,
  onClick,
  onDoubleClick,
  onContextMenu,
  onToggleFolderSelect,
  onRenameFolder,
  onRestoreFolder,
  onDeleteForeverFolder,
  onShowFolderMenu,
}) {
  return (
    <tr
      data-folder-path={folderPath}
      style={{ height: ROW_HEIGHT }}
      className={`gd-row cursor-pointer border-b border-[var(--gd-border)] ${selected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} ${isDragging ? 'gd-drag-source' : ''}`}
      draggable={!readonly && !isTrash}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <td className="w-12 px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          className="gd-row-checkbox"
          checked={selected}
          onChange={onToggleFolderSelect}
        />
      </td>
      <td className="px-3 py-2.5 min-w-0">
        <div className="flex items-center gap-3 min-w-0 pointer-events-none">
          <IconFolder className="h-6 w-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className={`truncate ${selected ? 'font-medium text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'}`}
                title={tooltipText}
              >
                {folder.name}
              </span>
              {countText && (
                <span
                  className="shrink-0 rounded-full bg-[var(--gd-border)]/40 px-2 py-0.5 text-[11px] font-normal text-[var(--gd-text-secondary)]"
                  title={tooltipText}
                >
                  {countText}
                </span>
              )}
            </div>
            {folder.path && (
              <div className="truncate text-[11px] font-normal text-[var(--gd-text-secondary)]">
                {folder.path}
              </div>
            )}
          </div>
        </div>
      </td>
      <td className="hidden w-52 px-3 py-2.5 text-[var(--gd-text-secondary)] md:table-cell whitespace-nowrap">
        {folder.mtime ? formatDate(folder.mtime) : '—'}
      </td>
      <td className="hidden w-28 px-3 py-2.5 text-[var(--gd-text-secondary)] sm:table-cell whitespace-nowrap">
        {folder.size > 0 ? formatSize(folder.size) : '—'}
      </td>
      <td className="w-36 px-2 py-2" onClick={(e) => e.stopPropagation()}>
        <RowQuickActions
          onRename={readonly || isTrash ? undefined : onRenameFolder}
          onRestore={readonly || !isTrash ? undefined : onRestoreFolder}
          onDeleteForever={readonly || !isTrash ? undefined : onDeleteForeverFolder}
          onMore={readonly || isTrash ? undefined : onShowFolderMenu}
          busy={actionsBusy}
          actionsLocked={deleteForeverBusy && isTrash}
          alwaysVisible={isTrash}
        />
      </td>
    </tr>
  );
}, (prev, next) => {
  return (
    prev.folder === next.folder &&
    prev.folderPath === next.folderPath &&
    prev.active === next.active &&
    prev.selected === next.selected &&
    prev.isDropTarget === next.isDropTarget &&
    prev.isDragging === next.isDragging &&
    prev.countText === next.countText &&
    prev.tooltipText === next.tooltipText &&
    prev.readonly === next.readonly &&
    prev.isTrash === next.isTrash &&
    prev.deleteForeverBusy === next.deleteForeverBusy &&
    prev.actionsBusy === next.actionsBusy
  );
});

const FileTableRow = memo(function FileTableRow({
  file,
  currentFolder,
  selected,
  isDragging,
  readonly,
  isTrash,
  deleteForeverBusy,
  actionsBusy,
  onDragStart,
  onDragEnd,
  onMouseDown,
  onClick,
  onDoubleClick,
  onContextMenu,
  onToggleSelect,
  onDownload,
  onRenameFile,
  onRestoreFile,
  onDeleteForeverFile,
  onShowFileMenu,
}) {
  const { t } = useI18n();
  const fileDir = file.path ? file.path.substring(0, file.path.lastIndexOf('/') + 1) : '';
  const showPath = Boolean(fileDir && currentFolder && fileDir !== currentFolder);

  return (
    <tr
      id={`vault-file-${file.messageId}`}
      style={{ height: ROW_HEIGHT }}
      className={`gd-row cursor-pointer border-b border-[var(--gd-border)] ${selected ? 'selected' : ''} ${isDragging ? 'gd-drag-source' : ''}`}
      draggable={!readonly && !isTrash}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
    >
      <td className="w-12 px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          className="gd-row-checkbox"
          checked={selected}
          onChange={onToggleSelect}
        />
      </td>
      <td className="px-3 py-2.5 min-w-0">
        <div className="flex items-center gap-3 min-w-0">
          {fileTypeIcon(file.name, 'h-6 w-6 shrink-0')}
          <div className="min-w-0 flex-1">
            <span
              className={`truncate block ${selected ? 'font-medium text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'}`}
              title={file.name}
            >
              {file.name}
            </span>
            {isTrash && file.originalPath ? (
              <div
                className="truncate text-[11px] font-normal text-[var(--gd-text-secondary)]"
                title={`${t('originalLocation')}: ${file.originalPath}`}
              >
                <span className="opacity-70">{t('originalLocation')}:</span> {file.originalPath}
              </div>
            ) : showPath ? (
              <div className="truncate text-[11px] font-normal text-[var(--gd-text-secondary)]" title={file.path}>
                {file.path}
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td className="hidden w-52 px-3 py-2.5 text-[var(--gd-text-secondary)] md:table-cell whitespace-nowrap">
        {formatDate(file.mtime)}
      </td>
      <td className="hidden w-28 px-3 py-2.5 text-[var(--gd-text-secondary)] sm:table-cell whitespace-nowrap">
        {formatSize(file.size)}
      </td>
      <td className="w-36 px-2 py-2" onClick={(e) => e.stopPropagation()}>
        <RowQuickActions
          onDownload={onDownload}
          onRename={readonly || isTrash ? undefined : onRenameFile}
          onRestore={readonly || !isTrash ? undefined : onRestoreFile}
          onDeleteForever={readonly || !isTrash ? undefined : onDeleteForeverFile}
          onMore={readonly || isTrash ? undefined : onShowFileMenu}
          showDownload={!isTrash}
          busy={actionsBusy}
          actionsLocked={deleteForeverBusy && isTrash}
          alwaysVisible={isTrash}
        />
      </td>
    </tr>
  );
}, (prev, next) => {
  return (
    prev.file === next.file &&
    prev.currentFolder === next.currentFolder &&
    prev.active === next.active &&
    prev.selected === next.selected &&
    prev.isDragging === next.isDragging &&
    prev.readonly === next.readonly &&
    prev.isTrash === next.isTrash &&
    prev.deleteForeverBusy === next.deleteForeverBusy &&
    prev.actionsBusy === next.actionsBusy
  );
});

const FolderGridCard = memo(function FolderGridCard({
  folder,
  name,
  path,
  vaultId = 'personal',
  browseScope = 'folders',
  selected,
  hasSelection = false,
  readonly = false,
  isTrash = false,
  onMouseDown,
  onClick,
  onDoubleClick,
  onOpenDirect,
  onToggleFolderSelect,
  onContextMenu,
  onMenu,
  onManageTags,
  onDownloadFolder,
  onRestore,
  onDeleteForever,
  actionsDisabled = false,
  actionsBusy = false,
  draggable = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragEnter,
  onDragLeave,
  onDrop,
  isDropTarget = false,
  isDragging = false,
}) {
  const { t } = useI18n();
  const hasCoverCandidate = Boolean(folder?.coverMessageId || folder?.coverLocalPath);
  const { coverUrl, loading: coverLoading, onImgError, targetRef } = useCoverThumbnail({
    source: 'vault',
    chatId: vaultId,
    id: folder?.coverMessageId ?? null,
    initialLocalPath: folder?.coverLocalPath ?? null,
    enabled: hasCoverCandidate,
  });

  const formatBadge = formatCoverFormatsBadge(folder?.formats);
  const showSubtext =
    browseScope !== 'folders' && (folder?.subtext || path)
      ? folder?.subtext || path
      : '';

  return (
    <div
      ref={targetRef}
      role="button"
      tabIndex={0}
      data-folder-path={path}
      className={`gd-cover-card group/card ${selected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} ${isDragging ? 'gd-drag-source' : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onOpenDirect?.();
        } else if (e.key === ' ') {
          e.preventDefault();
          onClick(e);
        }
      }}
    >
      {/* 2:3 Portrait Cover Frame */}
      <div className="gd-cover-card-media">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            loading="lazy"
            onError={onImgError}
            className="pointer-events-none"
          />
        ) : (
          <div
            className={`flex h-full w-full items-center justify-center pointer-events-none ${coverLoading ? 'animate-pulse' : ''}`}
            style={{
              background:
                'linear-gradient(145deg, var(--gd-grid-card) 0%, color-mix(in srgb, var(--gd-primary-light) 55%, var(--gd-grid-card)) 100%)',
            }}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gd-surface)]/80 text-[var(--gd-primary)] shadow-2xs border border-[var(--gd-border)]/50">
              <IconFolderGrid className="h-5 w-5 [&>path]:fill-[var(--gd-text-secondary)]" />
            </div>
          </div>
        )}

        {/* Leave space for restore/delete controls in the trash. */}
        <div
          className={`absolute left-2 top-2 z-10 flex gap-1.5 ${
            isTrash ? 'bottom-2 right-2 flex-col items-start justify-between' : 'right-10 items-center'
          }`}
        >
          {onToggleFolderSelect && (
            <button
              type="button"
              role="checkbox"
              aria-checked={Boolean(selected)}
              aria-label={t(selected ? 'coverDeselectFolder' : 'coverSelectFolder')}
              onClick={(e) => {
                e.stopPropagation();
                onToggleFolderSelect();
              }}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border shadow-sm transition-colors cursor-pointer ${
                selected
                  ? 'bg-[var(--gd-primary)] border-[var(--gd-primary)] text-white opacity-100'
                  : `bg-black/55 border-white/45 text-white backdrop-blur-xs hover:bg-black/75 ${
                      hasSelection ? 'opacity-100' : 'opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100'
                    }`
              }`}
            >
              {selected ? (
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : null}
            </button>
          )}
          {formatBadge ? (
            <span className="pointer-events-none max-w-full truncate rounded-md bg-black/68 backdrop-blur-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/95 shadow-2xs">
              {formatBadge}
            </span>
          ) : null}
        </div>

        <GridCardActions
          isTrash={isTrash}
          onMenu={onMenu}
          onRestore={onRestore}
          onDeleteForever={onDeleteForever}
          actionsDisabled={actionsDisabled}
          actionsBusy={actionsBusy}
        />
      </div>

      {/* Metadata & Quick Actions Footer */}
      <div className="flex shrink-0 flex-col gap-1 p-2">
        <div className="min-w-0 space-y-0.5">
          <div
            onMouseEnter={(e) => applyConditionalTruncationTitle(e, name)}
            className={`line-clamp-2 text-xs font-semibold leading-snug ${
              selected ? 'text-[var(--gd-primary)]' : 'text-[var(--gd-text)] group-hover/card:text-[var(--gd-primary)]'
            }`}
          >
            {name}
          </div>
          {showSubtext ? (
            <div
              onMouseEnter={(e) => applyConditionalTruncationTitle(e, showSubtext)}
              className="truncate text-[10.5px] font-medium text-[var(--gd-text-secondary)]/90"
            >
              {showSubtext}
            </div>
          ) : null}
        </div>

        {!isTrash && (
          <div
            className={`grid w-full auto-cols-fr grid-flow-col gap-1 border-t border-[var(--gd-border)]/60 pt-1 ${
              hasSelection ? 'opacity-60' : ''
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            {!readonly && onManageTags && (
              <TooltipButton
                type="button"
                tooltip={t('coverManageTags')}
                aria-label={t('coverManageTags')}
                onClick={(e) => {
                  e.stopPropagation();
                  onManageTags();
                }}
                className="flex h-6 w-full items-center justify-center rounded-md text-[var(--gd-text-secondary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] transition-colors cursor-pointer"
              >
                <IconLabel className="h-3.5 w-3.5" />
              </TooltipButton>
            )}
            <TooltipButton
              type="button"
              tooltip={t('coverOpenFolder')}
              aria-label={t('coverOpenFolder')}
              onClick={(e) => {
                e.stopPropagation();
                onOpenDirect?.();
              }}
              className="flex h-6 w-full items-center justify-center rounded-md text-[var(--gd-text-secondary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] transition-colors cursor-pointer"
            >
              <IconOpen className="h-3.5 w-3.5" />
            </TooltipButton>
            {onDownloadFolder && (
              <TooltipButton
                type="button"
                tooltip={t('coverDownloadFolder')}
                aria-label={t('coverDownloadFolder')}
                onClick={(e) => {
                  e.stopPropagation();
                  onDownloadFolder();
                }}
                className="flex h-6 w-full items-center justify-center rounded-md text-[var(--gd-text-secondary)] hover:bg-[var(--gd-primary-light)] hover:text-[var(--gd-primary)] transition-colors cursor-pointer"
              >
                <IconDownload className="h-3.5 w-3.5" />
              </TooltipButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}, (prev, next) => {
  return (
    prev.folder === next.folder &&
    prev.name === next.name &&
    prev.path === next.path &&
    prev.vaultId === next.vaultId &&
    prev.browseScope === next.browseScope &&
    prev.active === next.active &&
    prev.selected === next.selected &&
    prev.hasSelection === next.hasSelection &&
    prev.readonly === next.readonly &&
    prev.isTrash === next.isTrash &&
    prev.isDropTarget === next.isDropTarget &&
    prev.isDragging === next.isDragging &&
    prev.actionsDisabled === next.actionsDisabled &&
    prev.actionsBusy === next.actionsBusy &&
    prev.draggable === next.draggable
  );
});

const FileGridCard = memo(function FileGridCard({
  file,
  vaultId = 'personal',
  currentFolder,
  selected,
  onMouseDown,
  onClick,
  onDoubleClick,
  onContextMenu,
  onMenu,
  onRestore,
  onDeleteForever,
  actionsDisabled = false,
  actionsBusy = false,
  draggable = false,
  onDragStart,
  onDragEnd,
  isDragging = false,
  isTrash = false,
}) {
  const { t } = useI18n();
  const isImage = isPreviewableImageName(file.name);
  const { coverUrl: thumbSrc, onImgError, targetRef } = useCoverThumbnail({
    source: 'vault',
    chatId: vaultId,
    id: file.messageId,
    initialLocalPath: file.thumbnailPath || file.localPath || null,
    enabled: isImage,
  });
  const fileDir = file.path ? file.path.substring(0, file.path.lastIndexOf('/') + 1) : '';
  const showPath = Boolean(fileDir && currentFolder && fileDir !== currentFolder);

  return (
    <div
      ref={targetRef}
      id={`vault-file-${file.messageId}`}
      role="button"
      tabIndex={0}
      className={`relative group/card gd-grid-file ${selected ? 'selected' : ''} ${isDragging ? 'gd-drag-source' : ''}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick(e);
        }
      }}
    >
      <div className="gd-grid-file-header">
        {fileTypeIcon(file.name, 'h-5 w-5 shrink-0')}
        <div className="min-w-0 flex-1">
          <span
            onMouseEnter={(e) => applyConditionalTruncationTitle(e, file.name)}
            className={`truncate block text-sm ${selected ? 'font-medium text-[var(--gd-primary)]' : 'text-[var(--gd-text)]'}`}
          >
            {file.name}
          </span>
          {isTrash && file.originalPath ? (
            <div
              className="truncate text-[10px] font-normal text-[var(--gd-text-secondary)]"
              title={`${t('originalLocation')}: ${file.originalPath}`}
            >
              <span className="opacity-70">{t('originalLocation')}:</span> {file.originalPath}
            </div>
          ) : showPath ? (
            <div className="truncate text-[10px] font-normal text-[var(--gd-text-secondary)]" title={file.path}>
              {file.path}
            </div>
          ) : null}
        </div>
        <GridCardActions
          isTrash={isTrash}
          onMenu={onMenu}
          onRestore={onRestore}
          onDeleteForever={onDeleteForever}
          actionsDisabled={actionsDisabled}
          actionsBusy={actionsBusy}
        />
      </div>
      {thumbSrc ? (
        <div className="gd-grid-file-preview">
          <img src={thumbSrc} alt="" loading="lazy" onError={onImgError} />
        </div>
      ) : (
        <div className="gd-grid-file-preview gd-grid-file-preview--placeholder">
          {fileTypeIcon(file.name, 'h-12 w-12 opacity-80')}
        </div>
      )}
    </div>
  );
}, (prev, next) => {
  return (
    prev.file === next.file &&
    prev.vaultId === next.vaultId &&
    prev.currentFolder === next.currentFolder &&
    prev.active === next.active &&
    prev.selected === next.selected &&
    prev.isDragging === next.isDragging &&
    prev.actionsDisabled === next.actionsDisabled &&
    prev.actionsBusy === next.actionsBusy &&
    prev.draggable === next.draggable &&
    prev.isTrash === next.isTrash
  );
});

export const RowQuickActions = memo(function RowQuickActions({
  onDownload,
  onRename,
  onRestore,
  onDeleteForever,
  onMore,
  showDownload = false,
  onOpenFolder,
  busy = false,
  actionsLocked = false,
  alwaysVisible = false,
}) {
  const { t } = useI18n();
  const actions_class = alwaysVisible
    ? 'gd-row-actions gd-row-actions--always'
    : 'gd-row-actions';
  const controls_disabled = busy || actionsLocked;

  return (
    <div className={actions_class}>
      {onOpenFolder && (
        <TooltipButton type="button" className="gd-row-action" tooltip={t('openFolder')} onClick={onOpenFolder}>
          <IconFolder className="h-5 w-5" />
        </TooltipButton>
      )}
      {showDownload && onDownload && (
        <TooltipButton type="button" className="gd-row-action" tooltip={t('download')} onClick={onDownload}>
          <IconDownload className="h-5 w-5" />
        </TooltipButton>
      )}
      {onRename && (
        <TooltipButton type="button" className="gd-row-action" tooltip={t('rename')} onClick={onRename}>
          <IconRename className="h-5 w-5" />
        </TooltipButton>
      )}
      {onRestore && (
        <TooltipButton
          type="button"
          className="gd-row-action"
          tooltip={t('restore')}
          onClick={onRestore}
          disabled={controls_disabled}
        >
          <IconRestore className="h-5 w-5" />
        </TooltipButton>
      )}
      {onDeleteForever && (
        <TooltipButton
          type="button"
          className="gd-row-action"
          tooltip={t('deleteForever')}
          onClick={onDeleteForever}
          disabled={controls_disabled}
        >
          {busy ? (
            <span
              className="h-5 w-5 animate-spin rounded-full border-2 border-[var(--gd-primary)] border-t-transparent"
              role="status"
              aria-label={t('deleteForeverProgress')}
            />
          ) : (
            <IconDeleteForever className="h-5 w-5" />
          )}
        </TooltipButton>
      )}
      {onMore && (
        <TooltipButton type="button" className="gd-row-action" tooltip={t('moreActions')} onClick={onMore}>
          <IconMoreVert className="h-5 w-5" />
        </TooltipButton>
      )}
    </div>
  );
});
