# Size-aware Google Drive downloads

Google Drive sync currently starts a complete download and upload worker for each available transfer slot. Increasing bot count divides download bandwidth among more files and delays the first Telegram upload.

## Approaches

- Reducing the worker count would also reduce Telegram capacity.
- A fixed download limit would still let several large files compete.
- Use a per-service download limit based on the largest file in the proposed group. Keep the existing worker budget for the entire pipeline, including uploads and temporary files.

## Decisions

Use 3 concurrent files up to 100 MiB, 2 if any file exceeds 100 MiB through 500 MiB, and 1 above 500 MiB or when size is unknown. The 100 MiB boundary and conservative unknown-size handling are implementation choices. Keep the existing HTTP range requests within a single file.

Respect queue order. Leave blocked files queued in SQLite, so they remain removable and appear as waiting. Allow active downloads to finish before starting an exclusive file. Release capacity as soon as the Drive API finishes, including errors and cancellation. A free worker can download the next file during hash fallback or upload. Manual and metadata retries must use the same limits. Retain Telegram flood checks, adaptive worker limits, pause and retry handling, and existing bot selection. No new settings or storage schema changes.
