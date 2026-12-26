# Version refresh and rename safety

Keep pagination and surviving message IDs across successful refreshes. Reset both on filter or vault changes and clear selection after successful restore or delete. A failed refresh gives no evidence that rows disappeared.

Reserve both paths together using the existing fail-fast lock. A global lock would block unrelated files. Merge destination and source history under the lock, excluding the destination. Require verification before swapping. Discard Drive downloads rejected by the restored-file guard while retaining files needed for retries.

The Electron SQLite plan uses idx_files_path for both bound and literal GLOB. Keep the bound query. IconVersions already inherits currentColor. Document the caption budget without truncating recoverable metadata.
