import { emptyLedger } from "../running/backup.js";

export function sampleLedger(today) {
  const ledger = emptyLedger();
  ledger.settings = {
    ...ledger.settings,
    low: 25,
    high: 35,
    qualityLow: 20,
    qualityHigh: 35,
    qualitySessions: 1,
  };
  ledger.sessions.push(
    {
      id: "synthetic-easy",
      date: today,
      plan: { name: "Planned easy run", kind: "Easy", km: 9, minutes: 54 },
      actual: {
        name: "Synthetic easy run",
        kind: "Easy",
        km: 8,
        minutes: 48,
        hr: 140,
      },
      legacy: {
        name: "Older record on same run",
        kind: "Easy",
        km: 99,
        minutes: 490,
      },
    },
    {
      id: "synthetic-quality",
      date: today,
      plan: {
        name: "Planned quality",
        kind: "Sub-T",
        km: 12,
        minutes: 60,
        sub: 30,
      },
      actual: {
        name: "Synthetic quality",
        kind: "Sub-T",
        km: 11,
        minutes: 55,
        sub: 25,
        pace: 271,
        repHR: 158,
        template: "synthetic-template",
      },
      legacy: null,
    },
    {
      id: "synthetic-legacy",
      date: today,
      plan: null,
      actual: null,
      legacy: {
        name: "Synthetic legacy run",
        kind: "Easy",
        km: 3,
        minutes: 18,
      },
    },
  );
  ledger.templates.push({
    id: "synthetic-template",
    name: "Synthetic repetitions",
    kind: "Sub-T",
    reps: 4,
    len: 5,
    unit: "min",
    pace: "4:30",
    paceKey: "short",
    recovery: 60,
    wu: 10,
    cd: 10,
    recPace: "6:00",
  });
  ledger.races.push(
    {
      id: "synthetic-legacy-race",
      name: "Synthetic nominal race",
      date: today,
      km: 5,
      seconds: 1230,
    },
    {
      id: "synthetic-gps-race",
      name: "Synthetic GPS race",
      date: today,
      km: 5.2,
      category: "5k",
      seconds: 1190,
    },
    {
      id: "synthetic-other-race",
      name: "Synthetic other race",
      date: today,
      km: 5,
      category: "other",
      seconds: 1100,
    },
  );
  return ledger;
}
