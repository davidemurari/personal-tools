export const plan = {
  1: {
    name: "Lower body",
    desc: "Hack squats · lunges · kick backs",
    ex: [
      ["hack-squat", "Hack squats", 3, "10", 10],
      ["walking-lunge", "Walking lunges", 3, "10 each leg", 10, "side"],
      [
        "kick-back",
        "Kick backs (cable or machine)",
        2,
        "10 each leg",
        10,
        "side",
      ],
    ],
  },
  2: {
    name: "Upper body",
    desc: "Pulldowns · shoulder press · chest press",
    ex: [
      ["lat-pulldown", "Lat pulldowns", 3, "10", 10],
      ["shoulder-press", "Seated shoulder press", 3, "10", 10],
      ["chest-press", "Chest press/bench press", 3, "10", 10],
    ],
  },
  3: {
    name: "Lower body",
    desc: "Hip thrusts · kickbacks · hamstring curls",
    ex: [
      ["hip-thrust", "Hip thrusts", 3, "10", 10],
      ["cable-kickback", "Cable kickbacks", 2, "10 each leg", 10, "side"],
      ["hamstring-curl", "Hamstring curls", 3, "10", 10],
    ],
  },
  4: {
    name: "Lower & upper",
    desc: "Leg press · hip abductor · bicep curls",
    ex: [
      ["leg-press", "Leg press", 3, "10", 10],
      ["hip-abductor", "Hip abductor machine", 3, "10", 10],
      ["bicep-curl", "Bicep curls", 2, "10", 10],
    ],
  },
};

export const days = Object.keys(plan);
export const all = Object.values(plan).flatMap(({ ex }) => ex);
export const lookup = (id) => all.find((exercise) => exercise[0] === id);
export const emptyStrength = () => ({ sessions: [], draft: null });
export const completed = (session) =>
  session.exercises.reduce(
    (count, exercise) => count + exercise.sets.filter((set) => set.done).length,
    0,
  );
export const total = (session) =>
  session.exercises.reduce(
    (count, exercise) => count + exercise.sets.length,
    0,
  );

export function sortedSessions(sessions) {
  return [...sessions].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (Date.parse(b.saved) || 0) - (Date.parse(a.saved) || 0),
  );
}

export function rotation(sessions) {
  const last =
    sortedSessions(sessions).find((session) => completed(session) > 0) ?? null;
  const next = last
    ? days[(days.indexOf(last.type) + 1) % days.length]
    : days[0];
  return { last, next };
}

const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const numeric = (value) =>
  (value === null || typeof value === "string" || typeof value === "number") &&
  Number.isFinite(Number(value));
const calendarDate = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value
  );
};

const validReps = (set) =>
  Number.isInteger(Number(set.reps)) && Number(set.reps) > 0;

export function validSession(session, draft = false) {
  if (
    !object(session) ||
    typeof session.id !== "string" ||
    !session.id ||
    !days.includes(session.type) ||
    !(calendarDate(session.date) || (draft && session.date === "")) ||
    typeof session.saved !== "string" ||
    typeof session.note !== "string" ||
    !Array.isArray(session.exercises) ||
    session.exercises.length !== plan[session.type].ex.length
  )
    return false;

  return (
    session.exercises.every((exercise, index) => {
      const programmed = plan[session.type].ex[index];
      return (
        object(exercise) &&
        exercise.id === programmed[0] &&
        Array.isArray(exercise.sets) &&
        exercise.sets.every(
          (set) =>
            object(set) &&
            typeof set.done === "boolean" &&
            numeric(set.load) &&
            numeric(set.reps) &&
            (draft || !set.done || validReps(set)),
        )
      );
    }) &&
    (draft || completed(session) > 0)
  );
}

export function completeDraft(draft, saved) {
  const session = {
    ...draft,
    saved,
    exercises: draft.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.filter((set) => set.done),
    })),
  };
  return validSession(session) &&
    session.exercises.every(
      (exercise) =>
        lookup(exercise.id)[5] === "bw" ||
        exercise.sets.every((set) => Number(set.load) >= 0),
    )
    ? session
    : null;
}

export function readStrength(data) {
  if (
    !object(data) ||
    !Array.isArray(data.sessions) ||
    !data.sessions.every((session) => validSession(session)) ||
    new Set(data.sessions.map((session) => session.id)).size !==
      data.sessions.length ||
    (data.draft != null && !validSession(data.draft, true))
  ) {
    throw new Error("Unsupported or invalid four-day Strength Log data.");
  }
  return { sessions: data.sessions, draft: data.draft ?? null };
}

export function readBackup(data) {
  if (
    data?.version !== 1 ||
    (data.program !== undefined && data.program !== "four-day-strength")
  ) {
    throw new Error(
      "Select a version 1 backup from the four-day Strength Log.",
    );
  }
  return readStrength(data);
}

export function mergeBackup(current, backup, useImportedDraft) {
  const sessions = new Map(
    current.sessions.map((session) => [session.id, session]),
  );
  for (const session of backup.sessions) sessions.set(session.id, session);
  return {
    sessions: [...sessions.values()],
    draft: useImportedDraft
      ? (backup.draft ?? current.draft)
      : (current.draft ?? backup.draft),
  };
}
