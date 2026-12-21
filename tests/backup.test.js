import assert from "node:assert/strict";
import { test } from "node:test";
import { readBackup } from "../running/backup.js";
import { sampleLedger } from "./fixture.js";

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
