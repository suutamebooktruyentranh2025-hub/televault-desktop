const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { GDriveSyncService } = require('../gdriveSyncService');

function createConflictService({ policy, tempPath, upload_skipped = true }) {
  const uploaded_paths = [];
  const recorded_errors = [];
  const updated_manifests = [];
  const trashed_ids = [];
  const operation_events = [];
  const sync_service = Object.create(GDriveSyncService.prototype);
  sync_service.currentSyncProgress = 0;
  sync_service.onChange = () => {};
  sync_service._notifyProgress = () => {};
  sync_service._sha256OfAsync = async () => 'new-sha';
  sync_service.api = {
    downloadFile: async () => tempPath,
  };
  const entries = [{ messageId: 101, path: '/GDrive/a.pdf', sha256: 'old-sha', size: 10 }];
  sync_service.vault = {
    async verifyVersion() {},
    renameFile: async (id, path) => {
      entries.find(e => e.messageId === id).path = path;
      operation_events.push(id === 101 ? 'archived' : 'published');
      return true;
    },
    enqueueUpload: async (_local_path, vault_path) => {
      uploaded_paths.push(vault_path);
      return {
        skipped: upload_skipped,
        task: upload_skipped ? null : {
          id: 'upload-1',
          onProgress: () => () => {},
        },
        done: Promise.resolve().then(() => {
          entries.push({ messageId: 102, path: vault_path, sha256: 'new-sha', size: 11 });
          operation_events.push('upload-finished');
        }),
      };
    },
    queue: {
      cancel: () => {},
    },
    trashEntries: async (message_ids) => {
      operation_events.push('old-entry-trashed');
      trashed_ids.push(...message_ids);
    },
    db: {
      setSetting() {},
      getEntriesByPath: path => entries.filter(e => e.path === path),
      getAll: () => [{
        messageId: 101,
        path: '/GDrive/a.pdf',
        sha256: 'old-sha',
        size: 10,
      }],
    },
  };
  sync_service.db = {
    gdriveManifestGet: () => null,
    getAll: () => [{
      messageId: 101,
      path: '/GDrive/a.pdf',
      sha256: 'old-sha',
      size: 10,
    }],
    gdriveStateGet: (state_key, default_value) => {
      if (state_key === 'conflict_policy') return policy;
      return default_value;
    },
    gdriveManifestUpsert: (manifest) => updated_manifests.push(manifest),
    gdriveSyncErrorAdd: (sync_error) => recorded_errors.push(sync_error),
    gdriveSyncErrorRemove: () => {},
  };

  return {
    syncService: sync_service,
    uploadedPaths: uploaded_paths,
    recordedErrors: recorded_errors,
    updatedManifests: updated_manifests,
    trashedIds: trashed_ids,
    operationEvents: operation_events,
  };
}

function createTempFile() {
  const temp_dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-gdrive-conflict-'));
  const temp_path = path.join(temp_dir, 'a.pdf');
  fs.writeFileSync(temp_path, 'new content');
  return { tempDir: temp_dir, tempPath: temp_path };
}

const sync_input = {
  driveFileId: 'file1',
  fileName: 'a.pdf',
  drivePath: 'a.pdf',
  vaultPath: '/GDrive/a.pdf',
  size: 11,
  modifiedTime: '2026-07-16T00:00:00Z',
  md5Checksum: 'drive-md5',
};

test('_syncFile skips different vault content under skip policy', async () => {
  const { tempDir: temp_dir, tempPath: temp_path } = createTempFile();
  const {
    syncService: sync_service,
    uploadedPaths: uploaded_paths,
    recordedErrors: recorded_errors,
    updatedManifests: updated_manifests,
  } = createConflictService({ policy: 'skip', tempPath: temp_path });

  try {
    await sync_service._syncFile(sync_input);
    assert.deepEqual(uploaded_paths, []);
    assert.equal(updated_manifests.length, 0);
    assert.equal(recorded_errors.length, 1);
    assert.equal(recorded_errors[0].errorMessage, 'conflict: vault has different content');
  } finally {
    fs.rmSync(temp_dir, { recursive: true, force: true });
  }
});

test('_syncFile uploads a dated path under keep_both policy', async () => {
  const { tempDir: temp_dir, tempPath: temp_path } = createTempFile();
  const {
    syncService: sync_service,
    uploadedPaths: uploaded_paths,
    recordedErrors: recorded_errors,
    updatedManifests: updated_manifests,
  } = createConflictService({ policy: 'keep_both', tempPath: temp_path });

  try {
    await sync_service._syncFile(sync_input);
    assert.equal(uploaded_paths.length, 1);
    assert.match(uploaded_paths[0], /\/GDrive\/a \(conflict \d{4}-\d{2}-\d{2}\)\.pdf/);
    assert.equal(recorded_errors.length, 0);
    assert.equal(updated_manifests[0].vaultPath, uploaded_paths[0]);
  } finally {
    fs.rmSync(temp_dir, { recursive: true, force: true });
  }
});

test('_syncFile archives only after a staged overwrite upload', async () => {
  const { tempDir: temp_dir, tempPath: temp_path } = createTempFile();
  const {
    syncService: sync_service,
    uploadedPaths: uploaded_paths,
    trashedIds: trashed_ids,
    operationEvents: operation_events,
  } = createConflictService({
    policy: 'overwrite',
    tempPath: temp_path,
    upload_skipped: false,
  });

  try {
    await sync_service._syncFile(sync_input);
    assert.ok(uploaded_paths[0].startsWith('/.televault-versions/v1/gdrive/pending/'));
    assert.deepEqual(trashed_ids, []);
    assert.deepEqual(operation_events, ['upload-finished', 'archived', 'published']);
  } finally {
    fs.rmSync(temp_dir, { recursive: true, force: true });
  }
});

test('a verified prior upload is versioned while an inferred manifest respects skip', async () => {
  for (const verified of [false, true]) {
    const { tempDir, tempPath } = createTempFile();
    try {
      const { syncService: svc, operationEvents, recordedErrors } = createConflictService({
        policy: 'skip', tempPath, upload_skipped: false,
      });
      const settings = new Map();
      svc.vault.chatId = 1;
      svc.vault.db.setSetting = (key, value) => settings.set(key, value);
      svc.vault.db.getSetting = key => settings.get(key);
      svc.db.gdriveManifestGet = () => ({ vaultPath: sync_input.vaultPath, sha256: 'old-sha', md5: 'old' });
      if (verified) {
        require('../versionChanges').bindDriveEntry(svc.vault, 'file1', sync_input.vaultPath, 'old-sha');
      }
      await svc._syncFile(sync_input);
      assert.equal(recordedErrors.length, verified ? 0 : 1);
      assert.deepEqual(operationEvents, verified ? ['upload-finished', 'archived', 'published'] : []);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }
});

test('a protected restored version discards the downloaded Drive file', async t => {
  const { tempDir, tempPath } = createTempFile();
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const { syncService, uploadedPaths } = createConflictService({ policy: 'overwrite', tempPath });
  syncService.vault.db.getSetting = key => key === 'restored:101' ? sync_input.vaultPath : null;
  await assert.rejects(syncService._syncFile(sync_input), /archive_restored/);
  assert.deepEqual(uploadedPaths, []);
  assert.equal(fs.existsSync(tempPath), false);
});

test('Drive removes unused downloads before enqueue and after successful transfer', async t => {
  for (const [name, expected, configure] of [
    ['ambiguous overwrite', /archive_ambiguous/, svc => {
      const lookup = svc.vault.db.getEntriesByPath;
      svc.vault.db.getEntriesByPath = path => [...lookup(path), ...lookup(path)];
    }],
    ['abort after hashing', { name: 'AbortError' }, (svc, controller) => {
      svc._sha256OfAsync = async () => { controller.abort(); return 'new-sha'; };
    }],
    ['publish fails', /verification failed/, svc => {
      svc.vault.verifyVersion = async () => { throw new Error('verification failed'); };
    }],
    ['manifest write fails', /manifest failed/, svc => {
      svc.db.gdriveManifestUpsert = () => { throw new Error('manifest failed'); };
    }],
  ]) {
    await t.test(name, async t => {
      const { tempDir, tempPath } = createTempFile();
      t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
      const { syncService } = createConflictService({ policy: 'overwrite', tempPath, upload_skipped: false });
      const controller = new AbortController();
      configure(syncService, controller);
      await assert.rejects(syncService._syncFile(sync_input, controller.signal), expected);
      assert.equal(fs.existsSync(tempPath), false);
    });
  }
});

test('already_queued protects only the download used by the existing task', async t => {
  for (const samePath of [false, true]) {
    const { tempDir, tempPath } = createTempFile();
    t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
    const { syncService } = createConflictService({ policy: 'overwrite', tempPath });
    syncService.vault.enqueueUpload = async () => ({
      skipped: true, reason: 'already_queued', task: { localPath: samePath ? tempPath : 'another-file' },
    });
    await assert.rejects(syncService._syncFile(sync_input), /archive_busy/);
    assert.equal(fs.existsSync(tempPath), samePath);
  }
});

test('rejected uploads retain retry inputs but release cancelled downloads', async t => {
  for (const status of ['failed', 'cancelled']) {
    const { tempDir, tempPath } = createTempFile();
    t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
    const { syncService } = createConflictService({ policy: 'overwrite', tempPath });
    const error = new Error(status);
    syncService.vault.enqueueUpload = async () => ({
      task: { status, onProgress: () => () => {} }, done: Promise.reject(error),
    });
    await assert.rejects(syncService._syncFile(sync_input), error);
    assert.equal(fs.existsSync(tempPath), status === 'failed');
  }
});

test('abort before enqueue preserves a temp path still needed by another transfer', async t => {
  for (const status of ['running', 'queued', 'paused', 'failed', 'done', 'cancelled']) {
    const { tempDir, tempPath } = createTempFile();
    t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
    const { syncService } = createConflictService({ policy: 'overwrite', tempPath });
    const controller = new AbortController();
    syncService.vault.queue.tasks = [{ kind: 'upload', status, localPath: tempPath, destPath: '/other' }];
    syncService._sha256OfAsync = async () => { controller.abort(); return 'new-sha'; };
    await assert.rejects(syncService._syncFile(sync_input, controller.signal), { name: 'AbortError' });
    assert.equal(fs.existsSync(tempPath), !['done', 'cancelled'].includes(status), status);
  }
});

test('a successful Drive retry releases the download despite a prior failed task', async t => {
  const { tempDir, tempPath } = createTempFile();
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const { syncService } = createConflictService({ policy: 'overwrite', tempPath, upload_skipped: false });
  syncService.vault.queue.tasks = [{ kind: 'upload', status: 'failed', localPath: tempPath }];
  await syncService._syncFile(sync_input);
  assert.equal(fs.existsSync(tempPath), false);
});
