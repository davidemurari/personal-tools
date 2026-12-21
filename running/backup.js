export const workoutTypes = [
  "Easy",
  "Long run",
  "Sub-T",
  "Steady",
  "Fast intervals",
  "Race",
  "Mixed quality",
  "Other run",
  "Gym",
  "Rest",
];

export const raceCategories = [
  ["", "Choose category"],
  ["5k", "5K"],
  ["10k", "10K"],
  ["half-marathon", "Half marathon"],
  ["marathon", "Marathon"],
  ["other", "Other distance"],
];

const paces = ["short", "medium", "long", "easy"];
const targets = [
  "low",
  "high",
  "qualityLow",
  "qualityHigh",
  "qualitySessions",
  "gym",
];

export function emptyLedger() {
  return {
    version: 1,
    sessions: [],
    templates: [],
    notes: {},
    blocks: [],
    races: [],
    settings: {
      low: 0,
      high: 0,
      qualityLow: 0,
      qualityHigh: 0,
      qualitySessions: 0,
      gym: 0,
      short: "4:30",
      medium: "4:45",
      long: "5:00",
      easy: "6:00",
    },
  };
}

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const number = (value) => Number.isFinite(value) && value >= 0;
const text = (value) => typeof value === "string";
const optional = (value, check) => value == null || check(value);
const pace = (value) =>
  number(value) || (text(value) && /^\d+:[0-5]\d$/.test(value));
const calendarDate = (value) => {
  if (!text(value) || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value
  );
};
const collection = (items, check) =>
  Array.isArray(items) &&
  items.every(
    (item) =>
      object(item) && text(item.id) && item.id.length > 0 && check(item),
  ) &&
  new Set(items.map((item) => item.id)).size === items.length;

const workout = (item) =>
  object(item) &&
  text(item.name) &&
  workoutTypes.includes(item.kind) &&
  [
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
    "reps",
    "len",
    "recovery",
    "wu",
    "cd",
  ].every((key) => optional(item[key], number)) &&
  optional(item.notes, text) &&
  optional(item.template, text);

const session = (item) =>
  calendarDate(item.date) &&
  [item.plan, item.actual, item.legacy].some(Boolean) &&
  [item.plan, item.actual, item.legacy].every((value) =>
    optional(value, workout),
  );

const template = (item) =>
  text(item.name) &&
  workoutTypes.includes(item.kind) &&
  ["reps", "len", "recovery", "wu", "cd"].every((key) => number(item[key])) &&
  ["min", "km"].includes(item.unit) &&
  ["", ...paces].includes(item.paceKey ?? "") &&
  [item.pace, item.recPace].every(
    (value) => value === "" || optional(value, pace),
  );

const block = (item) =>
  text(item.name) &&
  calendarDate(item.start) &&
  calendarDate(item.end) &&
  item.start <= item.end &&
  optional(item.notes, text) &&
  targets.every((key) => number(item[key]));

const race = (item) =>
  text(item.name) &&
  calendarDate(item.date) &&
  ["km", "seconds", "target"].every((key) => optional(item[key], number)) &&
  optional(item.notes, text) &&
  optional(item.category, (value) =>
    raceCategories.some(([id]) => id === value),
  );

// Preserve the previous PB classification for nominal legacy distances. GPS-only
// distances that cannot be classified stay unassigned until the runner edits them.
function legacyCategory(km) {
  return (
    [
      [5, "5k"],
      [10, "10k"],
      [21.0975, "half-marathon"],
      [42.195, "marathon"],
    ].find(([distance]) => number(km) && Math.abs(distance - km) < 0.01)?.[1] ??
    ""
  );
}

export function readBackup(data) {
  if (
    !object(data) ||
    data.version !== 1 ||
    !collection(data.sessions, session) ||
    !collection(data.templates, template) ||
    !collection(data.blocks, block) ||
    !collection(data.races, race) ||
    !object(data.notes) ||
    !Object.entries(data.notes).every(
      ([day, note]) => calendarDate(day) && text(note),
    ) ||
    !object(data.settings) ||
    !targets.every((key) => number(data.settings[key])) ||
    !paces.every((key) => pace(data.settings[key]))
  ) {
    throw new Error("Unsupported or invalid Running Ledger backup.");
  }

  return {
    ...data,
    races: data.races.map((item) => ({
      ...item,
      category: item.category ?? legacyCategory(item.km),
    })),
  };
}
