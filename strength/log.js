import {
  all,
  completed,
  completeDraft,
  emptyStrength,
  lookup,
  mergeBackup,
  plan,
  programmeExercises,
  readBackup,
  rotation,
  sortedSessions,
  total,
  workoutLabel,
  workoutTypes,
} from "./model.js?v=3";

const $ = (id) => document.getElementById(id);
const app = $("app");
const navigation = $("nav");
let store = emptyStrength();
let sync;
let screen = "home";
let statId = all[0][0];
let detailId;
let installPrompt;
let backupSelection;
let timer;

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
const fmtDate = (date) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const uid = () => crypto.randomUUID();
const sorted = () => sortedSessions(store.sessions);

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((value) => String(value).padStart(2, "0"))
    .join("-");
}

function notify(message) {
  $("toast").textContent = message;
  $("toast").classList.remove("hidden");
  clearTimeout(timer);
  timer = setTimeout(() => $("toast").classList.add("hidden"), 2800);
}

export function connect(connection) {
  sync = connection;
}

export function showStrength(data) {
  store = data;
  render();
}

export function clearStrength() {
  sync = undefined;
  store = emptyStrength();
  screen = "home";
  statId = all[0][0];
  detailId = undefined;
  app.replaceChildren();
  navigation.replaceChildren();
  navigation.hidden = true;
  $("subtitle").textContent =
    `Two workouts · ${programmeExercises.length} exercises`;
  clearTimeout(timer);
  $("toast").textContent = "";
  $("toast").classList.add("hidden");
  closeBackup();
}

export const hasDraft = () =>
  screen === "workout" &&
  Boolean(document.activeElement?.closest("#app input, #app textarea"));

function persist() {
  sync.change(store);
}

function canEdit() {
  if (sync?.canEdit()) return true;
  notify(
    navigator.onLine
      ? "Check cloud sync before editing."
      : "Reconnect to edit your workout.",
  );
  return false;
}

function lastFor(id, exclude) {
  for (const session of sorted()) {
    if (session.id === exclude) continue;
    const exercise = session.exercises.find((item) => item.id === id);
    if (exercise?.sets.some((set) => set.done)) {
      return {
        date: session.date,
        sets: exercise.sets.filter((set) => set.done),
      };
    }
  }
  return null;
}

function newDraft(day) {
  if (!workoutTypes.includes(day)) return;
  if (store.draft?.type === day) {
    go("workout");
    return;
  }
  if (
    !canEdit() ||
    (store.draft &&
      !confirm("Discard the unfinished workout and start another?"))
  )
    return;
  store.draft = {
    id: uid(),
    type: day,
    date: today(),
    saved: "",
    note: "",
    exercises: plan[day].ex.map((exercise) => {
      const [id, , count, , reps, mode] = exercise;
      const previous = lastFor(id);
      return {
        id,
        sets: Array.from({ length: count }, (_, index) => {
          const prior =
            previous?.sets[Math.min(index, previous.sets.length - 1)];
          return {
            load: prior?.load ?? (["bw", "time"].includes(mode) ? "0" : ""),
            reps: String(reps),
            done: false,
          };
        }),
      };
    }),
  };
  persist();
  go("workout");
}
const countLabel = (e) =>
  e[5] === "time"
    ? "Seconds"
    : e[5] === "side"
      ? "Reps / leg"
      : e[5] === "each-side"
        ? "Reps / side"
        : "Reps";
const weightLabel = (e) =>
  e[5] === "time" ? "Added kg" : e[5] === "bw" ? "Extra kg" : "Load kg";
const loadText = (e, x) =>
  x.load === "" || x.load === null ? "—" : `${x.load} kg`;
const setText = (e, x) =>
  `${loadText(e, x)} × ${x.reps}${e[5] === "time" ? " s/side" : e[5] === "side" ? " / leg" : e[5] === "each-side" ? " / side" : ""}`;
const icons = {
  home: '<path d="M3 10l9-7 9 7v10H3z"/><path d="M9 20v-7h6v7"/>',
  history:
    '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16m-12 4h8m-8 3h6"/>',
  stats: '<path d="M4 20V4m0 16h17M8 16v-4m5 4V8m5 8V5"/>',
  data: '<path d="M12 3v12m-4-4 4 4 4-4M4 15v5h16v-5"/>',
};
function nav() {
  document.querySelector("#nav").innerHTML = [
    ["home", "Train"],
    ["history", "History"],
    ["stats", "Progress"],
    ["data", "Data"],
  ]
    .map(
      ([k, t]) =>
        `<button data-go="${k}" class="${screen === k || (k === "home" && screen === "workout") || (k === "history" && screen === "detail") ? "active" : ""}"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[k]}</svg>${t}</button>`,
    )
    .join("");
}
function go(s) {
  screen = s;
  render();
  window.scrollTo(0, 0);
}
function render() {
  if (screen === "workout" && !store.draft) screen = "home";
  if (
    screen === "detail" &&
    !store.sessions.some((session) => session.id === detailId)
  )
    screen = "history";
  navigation.hidden = false;
  nav();
  $("subtitle").textContent =
    screen === "workout"
      ? "Log working sets · weights in kg"
      : `Two workouts · ${programmeExercises.length} exercises`;
  ({ home, workout, history, detail, stats, data: dataPage })[screen]();
  updateControls();
}
function weekStart() {
  let d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function home() {
  const recent = sorted();
  const start = weekStart();
  const week = recent.filter(
    (session) => session.date >= start && session.date <= today(),
  );
  const trained = workoutTypes.filter((type) =>
    week.some((session) => session.type === type),
  );
  app.innerHTML =
    rotationBanner() +
    `<div class="panel"><div class="row"><div><div class="muted tiny">THIS WEEK · MON–SUN</div><h2 style="margin:4px 0">${trained.length} / ${workoutTypes.length} workouts</h2></div><span class="pill">${week.reduce((count, session) => count + completed(session), 0)} sets</span></div><div class="progress"><div style="width:${(100 * trained.length) / workoutTypes.length}%"></div></div><p class="tiny muted topspace">${workoutTypes.map((type) => type + (trained.includes(type) ? " ✓" : " ·")).join("　")}</p></div>
    <h2 class="topspace">Choose a workout</h2><div class="session-grid">${workoutTypes
      .map((type) => {
        const last = recent.find((session) => session.type === type);
        return `<button class="session" data-start="${type}"><b>${workoutLabel(type)}</b><small>${plan[type].ex.length} exercises</small><small class="topspace">${last ? "Last: " + fmtDate(last.date) : "Not logged yet"}</small></button>`;
      })
      .join(
        "",
      )}</div><div class="panel"><h3>Training notes</h3><p class="muted tiny">For unilateral exercises, record repetitions per leg (10 each leg). Log dumbbell loads per hand, and use a consistent convention for other loads. If you change equipment or choose a different exercise variant, record it in the session notes so comparisons remain meaningful.</p></div>`;
}

function workout() {
  let d = store.draft;
  app.innerHTML = `<div class="row"><h2>${workoutLabel(d.type)}</h2><span class="pill" id="work-progress">${completed(d)} / ${total(d)} sets</span></div><label class="inline-label" for="workdate">Workout date</label><input type="date" id="workdate" value="${esc(d.date)}">${d.exercises
    .map((ex, i) => {
      let e = lookup(ex.id),
        prev = lastFor(ex.id, d.id);
      return `<section class="panel"><div class="exercise-title"><div><h3>${e[1]}</h3><div class="muted tiny">Target: ${e[2]} × ${e[3]}</div></div><button class="btn subtle tiny" style="padding:6px 9px;min-height:36px" data-exstat="${ex.id}">History</button></div>${prev ? `<p class="tiny muted">Last: ${esc(prev.sets.map((x) => setText(e, x)).join(" · "))}</p>` : ""}<div class="setgrid headers"><span>Set</span><span>${weightLabel(e)}</span><span>${countLabel(e)}</span><span>Done</span></div>${ex.sets.map((x, j) => `<div class="setgrid ${x.done ? "done" : ""}" id="set-${i}-${j}"><span class="set-num">${j + 1}</span><input aria-label="${e[1]} set ${j + 1} load" type="number" inputmode="decimal" step="any" ${e[5] === "bw" ? "" : 'min="0"'} placeholder="kg" data-i="${i}" data-j="${j}" data-field="load" value="${esc(x.load)}"><input aria-label="${e[1]} set ${j + 1} ${countLabel(e)}" type="number" inputmode="numeric" min="1" step="1" data-i="${i}" data-j="${j}" data-field="reps" value="${esc(x.reps)}"><label class="check"><input aria-label="Complete ${e[1]} set ${j + 1}" type="checkbox" data-i="${i}" data-j="${j}" data-field="done" ${x.done ? "checked" : ""}></label></div>`).join("")}<div class="row topspace"><button class="btn subtle tiny" data-add="${i}">+ Set</button>${ex.sets.length > 1 ? `<button class="btn subtle tiny" data-remove="${i}">− Last set</button>` : ""}</div></section>`;
    })
    .join(
      "",
    )}<label class="inline-label" for="note">Session notes (optional)</label><textarea id="note" rows="3" placeholder="Effort, fatigue, equipment or exercise variant…">${esc(d.note)}</textarea><div class="row topspace"><button class="btn danger" data-discard>Discard</button><button class="btn primary" style="flex:1" data-save>Save workout</button></div><p class="muted tiny">Only checked sets count towards a completed workout. Draft changes sync automatically.</p>`;
}
function history() {
  let ss = sorted();
  app.innerHTML = `<div class="row"><h2>Workout history</h2><span class="pill">${ss.length} sessions</span></div>${ss.length ? ss.map((s) => `<div class="panel"><button class="history-btn" data-detail="${esc(s.id)}"><div class="row"><div><h3>${workoutLabel(s.type)}</h3><p class="muted tiny">${fmtDate(s.date)} · ${completed(s)} sets</p></div><span class="muted">›</span></div>${s.note ? `<p class="tiny">${esc(s.note)}</p>` : ""}</button></div>`).join("") : '<div class="panel empty">No saved workouts yet.</div>'}`;
}
function detail() {
  let s = store.sessions.find((s) => s.id === detailId);
  if (!s) {
    go("history");
    return;
  }
  app.innerHTML = `<button class="btn subtle" data-go="history">‹ History</button><h2 class="topspace">${workoutLabel(s.type)}</h2><p class="muted">${fmtDate(s.date)} · ${completed(s)} working sets</p>${s.exercises
    .filter((e) => e.sets.some((x) => x.done))
    .map(
      (ex) =>
        `<div class="panel"><h3>${lookup(ex.id)[1]}</h3>${ex.sets
          .filter((x) => x.done)
          .map(
            (x, j) =>
              `<div class="row listline"><span class="muted">Set ${j + 1}</span><strong>${esc(setText(lookup(ex.id), x))}</strong></div>`,
          )
          .join("")}</div>`,
    )
    .join(
      "",
    )}${s.note ? `<div class="panel"><h3>Notes</h3><p>${esc(s.note)}</p></div>` : ""}<div class="row"><button class="btn danger" data-delete="${esc(s.id)}">Delete</button><button class="btn" data-edit="${esc(s.id)}">Edit workout</button></div>`;
}
function stats() {
  let e = lookup(statId),
    entries = sorted()
      .reverse()
      .flatMap((s) => {
        let ex = s.exercises.find((x) => x.id === statId),
          sets = ex?.sets.filter((x) => x.done) || [];
        return sets.length ? [{ date: s.date, sets }] : [];
      });
  let sets = entries.flatMap((x) => x.sets),
    loaded = sets.filter(
      (x) =>
        x.load !== "" && x.load !== null && Number.isFinite(Number(x.load)),
    ),
    last = entries.at(-1);
  let metric =
    e[5] === "time"
      ? "time"
      : loaded.some((x) => Number(x.load) > 0) || !["bw", "time"].includes(e[5])
        ? "load"
        : "reps";
  let unit = metric === "load" ? "kg" : metric === "time" ? "s" : "reps";
  let value = (x) =>
    metric === "load"
      ? x.load === "" || x.load === null
        ? NaN
        : Number(x.load)
      : Number(x.reps);
  let series = entries
    .map((x) => ({
      date: x.date,
      v: Math.max(...x.sets.map(value).filter(Number.isFinite)),
    }))
    .filter((x) => Number.isFinite(x.v));
  let best = series.length ? Math.max(...series.map((x) => x.v)) : null;
  let chart = "";
  if (series.length) {
    let lo = Math.min(...series.map((x) => x.v)),
      hi = Math.max(...series.map((x) => x.v));
    let pad = Math.max((hi - lo) * 0.15, 1);
    lo -= pad;
    hi += pad;
    let X = (i) =>
        36 + (series.length === 1 ? 146 : (i * 292) / (series.length - 1)),
      Y = (v) => 112 - ((v - lo) / (hi - lo)) * 92;
    chart = `<svg class="chart" viewBox="0 0 350 142" role="img" aria-label="Progress chart in ${unit}"><path d="M36 20H328M36 66H328M36 112H328" stroke="#304252" stroke-dasharray="3 4"/><text x="31" y="24" fill="#a4b4c2" font-size="10" text-anchor="end">${Number(hi.toFixed(1))}</text><text x="31" y="116" fill="#a4b4c2" font-size="10" text-anchor="end">${Number(lo.toFixed(1))}</text><polyline points="${series.map((x, i) => `${X(i)},${Y(x.v)}`).join(" ")}" fill="none" stroke="#a5edcc" stroke-width="2.5"/>${series.map((x, i) => `<circle cx="${X(i)}" cy="${Y(x.v)}" r="3" fill="#a5edcc"/>`).join("")}<text x="36" y="135" fill="#a4b4c2" font-size="10">${series[0].date.slice(5)}</text><text x="328" y="135" text-anchor="end" fill="#a4b4c2" font-size="10">${series.at(-1).date.slice(5)}</text></svg>`;
  }
  app.innerHTML = `<h2>Exercise progress</h2>${store.draft ? '<button class="btn subtle wide" data-go="workout">‹ Resume workout</button>' : ""}<label class="inline-label topspace" for="statselect">Exercise</label><select id="statselect">${all.map((x) => `<option value="${x[0]}" ${x[0] === statId ? "selected" : ""}>${x[1]}</option>`).join("")}</select><div class="stats-grid topspace"><div class="metric"><span class="muted tiny">Sessions logged</span><strong>${entries.length}</strong></div><div class="metric"><span class="muted tiny">Best ${metric === "load" ? "load" : metric === "time" ? "hold" : "reps"}</span><strong>${best === null ? "—" : best + " " + unit}</strong></div></div><div class="panel"><h3>${metric === "load" ? "Heaviest completed set" : metric === "time" ? "Longest hold" : "Highest repetitions"}</h3>${chart || '<div class="empty">Log a workout to see progress.</div>'}<p class="tiny muted">One point per workout, in chronological order. Load is not adjusted for repetition count.</p></div>${
    last
      ? `<h3>Set history</h3>${entries
          .reverse()
          .map(
            (x) =>
              `<div class="panel"><h3>${fmtDate(x.date)}</h3>${x.sets.map((v, i) => `<div class="row listline"><span class="muted">Set ${i + 1}</span><strong>${esc(setText(e, v))}</strong></div>`).join("")}</div>`,
          )
          .join("")}`
      : ""
  }`;
}

function rotationBanner() {
  const { last, next } = rotation(store.sessions);
  const draft = store.draft;
  const lastText = last
    ? `${workoutLabel(last.type)} · <time datetime="${esc(last.date)}">${fmtDate(last.date)}</time>`
    : "No completed workouts yet";
  return `<section class="panel rotation" aria-labelledby="rotationTitle">
    <h2 id="rotationTitle">Workout rotation</h2>
    ${draft ? `<button class="btn primary wide resume" data-go="workout">Resume ${workoutLabel(draft.type)} <span>(${completed(draft)}/${total(draft)} sets)</span></button>` : ""}
    <p class="tiny muted">Last completed</p><p id="lastWorkout">${lastText}</p>
    <p class="tiny muted topspace">Next suggested</p>
    <h3 id="nextWorkout">${workoutLabel(next)}</h3>
    <ul class="rotation-exercises">${plan[next].ex.map((exercise) => `<li>${exercise[1]} · ${exercise[2]} × ${exercise[3]}</li>`).join("")}</ul>
    ${draft?.type === next ? "" : `<button class="btn ${draft ? "subtle" : "primary"} wide" data-start="${next}">Start suggested workout</button>`}
  </section>`;
}

function dataPage() {
  app.innerHTML = `<h2>Your training data</h2>
    <section class="panel"><h3>Back up your workouts</h3>
      <p class="muted">Completed workouts and your unfinished draft sync through your Personal Tools account.</p>
      <div class="stack topspace">
        <button class="btn primary" data-export="json">Export full backup (.json)</button>
        <button class="btn" data-export="csv">Export workout sets (.csv)</button>
        <button class="btn" data-import>Import backup (.json)</button>
      </div>
    </section>
    <section class="panel"><h3>Install on your phone</h3>
      <p class="muted tiny">Use your browser’s Add to Home Screen or Install app option. Sign in with the same account on each device.</p>
      ${installPrompt ? '<button class="btn primary wide topspace" data-install>Install app</button>' : ""}
    </section>
    <section class="panel"><h3>Storage</h3>
      <p>${store.sessions.length} saved workouts · ${store.sessions.reduce((count, session) => count + completed(session), 0)} completed sets</p>
      <button class="btn danger topspace" data-clear>Clear all training data</button>
    </section>`;
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvEscape = (value) => {
  let text = String(value ?? "");
  if (/^[\t\r\n]|^\s*[=+@]|^\s*-(?!\d+(?:\.\d+)?$)/.test(text))
    text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};

export function exportBackup() {
  download(
    `strength-log-${today()}.json`,
    JSON.stringify(
      {
        version: 2,
        program: "two-day-strength",
        exported: new Date().toISOString(),
        ...store,
      },
      null,
      2,
    ),
    "application/json",
  );
  notify("Backup prepared.");
}

function exportCsv() {
  const rows = [
    [
      "workout_id",
      "date",
      "session",
      "exercise",
      "set",
      "load_kg",
      "reps_or_seconds",
      "unit",
      "per_leg",
      "notes",
    ],
  ];
  for (const session of sorted().reverse()) {
    for (const exercise of session.exercises) {
      const definition = lookup(exercise.id);
      exercise.sets.forEach((set, index) => {
        if (set.done)
          rows.push([
            session.id,
            session.date,
            session.type,
            definition[1],
            index + 1,
            set.load,
            set.reps,
            definition[5] === "time" ? "seconds" : "reps",
            ["side", "time"].includes(definition[5]) ? "yes" : "no",
            session.note,
          ]);
      });
    }
  }
  download(
    `strength-log-${today()}.csv`,
    rows.map((row) => row.map(csvEscape).join(",")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
  notify("CSV prepared.");
}

function finishWorkout() {
  const draft = store.draft;
  if (!completed(draft)) {
    notify("Check at least one completed set.");
    return;
  }
  const original = store.sessions.find((session) => session.id === draft.id);
  const saved = completeDraft(
    draft,
    original?.saved || new Date().toISOString(),
  );
  if (!saved) {
    notify("Check the date, loads and completed repetitions.");
    return;
  }
  if (
    completed(draft) < total(draft) &&
    !confirm("Save only the checked sets?")
  )
    return;
  store.sessions = [
    ...store.sessions.filter((session) => session.id !== saved.id),
    saved,
  ];
  store.draft = null;
  persist();
  detailId = saved.id;
  go("detail");
  notify("Workout completed. Check cloud sync for save status.");
}

function editWorkout(id) {
  if (store.draft?.id === id) {
    go("workout");
    return;
  }
  if (store.draft && !confirm("Replace the current unfinished workout?"))
    return;
  store.draft = structuredClone(
    store.sessions.find((session) => session.id === id),
  );
  for (const exercise of store.draft.exercises) {
    if (!exercise.sets.length)
      exercise.sets.push({
        load: "",
        reps: String(lookup(exercise.id)[4]),
        done: false,
      });
  }
  persist();
  go("workout");
}

function updateSet(index, add) {
  const exercise = store.draft.exercises[index];
  const last = exercise.sets.at(-1);
  if (add) {
    exercise.sets.push({
      load: last?.load ?? "",
      reps: last?.reps ?? String(lookup(exercise.id)[4]),
      done: false,
    });
  } else {
    if (
      exercise.sets.length <= 1 ||
      (last.done && !confirm("Remove this completed set?"))
    )
      return;
    exercise.sets.pop();
  }
  persist();
  render();
}

const mutations =
  "[data-start], [data-add], [data-remove], [data-save], [data-edit], [data-delete], [data-discard], [data-clear]";

export function updateControls() {
  const editable = sync?.canEdit() ?? false;
  for (const field of app.querySelectorAll("input, textarea")) {
    if (field.type === "checkbox") field.disabled = !editable;
    else field.readOnly = !editable;
  }
  for (const button of app.querySelectorAll(mutations))
    button.disabled = !editable;
  updateBackup();
}

app.addEventListener("input", (event) => {
  if (screen !== "workout" || !store.draft || !sync?.canEdit()) return;
  const input = event.target;
  const draft = store.draft;
  if (input.validity?.badInput) return;
  if (input.id === "workdate") draft.date = input.value;
  else if (input.id === "note") draft.note = input.value;
  else if (input.dataset.field) {
    const { i, j, field } = input.dataset;
    const set = draft.exercises[Number(i)].sets[Number(j)];
    set[field] = field === "done" ? input.checked : input.value;
    if (field === "done") {
      input.closest(".setgrid").classList.toggle("done", set.done);
      $("work-progress").textContent =
        `${completed(draft)} / ${total(draft)} sets`;
    }
  } else return;
  persist();
});

app.addEventListener("change", (event) => {
  if (event.target.id !== "statselect") return;
  statId = event.target.value;
  render();
  $("statselect").focus();
});
navigation.addEventListener("click", (event) => {
  const screen = event.target.closest("[data-go]")?.dataset.go;
  if (screen) go(screen);
});

app.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const action = button.dataset;
  if (button.matches(mutations) && !canEdit()) return;
  if (action.go) go(action.go);
  else if (action.start) newDraft(action.start);
  else if (action.exstat) {
    statId = action.exstat;
    go("stats");
  } else if (action.detail) {
    detailId = action.detail;
    go("detail");
  } else if (action.add !== undefined) updateSet(Number(action.add), true);
  else if (action.remove !== undefined) updateSet(Number(action.remove), false);
  else if ("discard" in action) {
    if (!confirm("Discard this unfinished workout?")) return;
    store.draft = null;
    persist();
    go("home");
  } else if ("save" in action) finishWorkout();
  else if (action.edit) editWorkout(action.edit);
  else if (action.delete) {
    if (!confirm("Permanently delete this saved workout?")) return;
    store.sessions = store.sessions.filter(
      (session) => session.id !== action.delete,
    );
    if (store.draft?.id === action.delete) store.draft = null;
    persist();
    go("history");
  } else if (action.export === "json") exportBackup();
  else if (action.export === "csv") exportCsv();
  else if ("import" in action) {
    $("backupImport").showModal();
    updateBackup();
  } else if ("clear" in action) {
    if (
      !confirm(
        "Delete all workouts and unfinished sets from your Strength Log? Export a backup first.",
      )
    )
      return;
    store = emptyStrength();
    persist();
    render();
  } else if ("install" in action && installPrompt) {
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
    if (screen === "data" && sync) render();
  }
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  if (sync && screen === "data") render();
});

function closeBackup() {
  backupSelection = undefined;
  $("backupFile").value = "";
  $("backupStatus").textContent = "";
  $("draftSource").value = "current";
  $("backupImport").close();
}

const canRestore = () => sync?.canEdit() && !sync.unsaved();

function updateBackup() {
  if (!$("backupImport").open) return;
  const ready = canRestore();
  const status = $("saveState");
  $("confirmBackup").disabled = !ready || !backupSelection?.data;
  $("draftChoice").hidden = !store.draft || !backupSelection?.data?.draft;
  $("backupSync").hidden = ready;
  $("backupSync").textContent = ready ? "" : status.textContent;
  $("retryBackup").hidden =
    ready || status.closest(".sync-banner").dataset.stage !== "error";
}

$("cancelBackup").onclick = closeBackup;
$("backupImport").oncancel = (event) => {
  event.preventDefault();
  closeBackup();
};
$("retryBackup").onclick = () => sync?.retry();

$("backupFile").onchange = async (event) => {
  const file = event.target.files[0];
  const selection = {};
  backupSelection = selection;
  $("backupStatus").textContent = file ? "Checking backup…" : "";
  $("draftSource").value = "current";
  updateBackup();
  if (!file) return;
  try {
    const data = readBackup(JSON.parse(await file.text()));
    if (backupSelection !== selection) return;
    selection.data = data;
    $("backupStatus").textContent =
      `Backup validated · ${data.sessions.length} saved workouts${data.draft ? " and an unfinished draft" : ""}.`;
  } catch {
    if (backupSelection === selection)
      $("backupStatus").textContent =
        "Choose a valid Strength Log JSON backup.";
  }
  updateBackup();
};

$("backupForm").onsubmit = (event) => {
  event.preventDefault();
  if (!backupSelection?.data || !canRestore()) return;
  store = mergeBackup(
    store,
    backupSelection.data,
    $("draftSource").value === "imported",
  );
  persist();
  closeBackup();
  go("home");
  notify("Backup merged in this tab. Check cloud sync for save status.");
};

export function keepDeviceCopy() {
  sync?.keepLocal(store);
}
