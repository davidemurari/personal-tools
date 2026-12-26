const legacyPlan = {
  1: {
    name: "Lower body",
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
    ex: [
      ["lat-pulldown", "Lat pulldowns", 3, "10", 10],
      ["shoulder-press", "Seated shoulder press", 3, "10", 10],
      ["chest-press", "Chest press/bench press", 3, "10", 10],
    ],
  },
  3: {
    name: "Lower body",
    ex: [
      ["hip-thrust", "Hip thrusts", 3, "10", 10],
      ["cable-kickback", "Cable kickbacks", 2, "10 each leg", 10, "side"],
      ["hamstring-curl", "Hamstring curls", 3, "10", 10],
    ],
  },
  4: {
    name: "Lower & upper",
    ex: [
      ["leg-press", "Leg press", 3, "10", 10],
      ["hip-abductor", "Hip abductor machine", 3, "10", 10],
      ["bicep-curl", "Bicep curls", 2, "10", 10],
    ],
  },
};

export const workoutTypes = ["A", "B"];
const legacyType = { 1: "A", 2: "A", 3: "B", 4: "B" };
const previousWorkouts = {
  A: [...legacyPlan[1].ex, ...legacyPlan[2].ex],
  B: [...legacyPlan[3].ex, ...legacyPlan[4].ex],
};
export const plan = {
  ...legacyPlan,
  A: {
    ex: [
      ["barbell-back-squat", "Barbell back squats", 4, "5", 5],
      [
        "bulgarian-split-squat",
        "Bulgarian split squats",
        3,
        "6 each leg",
        6,
        "side",
      ],
      [
        "single-leg-hip-thrust",
        "Single-leg hip thrusts",
        2,
        "8 each leg",
        8,
        "side",
      ],
      ["bench-press", "Bench press", 4, "8", 8],
      ["overhead-press", "Shoulder press", 3, "8", 8],
      ["pallof-press", "Pallof press", 3, "10 each side", 10, "each-side"],
      ["standing-calf-raise", "Standing calf raises", 3, "10", 10],
    ],
  },
  B: {
    ex: [
      ["romanian-deadlift", "Romanian deadlifts", 3, "6", 6],
      ["leg-curl", "Leg curls", 3, "10", 10],
      [
        "single-leg-bent-knee-calf-raise",
        "Single-leg bent-knee calf raises",
        3,
        "15 each leg",
        15,
        "side",
      ],
      ["pull-up", "Pull-ups", 4, "6", 6, "bw"],
      ["dumbbell-row", "Dumbbell rows", 3, "8", 8],
      ["hanging-knee-raise", "Hanging knee raises", 3, "10", 10, "bw"],
    ],
  },
};
export const workoutLabel = (type) =>
  workoutTypes.includes(type)
    ? `Workout ${type}`
    : `Day ${type} · ${legacyPlan[type].name}`;
export const programmeExercises = workoutTypes.flatMap((type) => plan[type].ex);
export const all = [
  ...programmeExercises,
  ...Object.values(legacyPlan).flatMap(({ ex }) => ex),
];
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
  const lastType = last && (legacyType[last.type] ?? last.type);
  const next = lastType === "A" ? "B" : "A";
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

const matchesWorkout = (exercises, definition) =>
  definition?.length === exercises.length &&
  exercises.every((exercise, index) => exercise?.id === definition[index][0]);

export function validSession(session, draft = false) {
  if (
    !object(session) ||
    typeof session.id !== "string" ||
    !session.id ||
    typeof session.type !== "string" ||
    !Object.hasOwn(plan, session.type) ||
    !(calendarDate(session.date) || (draft && session.date === "")) ||
    typeof session.saved !== "string" ||
    typeof session.note !== "string" ||
    !Array.isArray(session.exercises) ||
    !(
      matchesWorkout(session.exercises, plan[session.type].ex) ||
      matchesWorkout(session.exercises, previousWorkouts[session.type])
    )
  )
    return false;

  return (
    session.exercises.every((exercise) => {
      return (
        object(exercise) &&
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
    throw new Error("Unsupported or invalid Strength Log data.");
  }
  return { sessions: data.sessions, draft: data.draft ?? null };
}

export function readBackup(data) {
  const legacy =
    data?.version === 1 &&
    (data.program === undefined || data.program === "four-day-strength");
  const current = data?.version === 2 && data.program === "two-day-strength";
  if (!legacy && !current) throw new Error("Select a Strength Log backup.");
  const restored = readStrength(data);
  if (
    legacy &&
    [...restored.sessions, restored.draft].some((session) =>
      workoutTypes.includes(session?.type),
    )
  ) {
    throw new Error("The backup version does not match the workout types.");
  }
  return restored;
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
