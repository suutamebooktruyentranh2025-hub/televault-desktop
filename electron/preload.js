const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('televault', {
  session: {
    hydrate: () => ipcRenderer.invoke('session:hydrate'),
    getState: () => ipcRenderer.invoke('session:getState'),
    signOut: () => ipcRenderer.invoke('session:signOut'),
    saveTelegramApi: (apiId, apiHash) =>
      ipcRenderer.invoke('session:saveTelegramApi', { apiId, apiHash }),
    submitPhone: (phone) => ipcRenderer.invoke('session:submitPhone', { phone }),
    submitEmail: (email) => ipcRenderer.invoke('session:submitEmail', { email }),
    submitEmailCode: (code) => ipcRenderer.invoke('session:submitEmailCode', { code }),
    submitRegistration: (firstName, lastName) =>
      ipcRenderer.invoke('session:submitRegistration', { firstName, lastName }),
    submitCode: (code) => ipcRenderer.invoke('session:submitCode', { code }),
    submitPassword: (password) => ipcRenderer.invoke('session:submitPassword', { password }),
    signOutTelegram: () => ipcRenderer.invoke('session:signOutTelegram'),
    switchAccount: (accountId) => ipcRenderer.invoke('session:switchAccount', accountId),
    addAccount: () => ipcRenderer.invoke('session:addAccount'),
    cancelAddAccount: (draftId) => ipcRenderer.invoke('session:cancelAddAccount', draftId),
    resetTelegramApi: () => ipcRenderer.invoke('session:resetTelegramApi'),
    checkAccountStatus: () => ipcRenderer.invoke('session:checkAccountStatus'),
    onChanged: (callback) => {
      const listener = (_evt, state) => callback(state);
      ipcRenderer.on('session:changed', listener);
      return () => ipcRenderer.removeListener('session:changed', listener);
    },
  },
  vault: {
    versions: path => ipcRenderer.invoke('vault:versions', path),
    applyVersions: (chatId, rows, action) => ipcRenderer.invoke('vault:applyVersions', { chatId, rows, action }),
    downloadVersion: (chatId, row) => ipcRenderer.invoke('vault:download', { messageId: row.messageId, version: { chatId, path: row.path } }),
    listOwned: () => ipcRenderer.invoke('vault:listOwned'),
    switchOwned: (chatId) => ipcRenderer.invoke('vault:switchOwned', { chatId }),
    createOwned: (title) => ipcRenderer.invoke('vault:createOwned', { title }),
    getListing: (folder, sortField, sortDirection, version, page, targetPath, expectedChatId) =>
      ipcRenderer.invoke('vault:getListing', { folder, sortField, sortDirection, version, page, targetPath, expectedChatId }),
    getTree: (expanded) => ipcRenderer.invoke('vault:getTree', { expanded }),
    getStats: () => ipcRenderer.invoke('vault:getStats'),
    getDashboard: (rangeDays, topN) => ipcRenderer.invoke('vault:getDashboard', { rangeDays, topN }),
    getDayFiles: (date, limit) => ipcRenderer.invoke('vault:getDayFiles', { date, limit }),
    search: (query, tags, cursor) => ipcRenderer.invoke('vault:search', { query, tags, cursor }),
    allTags: (opts) => ipcRenderer.invoke('vault:allTags', opts),
    getFolderTags: (folderPath) => ipcRenderer.invoke('vault:getFolderTags', { folderPath }),
    allFolders: () => ipcRenderer.invoke('vault:allFolders'),
    getFoldersDetails: (paths, opts) => ipcRenderer.invoke('vault:getFoldersDetails', { paths, ...(opts || {}) }),
    getFlatStories: (opts) => ipcRenderer.invoke('vault:getFlatStories', opts),
    getFlatFiles: (opts) => ipcRenderer.invoke('vault:getFlatFiles', opts),
    createFolder: (parentFolder, name) =>
      ipcRenderer.invoke('vault:createFolder', { parentFolder, name }),
    renameFile: (messageId, newName) =>
      ipcRenderer.invoke('vault:renameFile', { messageId, newName }),
    renameFolder: (folderPath, newName) =>
      ipcRenderer.invoke('vault:renameFolder', { folderPath, newName }),
    moveFile: (messageId, destFolder) =>
      ipcRenderer.invoke('vault:moveFile', { messageId, destFolder }),
    moveFolder: (folderPath, destFolder) =>
      ipcRenderer.invoke('vault:moveFolder', { folderPath, destFolder }),
    moveEntries: (messageIds, folders, destination) =>
      ipcRenderer.invoke('vault:moveEntries', { messageIds, folders, destination }),
    cancelMove: () => ipcRenderer.invoke('vault:cancelMove'),
    trash: (messageIds, folders) =>
      ipcRenderer.invoke('vault:trash', { messageIds, folders }),
    restore: (messageIds, folders) =>
      ipcRenderer.invoke('vault:restore', { messageIds, folders }),
    deletePermanent: (messageIds, folders) =>
      ipcRenderer.invoke('vault:deletePermanent', { messageIds, folders }),
    emptyTrash: () => ipcRenderer.invoke('vault:emptyTrash'),
    setFolderTags: (folderPath, tags) =>
      ipcRenderer.invoke('vault:setFolderTags', { folderPath, tags }),
    renameTag: (from, to) => ipcRenderer.invoke('vault:renameTag', { from, to }),
    deleteTag: (tag) => ipcRenderer.invoke('vault:deleteTag', { tag }),
    checkDuplicate: (sha256) => ipcRenderer.invoke('vault:checkDuplicate', { sha256 }),
    scanDuplicates: () => ipcRenderer.invoke('vault:scanDuplicates'),
    resolveDuplicateGroup: ({ keepMessageId, trashMessageIds }) =>
      ipcRenderer.invoke('vault:resolveDuplicateGroup', { keepMessageId, trashMessageIds }),
    pickUploadFiles: () => ipcRenderer.invoke('vault:pickUploadFiles'),
    pickUploadFolder: () => ipcRenderer.invoke('vault:pickUploadFolder'),
    inspectUploadPaths: (localPaths) =>
      ipcRenderer.invoke('vault:inspectUploadPaths', { localPaths }),
    uploadPaths: (localPaths, destFolder, options) =>
      ipcRenderer.invoke('vault:uploadPaths', { localPaths, destFolder, options }),
    download: (messageId) => ipcRenderer.invoke('vault:download', { messageId }),
    downloadFolder: (folderPath) => ipcRenderer.invoke('vault:downloadFolder', { folderPath }),
    onDownloadFolderProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:downloadFolderProgress', listener);
      return () => ipcRenderer.removeListener('vault:downloadFolderProgress', listener);
    },
    saveAs: (messageId) => ipcRenderer.invoke('vault:saveAs', { messageId }),
    openFile: (messageId) => ipcRenderer.invoke('vault:openFile', { messageId }),
    getLocalPath: (messageId) => ipcRenderer.invoke('vault:getLocalPath', { messageId }),
    getCoverThumbnail: (messageId, chatId = null) =>
      ipcRenderer.invoke('vault:getCoverThumbnail', { messageId, chatId }),
    prefetchCovers: (chatId = null) =>
      ipcRenderer.invoke('vault:prefetchCovers', { chatId }),
    cancelCoverPrefetch: () =>
      ipcRenderer.invoke('vault:cancelCoverPrefetch'),
    getCoverPrefetchStatus: () =>
      ipcRenderer.invoke('vault:getCoverPrefetchStatus'),
    onCoverPrefetchProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:coverPrefetchProgress', listener);
      return () => ipcRenderer.removeListener('vault:coverPrefetchProgress', listener);
    },
    readFileText: (messageId) => ipcRenderer.invoke('vault:readFileText', { messageId }),
    getTransfers: () => ipcRenderer.invoke('vault:getTransfers'),
    cancelTransfer: (taskId) => ipcRenderer.invoke('vault:cancelTransfer', { taskId }),
    reorderTransfers: (orderedIds, kind = null) => ipcRenderer.invoke('vault:reorderTransfers', { orderedIds, kind }),
    sortTransfers: (field, direction, kind = null) => ipcRenderer.invoke('vault:sortTransfers', { field, direction, kind }),
    cancelAllTransfers: () => ipcRenderer.invoke('vault:cancelAllTransfers'),
    retryTransfer: (taskId) => ipcRenderer.invoke('vault:retryTransfer', { taskId }),
    pauseTransfer: (taskId) => ipcRenderer.invoke('vault:pauseTransfer', { taskId }),
    resumeTransfer: (taskId) => ipcRenderer.invoke('vault:resumeTransfer', { taskId }),
    clearFinishedTransfers: () => ipcRenderer.invoke('vault:clearFinishedTransfers'),
    openDownloadFolder: (targetPath) => ipcRenderer.invoke('vault:openDownloadFolder', { path: targetPath }),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('vault:changed', listener);
      return () => ipcRenderer.removeListener('vault:changed', listener);
    },
    onTransfersChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('transfers:changed', listener);
      return () => ipcRenderer.removeListener('transfers:changed', listener);
    },
    onDeleteProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:deleteProgress', listener);
      return () => ipcRenderer.removeListener('vault:deleteProgress', listener);
    },
    onTrashProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:trashProgress', listener);
      return () => ipcRenderer.removeListener('vault:trashProgress', listener);
    },
    onMoveProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:moveProgress', listener);
      return () => ipcRenderer.removeListener('vault:moveProgress', listener);
    },
    rescanHistory: (opts) => ipcRenderer.invoke('vault:rescanHistory', opts),
    cancelRescan: () => ipcRenderer.invoke('vault:cancelRescan'),
    onScanProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('vault:scanProgress', listener);
      return () => ipcRenderer.removeListener('vault:scanProgress', listener);
    },
  },
  sharedVault: {
    discover: () => ipcRenderer.invoke('sharedVault:discover'),
    create: (title) => ipcRenderer.invoke('sharedVault:create', { title }),
    list: () => ipcRenderer.invoke('sharedVault:list'),
    scan: (chatId) => ipcRenderer.invoke('sharedVault:scan', { chatId }),
    rescan: (chatId) => ipcRenderer.invoke('vault:rescanHistory', { chatId }),
    getListing: (chatId, folder, sortField, sortDirection, version, page) =>
      ipcRenderer.invoke('sharedVault:getListing', { chatId, folder, sortField, sortDirection, version, page }),
    search: (chatId, query, cursor) => ipcRenderer.invoke('sharedVault:search', { chatId, query, cursor }),
    downloadFolder: (chatId, folderPath) => ipcRenderer.invoke('sharedVault:downloadFolder', { chatId, folderPath }),
    download: (chatId, messageId) => ipcRenderer.invoke('sharedVault:download', { chatId, messageId }),
    uploadPaths: (chatId, localPaths, destFolder, options) =>
      ipcRenderer.invoke('sharedVault:uploadPaths', { chatId, localPaths, destFolder, options }),
    createFolder: (chatId, parentFolder, name) =>
      ipcRenderer.invoke('sharedVault:createFolder', { chatId, parentFolder, name }),
    getStats: (chatId) => ipcRenderer.invoke('sharedVault:getStats', { chatId }),
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('sharedVault:changed', listener);
      return () => ipcRenderer.removeListener('sharedVault:changed', listener);
    },
  },
  tvenc: {
    getStatus: () => ipcRenderer.invoke('tvenc:getStatus'),
    savePassphrase: (passphrase, chatId = null) =>
      ipcRenderer.invoke('tvenc:savePassphrase', { passphrase, chatId }),
    setAutoLockPolicy: (policy) =>
      ipcRenderer.invoke('tvenc:setAutoLockPolicy', { policy }),
    lockSession: () => ipcRenderer.invoke('tvenc:lockSession'),
    lockDevice: () => ipcRenderer.invoke('tvenc:lockDevice'),
    unlockFile: (payload) => ipcRenderer.invoke('tvenc:unlockFile', payload),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (values) => ipcRenderer.invoke('settings:set', values),
    pickSaveAsDirectory: () => ipcRenderer.invoke('settings:pickSaveAsDirectory'),
    clearSaveAsDirectory: () => ipcRenderer.invoke('settings:clearSaveAsDirectory'),
  },
  uploadBoost: {
    getState: () => ipcRenderer.invoke('uploadBoost:getState'),
    setConfig: (partial) => ipcRenderer.invoke('uploadBoost:setConfig', partial),
    clearAccountCooldown: (accountId) => ipcRenderer.invoke('uploadBoost:clearAccountCooldown', { accountId }),
    rotateNow: () => ipcRenderer.invoke('uploadBoost:rotateNow'),
    addBot: (token, name) => ipcRenderer.invoke('uploadBoost:addBot', { token, name }),
    removeBot: (botId) => ipcRenderer.invoke('uploadBoost:removeBot', { botId }),
    toggleBot: (botId, enabled) => ipcRenderer.invoke('uploadBoost:toggleBot', { botId, enabled }),
    testBot: (botId, chatId) => ipcRenderer.invoke('uploadBoost:testBot', { botId, chatId }),
    onChanged: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('uploadBoost:changed', listener);
      return () => ipcRenderer.removeListener('uploadBoost:changed', listener);
    },
  },
  backup: {
    export: (includeSessions) =>
      ipcRenderer.invoke('backup:export', { includeSessions: Boolean(includeSessions) }),
    import: () => ipcRenderer.invoke('backup:import'),
    onExportProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('backup:exportProgress', listener);
      return () => ipcRenderer.removeListener('backup:exportProgress', listener);
    },
  },
  sync: {
    getConfig: () => ipcRenderer.invoke('sync:getConfig'),
    setConfig: (config) => ipcRenderer.invoke('sync:setConfig', config),
    pickFolder: () => ipcRenderer.invoke('sync:pickFolder'),
    getStatus: () => ipcRenderer.invoke('sync:getStatus'),
    start: () => ipcRenderer.invoke('sync:start'),
    stop: () => ipcRenderer.invoke('sync:stop'),
    runInitialSync: (strategy) => ipcRenderer.invoke('sync:runInitialSync', { strategy }),
    getInitialCounts: () => ipcRenderer.invoke('sync:getInitialCounts'),
    onChanged: (callback) => {
      const listener = (_evt, snapshot) => callback(snapshot);
      ipcRenderer.on('sync:changed', listener);
      return () => ipcRenderer.removeListener('sync:changed', listener);
    },
  },
  gdrive: {
    getStatus: () => ipcRenderer.invoke('gdrive:getStatus'),
    saveCredentials: (clientId, clientSecret) => ipcRenderer.invoke('gdrive:saveCredentials', { clientId, clientSecret }),
    connect: (clientId, clientSecret) => ipcRenderer.invoke('gdrive:connect', { clientId, clientSecret }),
    cancelConnect: () => ipcRenderer.invoke('gdrive:cancelConnect'),
    disconnect: (opts) => ipcRenderer.invoke('gdrive:disconnect', opts),
    setPaused: (paused) => ipcRenderer.invoke('gdrive:setPaused', { paused }),
    listFolder: (folderId) => ipcRenderer.invoke('gdrive:listFolder', { folderId }),
    addSubscription: (sub) => ipcRenderer.invoke('gdrive:addSubscription', sub),
    removeSubscription: (driveId) => ipcRenderer.invoke('gdrive:removeSubscription', { driveId }),
    toggleSubscription: (driveId, enabled) => ipcRenderer.invoke('gdrive:toggleSubscription', { driveId, enabled }),
    getSubscriptions: () => ipcRenderer.invoke('gdrive:getSubscriptions'),
    checkConnection: () => ipcRenderer.invoke('gdrive:checkConnection'),
    repairPaths: (token) => ipcRenderer.invoke('gdrive:repairPaths', token),
    alignVaultPaths: (token) => ipcRenderer.invoke('gdrive:alignVaultPaths', token),
    onAlignProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('gdrive:alignProgress', listener);
      return () => ipcRenderer.removeListener('gdrive:alignProgress', listener);
    },
    scanNow: (opts) => ipcRenderer.invoke('gdrive:scanNow', opts),
    abortScan: () => ipcRenderer.invoke('gdrive:abortScan'),
    startSync: () => ipcRenderer.invoke('gdrive:startSync'),
    setAutoSyncAfterScan: (enabled) => ipcRenderer.invoke('gdrive:setAutoSyncAfterScan', { enabled }),
    retryFile: (driveFileId) => ipcRenderer.invoke('gdrive:retryFile', { driveFileId }),
    retryErrors: (driveFileIds) => ipcRenderer.invoke('gdrive:retryErrors', { driveFileIds }),
    retryAllErrors: () => ipcRenderer.invoke('gdrive:retryAllErrors'),
    setPollInterval: (intervalMs) => ipcRenderer.invoke('gdrive:setPollInterval', { intervalMs }),
    setFilters: (ignored, allowed) => ipcRenderer.invoke('gdrive:setFilters', { ignored, allowed }),
    setTempDir: (tempDir) => ipcRenderer.invoke('gdrive:setTempDir', { tempDir }),
    openDownloadFolder: (opts) => ipcRenderer.invoke('gdrive:openDownloadFolder', opts),
    setConflictPolicy: (policy) => ipcRenderer.invoke('gdrive:setConflictPolicy', { policy }),
    setPropagateDeletes: (enabled) => ipcRenderer.invoke('gdrive:setPropagateDeletes', { enabled }),
    removeQueueItem: (driveFileId) => ipcRenderer.invoke('gdrive:removeQueueItem', { driveFileId }),
    removeQueueBatch: (driveFileIds) => ipcRenderer.invoke('gdrive:removeQueueBatch', { driveFileIds }),
    clearQueue: () => ipcRenderer.invoke('gdrive:clearQueue'),
    reorderQueue: (orderedIds) => ipcRenderer.invoke('gdrive:reorderQueue', { orderedIds }),
    sortQueue: (field, direction) => ipcRenderer.invoke('gdrive:sortQueue', { field, direction }),
    skipItem: (driveFileId) => ipcRenderer.invoke('gdrive:skipItem', { driveFileId }),
    clearErrors: () => ipcRenderer.invoke('gdrive:clearErrors'),
    clearHistory: () => ipcRenderer.invoke('gdrive:clearHistory'),
    removeErrorItem: (driveFileId) => ipcRenderer.invoke('gdrive:removeErrorItem', { driveFileId }),
    removeErrorsBatch: (driveFileIds) => ipcRenderer.invoke('gdrive:removeErrorsBatch', { driveFileIds }),
    removeHistoryItem: (driveFileId) => ipcRenderer.invoke('gdrive:removeHistoryItem', { driveFileId }),
    removeHistoryBatch: (driveFileIds) => ipcRenderer.invoke('gdrive:removeHistoryBatch', { driveFileIds }),
    getSyncTargets: () => ipcRenderer.invoke('gdrive:getSyncTargets'),
    setSyncTarget: (chatId) => ipcRenderer.invoke('gdrive:setSyncTarget', { chatId }),
    reuseSession: (sourceChatId) => ipcRenderer.invoke('gdrive:reuseSession', { sourceChatId }),
    clearLastError: () => ipcRenderer.invoke('gdrive:clearLastError'),
    rescanSyncTargetVault: () => ipcRenderer.invoke('gdrive:rescanSyncTargetVault'),
    cancelRescanVault: () => ipcRenderer.invoke('gdrive:cancelRescanVault'),
    queryCacheFiles: (opts) => ipcRenderer.invoke('gdrive:queryCacheFiles', opts),
    getCacheSummary: () => ipcRenderer.invoke('gdrive:getCacheSummary'),
    requeueCacheFile: (driveFileId) => ipcRenderer.invoke('gdrive:requeueCacheFile', { driveFileId }),
    requeueAllPending: (opts) => ipcRenderer.invoke('gdrive:requeueAllPending', opts),
    reconcileExisting: () => ipcRenderer.invoke('gdrive:reconcileExisting'),
    exportCacheCsv: (opts) => ipcRenderer.invoke('gdrive:exportCacheCsv', opts),
    queryFolderTree: (opts) => ipcRenderer.invoke('gdrive:queryFolderTree', opts),
    searchFolders: (opts) => ipcRenderer.invoke('gdrive:searchFolders', opts),
    getFolderAncestors: (opts) => ipcRenderer.invoke('gdrive:getFolderAncestors', opts),
    queryFolderChildren: (opts) => ipcRenderer.invoke('gdrive:queryFolderChildren', opts),
    getCoverThumbnail: (driveFileId, expectedRevision) =>
      ipcRenderer.invoke('gdrive:getCoverThumbnail', { driveFileId, expectedRevision }),
    prefetchCovers: (parentId = null) =>
      ipcRenderer.invoke('gdrive:prefetchCovers', { parentId }),
    cancelCoverPrefetch: () =>
      ipcRenderer.invoke('gdrive:cancelCoverPrefetch'),
    getCoverPrefetchStatus: () =>
      ipcRenderer.invoke('gdrive:getCoverPrefetchStatus'),
    onCoverPrefetchProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('gdrive:coverPrefetchProgress', listener);
      return () => ipcRenderer.removeListener('gdrive:coverPrefetchProgress', listener);
    },
    syncFolder: (opts) => ipcRenderer.invoke('gdrive:syncFolder', opts),
    onChanged: (callback) => {
      const listener = (_evt, snapshot) => callback(snapshot);
      ipcRenderer.on('gdrive:changed', listener);
      return () => ipcRenderer.removeListener('gdrive:changed', listener);
    },
    onProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('gdrive:progress', listener);
      return () => ipcRenderer.removeListener('gdrive:progress', listener);
    },
  },
  youtube: {
    getSnapshot: () => ipcRenderer.invoke('youtube:snapshot'),
    send: (command) => ipcRenderer.invoke('youtube:command', command),
    openDownloadFolder: (jobId) => ipcRenderer.invoke('youtube:openDownloadFolder', { jobId }),
    onChanged: (callback) => {
      const listener = (_evt, snapshot) => callback(snapshot);
      ipcRenderer.on('youtube:changed', listener);
      return () => ipcRenderer.removeListener('youtube:changed', listener);
    },
  },
  window: {
    onNavigate: (callback) => {
      const listener = (_event, direction) => callback(direction);
      ipcRenderer.on('window:navigate', listener);
      return () => ipcRenderer.removeListener('window:navigate', listener);
    },
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:openExternal', { url }),
    pickDirectory: () => ipcRenderer.invoke('shell:pickDirectory'),
    showItemInFolder: (targetPath) => ipcRenderer.invoke('shell:showItemInFolder', { path: targetPath }),
    readClipboardText: () => ipcRenderer.invoke('shell:readClipboardText'),
  },
  updater: {
    getVersion: () => ipcRenderer.invoke('update:getVersion'),
    checkUpdate: (opts) => ipcRenderer.invoke('update:check', opts),
    downloadUpdate: (downloadInfo) => ipcRenderer.invoke('update:download', downloadInfo),
    installUpdate: (filePath) => ipcRenderer.invoke('update:install', { filePath }),
    onDownloadProgress: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('update:download-progress', listener);
      return () => ipcRenderer.removeListener('update:download-progress', listener);
    },
  },
});
