# Sidebar navigation memory

A sidebar click resumes the selected workspace. Only explicit navigation (breadcrumb, dashboard item, Drive reveal) changes the target folder. Keep folder, listing options, history, search, selection and scroll isolated by vault and Trash during the session. Returning to Versions restores its file filter and controls. Switching account starts a new session.

Use scoped React state with the existing listing cache and mounted panels. Persisting every interaction to disk risks stale selections. Mounting a separate browser per vault duplicates subscriptions and large lists. Keep one owned and one shared browser, with independent in-memory state for each destination. Hidden panels must not handle selection shortcuts.
