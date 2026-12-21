// Keeps the last acknowledged cloud version and at most one write in flight.
// Failed writes stay in memory so their exact version can be retried.
export function synchronise({
  store,
  empty,
  validate,
  onData,
  onStatus,
  hasDraft,
  documentName = "ledger",
}) {
  let version = null;
  let loaded = false;
  let closed = false;
  let refreshing = false;
  let writing = false;
  let failed = false;
  let pending;
  let attempt;
  let conflict;
  let timer;

  const unsaved = () => Boolean(pending || attempt);
  const online = () => navigator.onLine;
  const report = (stage, message) => {
    if (!closed) onStatus({ stage, message, unsaved: unsaved() });
  };

  function showConflict() {
    report(
      "conflict",
      online()
        ? "Another device saved changes. Choose which ledger to keep."
        : "Offline with a save conflict. Reconnect to resolve it or export a backup.",
    );
  }

  function showOffline() {
    if (conflict) {
      showConflict();
      return;
    }
    report(
      "offline",
      unsaved()
        ? "Offline. Changes are still in this tab. Reconnect or export a backup before leaving."
        : "Offline. Connect to the internet to edit.",
    );
  }

  function apply(remote) {
    const data = remote ? validate(remote.data) : empty();
    version = remote?.version ?? null;
    loaded = true;
    onData(data);
    report("saved", version ? "Saved to cloud" : "Ready · no cloud data yet");
  }

  async function refresh() {
    if (
      closed ||
      refreshing ||
      writing ||
      conflict ||
      failed ||
      unsaved() ||
      hasDraft()
    )
      return;
    if (!online()) {
      showOffline();
      return;
    }
    refreshing = true;
    report("syncing", "Synchronising…");
    try {
      const remote = await store.read();
      if (closed) return;
      if (!loaded || version !== (remote?.version ?? null)) apply(remote);
      else
        report(
          "saved",
          version ? "Saved to cloud" : "Ready · no cloud data yet",
        );
    } catch {
      failed = true;
      report(
        "error",
        loaded
          ? `Could not refresh the cloud ${documentName}. Retry to resume editing.`
          : `Could not load the cloud ${documentName}. Check your connection and Supabase setup, then retry.`,
      );
    } finally {
      refreshing = false;
    }
  }

  async function flush() {
    if (closed || writing || !unsaved() || conflict || failed) return;
    if (!online()) {
      showOffline();
      return;
    }
    writing = true;
    if (!attempt) {
      attempt = { version: crypto.randomUUID(), data: pending };
      pending = undefined;
    }
    report("saving", "Saving…");
    try {
      if (!(await store.write(version, attempt.version, attempt.data))) {
        if (closed) return;
        const remote = await store.read();
        if (closed) return;
        if (remote?.version !== attempt.version) {
          conflict = { remote };
          showConflict();
          return;
        }
        // The server accepted a previous attempt whose response was lost.
      }
      if (closed) return;
      version = attempt.version;
      attempt = undefined;
      if (!pending) report("saved", "Saved to cloud");
    } catch {
      failed = true;
      report(
        "error",
        "Save failed. Changes are still in this tab. Retry or export a backup.",
      );
    } finally {
      writing = false;
      if (!closed && pending && !failed && !conflict) void flush();
    }
  }

  function retry() {
    if (closed || writing || refreshing) return;
    if (conflict) {
      showConflict();
      return;
    }
    failed = false;
    if (unsaved()) void flush();
    else if (!online()) showOffline();
    else if (loaded && hasDraft())
      report(
        "editing",
        "Connected. The cloud version will be checked when you save.",
      );
    else void refresh();
  }

  return {
    refresh,
    retry,
    unsaved,
    canEdit: () =>
      loaded && online() && !closed && !refreshing && !failed && !conflict,
    change(data) {
      pending = structuredClone(data);
      clearTimeout(timer);
      report("saving", "Saving…");
      timer = setTimeout(flush, 250);
    },
    offline: showOffline,
    online: retry,
    useCloud() {
      if (!conflict || closed || !online()) return;
      try {
        if (conflict.remote) validate(conflict.remote.data);
        const remote = conflict.remote;
        conflict = pending = attempt = undefined;
        apply(remote);
        void refresh();
      } catch {
        report(
          "conflict",
          "The cloud copy could not be opened. Export your copy before leaving.",
        );
      }
    },
    keepLocal(data) {
      if (!conflict || closed || !online()) return;
      version = conflict.remote?.version ?? null;
      conflict = attempt = undefined;
      pending = structuredClone(data);
      void flush();
    },
    close() {
      closed = true;
      conflict = pending = attempt = undefined;
      clearTimeout(timer);
    },
  };
}
