import { useState, useEffect, useMemo } from 'react';
import { TooltipButton } from '../TooltipButton';
import { BrowserScreen } from '../BrowserScreen';
import { SearchResultsBody } from '../SearchResultsBody';
import { SettingsScreen } from '../../screens/SettingsScreen';
import { GDriveSyncScreen } from '../../screens/GDriveSyncScreen';
import { YoutubeScreen } from '../../screens/youtube';
import { TransferScreen } from '../../screens/TransferScreen';
import { DashboardScreen } from '../../screens/DashboardScreen';
import { VersionsScreen } from '../../screens/VersionsScreen';
import { DuplicatesScreen } from '../../screens/DuplicatesScreen';
import { DriveBreadcrumb } from '../DriveBreadcrumb';
import { CreateTagDialog } from '../CreateTagDialog';
import { CoverPrefetchProgressBar } from '../CoverPrefetchProgressBar';
import { IconDeleteForever } from '../DriveIcons';
import { useDialog } from '../../context/DialogContext';
import { DEFAULT_TRASH_FOLDER, isTrashPath } from '../../constants/vaultConstants';

export function VaultContentArea({
  revealFileRef,
  section,
  navigation,
  vault,
  activeVaultChatId = 'personal',
  ownedVaults = [],
  sharedVaults,
  sharedUploadActions,
  selection,
  actions,
  tagFilter,
  folderSummary,
  activeAccount,
  coverPrefetch = null,
  onCancelCoverPrefetch = null,
  onSignOut,
  onOpenVaultFolder = null,
  onOpenUpdateModal,
  t,
  showToast,
}) {
  const {
    isSearching,
    searchResults,
    searchLoading,
    searchFailed,
    searchPage,
    searchPrevious,
    searchNext,
    setSection,
    vaultView,
    setVaultView,
  } = navigation;

  const {
    selectedIds,
    selectedFolders,
    selectionCount,
    canDownloadSelection,
    clearSelection,
    toggleSelect,
    applyItemSelection,
    selectAllInView,
  } = selection;

  const {
    setPreviewFile,
    handleDownload,
    handleDownloadFolder,
    handleSaveAs,
    handleOpenFile,
    handleRenameFile,
    handleRenameFolder,
    handleMoveFile,
    handleMoveFolder,
    handleMoveEntriesDirect,
    handleFolderTags,
    handleTrashFile,
    handleTrashFolder,
    handleRestoreFolder,
    handleDeleteForeverFolder,
    handleRestoreFile,
    handleDeleteForeverFile,
    handleUploadFiles,
    handleUploadFolder,
    handleCreateFolder,
    handleDownloadSelected,
    handleMoveSelected,
    handleTrashSelected,
    handleRestoreSelected,
    handleDeleteForeverSelected,
    delete_forever_busy,
    delete_forever_target_keys,
  } = actions;

  const { prompt, confirm } = useDialog();
  function showVersions(file) {
    setSection('versions', { versionPath: file.path });
  }

  const [showCreateTagDialog, setShowCreateTagDialog] = useState(false);
  const [visitedSections, setVisitedSections] = useState(() => new Set(['vault', section]));

  useEffect(() => {
    setVisitedSections((prev) => {
      if (prev.has(section)) return prev;
      const next = new Set(prev);
      next.add(section);
      return next;
    });
  }, [section]);

  async function handleRenameTag(tag) {
    const newName = await prompt(t('newName'), tag);
    if (!newName?.trim() || newName.trim() === tag) return;
    const ok = await tagFilter?.renameTag?.(tag, newName.trim());
    if (!ok) {
      showToast(t('errorGeneric'), { variant: 'error' });
    }
  }

  async function handleDeleteTag(tag) {
    await confirm(t('tagDeleteConfirm', { name: tag }), {
      title: t('confirmTitle'),
      confirmLabel: t('deleteConfirmAction'),
      busyLabel: t('processing'),
      variant: 'danger',
      onConfirm: async () => {
        const res = await tagFilter?.deleteTag?.(tag);
        if (!res) {
          showToast(t('errorGeneric'), { variant: 'error' });
        }
      },
    });
  }

  async function handleSaveNewTag(tagName, folderPath) {
    const folderRes = await window.televault?.vault?.getFolderTags(folderPath);
    const existingTags = folderRes?.ok ? folderRes.tags || [] : [];
    if (!existingTags.includes(tagName)) {
      const nextTags = [...existingTags, tagName];
      const saveRes = await window.televault?.vault?.setFolderTags(folderPath, nextTags);
      if (!saveRes?.ok) {
        showToast(saveRes?.error || t('errorGeneric'), { variant: 'error' });
        return false;
      }
    }
    await tagFilter?.refresh?.();
    return true;
  }

  function openFolder(name, explicitPath = null) {
    clearSelection();
    if (!isTrash) tagFilter?.clearTags?.();
    if (explicitPath) {
      vault.goTo(explicitPath);
    } else {
      const base = vault.currentFolder.endsWith('/') ? vault.currentFolder : `${vault.currentFolder}/`;
      vault.goTo(`${base}${name}/`);
    }
  }

  function handleDashboardOpenFolder(folderPath) {
    tagFilter.clearTags();
    navigation.openOwnedFolder(folderPath);
  }

  function handleDashboardOpenFile(file) {
    const parent = file.path.slice(0, file.path.lastIndexOf('/') + 1) || '/';
    tagFilter.clearTags();
    navigation.openOwnedFolder(parent);
    void handleOpenFile(file);
  }

  const sortedTagFolders = useMemo(() => {
    const items = [...(tagFilter?.filteredFolderItems || [])];
    const isShared = section === 'shared-vault';
    const field = (isShared ? sharedVaults?.sortField : vault?.sortField) || 'name';
    const dir = (isShared ? sharedVaults?.sortDirection : vault?.sortDirection) || 'asc';
    items.sort((a, b) => {
      let cmp = 0;
      if (field === 'name') {
        cmp = (a.name || '').localeCompare(b.name || '');
      } else if (field === 'mtime') {
        const timeA = a.mtime ? new Date(a.mtime).getTime() : 0;
        const timeB = b.mtime ? new Date(b.mtime).getTime() : 0;
        cmp = timeA - timeB;
      } else if (field === 'size') {
        cmp = (a.size || 0) - (b.size || 0);
      }
      return dir === 'asc' ? cmp : -cmp;
    });
    return items;
  }, [
    tagFilter?.filteredFolderItems,
    section,
    sharedVaults?.sortField,
    sharedVaults?.sortDirection,
    vault?.sortField,
    vault?.sortDirection,
  ]);

  function renderSharedVault() {
    const noop = () => {};

    const sharedDownloadFolder = async (folderName, explicitPath) => {
      const folderPath = explicitPath || `${sharedVaults.currentFolder}${folderName}/`;
      const result = await window.televault?.sharedVault?.downloadFolder(sharedVaults.activeVaultId, folderPath);
      if (result?.cancelled) return;
      if (!result?.ok) {
        showToast(result?.error || t('errorGeneric'), { variant: 'error' });
        return;
      }
      showToast(t('saveFolderDone', { saved: result.saved, total: result.total, path: result.destRoot }));
    };

    const sharedDownload = async (file) => {
      const result = await window.televault?.sharedVault?.download(sharedVaults.activeVaultId, file.messageId);
      if (result?.cancelled) return;
      if (!result?.ok) {
        const msg = result?.error === 'tvenc_locked' ? t('tvencErrorWrongPassphrase') : (result?.error || t('errorGeneric'));
        showToast(msg, { variant: 'error' });
        return;
      }
      showToast(t('downloadDone', { path: result.path }));
    };

    if (section === 'shared-vault' && isSearching) {
      return (
        <SearchResultsBody
          key={searchPage}
          search={navigation.sharedSearch}
          files={searchResults}
          loading={searchLoading}
          failed={searchFailed}
          page={searchPage}
          onPrevious={searchPrevious}
          onNext={searchNext}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onOpenFile={noop}
          onApplyItemSelection={applyItemSelection}
          onDownload={sharedDownload}
          onRenameFile={noop}
          onMoveFile={noop}
          onTrashFile={noop}
          onSaveAs={noop}
          onPreview={(file) => setPreviewFile(file)}
          viewMode={sharedVaults.viewMode}
          vaultId={sharedVaults.activeVaultId}
        />
      );
    }

    const activeTagCount = tagFilter?.activeTags?.length || (tagFilter?.activeTag ? 1 : 0);
    const isTagFiltered = activeTagCount > 0;

    return (
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        {/* Breadcrumb Bar at the top of Shared Vault content */}
        <div className="flex min-h-10 shrink-0 items-center justify-between gap-3 bg-[var(--gd-surface)] px-4 py-2">
          <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
            <DriveBreadcrumb
              crumbs={sharedVaults.breadcrumbs}
              onNavigate={(path) => {
                clearSelection();
                sharedVaults.goTo(path);
              }}
              showSingle={true}
            />
            {folderSummary?.text && (
              <span
                className="text-xs text-[var(--gd-text-secondary)] whitespace-nowrap select-none opacity-75 hidden sm:inline shrink-0"
                title={folderSummary.tooltip}
              >
                • {folderSummary.text}
              </span>
            )}
          </div>
        </div>

        {isTagFiltered && (
          <div className="flex items-center justify-between gap-3 bg-[var(--gd-surface)] px-4 py-2 text-xs text-[var(--gd-text-secondary)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span>{t('tagsTitle')}:</span>
              <span className="font-semibold text-[var(--gd-text)]">
                {(tagFilter.activeTags || [tagFilter.activeTag]).join(', ')}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span>{t('tagFolderCount', { n: String(tagFilter.filteredFolders?.length || 0) })}</span>
              <button
                type="button"
                onClick={() => tagFilter.clearTags?.()}
                className="inline-flex items-center gap-1 rounded-full border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/30 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
              >
                <span>✕</span>
                <span>{t('clearFilter')}</span>
              </button>
            </div>
          </div>
        )}

        <CoverPrefetchProgressBar
          progress={
            coverPrefetch?.running && Number(coverPrefetch.chatId) === Number(sharedVaults.activeVaultId)
              ? coverPrefetch
              : null
          }
          onCancel={onCancelCoverPrefetch}
          t={t}
        />

        <BrowserScreen
          active={section === 'shared-vault'}
          pagination={isTagFiltered ? null : sharedVaults.pagination}
          folderHistory={sharedVaults.folderHistory}
          historyActive={section === 'shared-vault' && !isTagFiltered && Boolean(sharedVaults.activeVaultId)}
          onHistoryNavigate={sharedVaults.navigateHistory}
          onChangePage={sharedVaults.changePage}
          folders={isTagFiltered ? sortedTagFolders : sharedVaults.folders}
          files={isTagFiltered ? [] : sharedVaults.files}
          currentFolderCounts={isTagFiltered ? null : sharedVaults.currentFolderCounts}
          loading={isTagFiltered ? Boolean(tagFilter?.tagFilterLoading) : (sharedVaults.loading || (sharedVaults.scanning && !sharedVaults.folders.length && !sharedVaults.files.length))}
          emptyText={
            isTagFiltered
              ? t('tagFoldersEmpty')
              : sharedVaults.browseScope === 'stories'
              ? t('scopeStoriesEmpty')
              : sharedVaults.browseScope === 'files'
              ? t('scopeFilesEmpty')
              : undefined
          }
          readonly={true}
          canUpload={Boolean(sharedUploadActions?.canUpload)}
          onCreateFolder={sharedUploadActions?.canUpload ? sharedUploadActions.onCreateFolder : undefined}
          onUploadFiles={sharedUploadActions?.canUpload ? sharedUploadActions.onUploadFiles : undefined}
          onUploadFolder={sharedUploadActions?.canUpload ? sharedUploadActions.onUploadFolder : undefined}
          viewMode={sharedVaults.viewMode}
          sortField={sharedVaults.sortField}
          sortDirection={sharedVaults.sortDirection}
          trashFolder="__never_match__"
          vaultId={sharedVaults.activeVaultId}
          browseScope={isTagFiltered ? 'tags' : sharedVaults.browseScope}
          currentFolder={sharedVaults.currentFolder}
          selectedIds={selectedIds}
          selectedFolders={selectedFolders}
          onOpenFolder={(f, explicitPath = null) => {
            clearSelection();
            tagFilter?.clearTags?.();
            if (explicitPath) {
              sharedVaults.goTo(explicitPath);
            } else {
              const base = sharedVaults.currentFolder.endsWith('/') ? sharedVaults.currentFolder : `${sharedVaults.currentFolder}/`;
              sharedVaults.goTo(`${base}${f}/`);
            }
          }}
          onToggleSort={sharedVaults.toggleSort}
          onToggleViewMode={sharedVaults.toggleViewMode}
          onToggleSelect={toggleSelect}
          onApplyItemSelection={applyItemSelection}
          onToggleFolderSelect={(name, explicitPath) => {
            const folderPath = explicitPath || `${sharedVaults.currentFolder}${name}/`;
            const currentFolders = isTagFiltered ? sortedTagFolders : sharedVaults.folders;
            const currentFiles = isTagFiltered ? [] : sharedVaults.files;
            applyItemSelection(
              `folder:${folderPath}`,
              { additive: true, range: false },
              [
                ...currentFolders.map((f) => `folder:${f.path || `${sharedVaults.currentFolder}${f.name}/`}`),
                ...currentFiles.map((f) => `file:${f.messageId}`),
              ],
            );
          }}
          onOpenFile={handleOpenFile}
          onRenameFile={noop}
          onRenameFolder={noop}
          onMoveFile={noop}
          onMoveFolder={noop}
          onFolderTags={noop}
          onTrashFile={noop}
          onTrashFolder={noop}
          onRestoreFolder={noop}
          onDeleteForeverFolder={noop}
          onRestoreFile={noop}
          onDeleteForeverFile={noop}
          onDownload={sharedDownload}
          onDownloadFolder={sharedDownloadFolder}
          onSaveAs={noop}
          onPreview={(file) => setPreviewFile(file)}
          selectionCount={selectionCount}
          canDownloadSelection={canDownloadSelection}
          onClearSelection={clearSelection}
          onDownloadSelected={async () => {
            for (const messageId of selectedIds) {
              await sharedDownload({ messageId });
            }
            for (const folderPath of selectedFolders) {
              await sharedDownloadFolder(null, folderPath);
            }
            clearSelection();
          }}
          onSelectAll={() => selectAllInView(isTagFiltered
            ? { currentFolder: sharedVaults.currentFolder, folders: sortedTagFolders, files: [] }
            : sharedVaults)}
          hideToolbar={true}
        />
      </div>
    );
  }

  const isTrash = isTrashPath(vault.currentFolder, vault.stats?.trashFolder || DEFAULT_TRASH_FOLDER);
  const itemCount = vault.pagination?.total ?? ((vault.files?.length || 0) + (vault.folders?.length || 0));
  const inTrashSubfolder = vault.browseScope === 'folders' && vault.currentFolder !== navigation.trash_root;
  const showEmptyTrash = isTrash && !inTrashSubfolder && (itemCount > 0 || vault.currentFolderCounts?.hasTrashItems);
  const showBreadcrumb = !isTrash || inTrashSubfolder || showEmptyTrash;

  const activeTagCount = tagFilter?.activeTags?.length || (tagFilter?.activeTag ? 1 : 0);
  const isTagFiltered =
    section === 'vault' &&
    !isTrash &&
    vaultView !== 'duplicates' &&
    !isSearching &&
    activeTagCount > 0;
  const duplicatesActive = section === 'duplicates' || (section === 'vault' && vaultView === 'duplicates');
  const isVaultMainActive =
    section === 'vault' &&
    !isSearching &&
    vaultView !== 'duplicates';

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* 1. Main Vault BrowserScreen (Keep-Alive) */}
      <div
        className={
          isVaultMainActive
            ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
        }
      >
        {/* Breadcrumb Bar at the top of Vault content */}
        {showBreadcrumb && (() => {
          const activeCrumbs = isTrash ? navigation.trash_breadcrumbs : vault.breadcrumbs;
          const showBreadcrumbCrumb = isTrash || (Array.isArray(activeCrumbs) && activeCrumbs.length > 1);
          return (
          <div className="flex min-h-10 shrink-0 items-center justify-between bg-[var(--gd-surface)] px-4 py-2">
            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              <DriveBreadcrumb
                crumbs={activeCrumbs}
                onNavigate={vault.goTo}
                showSingle={isTrash}
              />
              {isTrash && itemCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-xs font-semibold tabular-nums bg-[var(--gd-surface-elevated)] text-[var(--gd-text-secondary)] border border-[var(--gd-border)]/70 shrink-0">
                  {itemCount.toLocaleString()}
                </span>
              )}
              {!isTrash && folderSummary?.text && (
                <span
                  className="text-xs text-[var(--gd-text-secondary)] whitespace-nowrap select-none opacity-75 hidden sm:inline shrink-0"
                  title={folderSummary.tooltip}
                >
                  {showBreadcrumbCrumb ? `• ${folderSummary.text}` : folderSummary.text}
                </span>
              )}
            </div>
            {showEmptyTrash && (
              <TooltipButton
                type="button"
                onClick={() => void actions.handleEmptyTrash?.()}
                disabled={actions.delete_forever_busy}
                className="ml-2 h-9 shrink-0 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-red-600 dark:text-red-400 bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 rounded-xl transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                aria-label={t('emptyTrashButton')}
                tooltip={t('emptyTrashTooltip')}
              >
                {actions.delete_forever_busy ? (
                  <span
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
                    role="status"
                  />
                ) : (
                  <IconDeleteForever className="h-4 w-4" />
                )}
                <span>{t('emptyTrashButton')}</span>
              </TooltipButton>
            )}
          </div>
          );
        })()}
        {isTrash && itemCount > 0 && (
          <div className="mx-4 mb-2 flex shrink-0 items-center gap-2 rounded-lg bg-[var(--gd-surface-elevated)] px-3 py-2 text-xs text-[var(--gd-text-secondary)]">
            <svg className="h-4 w-4 shrink-0 text-[var(--gd-text-secondary)]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{t('trashInfoBanner')}</span>
          </div>
        )}
        {isTagFiltered && (
          <div className="flex items-center justify-between gap-3 bg-[var(--gd-surface)] px-4 py-2 text-xs text-[var(--gd-text-secondary)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span>{t('tagsTitle')}:</span>
              <span className="font-semibold text-[var(--gd-text)]">
                {(tagFilter.activeTags || [tagFilter.activeTag]).join(', ')}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span>{t('tagFolderCount', { n: String(tagFilter.filteredFolders?.length || 0) })}</span>
              <button
                type="button"
                onClick={() => tagFilter.clearTags?.()}
                className="inline-flex items-center gap-1 rounded-full border border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/30 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
              >
                <span>✕</span>
                <span>{t('clearFilter')}</span>
              </button>
            </div>
          </div>
        )}
        <CoverPrefetchProgressBar
          progress={coverPrefetch?.running && coverPrefetch.chatId == null ? coverPrefetch : null}
          onCancel={onCancelCoverPrefetch}
          t={t}
        />
        <BrowserScreen
          active={isVaultMainActive}
          pagination={isTagFiltered ? null : vault.pagination}
          folderHistory={vault.folderHistory}
          duplicatesActive={duplicatesActive}
          vaultSearch={navigation.vaultSearch}
          searchDraft={navigation.searchDraft}
          historyActive={duplicatesActive || Boolean(navigation.vaultSearch) || (isVaultMainActive && !isTagFiltered)}
          onHistoryNavigate={entry => {
            if (entry.id === 'vault-search') {
              setSection('vault');
              tagFilter?.clearTags?.();
              if (isTrash) vault.goTo(entry.folder);
              navigation.restoreSearch(entry.search);
              return;
            }
            if (duplicatesActive || isSearching) {
              setSection('vault');
              setVaultView?.('files');
              tagFilter?.clearTags?.();
            }
            if (isSearching || entry.searchDraft !== navigation.searchDraft) {
              navigation.restoreSearch(entry.searchDraft ?? null);
            }
            vault.navigateHistory(entry);
          }}
          onChangePage={vault.changePage}
          revealFileRef={revealFileRef}
          folders={isTagFiltered ? sortedTagFolders : vault.folders}
          files={isTagFiltered ? [] : vault.files}
          currentFolderCounts={isTagFiltered ? null : vault.currentFolderCounts}
          loading={isTagFiltered ? Boolean(tagFilter?.tagFilterLoading) : vault.loading}
          emptyText={
            isTagFiltered
              ? t('tagFoldersEmpty')
              : vault.browseScope === 'stories'
              ? t('scopeStoriesEmpty')
              : vault.browseScope === 'files'
              ? t('scopeFilesEmpty')
              : undefined
          }
          viewMode={vault.viewMode}
          sortField={vault.sortField}
          sortDirection={vault.sortDirection}
          trashFolder={vault.stats.trashFolder}
          vaultId={activeVaultChatId}
          browseScope={isTagFiltered ? 'tags' : vault.browseScope}
          currentFolder={vault.currentFolder}
          selectedIds={selectedIds}
          selectedFolders={selectedFolders}
          onOpenFolder={openFolder}
          onToggleSort={vault.toggleSort}
          onToggleViewMode={vault.toggleViewMode}
          onToggleSelect={toggleSelect}
          onApplyItemSelection={applyItemSelection}
          onToggleFolderSelect={(name, explicitPath) => {
            const folderPath = explicitPath || `${vault.currentFolder}${name}/`;
            const currentFolders = isTagFiltered ? sortedTagFolders : vault.folders;
            const currentFiles = isTagFiltered ? [] : vault.files;
            applyItemSelection(
              `folder:${folderPath}`,
              { additive: true, range: false },
              [
                ...currentFolders.map((folder) => `folder:${folder.path || `${vault.currentFolder}${folder.name}/`}`),
                ...currentFiles.map((file) => `file:${file.messageId}`),
              ],
            );
          }}
          onOpenFile={handleOpenFile}
          onRenameFile={handleRenameFile}
          onRenameFolder={handleRenameFolder}
          onMoveFile={handleMoveFile}
          onMoveFolder={handleMoveFolder}
          onMoveEntriesDirect={handleMoveEntriesDirect}
          onFolderTags={handleFolderTags}
          onTrashFile={handleTrashFile}
          onTrashFolder={handleTrashFolder}
          onRestoreFolder={handleRestoreFolder}
          onDeleteForeverFolder={handleDeleteForeverFolder}
          onRestoreFile={handleRestoreFile}
          onDeleteForeverFile={handleDeleteForeverFile}
          onVersions={showVersions}
          onDownload={handleDownload}
          onDownloadFolder={handleDownloadFolder}
          onSaveAs={handleSaveAs}
          onPreview={(file) => setPreviewFile(file)}
          onUploadFiles={handleUploadFiles}
          onUploadFolder={handleUploadFolder}
          onCreateFolder={handleCreateFolder}
          selectionCount={selectionCount}
          canDownloadSelection={canDownloadSelection}
          onClearSelection={clearSelection}
          onDownloadSelected={handleDownloadSelected}
          onMoveSelected={handleMoveSelected}
          onTrashSelected={handleTrashSelected}
          onRestoreSelected={handleRestoreSelected}
          onDeleteForeverSelected={handleDeleteForeverSelected}
          onSelectAll={() => {
            if (isTagFiltered) {
              const allKeys = sortedTagFolders.map((folder) => `folder:${folder.path || `${vault.currentFolder}${folder.name}/`}`);
              const newFolders = new Set(sortedTagFolders.map((folder) => folder.path || `${vault.currentFolder}${folder.name}/`));
              selection.setSelectedIds(new Set());
              selection.setSelectedFolders(newFolders);
              selection.setLastSelectedKey(allKeys.at(-1) ?? null);
            } else {
              selectAllInView(vault);
            }
          }}
          deleteForeverBusy={delete_forever_busy}
          deleteForeverTargetKeys={delete_forever_target_keys}
          onOpenDuplicates={() => {
            if (isSearching) navigation.clearSearch();
            setVaultView?.('duplicates');
          }}
          hideToolbar={true}
        />
        {showCreateTagDialog && (
          <CreateTagDialog
            initialFolder={
              selectedFolders.size === 1
                ? [...selectedFolders][0]
                : vault.currentFolder !== '/'
                ? vault.currentFolder
                : ''
            }
            onCancel={() => setShowCreateTagDialog(false)}
            onSave={handleSaveNewTag}
          />
        )}
      </div>

      {/* 3. Search Results */}
      {section === 'vault' && isSearching && (
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
          <SearchResultsBody
            key={searchPage}
            files={searchResults}
            folders={navigation.searchFolders}
            search={navigation.vaultSearch}
            history={vault.folderHistory}
            onOpenFolder={path => {
              navigation.leaveSearchResults();
              setVaultView('files');
              openFolder(null, path);
            }}
            loading={searchLoading}
            failed={searchFailed}
            page={searchPage}
            onPrevious={searchPrevious}
            onNext={searchNext}
            selectedIds={selectedIds}
            selectedFolders={selectedFolders}
            onToggleSelect={toggleSelect}
            onToggleFolderSelect={(name, explicitPath) => {
              const folderPath = explicitPath || `${vault.currentFolder}${name}/`;
              applyItemSelection(
                `folder:${folderPath}`,
                { additive: true, range: false },
                navigation.searchFolders.map((folder) => `folder:${folder.path}`),
              );
            }}
            onOpenFile={handleOpenFile}
            onApplyItemSelection={applyItemSelection}
            onVersions={showVersions}
            onDownload={handleDownload}
            onDownloadFolder={handleDownloadFolder}
            onRenameFile={handleRenameFile}
            onRenameFolder={handleRenameFolder}
            onMoveFile={handleMoveFile}
            onMoveFolder={handleMoveFolder}
            onFolderTags={handleFolderTags}
            onTrashFile={handleTrashFile}
            onTrashFolder={handleTrashFolder}
            onSaveAs={handleSaveAs}
            onPreview={(file) => setPreviewFile(file)}
            viewMode={vault.viewMode}
            vaultId={activeVaultChatId}
          />
        </div>
      )}

      {visitedSections.has('versions') && (
        <div className={section === 'versions' ? 'flex min-h-0 flex-1' : 'hidden'}>
          <VersionsScreen key={JSON.stringify([activeVaultChatId, navigation.versionPath])}
            memory={navigation.versionMemory}
            active={section === 'versions'} vault={vault} path={navigation.versionPath} expectedChatId={activeVaultChatId}
            onClear={() => setSection('versions', { versionPath: null })} />
        </div>
      )}

      {/* 4. Duplicates View */}
      {(duplicatesActive || vaultView === 'duplicates') && (
        <div className={duplicatesActive ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'}>
          <DuplicatesScreen
            key={activeVaultChatId}
            history={vault.folderHistory}
            onOpenFolder={path => {
              setSection('vault');
              setVaultView?.('files');
              navigation.clearSearch();
              openFolder(null, path);
            }}
          />
        </div>
      )}

      {/* 5. GDrive Sync */}
      {visitedSections.has('gdrive') && (
        <div
          className={
            section === 'gdrive'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <GDriveSyncScreen isActive={section === 'gdrive'} />
        </div>
      )}

      {/* 5b. YouTube Sync */}
      {visitedSections.has('youtube') && (
        <div
          className={
            section === 'youtube'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <YoutubeScreen
            isActive={section === 'youtube'}
            activeAccountId={activeAccount?.id || null}
            ownedVaults={ownedVaults}
            sharedVaults={sharedVaults?.vaults || []}
            onOpenVaultFolder={onOpenVaultFolder}
          />
        </div>
      )}

      {/* 6. Transfers */}
      {visitedSections.has('transfers') && (
        <div
          className={
            section === 'transfers'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <TransferScreen isActive={section === 'transfers'} />
        </div>
      )}

      {/* 7. Dashboard */}
      {visitedSections.has('dashboard') && (
        <div
          className={
            section === 'dashboard'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <DashboardScreen
            onOpenFolder={handleDashboardOpenFolder}
            onOpenFile={handleDashboardOpenFile}
          />
        </div>
      )}

      {/* 8. Settings */}
      {visitedSections.has('settings') && (
        <div
          className={
            section === 'settings'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          <SettingsScreen
            account={activeAccount}
            onSignOut={onSignOut}
            onOpenUpdateModal={onOpenUpdateModal}
            activeTab={navigation.settingsTab}
            onSelectTab={navigation.setSettingsTab}
          />
        </div>
      )}

      {/* 9. Shared Vault */}
      {visitedSections.has('shared-vault') && (
        <div
          className={
            section === 'shared-vault'
              ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden'
              : 'hidden'
          }
        >
          {renderSharedVault()}
        </div>
      )}
    </div>
  );
}
