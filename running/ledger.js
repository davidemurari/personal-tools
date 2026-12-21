import {
  emptyLedger,
  readBackup,
  raceCategories,
  workoutTypes as types,
} from "./backup.js";

const TODAY = () => {
  let d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
const clone = structuredClone;
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const uid = () =>
  globalThis.crypto?.randomUUID?.() ||
  Date.now().toString(36) + Math.random().toString(36).slice(2);
const iso = (d) => d.toISOString().slice(0, 10),
  date = (s) => new Date(s + "T12:00:00Z"),
  add = (s, n) => {
    let d = date(s);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  },
  monday = (s) => add(s, -((date(s).getUTCDay() + 6) % 7)),
  fmt = (s, o = { day: "numeric", month: "short" }) =>
    date(s).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" }),
  rangeLabel = (w) =>
    fmt(w) +
    " – " +
    fmt(add(w, 6), { day: "numeric", month: "short", year: "numeric" });
const colors = {
  Easy: "#69a985",
  "Long run": "#6289ba",
  "Sub-T": "#d99a40",
  Steady: "#9893ba",
  "Fast intervals": "#c96b65",
  Race: "#af554c",
  "Mixed quality": "#bf9e74",
  "Other run": "#a2aaa3",
  Gym: "#9879ae",
  Rest: "#b8bfba",
};
let state = emptyLedger();
let connection;
const save = () => {
  clearDraft();
  connection.change(state);
};
let page = "Planner",
  week = monday(TODAY()),
  view = "week",
  month = week.slice(0, 7),
  mode = "recorded",
  period = 16,
  fitRange = "all",
  fitTemplate = "all",
  query = "",
  filterType = "all";
let timer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.style.display = "block";
  clearTimeout(timer);
  timer = setTimeout(() => (t.style.display = "none"), 3600);
}
const num = (x) =>
    x === "" || x === null || x === undefined ? null : Number(x),
  valid = (x) => typeof x === "number" && Number.isFinite(x),
  val = (x) => (valid(x) ? x : 0),
  round = (n, d = 1) => Number(n.toFixed(d)),
  nfmt = (n, d = 1) => (valid(n) ? String(round(n, d)) : "—"),
  dur = (n) =>
    valid(n)
      ? n >= 60
        ? Math.floor(n / 60) + "h " + Math.round(n % 60) + "m"
        : nfmt(n) + "m"
      : "—",
  paceSec = (s) => {
    if (typeof s === "number") return s;
    let m = String(s || "")
      .trim()
      .match(/^(\d+):([0-5]\d)$/);
    return m ? +m[1] * 60 + +m[2] : null;
  },
  paceFmt = (s) =>
    valid(s)
      ? Math.floor(Math.round(s) / 60) +
        ":" +
        String(Math.round(s) % 60).padStart(2, "0")
      : "—";
const actual = (s) => s.actual || s.legacy,
  shown = (s) => s.actual || s.plan || s.legacy,
  run = (d) => d && !["Gym", "Rest"].includes(d.kind),
  quality = (d) => val(d?.sub) + val(d?.fast) + val(d?.race) + val(d?.legacyQ),
  rec = (s, m) =>
    m === "plan" ? s.plan : m === "actual" ? s.actual : actual(s),
  inWeek = (s, w) => s.date >= w && s.date <= add(w, 6),
  sessionsWeek = (w) =>
    state.sessions
      .filter((s) => inWeek(s, w))
      .sort((a, b) => a.date.localeCompare(b.date));
function stats(list, m) {
  let ds = list.map((s) => rec(s, m)).filter(Boolean),
    rs = ds.filter(run),
    sum = (k) => rs.reduce((a, d) => a + val(d[k]), 0),
    coverage = (k) => rs.length > 0 && rs.every((d) => valid(d[k]));
  return {
    km: rs.some((r) => valid(r.km)) ? sum("km") : null,
    minutes: rs.some((r) => valid(r.minutes)) ? sum("minutes") : null,
    sub: sum("sub"),
    fast: sum("fast"),
    race: sum("race"),
    steady: sum("steady"),
    legacyQ: sum("legacyQ"),
    quality: rs.reduce((a, d) => a + quality(d), 0),
    qcount: rs.filter(
      (d) =>
        quality(d) > 0 ||
        ["Sub-T", "Fast intervals", "Race", "Mixed quality"].includes(d.kind),
    ).length,
    runCount: rs.length,
    gym: ds.filter((d) => d.kind === "Gym").length,
    long: rs.some((d) => valid(d.km))
      ? Math.max(...rs.map((d) => val(d.km)))
      : null,
    covered: rs.length,
    completeTime: coverage("minutes"),
    completeKm: coverage("km"),
    legacy: list.filter((s) => !s.actual && s.legacy && m === "recorded")
      .length,
    days: new Set(list.filter((s) => run(rec(s, m))).map((s) => s.date)).size,
  };
}
function targets(w = week) {
  let b = state.blocks.find((b) => b.start <= w && b.end >= w);
  return b ? { ...state.settings, ...b } : state.settings;
}
const navs = [
  ["Planner", "▦"],
  ["Workouts", "≋"],
  ["Training blocks", "▤"],
  ["Training analysis", "▥"],
  ["Fitness & races", "↗"],
  ["Settings & data", "⚙"],
];
function render() {
  pageDraft = false;
  document.getElementById("nav").innerHTML = navs
    .map(
      ([n, i]) =>
        `<button class="${page === n ? "active" : ""}" data-page="${n}"><span class="ico">${i}</span>${n}</button>`,
    )
    .join("");
  document.querySelectorAll("[data-page]").forEach(
    (x) =>
      (x.onclick = () => {
        page = x.dataset.page;
        render();
      }),
  );
  document.getElementById("main").innerHTML = {
    Planner: planner,
    Workouts: workouts,
    "Training blocks": blocks,
    "Training analysis": analysis,
    "Fitness & races": fitness,
    "Settings & data": settings,
  }[page]();
  bind();
}
function pageHeader(title, sub, act = "") {
  return `<header class="top"><div><h1>${title}</h1><p class="sub">${sub}</p></div><div class="actions">${act}</div></header>`;
}
const btn = (s, a, cl = "") =>
  `<button class="${cl}" data-action="${a}">${s}</button>`;
function metric(label, v, sub = "", color = "", pct = null) {
  return `<div class="card"><div class="kpi-label">${label}</div><div class="metric ${color}">${v}</div><div class="tiny">${sub}</div>${pct === null ? "" : `<div class="bar"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div>`}</div>`;
}
function legend(kinds = types) {
  return (
    '<div class="legend">' +
    kinds
      .map(
        (k) =>
          `<span><i class="dot" style="background:${colors[k]}"></i>${k}</span>`,
      )
      .join("") +
    "</div>"
  );
}
function sessionCard(s) {
  let d = shown(s);
  if (!d) return "";
  let status = s.actual
    ? "Completed"
    : s.plan
      ? "Planned"
      : "Imported · unverified";
  let secondary = s.actual && s.plan ? ` · plan ${nfmt(s.plan.km)} km` : "";
  let m = [
    valid(d.km) ? nfmt(d.km) + " km" : "",
    valid(d.minutes) ? dur(d.minutes) : "",
    quality(d) > 0 ? nfmt(quality(d)) + "′ quality" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `<button class="session" style="--color:${colors[d.kind] || colors["Other run"]}" data-session="${esc(s.id)}" ${s.plan && !s.actual ? 'draggable="true"' : ""}><div class="kind">${esc(d.kind)}</div><strong>${esc(d.name || d.kind)}</strong>${m ? `<div class="meta">${m}</div>` : ""}<div class="stat ${s.legacy && !s.actual && !s.plan ? "legacy" : ""}">${status}${secondary}</div></button>`;
}
function planner() {
  let list = sessionsWeek(week),
    p = stats(list, "plan"),
    a = stats(list, "recorded"),
    t = targets(),
    hasP = list.some((s) => s.plan),
    m = hasP ? p : a,
    target = hasP ? "Planned" : "Recorded",
    upcoming = state.races
      .filter((r) => r.date >= TODAY())
      .sort((a, b) => a.date.localeCompare(b.date))[0],
    block = state.blocks.find((b) => b.start <= week && b.end >= week);
  let mView =
    view === "month"
      ? monthView()
      : view === "multi"
        ? multiView()
        : `<div class="card"><div class="cal">${Array.from(
            { length: 7 },
            (_, i) => {
              let d = add(week, i),
                ss = list.filter((s) => s.date === d),
                dp = stats(ss, "plan"),
                da = stats(ss, "recorded");
              return `<section class="day ${d === TODAY() ? "today" : ""}" data-day="${d}"><div class="dayhead"><span>${fmt(d, { weekday: "short" })} <strong>${fmt(d, { day: "numeric" })}</strong></span><button aria-label="Add session on ${d}" data-add="${d}">+</button></div>${ss.map(sessionCard).join("")}<div class="daysum">${dp.km !== null ? "Plan " + nfmt(dp.km) + " km " : ""}${da.km !== null ? "Recorded " + nfmt(da.km) + " km" : ""}${dp.km === null && da.km === null ? "—" : ""}</div></section>`;
            },
          ).join("")}</div>${legend()}</div>`;
  return (
    pageHeader(
      "Training planner",
      "Plan the week, then record what you actually did.",
      btn("New session", "add", "primary") +
        btn("Copy previous week", "copy") +
        btn("Load weekly template", "weeklyTemplate"),
    ) +
    `<div class="weeknav"><div class="inline">${btn("‹", "prev")}<h2>${view === "month" ? fmt(month + "-01", { month: "long", year: "numeric" }) : rangeLabel(week)}</h2>${btn("›", "next")}${btn("Today", "today")}</div><div class="inline">${["week", "month", "multi"].map((x) => `<button data-view="${x}" class="${view === x ? "primary" : ""}">${x === "multi" ? "4 weeks" : x[0].toUpperCase() + x.slice(1)}</button>`).join("")}</div></div>
${block ? `<p class="pill">${esc(block.name)}</p>` : ""}${upcoming ? `<p class="pill">Next race: ${esc(upcoming.name)} · ${Math.round((date(upcoming.date) - date(TODAY())) / 86400000)} days</p>` : ""}
<div class="grid kpis">${metric(target + " distance", nfmt(m.km) + " km", `Target ${t.low}–${t.high} km · recorded ${nfmt(a.km)} km`, valid(m.km) && m.km >= t.low && m.km <= t.high ? "good" : "", valid(m.km) && t.high > 0 ? (m.km / t.high) * 100 : 0)}${metric("Quality work", m.covered ? nfmt(m.quality) + " min" : "—", `Target ${t.qualityLow}–${t.qualityHigh} min · recorded ${a.covered ? nfmt(a.quality) : "—"}`, "", m.covered ? (m.quality / Math.max(1, t.qualityHigh)) * 100 : 0)}${metric("Running time", dur(m.minutes), m.completeTime ? "All running durations entered" : "Incomplete / not entered")}${metric("Quality sessions", m.qcount, `Target ${t.qualitySessions} · gym ${m.gym}/${t.gym}`)}</div>${mView}
<div class="grid twocol"><section class="card"><h3 class="section-title">Week comparison</h3><div class="tablewrap"><table><thead><tr><th>Metric</th><th>Planned</th><th>Confirmed</th><th>Recorded*</th></tr></thead><tbody>${[
      ["Distance (km)", "km"],
      ["Running time (min)", "minutes"],
      ["Sub-T (min)", "sub"],
      ["Faster (min)", "fast"],
      ["Race (min)", "race"],
      ["Legacy quality (min)", "legacyQ"],
      ["Quality sessions", "qcount"],
      ["Gym sessions", "gym"],
    ]
      .map(
        ([label, key]) =>
          `<tr><td>${label}</td>${["plan", "actual", "recorded"]
            .map((x) => {
              let st = stats(list, x);
              return `<td>${list.some((s) => rec(s, x)) ? nfmt(st[key]) : "—"}</td>`;
            })
            .join("")}</tr>`,
      )
      .join(
        "",
      )}</tbody></table></div><p class="tiny">*Recorded = confirmed results plus unverified imported history, without double counting. Partial durations are shown as entered.</p></section><section class="card"><h3 class="section-title">Week notes & review</h3><div class="field"><label for="weekNote">Travel, illness, recovery or plan changes</label><textarea id="weekNote" placeholder="Add a note…">${esc(state.notes[week] || "")}</textarea></div><div class="inline" style="margin-top:8px">${btn("Save note", "saveNote")}</div><div class="divider"></div>${review(p, t, hasP)}</section></div>`
  );
}
function review(p, t, has) {
  if (!has) return '<div class="muted">No planned sessions to review.</div>';
  let checks = [
    [
      p.km !== null && p.km >= t.low && p.km <= t.high,
      `Mileage: ${nfmt(p.km)} km / ${t.low}–${t.high} km`,
    ],
    [
      p.quality >= t.qualityLow && p.quality <= t.qualityHigh,
      `Quality minutes: ${nfmt(p.quality)} / ${t.qualityLow}–${t.qualityHigh}`,
    ],
    [
      p.qcount === t.qualitySessions,
      `Quality sessions: ${p.qcount} / ${t.qualitySessions}`,
    ],
    [p.gym >= t.gym, `Gym sessions: ${p.gym} / ${t.gym}`],
  ];
  return checks
    .map(
      ([ok, txt]) =>
        `<div class="listrow"><span class="${ok ? "check" : "warn"}">${ok ? "✓" : "•"}</span><div style="flex:1">${txt}</div></div>`,
    )
    .join("");
}
function monthView() {
  let start = monday(month + "-01");
  return `<div class="card"><div class="monthgrid">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => '<div class="tiny">' + d + "</div>").join("")}${Array.from(
    { length: 42 },
    (_, i) => {
      let d = add(start, i),
        ss = state.sessions.filter((s) => s.date === d);
      return `<button type="button" class="monthcell ${d.slice(0, 7) !== month ? "dim" : ""}" data-goto="${d}"><b>${fmt(d, { day: "numeric" })}</b>${ss
        .map((s) => {
          let dd = shown(s);
          return `<span style="color:${colors[dd.kind] || "#667570"}">● ${esc(dd.name)}</span>`;
        })
        .join("")}</button>`;
    },
  ).join("")}</div></div>`;
}
function multiView() {
  return `<div class="card tablewrap"><table><thead><tr><th>Week</th><th>Planned km</th><th>Recorded km</th><th>Planned quality</th><th>Recorded quality</th><th>Notes</th></tr></thead><tbody>${Array.from(
    { length: 4 },
    (_, i) => {
      let w = add(week, i * 7),
        l = sessionsWeek(w),
        p = stats(l, "plan"),
        a = stats(l, "recorded");
      return `<tr><td><button class="linkbtn" data-goto="${w}">${rangeLabel(w)}</button></td><td>${nfmt(p.km)}</td><td>${nfmt(a.km)}</td><td>${p.covered ? nfmt(p.quality) : "—"}</td><td>${a.covered ? nfmt(a.quality) : "—"}</td><td>${esc(state.notes[w] || "")}</td></tr>`;
    },
  ).join("")}</tbody></table></div>`;
}
function field(label, key, v = "", type = "text", extra = "") {
  return `<div class="field"><label for="f_${key}">${label}</label><input id="f_${key}" name="${key}" type="${type}" value="${esc(v ?? "")}" ${type === "number" ? 'min="0" step="any"' : ""} ${extra}></div>`;
}
function select(label, key, v, opts) {
  return `<div class="field"><label for="f_${key}">${label}</label><select name="${key}" id="f_${key}">${opts
    .map((x) => {
      let [a, b] = Array.isArray(x) ? x : [x, x];
      return `<option value="${esc(a)}" ${a === v ? "selected" : ""}>${esc(b)}</option>`;
    })
    .join("")}</select></div>`;
}
function textarea(label, key, v) {
  return `<div class="field span2"><label for="f_${key}">${label}</label><textarea name="${key}" id="f_${key}">${esc(v || "")}</textarea></div>`;
}
function openModal(html) {
  document.getElementById("dialog").innerHTML = html;
  document.getElementById("modal").classList.add("open");
  document
    .querySelector("#dialog [data-close]")
    ?.addEventListener("click", closeModal);
  setTimeout(
    () =>
      document
        .querySelector("#dialog input:not([type=hidden]),#dialog select")
        ?.focus(),
    20,
  );
}
function closeModal(force) {
  if (
    force !== true &&
    modalDraft &&
    !confirm("Discard the changes in this form?")
  )
    return;
  modalDraft = false;
  document.getElementById("modal").classList.remove("open");
  document.getElementById("dialog").innerHTML = "";
}
function modalHead(s, desc = "") {
  return `<div class="top" style="margin-bottom:14px"><div><h2>${s}</h2><p class="sub">${desc}</p></div><button data-close aria-label="Close">✕</button></div>`;
}
function templateData(t) {
  let p = paceSec(t.paceKey ? state.settings[t.paceKey] : t.pace),
    rp = paceSec(t.recPace),
    work =
      t.unit === "min" ? t.reps * t.len : p ? (t.reps * t.len * p) / 60 : 0,
    rec = (Math.max(0, t.reps - 1) * t.recovery) / 60,
    total = work + rec + t.wu + t.cd,
    km = p ? (work * 60) / p : 0;
  km += rp ? ((rec + t.wu + t.cd) * 60) / rp : 0;
  return {
    name: t.name + (p ? " @ " + paceFmt(p) + "/km" : ""),
    kind: t.kind,
    km: t.kind === "Gym" ? null : round(km, 2),
    minutes: round(total),
    sub: t.kind === "Sub-T" ? round(work) : null,
    fast: t.kind === "Fast intervals" ? round(work) : null,
    steady: t.kind === "Steady" ? round(work) : null,
    race: t.kind === "Race" ? round(work) : null,
    pace: t.kind === "Gym" ? null : p,
    template: t.id,
    reps: t.reps,
    len: t.len,
    unit: t.unit,
    recovery: t.recovery,
    wu: t.wu,
    cd: t.cd,
    notes: "",
  };
}
function sessionModal(id, d, tab) {
  let s = state.sessions.find((x) => x.id === id) || {
      id: uid(),
      date: d || week,
      plan: null,
      actual: null,
      legacy: null,
    },
    existing = state.sessions.some((x) => x.id === s.id);
  tab =
    tab ||
    (s.plan ? "plan" : s.actual ? "actual" : s.legacy ? "legacy" : "plan");
  let current = s[tab] ||
    (tab === "actual" ? s.plan || s.legacy : null) || {
      kind: "Easy",
      name: "",
      notes: "",
    };
  let tabs = ["plan", "actual", ...(s.legacy ? ["legacy"] : [])];
  openModal(
    modalHead(
      existing ? "Edit session" : "New session",
      fmt(s.date, { weekday: "long", day: "numeric", month: "long" }),
    ) +
      `<div class="tabs">${tabs.map((t) => `<button data-stab="${t}" class="${t === tab ? "active" : ""}">${t === "plan" ? "Plan" : t === "actual" ? "Completed" : "Imported record"}</button>`).join("")}</div>
${tab === "legacy" ? '<div class="notice">Original spreadsheet record, not confirmed as completed. Use the Completed tab to log actual results.</div>' : tab === "actual" && !s.actual ? '<div class="notice">Prefilled from available plan/history. Check and confirm the actual results before saving.</div>' : ""}
<form id="sf"><div class="formgrid">${field("Date", "date", s.date, "date", tab === "actual" && s.plan ? "required readonly" : "required")}${select("Workout type", "kind", current.kind, types)}${select("Template (optional)", "template", current.template || "", [["", "Custom / none"], ...state.templates.map((t) => [t.id, t.name])])}${field("Workout description", "name", current.name, "text", "required")}${field("Distance (km)", "km", current.km, "number")}${field("Total duration (min)", "minutes", current.minutes, "number")}${field("Sub-T work (min)", "sub", current.sub, "number")}${field("Faster work (min)", "fast", current.fast, "number")}${field("Race effort (min)", "race", current.race, "number")}${field("Steady work (min)", "steady", current.steady, "number")}${field("Unclassified legacy quality (min)", "legacyQ", current.legacyQ, "number")}${field("Average work pace (min:sec/km)", "pace", valid(current.pace) ? paceFmt(current.pace) : "", "text", 'placeholder="4:00"')}${field("Average run HR (bpm)", "hr", current.hr, "number")}${field("Average interval HR (bpm)", "repHR", current.repHR, "number")}${field("RPE (1–10)", "rpe", current.rpe, "number", 'max="10"')}${field("Elevation gain (m)", "elevation", current.elevation, "number")}${field("Repetitions", "reps", current.reps, "number")}${field("Recovery between reps (sec)", "recovery", current.recovery, "number")}${textarea("Notes", "notes", current.notes)}</div><div class="modal-actions"><div class="inline">${existing ? '<button type="button" class="danger" id="deleteS">Delete session</button>' : ""}${existing && s[tab] ? '<button type="button" id="clearS">Clear this record</button>' : ""}</div><button class="primary" type="submit">${tab === "actual" ? "Save completed session" : "Save session"}</button></div></form>`,
  );
  document.querySelectorAll("[data-stab]").forEach(
    (x) =>
      (x.onclick = () => {
        if (modalDraft && !confirm("Discard the changes in this form?")) return;
        modalDraft = false;
        sessionModal(id || s.id, s.date, x.dataset.stab);
      }),
  );
  document.getElementById("f_template").onchange = (e) => {
    let t = state.templates.find((t) => t.id === e.target.value);
    if (!t) return;
    let r = templateData(t);
    for (let [k, v] of Object.entries(r)) {
      let f = document.getElementById("f_" + k);
      if (f) f.value = k === "pace" ? paceFmt(v) : (v ?? "");
    }
  };
  document.getElementById("sf").onsubmit = (e) => {
    e.preventDefault();
    let f = Object.fromEntries(new FormData(e.target)),
      o = { ...current };
    for (let k of ["kind", "name", "notes", "template"]) o[k] = f[k];
    for (let k of [
      "km",
      "minutes",
      "sub",
      "fast",
      "race",
      "steady",
      "legacyQ",
      "hr",
      "repHR",
      "rpe",
      "elevation",
      "reps",
      "recovery",
    ])
      o[k] = num(f[k]);
    o.pace = paceSec(f.pace);
    if (f.pace && !valid(o.pace)) {
      toast("Enter pace as min:sec, e.g. 4:05.");
      return;
    }
    if (valid(o.minutes) && quality(o) + val(o.steady) > o.minutes + 0.05) {
      toast("Work minutes cannot exceed total duration.");
      return;
    }
    if (["Gym", "Rest"].includes(o.kind)) {
      for (let k of [
        "km",
        "sub",
        "fast",
        "race",
        "steady",
        "legacyQ",
        "pace",
        "repHR",
      ])
        o[k] = null;
    }
    if (o.kind === "Rest") o.minutes = null;
    if (!(tab === "actual" && s.plan)) s.date = f.date;
    s[tab] = o;
    if (!existing) state.sessions.push(s);
    save();
    closeModal();
    render();
    toast("Session updated");
  };
  document.getElementById("deleteS")?.addEventListener("click", () => {
    if (confirm("Delete this session, including all records?")) {
      state.sessions = state.sessions.filter((x) => x.id !== s.id);
      save();
      closeModal();
      render();
      toast("Session deleted");
    }
  });
  document.getElementById("clearS")?.addEventListener("click", () => {
    if (confirm("Clear only this record?")) {
      s[tab] = null;
      if (!s.plan && !s.actual && !s.legacy)
        state.sessions = state.sessions.filter((x) => x.id !== s.id);
      save();
      closeModal();
      render();
    }
  });
}
function workouts() {
  let ts = state.templates.filter(
    (t) =>
      (filterType === "all" || t.kind === filterType) &&
      t.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    pageHeader(
      "Workout library",
      "Reusable sessions with adjustable paces and recovery.",
      btn("New template", "newTemplate", "primary"),
    ) +
    `<div class="inline" style="margin-bottom:16px"><input class="search" id="searchTemplate" placeholder="Search workouts" value="${esc(query)}" style="padding:8px;border:1px solid var(--line);border-radius:8px"><select id="typeFilter" style="padding:8px;border:1px solid var(--line);border-radius:8px">${[["all", "All types"], ...types.map((t) => [t, t])].map(([k, v]) => `<option value="${k}" ${filterType === k ? "selected" : ""}>${v}</option>`).join("")}</select></div><div class="grid cardgrid">${
      ts
        .map((t) => {
          let d = templateData(t);
          return `<article class="card template"><span class="chip"><i class="dot" style="background:${colors[t.kind]}"></i>${t.kind}</span><h3 style="margin-top:9px">${esc(t.name)}</h3><div class="sub">${valid(d.pace) ? paceFmt(d.pace) + "/km · " : ""}${dur(d.minutes)} · ${valid(d.km) ? nfmt(d.km) + " km" : ""}</div><div class="profile"><span style="flex:${Math.max(0.1, t.wu)};height:11px;background:#a0c4aa"></span>${Array.from({ length: Math.min(40, t.reps) }, (_, i) => `<span style="flex:${Math.max(1, t.len)};height:30px;background:${colors[t.kind]}"></span>${i < t.reps - 1 && t.recovery ? '<span style="flex:1;height:9px;background:#b9cbbd"></span>' : ""}`).join("")}<span style="flex:${Math.max(0.1, t.cd)};height:11px;background:#a0c4aa"></span></div><div class="tiny">${quality(d) > 0 ? nfmt(quality(d)) + " min quality · " : ""}${t.recovery ? t.recovery + " sec recovery" : ""}</div><div class="actions" style="margin-top:13px"><button class="primary" data-use="${esc(t.id)}">Schedule</button><button data-template="${esc(t.id)}">Edit</button></div></article>`;
        })
        .join("") || '<div class="empty">No matching templates</div>'
    }</div>`
  );
}
function templateModal(id) {
  let t = state.templates.find((x) => x.id === id) || {
      id: uid(),
      name: "",
      kind: "Sub-T",
      reps: 3,
      len: 5,
      unit: "min",
      pace: "",
      recovery: 60,
      wu: 10,
      cd: 10,
      recPace: state.settings.easy,
      paceKey: "medium",
    },
    existing = state.templates.some((x) => x.id === t.id);
  openModal(
    modalHead(existing ? "Edit workout template" : "New workout template") +
      `<form id="tf"><div class="formgrid">${field("Name", "name", t.name, "text", "required")}${select(
        "Type",
        "kind",
        t.kind,
        types.filter((x) => x !== "Rest"),
      )}${field("Repetitions", "reps", t.reps, "number", 'required max="100"')}${field("Length per repetition", "len", t.len, "number", "required")}${select(
        "Length unit",
        "unit",
        t.unit,
        [
          ["min", "Minutes"],
          ["km", "Kilometres"],
        ],
      )}${select("Use reference pace", "paceKey", t.paceKey || "", [
        ["", "Custom"],
        ["short", "Short sub-T"],
        ["medium", "Medium sub-T"],
        ["long", "Long sub-T"],
        ["easy", "Easy"],
      ])}${field("Custom work pace (min:sec)", "pace", t.pace)}${field("Recovery (seconds)", "recovery", t.recovery, "number", "required")}${field("Warm-up (min)", "wu", t.wu, "number", "required")}${field("Cool-down (min)", "cd", t.cd, "number", "required")}${field("Easy/recovery pace (min:sec)", "recPace", t.recPace)}</div><div class="modal-actions">${existing ? '<button type="button" class="danger" id="delT">Delete</button>' : "<span></span>"}<button type="submit" class="primary">Save template</button></div></form>`,
  );
  document.getElementById("tf").onsubmit = (e) => {
    e.preventDefault();
    let f = Object.fromEntries(new FormData(e.target));
    for (let k of ["reps", "len", "recovery", "wu", "cd"]) f[k] = Number(f[k]);
    if (f.reps < 1 || f.reps % 1 || f.len <= 0) {
      toast("Repetitions must be a positive integer and length positive.");
      return;
    }
    if (
      f.kind !== "Gym" &&
      (!paceSec(f.paceKey ? state.settings[f.paceKey] : f.pace) ||
        !paceSec(f.recPace))
    ) {
      toast("Enter valid pace values (min:sec).");
      return;
    }
    Object.assign(t, f);
    if (!existing) state.templates.push(t);
    save();
    closeModal();
    render();
  };
  document.getElementById("delT")?.addEventListener("click", () => {
    if (
      confirm("Delete this template? Historical workouts remain unchanged.")
    ) {
      state.templates = state.templates.filter((x) => x.id !== t.id);
      save();
      closeModal();
      render();
    }
  });
}
function scheduleTemplate(id) {
  let t = state.templates.find((x) => x.id === id);
  if (!t) return;
  let dd = templateData(t);
  openModal(
    modalHead(
      "Schedule " + esc(t.name),
      nfmt(dd.km) + " km · " + dur(dd.minutes),
    ) +
      `<form id="sched">${field("Date", "date", week, "date", "required")}<div class="modal-actions"><span></span><button class="primary" type="submit">Add to plan</button></div></form>`,
  );
  document.getElementById("sched").onsubmit = (e) => {
    e.preventDefault();
    let d = new FormData(e.target).get("date");
    state.sessions.push({
      id: uid(),
      date: d,
      plan: dd,
      actual: null,
      legacy: null,
    });
    save();
    closeModal();
    week = monday(d);
    page = "Planner";
    view = "week";
    render();
    toast("Added to plan");
  };
}
function blocks() {
  return (
    pageHeader(
      "Training blocks",
      "Set objectives for selected periods without changing historical sessions.",
      btn("New block", "newBlock", "primary"),
    ) +
    `<div class="grid cardgrid">${
      state.blocks
        .slice()
        .sort((a, b) => a.start.localeCompare(b.start))
        .map(
          (b) =>
            `<article class="card"><span class="chip">${b.start <= TODAY() && b.end >= TODAY() ? "Current" : b.end < TODAY() ? "Past" : "Upcoming"}</span><h3 style="margin:9px 0 2px">${esc(b.name)}</h3><div class="sub">${fmt(b.start)} – ${fmt(b.end, { day: "numeric", month: "short", year: "numeric" })}</div><div class="blockline"></div><div class="listrow"><span>Mileage</span><strong>${b.low}–${b.high} km</strong></div><div class="listrow"><span>Quality</span><strong>${b.qualityLow}–${b.qualityHigh} min</strong></div><div class="listrow"><span>Quality / gym</span><strong>${b.qualitySessions} / ${b.gym}</strong></div><p class="sub">${esc(b.notes || "")}</p><button data-block="${esc(b.id)}" style="margin-top:12px">Edit block</button></article>`,
        )
        .join("") ||
      '<div class="card empty">No blocks yet. Create one to set a distinct training target range.</div>'
    }</div><div class="card" style="margin-top:16px"><h3 class="section-title">Training interruptions and notes</h3>${
      Object.entries(state.notes)
        .sort()
        .map(
          ([w, n]) =>
            `<div class="listrow"><button class="linkbtn" data-goto="${w}">${fmt(w)}</button><div style="flex:1">${esc(n)}</div></div>`,
        )
        .join("") ||
      '<p class="muted">No interruptions or week notes recorded.</p>'
    }</div>`
  );
}
function blockModal(id) {
  let b = state.blocks.find((x) => x.id === id) || {
      id: uid(),
      name: "",
      start: week,
      end: add(week, 27),
      ...state.settings,
      notes: "",
    },
    exists = state.blocks.some((x) => x.id === b.id);
  openModal(
    modalHead(exists ? "Edit training block" : "New training block") +
      `<form id="bf"><div class="formgrid">${field("Block name", "name", b.name, "text", "required")}${field("Start", "start", b.start, "date", "required")}${field("End", "end", b.end, "date", "required")}${field("Mileage minimum (km)", "low", b.low, "number", "required")}${field("Mileage maximum (km)", "high", b.high, "number", "required")}${field("Quality minimum (min)", "qualityLow", b.qualityLow, "number", "required")}${field("Quality maximum (min)", "qualityHigh", b.qualityHigh, "number", "required")}${field("Quality sessions / week", "qualitySessions", b.qualitySessions, "number", "required")}${field("Gym sessions / week", "gym", b.gym, "number", "required")}${textarea("Objective / notes", "notes", b.notes)}</div><div class="modal-actions">${exists ? '<button type="button" class="danger" id="delB">Delete</button>' : "<span></span>"}<button class="primary" type="submit">Save block</button></div></form>`,
  );
  document.getElementById("bf").onsubmit = (e) => {
    e.preventDefault();
    let f = Object.fromEntries(new FormData(e.target));
    for (let k of [
      "low",
      "high",
      "qualityLow",
      "qualityHigh",
      "qualitySessions",
      "gym",
    ])
      f[k] = Number(f[k]);
    if (f.start > f.end || f.low > f.high || f.qualityLow > f.qualityHigh) {
      toast("Check dates and target ranges.");
      return;
    }
    if (
      state.blocks.some(
        (x) => x.id !== b.id && x.start <= f.end && x.end >= f.start,
      )
    ) {
      toast("Training blocks cannot overlap.");
      return;
    }
    Object.assign(b, f);
    if (!exists) state.blocks.push(b);
    save();
    closeModal();
    render();
  };
  document.getElementById("delB")?.addEventListener("click", () => {
    if (confirm("Delete this training block?")) {
      state.blocks = state.blocks.filter((x) => x.id !== b.id);
      save();
      closeModal();
      render();
    }
  });
}
const palette = [
  "#3c8059",
  "#d5a053",
  "#bb6558",
  "#7194b7",
  "#9e8ba8",
  "#a7b3a5",
];
function chart(rows, series, opts = {}) {
  if (!rows.length || !rows.some((r) => series.some((s) => valid(r[s.key]))))
    return '<div class="empty">No data available for this view.</div>';
  let W = 620,
    H = 238,
    L = 44,
    R = 14,
    T = 16,
    B = 36,
    plotW = W - L - R,
    plotH = H - T - B;
  let values = rows.flatMap((r) => series.map((s) => r[s.key]).filter(valid));
  let max = Math.max(
    1,
    ...values,
    ...(opts.stack
      ? rows.map((r) =>
          series
            .filter((s) => s.type !== "line")
            .reduce((n, s) => n + val(r[s.key]), 0),
        )
      : []),
    ...(opts.band ? [opts.band[1]] : []),
  );
  let lo = opts.min ?? 0,
    hi =
      opts.max ??
      Math.ceil(max / (Math.pow(10, Math.floor(Math.log10(max))) / 2)) *
        (Math.pow(10, Math.floor(Math.log10(max))) / 2);
  if (hi <= lo) hi = lo + 1;
  let y = (v) => T + plotH * (1 - (v - lo) / (hi - lo)),
    dx = plotW / rows.length,
    x = (i) => L + dx * (i + 0.5);
  let ss =
    '<svg class="chart" viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="' +
    esc(opts.label || "Training chart") +
    '">';
  if (opts.band)
    ss += `<rect x="${L}" y="${y(opts.band[1])}" width="${plotW}" height="${y(opts.band[0]) - y(opts.band[1])}" fill="#e1efdf"/>`;
  for (let i = 0; i <= 4; i++) {
    let v = lo + ((hi - lo) * i) / 4,
      yy = y(v);
    ss += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#e4e9e2"/><text x="${L - 6}" y="${yy + 3}" text-anchor="end">${opts.format ? opts.format(v) : nfmt(v)}</text>`;
  }
  let bars = series.filter((s) => s.type !== "line"),
    bw = Math.min(
      32,
      (dx * 0.76) / (opts.stack ? 1 : Math.max(1, bars.length)),
    );
  for (let i = 0; i < rows.length; i++) {
    let r = rows[i],
      base = 0;
    bars.forEach((s, j) => {
      if (!valid(r[s.key])) return;
      let v = r[s.key],
        bottom = opts.stack ? base : 0,
        top = bottom + v,
        xx = opts.stack
          ? x(i) - bw / 2
          : x(i) + (j - (bars.length - 1) / 2) * bw - bw / 2;
      ss += `<rect x="${xx}" y="${y(top)}" width="${Math.max(1, bw - 1)}" height="${Math.max(0, y(bottom) - y(top))}" rx="2" fill="${s.color || palette[series.indexOf(s)]}"><title>${esc(r.label)} · ${esc(s.label)}: ${nfmt(v)}</title></rect>`;
      base = top;
    });
    if (r.note)
      ss += `<circle cx="${x(i)}" cy="${T + 3}" r="3" fill="#b8873d"><title>${esc(r.note)}</title></circle>`;
    if (
      i % Math.max(1, Math.ceil(rows.length / 9)) === 0 ||
      i === rows.length - 1
    )
      ss += `<text x="${x(i)}" y="${H - B + 15}" text-anchor="middle">${esc(r.label)}</text>`;
  }
  series
    .filter((s) => s.type === "line")
    .forEach((s) => {
      let paths = [],
        seg = [];
      rows.forEach((r, i) => {
        if (valid(r[s.key])) seg.push([x(i), y(r[s.key])]);
        else if (seg.length) {
          paths.push(seg);
          seg = [];
        }
      });
      if (seg.length) paths.push(seg);
      let c = s.color || palette[series.indexOf(s)];
      paths.forEach((p) => {
        ss += `<polyline points="${p.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${c}" stroke-width="2.5" ${s.dashed ? 'stroke-dasharray="5 4"' : ""}/>`;
      });
      rows.forEach((r, i) => {
        if (valid(r[s.key]))
          ss += `<circle cx="${x(i)}" cy="${y(r[s.key])}" r="3" fill="${c}"><title>${esc(r.label)} · ${esc(s.label)}: ${opts.format ? opts.format(r[s.key]) : nfmt(r[s.key])}</title></circle>`;
      });
    });
  ss +=
    '</svg><div class="legend">' +
    series
      .map(
        (s, i) =>
          `<span><i class="dot" style="background:${s.color || palette[i]}"></i>${esc(s.label)}</span>`,
      )
      .join("") +
    (opts.band ? "<span>▧ Target range</span>" : "") +
    (rows.some((r) => r.note) ? "<span>● Week note (hover)</span>" : "") +
    "</div>";
  return ss;
}
function chartCard(title, sub, rows, series, opts = {}) {
  return `<section class="card"><h3 class="section-title" style="margin-bottom:3px">${title}</h3><div class="sub" style="margin-bottom:10px">${sub}</div>${chart(rows, series, opts)}</section>`;
}
function weeklyRows() {
  let all = state.sessions.map((s) => s.date).concat(Object.keys(state.notes));
  let latest = monday([TODAY(), ...all].sort().at(-1)),
    earliest = monday([TODAY(), ...all].sort()[0]);
  let n = Math.round((date(latest) - date(earliest)) / 604800000) + 1;
  n = Math.min(520, n);
  let base = add(latest, -7 * (n - 1));
  return Array.from({ length: n }, (_, i) => {
    let w = add(base, 7 * i),
      list = sessionsWeek(w),
      p = stats(list, "plan"),
      a = stats(list, mode),
      known = a.covered > 0;
    return {
      w,
      label: fmt(w),
      note: state.notes[w] || "",
      planned: p.km,
      km: a.km,
      minutes: a.completeTime ? a.minutes : null,
      sub: known ? a.sub : null,
      fast: known ? a.fast : null,
      race: known ? a.race : null,
      legacyQ: known ? a.legacyQ : null,
      steady: known ? a.steady : null,
      easy: a.completeTime
        ? Math.max(0, a.minutes - a.quality - a.steady)
        : null,
      quality: known ? a.quality : null,
      qcount: known ? a.qcount : null,
      gym: list.some((s) => rec(s, mode)) ? a.gym : null,
      long: a.long,
      days: known ? a.days : null,
      completeKm: a.completeKm,
    };
  });
}
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function roll(rows, i, n) {
  let r = rows.slice(i - n + 1, i + 1);
  return r.length === n && r.every((x) => valid(x.km) && x.completeKm)
    ? mean(r.map((x) => x.km))
    : null;
}
function rollingDaily() {
  let end = TODAY(),
    start = add(end, -Math.min(period * 7, 180) + 1),
    lookup = new Map();
  for (let s of state.sessions) {
    let d = rec(s, mode);
    if (!d) continue;
    let a = lookup.get(s.date) || { km: 0, known: false, bad: false };
    if (run(d)) {
      if (valid(d.km)) {
        a.km += d.km;
        a.known = true;
      } else a.bad = true;
    } else if (d.kind === "Rest") a.known = true;
    lookup.set(s.date, a);
  }
  let n = Math.round((date(end) - date(start)) / 86400000) + 1;
  return Array.from({ length: n }, (_, i) => {
    let day = add(start, i),
      days = Array.from({ length: 7 }, (_, j) => lookup.get(add(day, -j)));
    return {
      label: fmt(day),
      rolling: days.every((d) => d?.known && !d.bad)
        ? days.reduce((a, d) => a + d.km, 0)
        : null,
    };
  });
}
function analysis() {
  let all = weeklyRows(),
    rows = all
      .map((r, i) => ({ ...r, avg4: roll(all, i, 4), avg12: roll(all, i, 12) }))
      .slice(-period),
    t = targets(),
    completed = all.filter((r) => valid(r.km) && r.w <= monday(TODAY())),
    last = all.findIndex((r) => r.w === add(monday(TODAY()), -7)),
    rr = (n) => (last >= 0 ? roll(all, last, n) : null),
    peak = (n) => {
      let x = all
        .map((r, i) =>
          r.w <= add(monday(TODAY()), -7) ? roll(all, i, n) : null,
        )
        .filter(valid);
      return x.length ? Math.max(...x) : null;
    },
    streak = 0;
  for (
    let i = last;
    i >= 0 &&
    valid(all[i].km) &&
    all[i].completeKm &&
    all[i].km >= targets(all[i].w).low &&
    all[i].km <= targets(all[i].w).high;
    i--
  )
    streak++;
  let weeksIn = completed.filter(
      (w) => w.w <= add(monday(TODAY()), -7) && w.completeKm,
    ),
    pct = weeksIn.length
      ? Math.round(
          (100 *
            weeksIn.filter(
              (w) => w.km >= targets(w.w).low && w.km <= targets(w.w).high,
            ).length) /
            weeksIn.length,
        )
      : null;
  return (
    pageHeader(
      "Training analysis",
      "Volume, intensity and consistency across weeks.",
      `<select id="analysisMode" style="padding:8px;border:1px solid var(--line);border-radius:8px"><option value="recorded" ${mode === "recorded" ? "selected" : ""}>Recorded + legacy</option><option value="actual" ${mode === "actual" ? "selected" : ""}>Confirmed only</option></select><select id="analysisPeriod" style="padding:8px;border:1px solid var(--line);border-radius:8px">${[8, 16, 26, 52, 520].map((n) => `<option value="${n}" ${period === n ? "selected" : ""}>${n === 520 ? "All history" : n + " weeks"}</option>`).join("")}</select>`,
    ) +
    `<div class="grid kpis">${metric("4-week average", valid(rr(4)) ? nfmt(rr(4)) + " km" : "—", "Last 4 completed calendar weeks")}${metric("12-week average", valid(rr(12)) ? nfmt(rr(12)) + " km" : "—", "Requires 12 weeks of mileage records")}${metric("Weeks in target", valid(pct) ? pct + "%" : "—", weeksIn.length + " past weeks with mileage entries")}${metric("Current target streak", streak + " weeks", "Through last completed week")}</div>` +
    `<div class="grid chartgrid">${chartCard(
      "Weekly distance",
      "km · planned, recorded and rolling averages",
      rows,
      [
        { key: "km", label: "Recorded", color: "#3c8059" },
        { key: "planned", label: "Planned", color: "#b8cdbb" },
        { key: "avg4", label: "4-week avg", type: "line", color: "#d08c35" },
        {
          key: "avg12",
          label: "12-week avg",
          type: "line",
          color: "#7394b8",
          dashed: true,
        },
      ],
      { band: [t.low, t.high] },
    )}
${chartCard(
  "Quality work",
  "Minutes by category · legacy remains unclassified",
  rows,
  [
    { key: "sub", label: "Sub-T", color: "#d5a053" },
    { key: "fast", label: "Fast", color: "#bb6558" },
    { key: "race", label: "Race", color: "#925750" },
    { key: "legacyQ", label: "Unclassified", color: "#a9a28f" },
  ],
  { stack: true },
)}
${chartCard("Running time", "Minutes · gaps where any running duration is missing", rows, [{ key: "minutes", label: "Total", color: "#6295a0" }])}
${chartCard(
  "Intensity distribution",
  "Minutes · only weeks with complete duration entries",
  rows.map((r) => ({
    ...r,
    sub: r.minutes === null ? null : r.sub,
    fast: r.minutes === null ? null : r.fast,
    race: r.minutes === null ? null : r.race,
    legacyQ: r.minutes === null ? null : r.legacyQ,
    steady: r.minutes === null ? null : r.steady,
  })),
  [
    { key: "easy", label: "Other / easy", color: "#69a985" },
    { key: "steady", label: "Steady", color: "#9893ba" },
    { key: "sub", label: "Sub-T", color: "#d5a053" },
    { key: "fast", label: "Fast", color: "#bb6558" },
    { key: "race", label: "Race", color: "#925750" },
    { key: "legacyQ", label: "Unclassified", color: "#a9a28f" },
  ],
  { stack: true },
)}
${chartCard("Rolling 7-day distance", "km · gaps if any day is unrecorded", rollingDaily(), [{ key: "rolling", label: "7-day mileage", type: "line", color: "#3c8059" }])}${chartCard("Longest run", "Distance (km)", rows, [{ key: "long", label: "Longest", color: "#7194b7" }])}${chartCard(
      "Session frequency",
      "Quality and gym sessions",
      rows,
      [
        { key: "qcount", label: "Quality", color: "#d5a053" },
        { key: "gym", label: "Gym", color: "#9e8ba8" },
      ],
    )}
${chartCard("Running days", "Days per calendar week", rows, [{ key: "days", label: "Days", color: "#69a985" }], { max: 7 })}
<section class="card"><h3 class="section-title">Highest sustained mileage</h3>${[4, 8, 12, 26].map((n) => `<div class="listrow"><span>${n}-week average</span><strong>${valid(peak(n)) ? nfmt(peak(n)) + " km/week" : "—"}</strong></div>`).join("")}<p class="tiny">All weeks must have complete distance entries for recorded runs; unrecorded sessions cannot be inferred. Legacy entries are not confirmed actuals.</p></section></div>
<section class="card" style="margin-top:16px"><h3 class="section-title">Weekly history</h3><div class="tablewrap"><table><thead><tr><th>Week</th><th>Plan km</th><th>Recorded km</th><th>Quality min</th><th>Time min</th><th>Notes</th></tr></thead><tbody>${rows
      .slice()
      .reverse()
      .map(
        (r) =>
          `<tr><td><button class="linkbtn" data-goto="${r.w}">${fmt(r.w)}</button></td><td>${nfmt(r.planned)}</td><td>${nfmt(r.km)}</td><td>${nfmt(r.quality)}</td><td>${nfmt(r.minutes)}</td><td>${esc(r.note)}</td></tr>`,
      )
      .join("")}</tbody></table></div></section>`
  );
}
function scatter(points) {
  if (!points.length)
    return '<div class="empty">Add heart rate and duration/distance or pace to completed easy runs.</div>';
  let W = 620,
    H = 250,
    L = 48,
    R = 14,
    T = 14,
    B = 35,
    xlo = Math.floor((Math.min(...points.map((p) => p.hr)) - 3) / 5) * 5,
    xhi = Math.ceil((Math.max(...points.map((p) => p.hr)) + 3) / 5) * 5,
    ylo = Math.floor(Math.min(...points.map((p) => p.speed)) - 0.3),
    yhi = Math.ceil(Math.max(...points.map((p) => p.speed)) + 0.3);
  let x = (v) => L + ((v - xlo) / (xhi - xlo)) * (W - L - R),
    y = (v) => T + ((yhi - v) / (yhi - ylo)) * (H - T - B);
  let out = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Easy run speed by heart rate">`;
  for (let i = 0; i <= 4; i++) {
    let v = ylo + (i * (yhi - ylo)) / 4,
      yy = y(v);
    out += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#e4e9e2"/><text x="${L - 6}" y="${yy + 3}" text-anchor="end">${nfmt(v)}</text>`;
    let hr = xlo + (i * (xhi - xlo)) / 4;
    out += `<text x="${x(hr)}" y="${H - B + 16}" text-anchor="middle">${nfmt(hr)}</text>`;
  }
  points.forEach(
    (p) =>
      (out += `<circle cx="${x(p.hr)}" cy="${y(p.speed)}" r="5" fill="${p.recent ? "#c98e3b" : "#4c9366"}" opacity=".8"><title>${p.date} · ${p.hr} bpm · ${nfmt(p.speed, 2)} km/h</title></circle>`),
  );
  return (
    out +
    '<text x="310" y="249" text-anchor="middle">Average HR (bpm)</text></svg><div class="legend"><span>● Earlier</span><span style="color:#c98e3b">● Most recent half</span></div>'
  );
}
function fitness() {
  let all = state.sessions
    .filter((s) => s.actual)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (fitRange !== "all")
    all = all.filter((s) => s.date >= add(TODAY(), -Number(fitRange)));
  let qual = all.filter((s) =>
    ["Sub-T", "Fast intervals", "Mixed quality", "Steady"].includes(
      s.actual.kind,
    ),
  );
  let filtered = qual.filter(
    (s) => fitTemplate === "all" || s.actual.template === fitTemplate,
  );
  let paceRows = filtered
      .filter((s) => valid(s.actual.pace))
      .map((s) => ({
        label: fmt(s.date),
        pace: s.actual.pace,
        hr: s.actual.repHR,
      })),
    es = all.filter(
      (s) =>
        s.actual.kind === "Easy" &&
        valid(s.actual.hr) &&
        valid(s.actual.km) &&
        val(s.actual.minutes) > 0,
    ),
    points = es.map((s, i) => ({
      date: s.date,
      hr: s.actual.hr,
      speed: (s.actual.km * 60) / s.actual.minutes,
      recent: i >= es.length / 2,
    }));
  let paces = paceRows.map((r) => r.pace);
  let pmin = paces.length ? Math.floor(Math.min(...paces) / 5) * 5 - 5 : 0,
    pmax = paces.length ? Math.ceil(Math.max(...paces) / 5) * 5 + 5 : 300;
  let done = state.races.filter((r) => valid(r.seconds) && r.seconds > 0),
    pb = raceCategories.slice(1, -1).map(([category, label]) => {
      let r = done
        .filter((r) => r.category === category)
        .sort((a, b) => a.seconds - b.seconds)[0];
      return metric(
        label,
        r ? timeFmt(r.seconds) : "—",
        r
          ? fmt(r.date, { day: "numeric", month: "short", year: "numeric" })
          : "No result recorded",
      );
    });
  return (
    pageHeader(
      "Fitness & races",
      "Compare repeated workouts and record race performances.",
      btn("Add race", "newRace", "primary") +
        `<select id="fitRange" style="padding:8px;border:1px solid var(--line);border-radius:8px">${[
          ["all", "All confirmed data"],
          ["90", "Last 90 days"],
          ["180", "Last 180 days"],
          ["365", "Last year"],
        ]
          .map(
            ([v, n]) =>
              `<option value="${v}" ${fitRange === v ? "selected" : ""}>${n}</option>`,
          )
          .join("")}</select>`,
    ) +
    `<div class="grid kpis">${pb.join("")}</div>
<div class="grid chartgrid">${chartCard("Quality work pace", "Confirmed sessions only · min:sec/km", paceRows, [{ key: "pace", label: "Interval pace", type: "line", color: "#d5a053" }], { min: pmin, max: pmax, format: paceFmt })}<section class="card"><h3 class="section-title">Easy-run efficiency</h3><p class="sub">Speed (km/h) vs average heart rate. Compare similar routes and conditions.</p>${scatter(points)}</section></div>
<div class="card" style="margin-top:16px"><div class="chart-title"><h3 class="section-title">Repeated workouts</h3><select id="fitTemplate" style="max-width:180px;padding:7px;border:1px solid var(--line);border-radius:8px"><option value="all">All quality sessions</option>${state.templates.map((t) => `<option value="${esc(t.id)}" ${fitTemplate === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select></div>${
      filtered.length
        ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Workout</th><th>Work pace</th><th>Work HR</th><th>RPE</th><th>Quality min</th></tr></thead><tbody>${filtered
            .slice()
            .reverse()
            .map(
              (s) =>
                `<tr><td><button class="linkbtn" data-session="${esc(s.id)}">${fmt(s.date)}</button></td><td>${esc(s.actual.name)}</td><td>${paceFmt(s.actual.pace)}</td><td>${nfmt(s.actual.repHR)}</td><td>${nfmt(s.actual.rpe)}</td><td>${nfmt(quality(s.actual))}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">No confirmed quality sessions for this selection. Open a workout and log its completed result.</div>'
    }</div>
<div class="card" style="margin-top:16px"><h3 class="section-title">Race calendar & results</h3>${
      state.races.length
        ? `<div class="tablewrap"><table><thead><tr><th>Date</th><th>Race</th><th>Category</th><th>Recorded distance</th><th>Target</th><th>Result</th><th></th></tr></thead><tbody>${state.races
            .slice()
            .sort((a, b) => a.date.localeCompare(b.date))
            .map(
              (r) =>
                `<tr><td>${fmt(r.date, { day: "numeric", month: "short", year: "numeric" })}</td><td>${esc(r.name)}</td><td>${raceCategories.find(([id]) => id === r.category)?.[1] || "Choose category"}</td><td>${valid(r.km) ? nfmt(r.km, 3) + " km" : "—"}</td><td>${timeFmt(r.target)}</td><td>${timeFmt(r.seconds)}</td><td><button data-race="${esc(r.id)}">Edit</button></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<div class="empty">Add historical results or an upcoming race. PBs are computed from entered results.</div>'
    }</div>`
  );
}
function timeFmt(s) {
  if (!valid(s)) return "—";
  s = Math.round(s);
  return (
    (s >= 3600 ? Math.floor(s / 3600) + ":" : "") +
    String(Math.floor((s % 3600) / 60)).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
}
function parseTime(s) {
  if (!s) return null;
  let p = s.trim().split(":");
  if (
    p.length < 2 ||
    p.length > 3 ||
    p.some((x) => !/^\d+$/.test(x)) ||
    p.slice(1).some((x) => Number(x) > 59)
  )
    return NaN;
  return p.reduce((n, x) => n * 60 + Number(x), 0);
}
function raceModal(id) {
  let r = state.races.find((x) => x.id === id) || {
      id: uid(),
      name: "",
      date: week,
      category: "",
      km: null,
      target: null,
      seconds: null,
      notes: "",
    },
    exists = state.races.some((x) => x.id === r.id);
  openModal(
    modalHead(exists ? "Edit race" : "New race") +
      `<form id="rf"><div class="formgrid">${field("Race name", "name", r.name, "text", "required")}${field("Date", "date", r.date, "date", "required")}${select("Race category", "category", r.category || "", raceCategories)}${field("Recorded distance (km, optional)", "km", r.km, "number")}${field("Target (mm:ss or hh:mm:ss)", "target", valid(r.target) ? timeFmt(r.target) : "")}${field("Result (mm:ss or hh:mm:ss)", "seconds", valid(r.seconds) ? timeFmt(r.seconds) : "")}${textarea("Notes", "notes", r.notes)}</div><div class="modal-actions">${exists ? '<button type="button" class="danger" id="delR">Delete</button>' : "<span></span>"}<button class="primary" type="submit">Save race</button></div></form>`,
  );
  document.getElementById("rf").onsubmit = (e) => {
    e.preventDefault();
    let f = Object.fromEntries(new FormData(e.target));
    f.km = num(f.km);
    f.target = parseTime(f.target);
    f.seconds = parseTime(f.seconds);
    if (!f.category) {
      toast("Choose a race category.");
      return;
    }
    if (
      (f.km !== null && (!valid(f.km) || f.km <= 0)) ||
      [f.target, f.seconds].some((x) => x !== null && (!valid(x) || x <= 0))
    ) {
      toast("Check race distance and times.");
      return;
    }
    Object.assign(r, f);
    if (!exists) state.races.push(r);
    save();
    closeModal();
    render();
  };
  document.getElementById("delR")?.addEventListener("click", () => {
    if (confirm("Delete this race?")) {
      state.races = state.races.filter((x) => x.id !== r.id);
      save();
      closeModal();
      render();
    }
  });
}
function settings() {
  let t = state.settings;
  return (
    pageHeader(
      "Settings & data",
      "Reference paces, weekly targets and backups.",
    ) +
    `<div class="grid twocol"><section class="card"><h3 class="section-title">Default weekly targets</h3><form id="settingsForm"><div class="formgrid">${field("Mileage minimum (km)", "low", t.low, "number", "required")}${field("Mileage maximum (km)", "high", t.high, "number", "required")}${field("Quality minimum (min)", "qualityLow", t.qualityLow, "number", "required")}${field("Quality maximum (min)", "qualityHigh", t.qualityHigh, "number", "required")}${field("Quality sessions", "qualitySessions", t.qualitySessions, "number", "required")}${field("Gym sessions", "gym", t.gym, "number", "required")}</div><div class="divider"></div><h3 class="section-title">Reference paces (min:sec/km)</h3><div class="formgrid">${field("Short sub-T", "short", t.short, "text", "required")}${field("Medium sub-T", "medium", t.medium, "text", "required")}${field("Long sub-T", "long", t.long, "text", "required")}${field("Easy / recovery", "easy", t.easy, "text", "required")}</div><p class="tiny">Changes apply to newly scheduled templates, not existing sessions.</p><button class="primary" type="submit">Save settings</button></form></section><section class="card"><h3 class="section-title">Data & backups</h3><p class="sub">Export a copy at any time while the ledger is open. Import restores a snapshot and replaces the current ledger after confirmation.</p><div class="actions" style="margin-top:13px">${btn("Export JSON backup", "exportJSON", "primary")}${btn("Import JSON backup", "importJSON")}${btn("Export CSV", "exportCSV")}</div><div class="divider"></div><h3 class="section-title">Training records</h3><div class="listrow"><span>Current sessions</span><strong>${state.sessions.length}</strong></div><div class="listrow"><span>Unconfirmed imported records</span><strong>${state.sessions.filter((s) => s.legacy && !s.actual).length}</strong></div><div class="listrow"><span>Confirmed records</span><strong>${state.sessions.filter((s) => s.actual).length}</strong></div></section></div>`
  );
}
function download(name, content, type) {
  let blob = new Blob([content], { type }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function safeCSV(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}
function exportCSV() {
  let fields = [
      "date",
      "status",
      "name",
      "kind",
      "km",
      "minutes",
      "sub",
      "fast",
      "race",
      "steady",
      "legacyQ",
      "pace",
      "hr",
      "repHR",
      "rpe",
      "elevation",
      "notes",
    ],
    rows = [fields.join(",")];
  for (let s of state.sessions)
    for (let type of ["plan", "actual", "legacy"])
      if (s[type])
        rows.push(
          fields
            .map((k) =>
              safeCSV(
                k === "date"
                  ? s.date
                  : k === "status"
                    ? type
                    : k === "pace"
                      ? paceFmt(s[type].pace)
                      : s[type][k],
              ),
            )
            .join(","),
        );
  download("running-ledger-" + TODAY() + ".csv", rows.join("\r\n"), "text/csv");
}
function copyPrevious() {
  let old = sessionsWeek(add(week, -7)).filter(
    (s) => s.plan || s.legacy || s.actual,
  );
  if (!old.length) {
    toast("No previous week sessions to copy.");
    return;
  }
  if (
    !confirm(
      "Copy previous week sessions as new planned sessions? Existing sessions are retained.",
    )
  )
    return;
  for (let s of old) {
    let data = clone(s.plan || s.actual || s.legacy);
    if (s.legacy && !s.plan && !s.actual) {
      data.legacyQ = null;
      data.sub = null;
      data.fast = null;
      data.race = null;
    }
    for (let k of ["hr", "repHR", "rpe", "elevation"]) data[k] = null;
    state.sessions.push({
      id: uid(),
      date: add(s.date, 7),
      plan: data,
      actual: null,
      legacy: null,
    });
  }
  save();
  render();
  toast("Previous week copied as plan");
}
function loadWeekly() {
  const options = state.templates
    .filter((template) => template.kind === "Sub-T")
    .map((template) => [template.id, template.name]);
  openModal(
    modalHead(
      "Load standard week",
      "Three quality sessions, easy runs, and a long run. Review before using.",
    ) +
      `<div class="notice">This adds plans to the selected week. Existing records are not overwritten. Choose days where you want gym sessions.</div><form id="weeklyForm"><div class="formgrid">${field("Easy distance per day (km)", "easyKm", "", "number", "required")}${field("Long-run distance (km)", "longKm", "", "number", "required")}${select(
        "Tuesday quality",
        "tue",
        options[0][0],
        options,
      )}${select(
        "Thursday quality",
        "thu",
        options[1 % options.length][0],
        options,
      )}${select(
        "Saturday quality",
        "sat",
        options[2 % options.length][0],
        options,
      )}${select("Monday", "mon", "Easy", ["Easy", "Rest"])}</div><div class="inline" style="margin:15px 0">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => `<label class="pill"><input type="checkbox" name="gymDay" value="${i}" ${[2, 4].includes(i) ? "checked" : ""}> ${d} gym</label>`).join("")}</div><div class="modal-actions"><span></span><button class="primary" type="submit">Add weekly plan</button></div></form>`,
  );
  document.getElementById("weeklyForm").onsubmit = (e) => {
    e.preventDefault();
    let fd = new FormData(e.target),
      f = Object.fromEntries(fd),
      easy = Number(f.easyKm),
      long = Number(f.longKm),
      pace = paceSec(state.settings.easy),
      plans = [
        f.mon === "Easy"
          ? {
              name: "Easy",
              kind: "Easy",
              km: easy,
              minutes: round((easy * pace) / 60),
            }
          : { name: "Rest", kind: "Rest" },
        templateData(state.templates.find((t) => t.id === f.tue)),
        {
          name: "Easy",
          kind: "Easy",
          km: easy,
          minutes: round((easy * pace) / 60),
        },
        templateData(state.templates.find((t) => t.id === f.thu)),
        {
          name: "Easy",
          kind: "Easy",
          km: easy,
          minutes: round((easy * pace) / 60),
        },
        templateData(state.templates.find((t) => t.id === f.sat)),
        {
          name: "Long easy run",
          kind: "Long run",
          km: long,
          minutes: round((long * pace) / 60),
        },
      ];
    if (
      !confirm(
        "Add these sessions to " +
          rangeLabel(week) +
          "? Existing plans and records are retained.",
      )
    )
      return;
    plans.forEach((p, i) =>
      state.sessions.push({
        id: uid(),
        date: add(week, i),
        plan: p,
        actual: null,
        legacy: null,
      }),
    );
    for (let i of fd.getAll("gymDay"))
      state.sessions.push({
        id: uid(),
        date: add(week, +i),
        plan: { name: "Gym", kind: "Gym", minutes: 75 },
        actual: null,
        legacy: null,
      });
    save();
    closeModal();
    render();
    toast("Weekly template added");
  };
}
function bind() {
  const q = (sel, fn) => document.querySelectorAll(sel).forEach(fn);
  q(
    "[data-action]",
    (e) =>
      (e.onclick = () => {
        let a = e.dataset.action;
        switch (a) {
          case "prev":
          case "next":
            let d = a === "next" ? 1 : -1;
            if (view === "month") {
              let x = date(month + "-01");
              x.setUTCMonth(x.getUTCMonth() + d);
              month = iso(x).slice(0, 7);
              week = monday(month + "-01");
            } else {
              week = add(week, d * (view === "multi" ? 28 : 7));
              month = week.slice(0, 7);
            }
            render();
            break;
          case "today":
            week = monday(TODAY());
            month = TODAY().slice(0, 7);
            render();
            break;
          case "add":
            sessionModal(null, week);
            break;
          case "copy":
            copyPrevious();
            break;
          case "weeklyTemplate":
            if (state.templates.filter((t) => t.kind === "Sub-T").length)
              loadWeekly();
            else toast("Create at least one sub-T template first.");
            break;
          case "saveNote":
            let n = document.getElementById("weekNote").value.trim();
            if (n) state.notes[week] = n;
            else delete state.notes[week];
            save();
            break;
          case "newTemplate":
            templateModal();
            break;
          case "newBlock":
            blockModal();
            break;
          case "newRace":
            raceModal();
            break;
          case "exportJSON":
            download(
              "running-ledger-" + TODAY() + ".json",
              JSON.stringify(state, null, 2),
              "application/json",
            );
            break;
          case "importJSON":
            backupImport.showModal();
            updateBackupImport();
            break;
          case "exportCSV":
            exportCSV();
            break;
        }
      }),
  );
  q("[data-session]", (e) => {
    e.onclick = () => sessionModal(e.dataset.session);
    if (e.draggable)
      e.ondragstart = (ev) => {
        ev.dataTransfer.setData("text/plain", e.dataset.session);
        ev.dataTransfer.effectAllowed = "move";
      };
  });
  q("[data-day]", (e) => {
    e.ondragover = (ev) => {
      ev.preventDefault();
      e.style.borderColor = "#39865a";
    };
    e.ondragleave = () => (e.style.borderColor = "");
    e.ondrop = (ev) => {
      ev.preventDefault();
      let s = state.sessions.find(
        (x) => x.id === ev.dataTransfer.getData("text/plain"),
      );
      if (s?.plan && !s.actual && !s.legacy) {
        s.date = e.dataset.day;
        save();
        render();
        toast("Plan moved");
      } else e.style.borderColor = "";
    };
  });
  q("[data-add]", (e) => (e.onclick = () => sessionModal(null, e.dataset.add)));
  q(
    "[data-goto]",
    (e) =>
      (e.onclick = () => {
        week = monday(e.dataset.goto);
        month = e.dataset.goto.slice(0, 7);
        view = "week";
        page = "Planner";
        render();
      }),
  );
  q(
    "[data-view]",
    (e) =>
      (e.onclick = () => {
        view = e.dataset.view;
        month = week.slice(0, 7);
        render();
      }),
  );
  q(
    "[data-template]",
    (e) => (e.onclick = () => templateModal(e.dataset.template)),
  );
  q("[data-use]", (e) => (e.onclick = () => scheduleTemplate(e.dataset.use)));
  q("[data-block]", (e) => (e.onclick = () => blockModal(e.dataset.block)));
  q("[data-race]", (e) => (e.onclick = () => raceModal(e.dataset.race)));
  let by = (id) => document.getElementById(id);
  if (by("searchTemplate"))
    by("searchTemplate").oninput = (e) => {
      query = e.target.value;
      let pos = e.target.selectionStart;
      render();
      by("searchTemplate").focus();
      by("searchTemplate").setSelectionRange(pos, pos);
    };
  if (by("typeFilter"))
    by("typeFilter").onchange = (e) => {
      filterType = e.target.value;
      render();
    };
  if (by("analysisMode"))
    by("analysisMode").onchange = (e) => {
      mode = e.target.value;
      render();
    };
  if (by("analysisPeriod"))
    by("analysisPeriod").onchange = (e) => {
      period = +e.target.value;
      render();
    };
  if (by("fitRange"))
    by("fitRange").onchange = (e) => {
      fitRange = e.target.value;
      render();
    };
  if (by("fitTemplate"))
    by("fitTemplate").onchange = (e) => {
      fitTemplate = e.target.value;
      render();
    };
  if (by("settingsForm"))
    by("settingsForm").onsubmit = (e) => {
      e.preventDefault();
      let f = Object.fromEntries(new FormData(e.target));
      for (let k of [
        "low",
        "high",
        "qualityLow",
        "qualityHigh",
        "qualitySessions",
        "gym",
      ])
        f[k] = Number(f[k]);
      if (
        f.low > f.high ||
        f.qualityLow > f.qualityHigh ||
        !["short", "medium", "long", "easy"].every((k) => paceSec(f[k]) > 0)
      ) {
        toast("Check target ranges and pace format.");
        return;
      }
      state.settings = f;
      save();
      render();
      toast("Settings updated");
    };
}
document.getElementById("modal").addEventListener("click", (e) => {
  if (e.target.id === "modal") closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.getElementById("ledgerShell").hidden)
    closeModal();
});

const shell = document.getElementById("ledgerShell");
const modal = document.getElementById("modal");
const main = document.getElementById("main");
const backup = document.getElementById("backupFile");
const backupImport = document.getElementById("backupImport");
const backupFileStatus = document.getElementById("backupFileStatus");
const backupSyncStatus = document.getElementById("backupSyncStatus");
const confirmBackupImport = document.getElementById("confirmBackupImport");
const retryBackupSync = document.getElementById("retryBackupSync");
let pageDraft = false;
let modalDraft = false;
let backupSelection;

export const hasFormChanges = () => pageDraft || modalDraft;
export const isEditing = () =>
  hasFormChanges() || modal.classList.contains("open");

export function connect(sync) {
  connection = sync;
}

export function showLedger(data) {
  state = data;
  closeModal(true);
  render();
}

export function clearLedger() {
  connection = undefined;
  state = emptyLedger();
  closeModal(true);
  clearDraft();
  main.replaceChildren();
  document.getElementById("nav").replaceChildren();
  closeBackupImport();
  query = "";
  fitTemplate = "all";
  filterType = "all";
  page = "Planner";
  view = "week";
  week = monday(TODAY());
  month = week.slice(0, 7);
  clearTimeout(timer);
  const notice = document.getElementById("toast");
  notice.textContent = "";
  notice.style.display = "none";
}

export function exportBackup() {
  download(
    "running-ledger-" + TODAY() + ".json",
    JSON.stringify(state, null, 2),
    "application/json",
  );
}

function clearDraft() {
  pageDraft = modalDraft = false;
}

function allowEditing(event) {
  if (connection?.canEdit()) return true;
  event.preventDefault();
  event.stopImmediatePropagation();
  toast(
    navigator.onLine
      ? "Check the cloud sync status to resume editing."
      : "Reconnect to the internet to edit.",
  );
  return false;
}

// Capture edits before the original form and drag handlers can change the ledger.
const editActions = [
  "add",
  "copy",
  "weeklyTemplate",
  "saveNote",
  "newTemplate",
  "newBlock",
  "newRace",
];
const editSelector =
  "[data-add], [data-session], [data-template], [data-use], [data-block], [data-race]";
const navigationSelector =
  '[data-page], [data-view], [data-goto], [data-action="prev"], [data-action="next"], [data-action="today"]';
shell.addEventListener(
  "click",
  (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (
      button.matches(editSelector) ||
      editActions.includes(button.dataset.action)
    ) {
      if (!allowEditing(event)) return;
    }
    if (
      pageDraft &&
      button.matches(navigationSelector) &&
      !confirm("Discard the changes on this page?")
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },
  true,
);

for (const area of [main, modal]) {
  area.addEventListener("submit", allowEditing, true);
  area.addEventListener("input", (event) => {
    if (area === modal) modalDraft = true;
    if (event.target.closest("#settingsForm, #weekNote")) pageDraft = true;
  });
}
modal.addEventListener(
  "click",
  (event) => {
    if (event.target.closest("#deleteS, #clearS, #delT, #delB, #delR"))
      allowEditing(event);
  },
  true,
);
main.addEventListener("drop", allowEditing, true);

function backupCanSave() {
  return connection?.canEdit() && !connection.unsaved();
}

export function updateBackupImport() {
  if (!backupImport.open) return;
  const ready = backupCanSave();
  const syncStatus = document.getElementById("saveState");
  confirmBackupImport.disabled = !ready || !backupSelection?.data;
  backupSyncStatus.hidden = ready;
  backupSyncStatus.textContent = ready ? "" : syncStatus.textContent;
  retryBackupSync.hidden =
    ready || syncStatus.closest(".sync-banner").dataset.stage !== "error";
}

function closeBackupImport() {
  backupSelection = undefined;
  backup.value = "";
  backupFileStatus.textContent = "";
  backupImport.close();
}

document.getElementById("cancelBackupImport").onclick = closeBackupImport;
backupImport.oncancel = (event) => {
  event.preventDefault();
  closeBackupImport();
};
retryBackupSync.onclick = () => connection?.retry();
backup.onchange = async () => {
  const file = backup.files[0];
  const selection = {};
  backupSelection = selection;
  backupFileStatus.textContent = file ? "Checking backup…" : "";
  updateBackupImport();
  if (!file) return;

  try {
    const data = readBackup(JSON.parse(await file.text()));
    if (backupSelection !== selection) return;
    selection.data = data;
    backupFileStatus.textContent =
      "Backup validated. Choose Replace ledger to import it.";
  } catch {
    if (backupSelection === selection)
      backupFileStatus.textContent =
        "Could not import this file. Select a valid Running Ledger JSON backup.";
  }
  updateBackupImport();
};

document.getElementById("backupImportForm").onsubmit = (event) => {
  event.preventDefault();
  if (!backupSelection?.data || !backupCanSave()) {
    updateBackupImport();
    return;
  }
  state = backupSelection.data;
  save();
  closeBackupImport();
  render();
  toast("Backup restored in this tab. Check cloud sync for save status.");
};

export function keepDeviceCopy(sync) {
  sync.keepLocal(state);
}
