# Size-aware Drive downloads

1. Reproduce concurrent downloads with real queue workers, SQLite and controllable Drive and Telegram I/O. Check mixed sizes, actual queue status and overlap.
2. Add a per-service download gate. Guard both initial and refreshed metadata downloads, release on completion, and handle aborts and flood waits.
3. Condition SQLite claims on capacity at the queue head. Wake workers when capacity changes and preserve syncing status while transfers remain active.
4. Exercise paused work, error recovery and retries. Run targeted tests, npm run test:all and npm run build. Review the diff, address findings, and repeat verification.
