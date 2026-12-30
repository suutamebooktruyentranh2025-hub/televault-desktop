import { useState, useEffect, useCallback } from 'react';
import { appLog } from '../../utils/logger';
import { shouldOpenFilePreview } from '../../utils/filePreview';
import { formatVaultEditError } from '../../utils/vaultEditError';
import { buildTrashConfirmMessage, buildRestoreConfirmMessage, buildDeleteForeverConfirmMessage } from '../../utils/trashConfirm';
import { folderLabelFromPath, parentFolderOfPath } from './useVaultNavigation';

const vaultApi = window.televault?.vault;

export function useVaultActions({
  t,
  confirm,
  alert,
  prompt,
  showToast,
  vault,
  selectedIds,
  selectedFolders,
  clearSelection,
}) {
  const [previewFile, setPreviewFile] = useState(null);
  const [moveDialog, setMoveDialog] = useState(null);
  const [tagEditor, setTagEditor] = useState(null);
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const [uploadOptionsDialog, setUploadOptionsDialog] = useState(null);
  const [passphraseDialog, setPassphraseDialog] = useState(null);
  const [folderProgress, setFolderProgress] = useState(null);
  const [moveProgress, setMoveProgress] = useState(null);
  const [moveCancelling, setMoveCancelling] = useState(false);
  const [delete_forever_busy, set_delete_forever_busy] = useState(false);
  const [delete_forever_target_keys, set_delete_forever_target_keys] = useState([]);
  const [deleteProgress, setDeleteProgress] = useState(null);
  const [trashBusy, setTrashBusy] = useState(false);
  const [trashProgress, setTrashProgress] = useState(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const reportMoveFailure = useCallback(({ completed, total, failedPath, error } = {}) => {
    const status = total > 0 && Number.isInteger(completed)
      ? t('moveResultSummary', { completed, total })
      : t('moveResultUnconfirmed');
    const reason = formatVaultEditError(t, error);
    const details = failedPath ? t('moveResultFailedItem', { path: failedPath, reason }) : reason;
    alert(t('moveResultErrorTitle'), `${status}\n\n${details}`);
  }, [alert, t]);

  useEffect(() => {
    const unsubDelete = vaultApi?.onDeleteProgress?.((payload) => {
      setDeleteProgress(payload);
    });
    const unsubTrash = vaultApi?.onTrashProgress?.((payload) => {
      setTrashProgress(payload);
    });
    return () => {
      unsubDelete?.();
      unsubTrash?.();
    };
  }, []);

  useEffect(() => {
    const unsub = vaultApi?.onMoveProgress?.((payload) => {
      if (payload?.active) {
        setMoveProgress(payload);
      } else {
        setMoveProgress(null);
        setMoveCancelling(false);
        if (payload?.cancelled) {
          showToast(
            payload?.phase === 'resuming'
              ? t('journalResumeCancelled')
              : t('moveFolderCancelled', { current: payload.current || 0, total: payload.total || 0 })
          );
        } else if (payload?.phase === 'resuming') {
          if (payload.error && !payload.paused) {
            reportMoveFailure({ ...payload, completed: payload.current });
          } else if (payload.completed && payload.total > 1) {
            showToast(t('journalResumeDone', { total: payload.total }));
          }
        }
      }
    });
    return () => unsub?.();
  }, [t, showToast, reportMoveFailure]);

  async function handleCancelMove() {
    setMoveCancelling(true);
    await vaultApi?.cancelMove?.();
  }

  async function runMove(messageIds, folders, destination) {
    try {
      const result = await vaultApi?.moveEntries?.(messageIds, folders, destination);
      if (result?.cancelled) return false;
      if (!result?.ok) {
        reportMoveFailure(result);
        return false;
      }
      showToast(result.completed > 0
        ? t('moveResultSuccess', { completed: result.completed })
        : t('moveResultNoChanges'));
      if (result.completed > 0) {
        await vault?.refresh?.();
      }
      return result.completed > 0;
    } catch (error) {
      reportMoveFailure({ error: String(error?.message || error) });
      return false;
    }
  }

  function openUploadOptionsDialog(summary, destFolder) {
    return new Promise((resolve) => {
      setUploadOptionsDialog({
        summary,
        destFolder,
        resolve: (value) => {
          setUploadOptionsDialog(null);
          resolve(value);
        },
      });
    });
  }

  function openPassphraseDialog(opts) {
    return new Promise((resolve) => {
      setPassphraseDialog({
        ...opts,
        resolve: (value) => {
          setPassphraseDialog(null);
          resolve(value);
        },
      });
    });
  }

  async function requestUploadOptions(paths, destFolder = '/', targetChatId = null) {
    if (!paths?.length) return null;
    const inspect = await vaultApi?.inspectUploadPaths?.(paths);
    if (!inspect?.ok || inspect.totalFiles === 0) return null;

    const options = await openUploadOptionsDialog(inspect, destFolder);
    if (!options) return null;

    if (options.encrypt) {
      const status = await window.televault?.tvenc?.getStatus?.();
      if (!status?.unlocked) {
        const saved = await openPassphraseDialog({
          mode: 'setup',
          chatId: targetChatId ?? vault?.expectedChatId ?? null,
          initialPolicy: status?.policy || 'never',
        });
        if (!saved) return null;
      }
    }
    return options;
  }

  async function uploadPaths(paths) {
    if (!paths?.length) return;
    const options = await requestUploadOptions(paths, vault.currentFolder, vault?.expectedChatId ?? null);
    if (!options) return;
    appLog('info', t('uploadQueued', { n: paths.length }));
    const result = await vaultApi?.uploadPaths(paths, vault.currentFolder, options);
    if (result?.ok && result.skipped > 0) {
      showToast(t('uploadSkippedDuplicates', { n: result.skipped }));
    }
    if (result && !result.ok) {
      if (result.error === 'free_trial_expired') {
        showToast(t('freeTrialExpiredTitle'), { variant: 'error' });
      } else if (result.error === 'tvenc_passphrase_required') {
        showToast(t('tvencPassphraseRequiredToast'), { variant: 'error' });
      } else {
        showToast(result.error || t('errorGeneric'), { variant: 'error' });
      }
    }
  }

  async function handleUploadFiles() {
    const picked = await vaultApi?.pickUploadFiles();
    if (picked?.ok) await uploadPaths(picked.paths);
  }

  async function handleUploadFolder() {
    const picked = await vaultApi?.pickUploadFolder();
    if (picked?.ok) await uploadPaths(picked.paths);
  }

  async function handleCreateFolder() {
    const name = await prompt(t('folderName'));
    if (!name?.trim()) return;
    const result = await vaultApi?.createFolder(vault.currentFolder, name.trim());
    if (!result?.ok) showToast(result?.error || t('errorGeneric'), { variant: 'error' });
    else await vault?.refresh?.();
  }

  async function moveToTrash(ids, folders, { selected = false, itemName = '' } = {}) {
    if (trashBusy || (ids.length === 0 && folders.length === 0)) return;
    const message = buildTrashConfirmMessage({ ids, folders, itemName, t });
    let trashError = null;
    await confirm(message, {
      title: t('trashConfirmTitle'),
      confirmLabel: t('trashConfirmAction'),
      busyLabel: t('trashProgress'),
      onConfirm: async () => {
        setTrashBusy(true);
        setTrashProgress({ done: 0, total: folders.length ? 0 : ids.length, percent: 0 });
        try {
          const result = await vaultApi?.trash(ids, folders);
          if (!result?.ok) {
            const reason = formatVaultEditError(t, result?.error);
            trashError = result?.failedPath
              ? t('moveResultFailedItem', { path: result.failedPath, reason })
              : reason;
          } else {
            if (selected) clearSelection();
            showToast(t('trashSuccess'), { variant: 'success' });
          }
        } catch (err) {
          trashError = formatVaultEditError(t, err);
        } finally {
          setTrashBusy(false);
          setTrashProgress(null);
          await vault?.refresh?.();
        }
      },
    });
    if (trashError) {
      alert(t('trashFailedTitle'), trashError);
    }
  }

  function handleTrashSelected() {
    return moveToTrash([...selectedIds], [...selectedFolders], { selected: true });
  }

  async function handleMoveSelected() {
    const sourceFolders = [...selectedFolders];
    const messageIds = [...selectedIds];
    const total = messageIds.length + sourceFolders.length;
    setMoveDialog({
      title: t('moveDialogItemsTitle', { n: total }),
      currentFolder: vault.currentFolder,
      currentLocationLabel: folderLabelFromPath(vault.currentFolder, t('myDrive')),
      sourceFolders,
      onConfirm: async (destination) => {
        const moved = await runMove(messageIds, sourceFolders, destination);
        if (moved) clearSelection();
        return moved;
      },
    });
  }

  async function handleDownload(file, { retried = false } = {}) {
    const result = await vaultApi?.download(file.messageId);
    if (result?.cancelled) return;
    if (result?.error === 'tvenc_locked' && !retried) {
      const unlocked = await openPassphraseDialog({
        mode: 'unlock',
        messageId: file.messageId,
        chatId: null,
      });
      if (unlocked) return handleDownload(file, { retried: true });
      return;
    }
    if (!result?.ok) {
      showToast(result?.error || t('errorGeneric'), { variant: 'error' });
      return;
    }
    showToast(t('downloadDone', { path: result.path }));
  }

  async function handleDownloadFolderByPath(folderPath) {
    setFolderProgress({ current: 0, total: 0, name: '' });
    const unsub = vaultApi?.onDownloadFolderProgress?.((payload) => {
      setFolderProgress(payload);
    });
    try {
      const result = await vaultApi?.downloadFolder(folderPath);
      if (result?.cancelled) return;
      if (!result?.ok) {
        showToast(result?.error || t('errorGeneric'), { variant: 'error' });
        return;
      }
      const msg =
        result.failed === 0
          ? t('saveFolderDone', { saved: result.saved, total: result.total, path: result.destRoot })
          : t('saveFolderPartial', {
              saved: result.saved,
              failed: result.failed,
              path: result.destRoot,
            });
      showToast(msg, { variant: result.failed === 0 ? 'default' : 'error' });
    } finally {
      unsub?.();
      setFolderProgress(null);
    }
  }

  async function handleDownloadFolder(folderName, explicitPath = null) {
    await handleDownloadFolderByPath(explicitPath || `${vault.currentFolder}${folderName}/`);
  }

  async function handleDownloadSelected() {
    for (const messageId of selectedIds) {
      await handleDownload({ messageId });
    }
    for (const folderPath of selectedFolders) {
      await handleDownloadFolderByPath(folderPath);
    }
  }

  async function restoreItems(ids, folders, { selected = false, itemName = '' } = {}) {
    if (restoreBusy || (ids.length === 0 && folders.length === 0)) return;
    const message = buildRestoreConfirmMessage({ ids, folders, itemName, t });
    let restoreError = null;
    await confirm(message, {
      title: t('restoreConfirmTitle'),
      confirmLabel: t('restoreConfirmAction'),
      busyLabel: t('restoreProgress'),
      variant: 'primary',
      icon: 'restore',
      onConfirm: async () => {
        setRestoreBusy(true);
        try {
          const result = await vaultApi?.restore(ids, folders);
          if (!result?.ok) {
            const reason = formatVaultEditError(t, result?.error);
            restoreError = result?.failedPath
              ? t('moveResultFailedItem', { path: result.failedPath, reason })
              : reason;
          } else {
            if (selected) clearSelection();
            showToast(t('restoreSuccess'), { variant: 'success' });
          }
        } catch (err) {
          restoreError = formatVaultEditError(t, err);
        } finally {
          setRestoreBusy(false);
          await vault?.refresh?.();
        }
      },
    });
    if (restoreError) {
      alert(t('restoreFailedTitle'), restoreError);
    }
  }

  function handleRestoreSelected() {
    return restoreItems([...selectedIds], [...selectedFolders], { selected: true });
  }

  async function run_delete_forever(message_ids, folder_paths) {
    if (delete_forever_busy) return false;
    const target_keys = [
      ...message_ids.map((message_id) => `file:${message_id}`),
      ...folder_paths.map((folder_path) => `folder:${folder_path}`),
    ];
    set_delete_forever_busy(true);
    set_delete_forever_target_keys(target_keys);
    setDeleteProgress({ done: 0, total: message_ids.length, percent: 0 });
    try {
      const result = await vaultApi?.deletePermanent(message_ids, folder_paths);
      if (!result?.ok && (!result?.deletedCount || result.deletedCount === 0)) {
        showToast(result?.error || t('errorGeneric'), { variant: 'error' });
        return false;
      }
      if (result?.failedCount > 0) {
        showToast(
          `${t('deleted')} ${result.deletedCount}/${message_ids.length}. ${result.error || ''}`,
          { variant: 'warning' },
        );
      }
      return true;
    } catch (error_object) {
      showToast(String(error_object?.message || error_object || t('errorGeneric')), { variant: 'error' });
      return false;
    } finally {
      set_delete_forever_busy(false);
      set_delete_forever_target_keys([]);
      setDeleteProgress(null);
      await vault?.refresh?.();
    }
  }

  async function handleEmptyTrash() {
    if (delete_forever_busy) return;
    await confirm(t('confirmEmptyTrashDesc'), {
      title: t('confirmEmptyTrashTitle'),
      confirmLabel: t('emptyTrashButton'),
      busyLabel: t('deleteForeverProgress'),
      variant: 'danger',
      onConfirm: async () => {
        set_delete_forever_busy(true);
        setDeleteProgress({ done: 0, total: 0, percent: 0 });
        try {
          const result = await vaultApi?.emptyTrash?.();
          if (!result?.ok && result?.error) {
            showToast(result?.error || t('errorGeneric'), { variant: 'error' });
            return;
          }
          clearSelection();
          showToast(t('emptyTrashSuccess'), { variant: 'success' });
        } catch (e) {
          showToast(String(e?.message || e || t('errorGeneric')), { variant: 'error' });
        } finally {
          set_delete_forever_busy(false);
          set_delete_forever_target_keys([]);
          setDeleteProgress(null);
          await vault?.refresh?.();
        }
      },
    });
  }

  async function deleteForeverItems(ids, folders, { selected = false, itemName = '' } = {}) {
    if (delete_forever_busy || (ids.length === 0 && folders.length === 0)) return;
    const message = buildDeleteForeverConfirmMessage({ ids, folders, itemName, t });
    await confirm(message, {
      title: t('deleteForeverConfirmTitle'),
      confirmLabel: t('deleteForever'),
      busyLabel: t('deleteForeverProgress'),
      variant: 'danger',
      onConfirm: async () => {
        const ok = await run_delete_forever(ids, folders);
        if (ok && selected) clearSelection();
      },
    });
  }

  function handleDeleteForeverSelected() {
    return deleteForeverItems([...selectedIds], [...selectedFolders], { selected: true });
  }

  async function handleOpenFile(file, { retried = false } = {}) {
    const displayName = file?.displayName || file?.name || '';
    if (shouldOpenFilePreview(displayName)) {
      if (file?.isEncrypted) {
        const res = await vaultApi?.openFile?.(file.messageId);
        if (res?.error === 'tvenc_locked' && !retried) {
          const unlocked = await openPassphraseDialog({
            mode: 'unlock',
            messageId: file.messageId,
            chatId: null,
          });
          if (unlocked) return handleOpenFile(file, { retried: true });
          return;
        }
        if (!res?.ok) {
          showToast(res?.error || t('errorGeneric'), { variant: 'error' });
        }
        return;
      }
      setPreviewFile(file);
    } else if (file?.isEncrypted) {
      const res = await vaultApi?.openFile?.(file.messageId);
      if (res?.error === 'tvenc_locked' && !retried) {
        const unlocked = await openPassphraseDialog({
          mode: 'unlock',
          messageId: file.messageId,
          chatId: null,
        });
        if (unlocked) return handleOpenFile(file, { retried: true });
        return;
      }
      if (!res?.ok) {
        showToast(res?.error || t('errorGeneric'), { variant: 'error' });
      }
    }
  }

  async function handleRenameFile(file) {
    const name = (await prompt(t('newName'), file.name))?.trim();
    if (!name || name === file.name) return;

    let result;
    try {
      result = await vaultApi?.renameFile(file.messageId, name);
    } catch (error) {
      result = { ok: false, error };
    }
    if (!result?.ok) {
      alert(t('renameResultErrorTitle'), t('renameResultFailed', {
        name: file.name,
        reason: formatVaultEditError(t, result?.error),
      }));
      return;
    }
    if (result.changed) {
      showToast(t('renameResultSuccess'));
      await vault?.refresh?.();
    }
  }

  async function handleRenameFolder(folderName, explicitPath = null) {
    const folderPath = explicitPath || `${vault.currentFolder}${folderName}/`;
    const name = await prompt(t('newName'), folderName);
    if (!name?.trim()) return;
    const result = await vaultApi?.renameFolder(folderPath, name.trim());
    if (!result?.ok) showToast(result?.error || t('errorGeneric'), { variant: 'error' });
    else await vault?.refresh?.();
  }

  async function handleMoveFile(file) {
    const currentFolder = parentFolderOfPath(file.path);
    setMoveDialog({
      title: t('moveDialogItemTitle', { name: file.name }),
      currentFolder,
      currentLocationLabel: folderLabelFromPath(currentFolder, t('myDrive')),
      sourceFolders: [],
      onConfirm: (destination) => runMove([file.messageId], [], destination),
    });
  }

  async function handleMoveFolder(folderName, explicitPath = null) {
    const folderPath = explicitPath || `${vault.currentFolder}${folderName}/`;
    const currentFolder = explicitPath ? parentFolderOfPath(explicitPath) : vault.currentFolder;
    setMoveDialog({
      title: t('moveDialogItemTitle', { name: folderName }),
      currentFolder,
      currentLocationLabel: folderLabelFromPath(currentFolder, t('myDrive')),
      sourceFolders: [folderPath],
      onConfirm: (destination) => runMove([], [folderPath], destination),
    });
  }

  async function handleMoveEntriesDirect(messageIds = [], folders = [], destination) {
    if (!messageIds.length && !folders.length) return false;
    const moved = await runMove(messageIds, folders, destination);
    if (moved) clearSelection();
    return moved;
  }

  async function handleSaveAs(file, { retried = false } = {}) {
    const result = await vaultApi?.saveAs(file.messageId);
    if (result?.cancelled) return;
    if (result?.error === 'tvenc_locked' && !retried) {
      const unlocked = await openPassphraseDialog({
        mode: 'unlock',
        messageId: file.messageId,
        chatId: null,
      });
      if (unlocked) return handleSaveAs(file, { retried: true });
      return;
    }
    if (!result?.ok) {
      showToast(result?.error || t('errorGeneric'), { variant: 'error' });
      return;
    }
    showToast(t('downloadDone', { path: result.path }));
  }

  async function handleFolderTags(folderName, explicitPath = null) {
    const folderPath = explicitPath || `${vault.currentFolder}${folderName}/`;
    const [folderTagsResult, allTagsResult] = await Promise.all([
      vaultApi?.getFolderTags(folderPath),
      vaultApi?.allTags(),
    ]);
    setTagEditor({
      folderName,
      folderPath,
      initialTags: folderTagsResult?.ok ? folderTagsResult.tags : [],
      knownTags: allTagsResult?.ok ? allTagsResult.names || [] : [],
    });
  }

  async function handleSaveFolderTags(folderPath, tags) {
    const result = await vaultApi?.setFolderTags(folderPath, tags);
    if (!result?.ok) {
      showToast(result?.error || t('errorGeneric'), { variant: 'error' });
      return false;
    }
    return true;
  }

  function handleTrashFile(file) {
    return moveToTrash([file.messageId], [], { itemName: file?.name || '' });
  }

  function handleTrashFolder(name, explicitPath = null) {
    return moveToTrash([], [explicitPath || `${vault.currentFolder}${name}/`], { itemName: name || '' });
  }

  function handleRestoreFile(file) {
    return restoreItems([file.messageId], [], { itemName: file?.name || '' });
  }

  function handleRestoreFolder(name, explicitPath = null) {
    return restoreItems([], [explicitPath || `${vault.currentFolder}${name}/`], { itemName: name || '' });
  }

  function handleDeleteForeverFile(file) {
    return deleteForeverItems([file.messageId], [], { itemName: file?.name || '' });
  }

  function handleDeleteForeverFolder(name, explicitPath = null) {
    return deleteForeverItems([], [explicitPath || `${vault.currentFolder}${name}/`], { itemName: name || '' });
  }

  return {
    previewFile,
    setPreviewFile,
    moveDialog,
    setMoveDialog,
    tagEditor,
    setTagEditor,
    showHelpDialog,
    setShowHelpDialog,
    uploadOptionsDialog,
    passphraseDialog,
    requestUploadOptions,
    folderProgress,
    moveProgress,
    moveCancelling,
    handleCancelMove,
    delete_forever_busy,
    delete_forever_target_keys,
    deleteProgress,
    trashBusy,
    trashProgress,
    restoreBusy,
    handleEmptyTrash,
    uploadPaths,
    handleUploadFiles,
    handleUploadFolder,
    handleCreateFolder,
    handleTrashSelected,
    handleMoveSelected,
    handleDownload,
    handleDownloadFolderByPath,
    handleDownloadFolder,
    handleDownloadSelected,
    handleRestoreSelected,
    handleDeleteForeverSelected,
    handleOpenFile,
    handleRenameFile,
    handleRenameFolder,
    handleMoveFile,
    handleMoveFolder,
    handleMoveEntriesDirect,
    handleSaveAs,
    handleFolderTags,
    handleSaveFolderTags,
    handleTrashFile,
    handleTrashFolder,
    handleRestoreFile,
    handleRestoreFolder,
    handleDeleteForeverFile,
    handleDeleteForeverFolder,
  };
}
