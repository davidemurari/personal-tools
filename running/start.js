import { authClient, configured } from "../shared/auth.js";
import { documentStore } from "../shared/database.js";
import { synchronise } from "../shared/sync.js";
import { emptyLedger, readBackup } from "./backup.js";
import {
  clearLedger,
  connect,
  exportBackup,
  hasFormChanges,
  isEditing,
  keepDeviceCopy,
  showLedger,
  updateBackupImport,
} from "./ledger.js?v=2";

const byId = (id) => document.getElementById(id);
const signIn = byId("signIn");
const form = byId("loginForm");
const authStatus = byId("authStatus");
const shell = byId("ledgerShell");
const logout = byId("logout");
const retry = byId("retry");
const cloudCopy = byId("cloudCopy");
const localCopy = byId("localCopy");
const recoveryBackup = byId("recoveryBackup");
const status = byId("saveState");
let sync;
let userId;
let hasData = false;

function showStatus({ stage, message, unsaved }) {
  status.textContent = message;
  status.closest(".sync-banner").dataset.stage = stage;
  retry.hidden = stage !== "error" && stage !== "offline";
  cloudCopy.hidden = localCopy.hidden = stage !== "conflict";
  cloudCopy.disabled = localCopy.disabled = !navigator.onLine;
  recoveryBackup.hidden = !hasData || !unsaved;
  // The sync controller settles its request before the dialog rechecks readiness.
  queueMicrotask(updateBackupImport);
}

function closeSession() {
  sync?.close();
  sync = undefined;
  userId = undefined;
  hasData = false;
  shell.hidden = true;
  clearLedger();
  showStatus({ stage: "", message: "" });
  signIn.hidden = false;
  form.hidden = false;
  authStatus.textContent = "";
}

function openSession(client, id) {
  if (userId === id) return;
  closeSession();
  form.reset();
  userId = id;
  signIn.hidden = true;
  shell.hidden = false;
  sync = synchronise({
    store: documentStore(client, id, "running-ledger"),
    empty: emptyLedger,
    validate: readBackup,
    hasDraft: isEditing,
    onData(data) {
      hasData = true;
      showLedger(data);
    },
    onStatus: showStatus,
  });
  connect(sync);
  // Supabase auth state callbacks must return before using the client again.
  const active = sync;
  setTimeout(() => active.refresh(), 0);
}

const refresh = () => {
  if (document.visibilityState === "visible") void sync?.refresh();
};
addEventListener("focus", refresh);
document.addEventListener("visibilitychange", refresh);
addEventListener("pageshow", refresh);
addEventListener("online", () => sync?.online());
addEventListener("offline", () => sync?.offline());
addEventListener("beforeunload", (event) => {
  if (!sync?.unsaved() && !hasFormChanges()) return;
  event.preventDefault();
  event.returnValue = true;
});
retry.onclick = () => sync?.retry();
recoveryBackup.onclick = exportBackup;
cloudCopy.onclick = () => {
  if (
    !confirm(
      "Use the cloud copy and discard this device’s changes? Export a backup first if you want to keep them.",
    )
  )
    return;
  sync?.useCloud();
};
localCopy.onclick = () => {
  if (!navigator.onLine) return;
  if (
    !confirm(
      "Replace the cloud ledger with this device’s copy? This will overwrite the other device’s changes.",
    )
  )
    return;
  if (sync) keepDeviceCopy(sync);
};

async function start() {
  if (!configured) {
    authStatus.textContent =
      "Supabase is awaiting configuration. Follow the setup guide in the repository README.";
    return;
  }

  try {
    const client = await authClient();
    client.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id) openSession(client, session.user.id);
      else closeSession();
    });

    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector("button");
      const fields = new FormData(form);
      button.disabled = true;
      authStatus.textContent = "Signing in…";
      try {
        const { error } = await client.auth.signInWithPassword({
          email: fields.get("email").trim(),
          password: fields.get("password"),
        });
        if (error) throw error;
      } catch {
        authStatus.textContent =
          "Sign-in failed. Check your email, password and connection.";
      } finally {
        form.elements.password.value = "";
        button.disabled = false;
      }
    };

    logout.onclick = async () => {
      if (
        (sync?.unsaved() || hasFormChanges()) &&
        !confirm(
          "There are unsaved changes. Sign out and discard them? Export a backup first to keep submitted changes.",
        )
      )
        return;
      logout.disabled = true;
      try {
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
        closeSession();
      } catch {
        showStatus({
          stage: "auth-error",
          message:
            "Sign-out failed. Check your connection and try signing out again.",
          unsaved: sync?.unsaved(),
        });
      } finally {
        logout.disabled = false;
      }
    };
  } catch (error) {
    authStatus.textContent =
      error.message || "Could not start sign-in services. Reload to try again.";
  }
}

void start();
