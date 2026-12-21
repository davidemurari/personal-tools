import {
  DAYS,
  SLOTS,
  add,
  blankWeek,
  dateKey,
  hoursIn,
  monday,
  parse,
  readPlanner,
  slotAt as idx,
  slotTime as label,
} from "./model.js";

const $ = (id) => document.getElementById(id);
const copy = structuredClone;
let state, sync, week, grid, selected, edit, previous, backupSelection, viewKey;
let painting = false;

export function showPlanner(data) {
  state = data;
  week ??= storedWeek() ?? data.active;
  if (selected !== "" && !data.categories.some(({ id }) => id === selected))
    selected = data.categories[0].id;
  $("planner").hidden = false;
  showWeek(week);
  palette();
  settings();
}

export function connect(connection, userId) {
  sync = connection;
  viewKey = "personal-tools-weekly-view:" + userId;
}

export function clearPlanner() {
  if (viewKey) {
    try {
      sessionStorage.removeItem(viewKey);
    } catch {
      // The planner also works when browser storage is unavailable.
    }
  }
  viewKey = undefined;
  state = sync = week = grid = selected = edit = previous = undefined;
  painting = false;
  for (const id of [
    "calendar",
    "palette",
    "settings",
    "bar",
    "legend",
    "category",
  ])
    $(id).replaceChildren();
  $("planner").hidden = true;
  $("form").reset();
  $("date").value = "";
  $("weekTitle").textContent = "Week";
  $("allocated").textContent = "0h";
  $("free").textContent = "168h";
  closeBackup();
  message("");
}

function storedWeek() {
  try {
    const saved = sessionStorage.getItem(viewKey);
    return /^\d{4}-\d{2}-\d{2}$/.test(saved) && Number.isFinite(+parse(saved))
      ? saved
      : undefined;
  } catch {
    return undefined;
  }
}

export const hasDraft = () =>
  Boolean(
    edit ||
    painting ||
    document.activeElement?.closest("#settings input, #settings select"),
  );
const h = (hours) => Number(hours.toFixed(2)) + "h";

function message(text, bad = false) {
  $("status").textContent = text;
  $("status").classList.toggle("invalid", bad);
}

function canEdit() {
  if (sync?.canEdit()) return true;
  message(
    navigator.onLine
      ? "Wait for cloud sync before editing."
      : "Reconnect to the internet to edit.",
    true,
  );
  return false;
}

function acceptPointer(event) {
  return (
    event.isPrimary &&
    event.button === 0 &&
    (event.pointerType !== "touch" ||
      $("calendar").classList.contains("touch-edit")) &&
    canEdit()
  );
}

function save() {
  state.active = week;
  sync.change(state);
}

function saveWeek() {
  state.weeks[week] = copy(grid);
  save();
}

const meetsTarget = (hours, rule, target) =>
  rule === "min" ? hours >= target : hours <= target;
const targetLabel = (rule, target) =>
  (rule === "min" ? "Min " : "Max ") + h(target ?? 0);

function summary() {
  const weekly = hoursIn(grid.flat(), state.categories);
  const daily = hoursIn(grid[Number($("day").value)], state.categories);
  const total = Object.values(weekly).reduce((sum, hours) => sum + hours, 0);
  $("allocated").textContent = h(total);
  $("free").textContent = h(168 - total);
  $("bar").replaceChildren();
  $("legend").replaceChildren();
  grid.forEach((day, index) => {
    const label = $("dayHours" + index);
    if (label) label.textContent = h(day.filter(Boolean).length / 4) + " / 24h";
  });

  for (const category of state.categories) {
    const { id, name, color, rule, target, dailyRule, dailyTarget } = category;
    const segment = document.createElement("span");
    segment.style.background = color;
    segment.style.width = (weekly[id] / 168) * 100 + "%";
    segment.title = name + ": " + h(weekly[id]);
    $("bar").append(segment);

    const legend = document.createElement("span");
    const dot = document.createElement("i");
    dot.className = "dot";
    dot.style.backgroundColor = color;
    legend.append(dot, document.createTextNode(name + " " + h(weekly[id])));
    $("legend").append(legend);

    const total = $("hrs-" + id);
    if (total) {
      total.textContent = h(weekly[id]);
      total.className =
        "hours" +
        (rule === "none"
          ? ""
          : meetsTarget(weekly[id], rule, target)
            ? " good"
            : " bad");
    }
    const dailyLabel = $("daily-" + id);
    if (dailyLabel && dailyRule && dailyRule !== "none") {
      dailyLabel.textContent =
        DAYS[Number($("day").value)] +
        ": " +
        h(daily[id]) +
        " / " +
        targetLabel(dailyRule, dailyTarget);
      dailyLabel.className =
        "daily-target " +
        (meetsTarget(daily[id], dailyRule, dailyTarget) ? "good" : "bad");
    }
  }
  $("legend").append(document.createTextNode("Unallocated " + h(168 - total)));
}

function option(value, text) {
  return new Option(text, value);
}

function palette() {
  const buttons = $("palette");
  const categorySelect = $("category");
  buttons.replaceChildren();
  categorySelect.replaceChildren(option("", "Unallocated · erase time"));
  for (const category of state.categories) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cat" + (selected === category.id ? " active" : "");
    button.setAttribute("aria-pressed", String(selected === category.id));
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.backgroundColor = category.color;
    const text = document.createElement("span");
    const name = document.createElement("strong");
    name.textContent = category.name;
    const target = document.createElement("small");
    target.textContent =
      category.rule === "none"
        ? "No weekly target"
        : targetLabel(category.rule, category.target) + " weekly";
    const daily = document.createElement("small");
    daily.id = "daily-" + category.id;
    text.append(name, target, daily);
    const hours = document.createElement("span");
    hours.id = "hrs-" + category.id;
    button.append(swatch, text, hours);
    button.onclick = () => choose(category.id);
    buttons.append(button);
    categorySelect.append(option(category.id, category.name));
  }
  categorySelect.value = selected;
  $("eraser").classList.toggle("primary", selected === "");
  $("eraser").setAttribute("aria-pressed", String(selected === ""));
  summary();
}

function choose(id) {
  selected = id;
  palette();
}

function targetFields(category, daily) {
  const row = document.createElement("div");
  row.className = "target-fields";
  const ruleLabel = document.createElement("label");
  const period = daily ? "Daily" : "Weekly";
  const ruleKey = daily ? "dailyRule" : "rule";
  const hoursKey = daily ? "dailyTarget" : "target";
  const maximum = daily ? 24 : 168;
  ruleLabel.textContent = period + " target";
  const rule = document.createElement("select");
  rule.setAttribute("aria-label", period + " target type");
  rule.append(
    option("none", "None"),
    option("min", "Minimum"),
    option("max", "Maximum"),
  );
  rule.value = category[ruleKey] ?? "none";
  ruleLabel.append(rule);
  const hoursLabel = document.createElement("label");
  hoursLabel.textContent = "Hours";
  const hours = document.createElement("input");
  hours.type = "number";
  hours.min = "0";
  hours.max = String(maximum);
  hours.step = ".25";
  hours.setAttribute("aria-label", period + " target hours");
  const reset = () => {
    rule.value = category[ruleKey] ?? "none";
    hours.disabled = rule.value === "none";
    hours.value = category[hoursKey] ?? "";
  };
  reset();
  rule.onchange = () => {
    if (canEdit()) {
      category[ruleKey] = rule.value;
      category[hoursKey] =
        rule.value === "none" ? null : (category[hoursKey] ?? 0);
      save();
      palette();
    }
    reset();
  };
  hours.onchange = () => {
    if (canEdit()) {
      category[hoursKey] = Math.max(
        0,
        Math.min(maximum, Number(hours.value) || 0),
      );
      save();
      palette();
    }
    reset();
  };
  hoursLabel.append(hours);
  row.append(ruleLabel, hoursLabel);
  return row;
}

function settings() {
  const panel = $("settings");
  panel.replaceChildren();
  for (const category of state.categories) {
    const area = document.createElement("fieldset");
    area.className = "setting";
    const fields = document.createElement("div");
    fields.className = "target-fields area-fields";
    const title = document.createElement("legend");
    title.textContent = category.name;
    const nameLabel = document.createElement("label");
    nameLabel.textContent = "Area name";
    const name = document.createElement("input");
    name.value = category.name;
    name.onchange = () => {
      if (canEdit() && name.value.trim()) {
        category.name = name.value.trim();
        title.textContent = category.name;
        save();
        palette();
        drawAll();
      }
      name.value = category.name;
    };
    nameLabel.append(name);
    const colorLabel = document.createElement("label");
    colorLabel.textContent = "Colour";
    const color = document.createElement("input");
    color.type = "color";
    color.value = category.color;
    color.onchange = () => {
      if (canEdit()) {
        category.color = color.value;
        save();
        palette();
        drawAll();
      }
      color.value = category.color;
    };
    colorLabel.append(color);
    fields.append(nameLabel, colorLabel);
    area.append(
      title,
      fields,
      targetFields(category, false),
      targetFields(category, true),
    );
    panel.append(area);
  }
}
function draw(d) {
  let el = $("col" + d);
  if (!el) return;
  el.replaceChildren();
  let a = grid[d],
    i = 0;
  while (i < SLOTS) {
    let v = a[i],
      j = i + 1;
    while (j < SLOTS && a[j] === v) j++;
    if (v) {
      let c = state.categories.find((c) => c.id === v);
      let b = document.createElement("div");
      b.className = "block" + (j - i <= 2 ? " short" : "");
      b.style.top = (i / SLOTS) * 100 + "%";
      b.style.height = ((j - i) / SLOTS) * 100 + "%";
      b.style.background = c.color;
      let time = label(i) + "–" + label(j);
      b.title =
        c.name +
        " · " +
        time +
        " · " +
        h((j - i) / 4) +
        " — drag to move; drag top or bottom edge to resize";
      b.textContent = c.name;
      if (j - i >= 4) {
        let small = document.createElement("small");
        small.textContent = time + " · " + h((j - i) / 4);
        b.append(small);
      }
      for (let edge of ["top", "bottom"]) {
        let handle = document.createElement("span");
        handle.className = "resize " + edge;
        handle.dataset.edge = edge;
        b.append(handle);
      }
      const begin = i,
        finish = j;
      b.addEventListener("pointerdown", (ev) => {
        if (!acceptPointer(ev)) return;
        ev.stopPropagation();
        ev.preventDefault();
        if (!selected) {
          painting = true;
          previous = null;
          paint(ev);
          return;
        }
        startEdit(ev, d, begin, finish, v, ev.target.dataset.edge || "move");
      });
      el.append(b);
    }
    i = j;
  }
}
function drawAll() {
  for (let d = 0; d < 7; d++) draw(d);
  summary();
}
function renderCalendar() {
  let p = $("calendar");
  p.replaceChildren();
  let corner = document.createElement("div");
  corner.className = "dayhead";
  p.append(corner);
  for (let d = 0; d < 7; d++) {
    let n = document.createElement("div");
    n.className = "dayhead" + (d >= 5 ? " weekend" : "");
    n.textContent = DAYS[d];
    let s = document.createElement("small");
    s.textContent = parse(add(week, d)).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
    });
    let hours = document.createElement("small");
    hours.id = "dayHours" + d;
    n.append(s, hours);
    p.append(n);
  }
  let time = document.createElement("div");
  time.className = "hourlabels";
  for (let i = 0; i < 24; i++) {
    let t = document.createElement("span");
    t.className = "timelabel";
    t.style.top = (i / 24) * 100 + "%";
    t.textContent = label(i * 4);
    time.append(t);
  }
  p.append(time);
  for (let d = 0; d < 7; d++) {
    let e = document.createElement("div");
    e.className = "daycol" + (d >= 5 ? " weekend" : "");
    e.id = "col" + d;
    e.dataset.day = d;
    p.append(e);
    e.addEventListener("pointerdown", (ev) => {
      if (!acceptPointer(ev)) return;
      ev.preventDefault();
      painting = true;
      previous = null;
      paint(ev);
    });
  }
  drawAll();
}
function getPos(ev) {
  let e = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(".daycol");
  if (!e) return null;
  let b = e.getBoundingClientRect();
  return {
    d: +e.dataset.day,
    i: Math.max(
      0,
      Math.min(
        SLOTS - 1,
        Math.floor(((ev.clientY - b.top) / b.height) * SLOTS),
      ),
    ),
  };
}
function paint(ev) {
  if (!painting) return;
  let p = getPos(ev);
  if (!p) return;
  if (previous && previous.d === p.d) {
    let a = Math.min(previous.i, p.i),
      b = Math.max(previous.i, p.i);
    for (let i = a; i <= b; i++) grid[p.d][i] = selected;
  } else grid[p.d][p.i] = selected;
  previous = p;
  draw(p.d);
  summary();
}
function startEdit(ev, d, start, end, value, mode) {
  const col = $("col" + d),
    rect = col.getBoundingClientRect();
  edit = {
    d,
    start,
    end,
    value,
    mode,
    original: copy(grid),
    pointerY: ev.clientY,
    slotHeight: rect.height / SLOTS,
    valid: true,
  };
  message(
    mode === "move"
      ? "Move block to an empty space."
      : "Resize block; adjacent allocations are protected.",
  );
}
function proposeEdit(e, delta, dest) {
  let a = copy(e.original),
    d = e.d,
    start = e.start,
    end = e.end;
  for (let i = start; i < end; i++) a[d][i] = "";
  if (e.mode === "top") {
    let min = start;
    while (min > 0 && !a[d][min - 1]) min--;
    start = Math.max(min, Math.min(end - 1, start + delta));
  } else if (e.mode === "bottom") {
    let max = end;
    while (max < SLOTS && !a[d][max]) max++;
    end = Math.max(start + 1, Math.min(max, end + delta));
  } else {
    const dur = end - start;
    d = dest;
    start = Math.max(0, Math.min(SLOTS - dur, start + delta));
    end = start + dur;
    if (a[d].slice(start, end).some(Boolean)) return null;
  }
  for (let i = start; i < end; i++) a[d][i] = e.value;
  return a;
}
function editMove(ev) {
  if (!edit) return;
  const e = edit,
    delta = Math.round((ev.clientY - e.pointerY) / e.slotHeight);
  const dest = e.mode === "move" ? getPos(ev)?.d : e.d;
  const next = dest === undefined ? null : proposeEdit(e, delta, dest);
  e.valid = !!next;
  grid = next || copy(e.original);
  drawAll();
  if (!next)
    message("That space is occupied. Move into an empty interval.", true);
  else message(e.mode === "move" ? "Moving block…" : "Resizing block…");
}
window.addEventListener("pointermove", (ev) => {
  if (edit) editMove(ev);
  else paint(ev);
});
function finish() {
  if (edit) {
    const ok = edit.valid;
    edit = null;
    if (ok) saveWeek();
    message(
      ok ? "Block updated." : "Move cancelled: original allocation retained.",
      !ok,
    );
  }
  if (painting) {
    painting = false;
    previous = null;
    saveWeek();
  }
}
function cancelEdit() {
  if (edit) {
    grid = edit.original;
    edit = null;
    drawAll();
    message("Edit cancelled.");
  }
  if (painting) {
    painting = false;
    previous = null;
    saveWeek();
  }
}
window.addEventListener("pointerup", finish);
window.addEventListener("pointercancel", cancelEdit);
window.addEventListener("blur", cancelEdit);
window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") cancelEdit();
});

function showWeek(day) {
  week = day;
  try {
    sessionStorage.setItem(viewKey, week);
  } catch {
    // Browsing another week does not require either browser storage or a cloud write.
  }
  grid = copy(state.weeks[week] ?? blankWeek());
  $("date").value = week;
  const start = parse(week).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
  const end = parse(add(week, 6)).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  $("weekTitle").textContent = start + " – " + end;
  message("");
  renderCalendar();
}

$("date").onchange = () => {
  if ($("date").value) showWeek(monday($("date").value));
  else $("date").value = week;
};
$("prev").onclick = () => showWeek(add(week, -7));
$("next").onclick = () => showWeek(add(week, 7));
$("today").onclick = () => showWeek(monday(dateKey(new Date())));
$("eraser").onclick = () => choose("");
$("category").onchange = () => choose($("category").value);
$("day").onchange = summary;
$("day").append(...DAYS.map((day, index) => option(index, day)));
$("touchEdit").onclick = () => {
  const enabled = $("calendar").classList.toggle("touch-edit");
  $("touchEdit").setAttribute("aria-pressed", String(enabled));
  $("touchEdit").textContent = enabled
    ? "Return to scrolling"
    : "Edit calendar by touch";
};

$("form").onsubmit = (event) => {
  event.preventDefault();
  if (!canEdit()) return;
  const day = Number($("day").value);
  const start = idx($("start").value);
  const last = idx($("end").value);
  const end = last === 0 && start > 0 ? SLOTS : last;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) {
    message(
      "Choose a 15-minute block within the 06:00–06:00 planning day.",
      true,
    );
    return;
  }
  grid[day].fill($("category").value, start, end);
  draw(day);
  summary();
  saveWeek();
};

$("saveTemplate").onclick = () => {
  if (!canEdit() || !confirm("Replace the saved template with this week?"))
    return;
  state.template = copy(grid);
  save();
  message("This week was copied to your template.");
};
$("loadTemplate").onclick = () => {
  if (!canEdit() || !confirm("Replace this week with your saved template?"))
    return;
  grid = copy(state.template);
  drawAll();
  saveWeek();
  message("Template applied to this week.");
};
$("clear").onclick = () => {
  if (!canEdit() || !confirm("Clear only this week?")) return;
  grid = blankWeek();
  drawAll();
  saveWeek();
  message("Week cleared.");
};

$("print").onclick = () => window.print();
export function exportBackup() {
  const blob = new Blob([JSON.stringify({ ...state, active: week }, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "weekly-life-planner-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("export").onclick = exportBackup;

const backup = $("backupImport");
function closeBackup() {
  backupSelection = undefined;
  $("backupFile").value = "";
  $("backupStatus").textContent = "";
  backup.close();
}

const canRestore = () => sync?.canEdit() && !sync.unsaved();

export function updateBackup() {
  if (!backup.open) return;
  const ready = canRestore();
  $("replaceBackup").disabled = !ready || !backupSelection?.data;
  $("backupSync").hidden = ready;
  $("backupSync").textContent = ready ? "" : $("saveState").textContent;
  $("retryBackup").hidden =
    ready || $("saveState").parentElement.dataset.stage !== "error";
}

$("import").onclick = () => {
  backup.showModal();
  updateBackup();
};
$("cancelBackup").onclick = closeBackup;
backup.oncancel = (event) => {
  event.preventDefault();
  closeBackup();
};
$("retryBackup").onclick = () => sync?.retry();
$("backupFile").onchange = async (event) => {
  const file = event.target.files[0];
  const selection = {};
  backupSelection = selection;
  $("backupStatus").textContent = file ? "Checking backup…" : "";
  updateBackup();
  if (!file) return;
  try {
    const data = readPlanner(JSON.parse(await file.text()));
    if (backupSelection !== selection) return;
    selection.data = data;
    $("backupStatus").textContent =
      "Backup validated. Choose Replace planner to import it.";
  } catch {
    if (backupSelection === selection)
      $("backupStatus").textContent =
        "Choose a valid Weekly Life Planner JSON backup.";
  }
  updateBackup();
};

$("backupForm").onsubmit = (event) => {
  event.preventDefault();
  if (!backupSelection?.data || !canRestore()) return;
  week = backupSelection.data.active;
  showPlanner(backupSelection.data);
  save();
  closeBackup();
  message("Backup restored in this tab. Check cloud sync for save status.");
};

export function keepDeviceCopy() {
  sync.keepLocal(state);
}
