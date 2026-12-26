import { authClient, configured } from "../shared/auth.js";
import { documentStore } from "../shared/database.js";
import { synchronise } from "../shared/sync.js";
import { emptyStrength, readStrength } from "./model.js?v=3";
import {
  clearStrength,
  connect,
  exportBackup,
  hasDraft,
  keepDeviceCopy,
  showStrength,
  updateControls,
} from "./log.js?v=3";

const $ = (id) => document.getElementById(id);
const form = $("loginForm");
const status = $("saveState");
let sync, userId;
let hasData = false;

function showStatus({ stage, message, unsaved }) {
  status.textContent = message;
  status.closest(".sync-banner").dataset.stage = stage;
  $("retry").hidden = stage !== "error" && stage !== "offline";
  for (const id of ["cloudCopy", "localCopy"]) {
    $(id).hidden = stage !== "conflict";
    $(id).disabled = !navigator.onLine;
  }
  $("recoveryBackup").hidden = !hasData || !unsaved;
  queueMicrotask(updateControls);
}

function closeSession() {
  sync?.close();
  sync = userId = undefined;
  hasData = false;
  clearStrength();
  $("shell").hidden = true;
  $("signIn").hidden = false;
  form.hidden = false;
  $("authStatus").textContent = "";
  showStatus({ stage: "", message: "" });
}

function openSession(client, id) {
  if (userId === id) return;
  closeSession();
  userId = id;
  form.reset();
  $("signIn").hidden = true;
  $("shell").hidden = false;
  const active = synchronise({
    store: documentStore(client, id, "strength"),
    empty: emptyStrength,
    validate: readStrength,
    documentName: "Strength Log",
    hasDraft,
    onData(data) {
      hasData = true;
      showStrength(data);
    },
    onStatus: showStatus,
  });
  sync = active;
  connect(active);
  // Let the Supabase auth callback return before issuing a database request.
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
  if (!sync?.unsaved()) return;
  event.preventDefault();
  event.returnValue = true;
});

$("retry").onclick = () => sync?.retry();
$("recoveryBackup").onclick = exportBackup;
$("cloudCopy").onclick = () => {
  if (
    confirm(
      "Use the cloud copy and discard this device’s changes? Export a backup first if you want to keep them.",
    )
  )
    sync?.useCloud();
};
$("localCopy").onclick = () => {
  if (
    navigator.onLine &&
    confirm(
      "Replace the cloud Strength Log with this device’s copy? This will overwrite the other device’s changes.",
    )
  )
    keepDeviceCopy();
};

async function start() {
  if (!configured) {
    $("authStatus").textContent = "Supabase is awaiting configuration.";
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
      $("authStatus").textContent = "Signing in…";
      try {
        const { error } = await client.auth.signInWithPassword({
          email: fields.get("email").trim(),
          password: fields.get("password"),
        });
        if (error) throw error;
      } catch {
        $("authStatus").textContent =
          "Sign-in failed. Check your email, password and connection.";
      } finally {
        form.elements.password.value = "";
        button.disabled = false;
      }
    };
    $("logout").onclick = async () => {
      if (
        sync?.unsaved() &&
        !confirm(
          "Sign out and discard unsaved changes? Export a backup first to keep submitted changes.",
        )
      )
        return;
      $("logout").disabled = true;
      try {
        const { error } = await client.auth.signOut({ scope: "local" });
        if (error) throw error;
        closeSession();
      } catch {
        showStatus({
          stage: "auth-error",
          message: "Sign-out failed. Check your connection and try again.",
          unsaved: sync?.unsaved(),
        });
      } finally {
        $("logout").disabled = false;
      }
    };
  } catch (error) {
    $("authStatus").textContent =
      error.message || "Could not start sign-in services. Reload to try again.";
  }
}

void start();
