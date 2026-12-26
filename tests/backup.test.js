import assert from "node:assert/strict";
import { test } from "node:test";
import { readBackup } from "../running/backup.js";
import { sampleLedger } from "./fixture.js";

import { blankWeek, emptyPlanner, readPlanner } from "../weekly/model.js";

import {
  completeDraft,
  emptyStrength,
  mergeBackup,
  plan,
  readBackup as readStrengthBackup,
  rotation,
} from "../strength/model.js";

test("legacy migration preserves records and only infers categories for nominal distances", () => {
  const data = sampleLedger("2024-02-29");
  data.races.push({
    id: "unknown-legacy",
    name: "Unassigned race",
    date: "2024-02-29",
    km: 21.3,
  });
  const result = readBackup(data);
  assert.deepEqual(result.sessions, data.sessions);
  assert.deepEqual(result.templates, data.templates);
  assert.deepEqual(
    result.races.map((race) => race.category),
    ["5k", "5k", "other", ""],
  );
  assert.deepEqual(readBackup(JSON.parse(JSON.stringify(result))), result);
});

test("rejects duplicate IDs, invalid calendar dates, and malformed categories", () => {
  for (const corrupt of [
    (data) => data.sessions.push(data.sessions[0]),
    (data) => {
      data.sessions[0].date = "2024-02-30";
    },
    (data) => {
      data.races[0].category = "unknown";
    },
    (data) => {
      data.notes["<script>"] = "malformed date";
    },
    (data) => {
      data.templates[0].kind = "<script>";
    },
  ]) {
    const data = sampleLedger("2024-02-29");
    corrupt(data);
    assert.throws(() => readBackup(data));
  }
});

test("weekly planner validates complete quarter-hour grids and category references", () => {
  const valid = emptyPlanner();
  valid.weeks[valid.active] = blankWeek();
  const id = valid.categories[0].id;
  valid.weeks[valid.active][6][95] = id;
  assert.deepEqual(readPlanner(structuredClone(valid)), valid);
  for (const corrupt of [
    (data) => data.categories.push(data.categories[0]),
    (data) => data.template[0].pop(),
    (data) => {
      data.template[0][0] = "unknown-category";
    },
    (data) => {
      data.weeks["2026-02-30"] = blankWeek();
    },
    (data) => {
      data.categories[0].color = "not-a-colour";
    },
  ]) {
    const invalid = structuredClone(valid);
    corrupt(invalid);
    assert.throws(() => readPlanner(invalid));
  }
});

function syntheticStrengthSession(type, date, saved = "") {
  return {
    id: "synthetic-" + type,
    type,
    date,
    saved,
    note: "",
    exercises: plan[type].ex.map(([id], index) => ({
      id,
      sets: [{ load: "12.5", reps: "10", done: index === 0 }],
    })),
  };
}

test("A/B workouts combine the original exercises and rotate by completion date", () => {
  assert.deepEqual(plan.A.ex, [...plan[1].ex, ...plan[2].ex]);
  assert.deepEqual(plan.B.ex, [...plan[3].ex, ...plan[4].ex]);
  assert.deepEqual(rotation([]), { last: null, next: "A" });
  for (const [type, next] of [
    ["A", "B"],
    ["B", "A"],
    ["1", "B"],
    ["2", "B"],
    ["3", "A"],
    ["4", "A"],
  ]) {
    const current = syntheticStrengthSession(
      type,
      "2024-12-01",
      "2024-12-01T10:00:00Z",
    );
    const backdated = syntheticStrengthSession(
      next,
      "2024-02-01",
      "2025-01-01T10:00:00Z",
    );
    assert.deepEqual(rotation([backdated, current]), { last: current, next });
  }
  const timestampEarlier = syntheticStrengthSession(
    "1",
    "2024-12-01",
    "2024-12-01T09:00:00Z",
  );
  const timestampLater = syntheticStrengthSession(
    "B",
    "2024-12-01",
    "2024-12-01T10:00:00Z",
  );
  assert.deepEqual(rotation([timestampEarlier, timestampLater]), {
    last: timestampLater,
    next: "A",
  });
});

test("original Strength Log backups merge by ID and preserve incomplete draft fields", () => {
  const completed = syntheticStrengthSession(
    "4",
    "2024-06-01",
    "2024-06-01T10:00:00Z",
  );
  const draft = syntheticStrengthSession("2", "");
  draft.exercises[0].sets[0].reps = "";
  const legacy = {
    version: 1,
    program: "four-day-strength",
    sessions: [completed],
    draft,
  };
  const imported = readStrengthBackup(legacy);
  assert.deepEqual(imported, { sessions: [completed], draft });
  assert.equal(completeDraft(draft, "2024-06-01T10:00:00Z"), null);
  const completedDraft = completeDraft(completed, completed.saved);
  assert.deepEqual(
    completedDraft.exercises.map((exercise) => exercise.sets.length),
    [1, 0, 0],
  );
  const current = {
    ...emptyStrength(),
    draft: syntheticStrengthSession("3", "2024-06-01"),
  };
  assert.deepEqual(mergeBackup(current, imported, false).draft, current.draft);
  assert.deepEqual(mergeBackup(current, imported, true).draft, draft);
  const newer = { ...completed, note: "Synthetic updated note" };
  assert.deepEqual(
    mergeBackup(imported, { sessions: [newer], draft: null }, false).sessions,
    [newer],
  );
  const mixedHistory = {
    sessions: [completed, syntheticStrengthSession("A", "2024-07-01")],
    draft: syntheticStrengthSession("B", "2024-07-02"),
  };
  assert.deepEqual(
    readStrengthBackup({
      version: 2,
      program: "two-day-strength",
      ...mixedHistory,
    }),
    mixedHistory,
  );
  assert.throws(() =>
    readStrengthBackup({ ...legacy, program: "different-program" }),
  );
});
