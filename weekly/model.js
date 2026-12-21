export const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export const SLOTS = 96;

export const blankWeek = () => DAYS.map(() => Array(SLOTS).fill(""));
export const dateKey = (date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
export const parse = (day) => new Date(day + "T12:00:00");

export function add(day, offset) {
  const date = parse(day);
  date.setDate(date.getDate() + offset);
  return dateKey(date);
}

export const monday = (day) => add(day, -((parse(day).getDay() + 6) % 7));

export function emptyPlanner() {
  const categories = [
    ["focus", "Focus", "#b4d8c8"],
    ["routine", "Routine", "#d4d8ea"],
    ["rest", "Rest", "#dcbce4"],
    ["personal", "Personal", "#f0d7b1"],
    ["other", "Other", "#cddcb6"],
  ].map(([id, name, color]) => ({
    id,
    name,
    color,
    target: null,
    rule: "none",
  }));

  return {
    categories,
    template: blankWeek(),
    weeks: {},
    active: monday(dateKey(new Date())),
  };
}

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const rule = (value) => ["min", "max", "none"].includes(value);
const target = (value) =>
  value === null || (Number.isFinite(value) && value >= 0);
const validDate = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(+parse(value)) &&
  dateKey(parse(value)) === value;

function validCategory(category) {
  return (
    object(category) &&
    typeof category.id === "string" &&
    /^[\da-z][\da-z_-]*$/i.test(category.id) &&
    typeof category.name === "string" &&
    typeof category.color === "string" &&
    /^#[\da-f]{6}$/i.test(category.color) &&
    rule(category.rule) &&
    target(category.target) &&
    (category.dailyRule === undefined || rule(category.dailyRule)) &&
    (category.dailyTarget === undefined || target(category.dailyTarget))
  );
}

// The original export has no version field; accept it and keep all fields intact.
export function readPlanner(data) {
  if (
    !object(data) ||
    !Array.isArray(data.categories) ||
    !data.categories.length ||
    !data.categories.every(validCategory) ||
    !object(data.weeks) ||
    !validDate(data.active)
  ) {
    throw new Error("Unsupported or invalid Weekly Life Planner backup.");
  }
  const ids = new Set(data.categories.map(({ id }) => id));
  const grid = (week) =>
    Array.isArray(week) &&
    week.length === DAYS.length &&
    week.every(
      (day) =>
        Array.isArray(day) &&
        day.length === SLOTS &&
        day.every((slot) => slot === "" || ids.has(slot)),
    );

  if (
    ids.size !== data.categories.length ||
    !grid(data.template) ||
    !Object.entries(data.weeks).every(
      ([day, week]) => validDate(day) && grid(week),
    )
  ) {
    throw new Error("Invalid week, template or activity in the backup.");
  }
  return data;
}

export function slotAt(time) {
  const [hours, minutes] = time.split(":").map(Number);
  return ((hours * 60 + minutes - 360 + 1440) % 1440) / 15;
}

export function slotTime(slot) {
  const minutes = (360 + slot * 15) % 1440;
  return (
    String(Math.floor(minutes / 60)).padStart(2, "0") +
    ":" +
    String(minutes % 60).padStart(2, "0")
  );
}

export function hoursIn(slots, categories) {
  const hours = Object.fromEntries(categories.map(({ id }) => [id, 0]));
  for (const id of slots) if (id) hours[id] += 0.25;
  return hours;
}
