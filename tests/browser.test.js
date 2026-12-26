import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { chromium, devices } from "playwright";
import { sampleLedger } from "./fixture.js";
import { emptyLedger, readBackup } from "../running/backup.js";
import { emptyStrength, plan as strengthPlan } from "../strength/model.js";
import { blankWeek, monday, readPlanner } from "../weekly/model.js";

const cloud = "https://synthetic-project.supabase.co";
const sdk =
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js";
const require = createRequire(import.meta.url);
const bundle = await readFile(
  join(dirname(require.resolve("@supabase/supabase-js")), "umd", "supabase.js"),
);
const user = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "runner@example.test",
  aud: "authenticated",
};
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const expiry = Math.floor(Date.now() / 1000) + 3600;
const token = [
  encode({ alg: "HS256" }),
  encode({ sub: user.id, role: "authenticated", exp: expiry }),
  "synthetic",
].join(".");

async function intercept(context, database) {
  await context.route(sdk, (route) =>
    route.fulfill({
      body: bundle,
      contentType: "application/javascript",
      headers: { "Access-Control-Allow-Origin": "*" },
    }),
  );
  await context.route(cloud + "/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const json = (body, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname === "/auth/v1/token") {
      const input = req.postDataJSON();
      if (
        input.email !== user.email ||
        input.password !== "synthetic-password"
      ) {
        return json(
          { message: "Invalid login", error_code: "invalid_credentials" },
          400,
        );
      }
      return json({
        access_token: token,
        user,
        refresh_token: "synthetic",
        expires_in: 3600,
        expires_at: expiry,
      });
    }
    if (req.headers().authorization !== "Bearer " + token)
      return json({ message: "Unauthorized" }, 401);
    if (url.pathname === "/auth/v1/logout")
      return route.fulfill({ status: 204 });
    if (url.pathname === "/auth/v1/user") return json(user);
    if (url.pathname !== "/rest/v1/app_documents")
      return json({ message: "Unexpected request" }, 404);

    database.requests++;
    const payload = req.postDataJSON();
    const app =
      method === "POST"
        ? payload.app_id
        : url.searchParams.get("app_id")?.replace(/^eq\./, "");
    const key = new Map([
      ["running-ledger", "row"],
      ["weekly-life-planner", "weekly"],
      ["strength", "strength"],
    ]).get(app);
    if (!key) return json({ message: "Missing application scope" }, 400);
    if (method === "GET") {
      await database.readBarrier;
      return json(database[key] ? [database[key]] : []);
    }
    if (database.failWrite) return json({ message: "Synthetic failure" }, 400);
    if (method === "POST" && database[key])
      return json({ code: "23505", message: "Duplicate" }, 409);
    if (
      method === "PATCH" &&
      url.searchParams.get("version") !== "eq." + database[key]?.version
    )
      return json([]);
    database[key] = { version: payload.version, data: payload.data };
    if (database.loseResponse) {
      database.loseResponse = false;
      return route.abort("failed");
    }
    return json(
      method === "POST"
        ? { version: payload.version }
        : [{ version: payload.version }],
      method === "POST" ? 201 : 200,
    );
  });
}

async function serveArtifact(t) {
  const temp = await mkdtemp(join(tmpdir(), "ledger-pages-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "personal-tools");
  execFileSync("sh", ["scripts/build-pages.sh", root]);
  const files = await readdir(root, { recursive: true });
  assert.equal(
    files.some((file) => /private-data|tests|supabase|node_modules/.test(file)),
    false,
  );

  const types = {
    html: "text/html",
    js: "application/javascript",
    css: "text/css",
    webmanifest: "application/manifest+json",
    png: "image/png",
  };
  const server = createServer(async (req, res) => {
    let path = new URL(req.url, "http://localhost").pathname;
    if (path.endsWith("/")) path += "index.html";
    const file = path.slice("/personal-tools/".length);
    if (!path.startsWith("/personal-tools/") || !files.includes(file)) {
      res.writeHead(404).end();
      return;
    }
    const body = await readFile(join(root, file));
    res.writeHead(200, { "Content-Type": types[file.split(".").at(-1)] });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port + "/personal-tools/";
}

const status = (page, message) =>
  page.locator("#saveState").getByText(message).waitFor();
const nav = (page, name) => page.locator('[data-page="' + name + '"]').click();
const click = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
const startLedger = (page, origin) => page.goto(origin + "running/");

async function login(page, password = "synthetic-password") {
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await click(page, "Sign in");
}

function dateOn(page) {
  return page.evaluate(() => {
    const today = new Date();
    return [today.getFullYear(), today.getMonth() + 1, today.getDate()]
      .map((value) => String(value).padStart(2, "0"))
      .join("-");
  });
}

async function download(page, label) {
  const result = page.waitForEvent("download");
  await click(page, label);
  return readFile(await (await result).path(), "utf8");
}

test(
  "Pages app, two signed-in browsers, backups, training views, offline and conflict recovery",
  { timeout: 90000 },
  async (t) => {
    const origin = await serveArtifact(t);
    const browser = await chromium.launch({
      executablePath: process.env.LEDGER_CHROME,
    });
    t.after(() => browser.close());
    const desktop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const phone = await browser.newContext(devices["iPhone 13"]);
    const a = await desktop.newPage();
    const b = await phone.newPage();
    const errors = [];
    for (const page of [a, b]) {
      page.setDefaultTimeout(7500);
      page.on("pageerror", (error) => errors.push(error.message));
    }

    const configRoute = origin + "shared/config.js";
    await desktop.route(configRoute, (route) =>
      route.fulfill({
        contentType: "application/javascript",
        body: 'export const supabaseUrl = ""; export const supabasePublishableKey = "";',
      }),
    );
    await a.goto(origin);
    await a.getByRole("link", { name: /Running Ledger/ }).click();
    await a
      .getByText("Supabase is awaiting configuration.", { exact: false })
      .waitFor();
    assert.equal(await a.locator("#ledgerShell").isVisible(), false);
    assert.equal((await a.request.get(origin + "private-data/")).status(), 404);

    await desktop.unroute(configRoute);
    const database = { row: null, requests: 0 };
    for (const context of [desktop, phone]) {
      await context.route(origin + "shared/config.js", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `export const supabaseUrl = '${cloud}'; export const supabasePublishableKey = 'sb_publishable_synthetic';`,
        }),
      );
      await intercept(context, database);
    }

    await startLedger(a, origin);
    await login(a, "incorrect");
    await a.getByText("Sign-in failed.", { exact: false }).waitFor();
    assert.equal(database.requests, 0);
    await login(a);
    await status(a, /Ready/);
    const today = await dateOn(a);
    const data = sampleLedger(today);
    for (let week = 1; week <= 4; week++) {
      const earlier = new Date(today + "T12:00:00Z");
      earlier.setUTCDate(earlier.getUTCDate() - 7 * week);
      data.sessions.push({
        id: "synthetic-past-" + week,
        date: earlier.toISOString().slice(0, 10),
        plan: null,
        actual: {
          name: "Synthetic previous week",
          kind: "Long run",
          km: 30,
          minutes: 180,
        },
        legacy: null,
      });
    }
    const file = {
      name: "synthetic.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    };
    await nav(a, "Settings & data");
    await click(a, "Import JSON backup");
    await a.getByLabel("Running Ledger backup file").setInputFiles(file);
    await a.getByText("Backup validated.", { exact: false }).waitFor();
    await click(a, "Cancel");
    await a
      .getByRole("dialog", { name: "Import JSON backup" })
      .waitFor({ state: "hidden" });
    assert.equal(database.row, null);

    // Refocus can start a cloud read before the user even opens the import dialog.
    const readBarrier = Promise.withResolvers();
    database.readBarrier = readBarrier.promise;
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await status(a, "Synchronising…");
    await click(a, "Import JSON backup");
    const importDialog = a.getByRole("dialog", { name: "Import JSON backup" });
    const picker = a.waitForEvent("filechooser");
    await a.getByLabel("Running Ledger backup file").click();
    const chooser = await picker;
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await chooser.setFiles(file);
    await importDialog
      .getByText("Backup validated.", { exact: false })
      .waitFor();
    assert.equal(
      await importDialog
        .getByRole("button", { name: "Replace ledger" })
        .isEnabled(),
      false,
    );
    assert.equal(database.row, null);

    // A changed cloud copy rerenders Settings but must leave the backup selection intact.
    database.row = { version: crypto.randomUUID(), data: emptyLedger() };
    readBarrier.resolve();
    delete database.readBarrier;
    await importDialog
      .getByText("Backup validated.", { exact: false })
      .waitFor();
    await click(a, "Replace ledger");
    await status(a, "Saved to cloud");
    assert.deepEqual(database.row.data, readBackup(data));

    await a.reload();
    await status(a, "Saved to cloud");
    await nav(a, "Settings & data");
    assert.deepEqual(
      JSON.parse(await download(a, "Export JSON backup")),
      readBackup(data),
    );

    await nav(a, "Planner");
    assert.deepEqual(
      await a
        .getByRole("row")
        .filter({ hasText: "Distance (km)" })
        .locator("td")
        .allTextContents(),
      ["Distance (km)", "21", "19", "22"],
    );
    assert.deepEqual(
      await a
        .getByRole("row")
        .filter({ hasText: "Sub-T (min)" })
        .locator("td")
        .allTextContents(),
      ["Sub-T (min)", "30", "25", "25"],
    );
    await click(a, "Month");
    assert.equal(await a.locator(".monthcell").count(), 42);
    await click(a, "4 weeks");
    await a
      .getByRole("columnheader", { name: "Recorded km", exact: true })
      .waitFor();
    await click(a, "Week");

    await nav(a, "Training analysis");
    await a
      .locator(".kpi-label")
      .getByText("4-week average", { exact: true })
      .waitFor();
    assert.equal(
      await a.locator(".kpis .metric").first().textContent(),
      "30 km",
    );
    assert.equal(await a.locator(".kpis .metric").nth(2).textContent(), "100%");
    assert.equal(
      await a.locator(".kpis .metric").nth(3).textContent(),
      "4 weeks",
    );
    await a.locator("#analysisMode").selectOption("actual");
    await nav(a, "Fitness & races");
    await a.getByText("19:50", { exact: true }).first().waitFor();
    assert.equal(
      await a.locator(".kpis .metric").first().textContent(),
      "19:50",
    );
    await a.getByText("Easy-run efficiency", { exact: true }).waitFor();
    await a.getByText("Synthetic quality", { exact: true }).waitFor();
    await click(a, "Add race");
    await a.getByLabel("Race name").fill("Synthetic race registration");
    await a.getByLabel("Race category").selectOption("10k");
    await a.getByLabel("Recorded distance", { exact: false }).fill("10.2");
    await a.getByLabel("Result", { exact: false }).fill("41:13");
    await click(a, "Save race");
    await status(a, "Saved to cloud");
    assert.equal(
      await a.locator(".kpis .metric").nth(1).textContent(),
      "41:13",
    );

    await nav(a, "Workouts");
    await click(a, "Schedule");
    await a.getByLabel("Date", { exact: true }).fill(today);
    await click(a, "Add to plan");
    await status(a, "Saved to cloud");
    const scheduled = database.row.data.sessions.at(-1);
    const moveTo = await a
      .locator("[data-day]")
      .evaluateAll(
        (days, date) =>
          days.find((day) => day.dataset.day !== date).dataset.day,
        today,
      );
    await a
      .locator(`[data-session="${scheduled.id}"]`)
      .dragTo(a.locator(`[data-day="${moveTo}"]`));
    await status(a, "Saved to cloud");
    assert.equal(database.row.data.sessions.at(-1).date, moveTo);

    await nav(a, "Training blocks");
    await click(a, "New block");
    await a.getByLabel("Block name").fill("Synthetic block");
    await click(a, "Save block");
    await status(a, "Saved to cloud");
    await nav(a, "Settings & data");
    const exported = JSON.parse(await download(a, "Export JSON backup"));
    assert.equal(exported.sessions.length, 8);
    assert.equal(exported.blocks[0].name, "Synthetic block");
    assert.match(await download(a, "Export CSV"), /Synthetic easy run/);

    await startLedger(b, origin);
    await login(b);
    await status(b, "Saved to cloud");
    assert.equal(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await b.getByText("Synthetic easy run", { exact: true }).waitFor();

    await b.locator("#weekNote").fill("Device B note");
    await nav(a, "Planner");
    await a.locator("#weekNote").fill("Device A note");
    await click(a, "Save note");
    await status(a, "Saved to cloud");
    await click(b, "Save note");
    await status(b, /Another device/);
    await phone.setOffline(true);
    await status(b, /Offline with a save conflict/);
    assert.equal(
      await b.getByRole("button", { name: "Use cloud copy" }).isEnabled(),
      false,
    );
    await phone.setOffline(false);
    await status(b, /Another device/);
    assert.equal(Object.values(database.row.data.notes)[0], "Device A note");
    assert.equal(
      Object.values(JSON.parse(await download(b, "Export backup")).notes)[0],
      "Device B note",
    );
    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Use cloud copy");
    await status(b, "Saved to cloud");
    assert.equal(await b.locator("#weekNote").inputValue(), "Device A note");

    database.failWrite = true;
    await a.locator("#weekNote").fill("Retained after failure");
    await click(a, "Save note");
    await status(a, /Save failed/);
    assert.equal(
      await a.locator("#weekNote").inputValue(),
      "Retained after failure",
    );
    database.failWrite = false;
    await click(a, "Retry");
    await status(a, "Saved to cloud");
    await b.evaluate(() => dispatchEvent(new Event("focus")));
    await b.waitForFunction(
      () =>
        document.getElementById("weekNote").value === "Retained after failure",
    );

    await b.locator("#weekNote").fill("Explicit replacement");
    await a.locator("#weekNote").fill("Another cloud edit");
    await click(a, "Save note");
    await status(a, "Saved to cloud");
    await click(b, "Save note");
    await status(b, /Another device/);
    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Keep this device’s copy");
    await status(b, "Saved to cloud");
    assert.equal(
      Object.values(database.row.data.notes)[0],
      "Explicit replacement",
    );
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await a.waitForFunction(
      () =>
        document.getElementById("weekNote").value === "Explicit replacement",
    );

    database.loseResponse = true;
    await a.locator("#weekNote").fill("Acknowledgement lost");
    await click(a, "Save note");
    await status(a, /Save failed/);
    const acceptedVersion = database.row.version;
    await click(a, "Retry");
    await status(a, "Saved to cloud");
    assert.equal(database.row.version, acceptedVersion);

    await phone.setOffline(true);
    await status(b, /Offline/);
    await click(b, "New session");
    assert.equal(await b.locator("#modal").isVisible(), false);
    await phone.setOffline(false);
    await status(b, "Saved to cloud");

    await a.reload();
    await status(a, "Saved to cloud");
    assert.equal(
      await a.locator("#weekNote").inputValue(),
      "Acknowledgement lost",
    );
    await click(a, "Sign out");
    await a.getByRole("button", { name: "Sign in", exact: true }).waitFor();
    assert.equal(await a.locator("#ledgerShell").isVisible(), false);
    assert.equal(await a.locator("#main").textContent(), "");
    assert.equal(
      await a.evaluate(() =>
        localStorage.getItem("personal-tools-supabase-auth"),
      ),
      null,
    );
    assert.equal(await b.locator("#ledgerShell").isVisible(), true);
    assert.deepEqual(errors, []);
  },
);

test(
  "Weekly Life Planner preserves legacy backups, shares sign-in, and isolates cloud data",
  { timeout: 90000 },
  async (t) => {
    const origin = await serveArtifact(t);
    const browser = await chromium.launch({
      executablePath: process.env.LEDGER_CHROME,
    });
    t.after(() => browser.close());
    const desktop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const phone = await browser.newContext(devices["iPhone 13"]);
    const a = await desktop.newPage();
    const b = await phone.newPage();
    const running = { version: crypto.randomUUID(), data: emptyLedger() };
    const database = {
      row: structuredClone(running),
      weekly: null,
      requests: 0,
    };
    for (const context of [desktop, phone]) {
      await context.route(origin + "shared/config.js", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `export const supabaseUrl = '${cloud}'; export const supabasePublishableKey = 'sb_publishable_synthetic';`,
        }),
      );
      await intercept(context, database);
    }
    for (const page of [a, b]) page.setDefaultTimeout(7500);

    await a.goto(origin);
    await a.getByRole("link", { name: /Weekly Life Planner/ }).click();
    await a.getByRole("button", { name: "Sign in" }).waitFor();
    assert.equal(await a.locator("#planner").isVisible(), false);
    assert.equal(database.requests, 0);
    await login(a);
    await status(a, /Ready/);
    const today = await dateOn(a);
    const week = monday(today);
    const earlier = new Date(week + "T12:00:00Z");
    earlier.setUTCDate(earlier.getUTCDate() - 7);
    const past = earlier.toISOString().slice(0, 10);
    const plan = blankWeek();
    const previous = blankWeek();
    const template = blankWeek();
    plan[0].fill("synthetic-area", 12, 16);
    previous[3].fill("synthetic-area", 40, 48);
    template[2].fill("synthetic-area", 24, 36);
    const legacy = {
      categories: [
        {
          id: "synthetic-area",
          name: "Synthetic activity",
          color: "#b1d6c3",
          target: 2,
          rule: "min",
        },
        {
          id: "synthetic-other",
          name: "Synthetic second area",
          color: "#e5acd1",
          target: null,
          rule: "none",
        },
      ],
      template,
      weeks: { [week]: plan, [past]: previous },
      active: week,
    };
    const file = {
      name: "synthetic-legacy-planner.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(legacy)),
    };

    const delayedRead = Promise.withResolvers();
    database.readBarrier = delayedRead.promise;
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await status(a, "Synchronising…");
    await click(a, "Import JSON backup");
    const dialog = a.getByRole("dialog", { name: "Import JSON backup" });
    await dialog
      .getByLabel("Weekly Life Planner backup file")
      .setInputFiles(file);
    await dialog.getByText("Backup validated.", { exact: false }).waitFor();
    assert.equal(
      await dialog.getByRole("button", { name: "Replace planner" }).isEnabled(),
      false,
    );
    assert.equal(database.weekly, null);
    delayedRead.resolve();
    delete database.readBarrier;
    await click(a, "Replace planner");
    await status(a, "Saved to cloud");
    assert.deepEqual(database.weekly.data, readPlanner(legacy));
    assert.deepEqual(database.row, running);

    await a.reload();
    await status(a, "Saved to cloud");
    assert.deepEqual(
      JSON.parse(await download(a, "Export JSON backup")),
      legacy,
    );
    assert.equal(await a.locator("#allocated").textContent(), "1h");
    assert.equal(await a.locator("#free").textContent(), "167h");
    assert.equal(
      await a.locator("#hrs-synthetic-area").getAttribute("class"),
      "hours bad",
    );
    await click(a, "Previous week");
    assert.equal(await a.locator("#date").inputValue(), past);
    assert.equal(await a.locator("#allocated").textContent(), "2h");
    await a.reload();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#date").inputValue(), past);
    assert.equal(database.weekly.data.active, week);
    await click(a, "Next week");

    await a.getByText("Edit areas and targets", { exact: true }).click();
    const area = a
      .locator("fieldset")
      .filter({ hasText: "Synthetic activity" });
    await area.getByLabel("Daily target type").selectOption("min");
    await area.getByLabel("Daily target hours").fill("1");
    await area.getByLabel("Daily target hours").press("Tab");
    await status(a, "Saved to cloud");
    assert.match(
      await a.locator("#daily-synthetic-area").textContent(),
      /Monday: 1h/,
    );
    assert.match(
      await a.locator("#daily-synthetic-area").getAttribute("class"),
      /good/,
    );

    const block = a.locator("#col0 .block");
    await block.scrollIntoViewIfNeeded();
    const moveFrom = await block.boundingBox();
    const nextDay = await a.locator("#col1").boundingBox();
    await a.mouse.move(moveFrom.x + 10, moveFrom.y + moveFrom.height / 2);
    await a.mouse.down();
    await a.mouse.move(nextDay.x + 10, moveFrom.y + moveFrom.height / 2 + 22, {
      steps: 4,
    });
    await a.mouse.up();
    await status(a, "Saved to cloud");
    assert.equal(database.weekly.data.weeks[week][0].filter(Boolean).length, 0);
    assert.equal(database.weekly.data.weeks[week][1].filter(Boolean).length, 4);
    const handle = a.locator("#col1 .resize.bottom");
    const edge = await handle.boundingBox();
    await a.mouse.move(edge.x + 12, edge.y + edge.height / 2);
    await a.mouse.down();
    await a.mouse.move(edge.x + 12, edge.y + edge.height / 2 + 22, {
      steps: 3,
    });
    await a.mouse.up();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#allocated").textContent(), "1.5h");

    const emptyDay = a.locator("#col2");
    await emptyDay.click({ position: { x: 8, y: 120 } });
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#allocated").textContent(), "1.75h");
    await click(a, "Eraser");
    await emptyDay.locator(".block").click();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#allocated").textContent(), "1.5h");

    a.once("dialog", (native) => native.accept());
    await click(a, "Save as template");
    await status(a, "Saved to cloud");
    await click(a, "Next week");
    a.once("dialog", (native) => native.accept());
    await click(a, "Clear week");
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#allocated").textContent(), "0h");
    a.once("dialog", (native) => native.accept());
    await click(a, "Apply template");
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#allocated").textContent(), "1.5h");

    await a.getByRole("link", { name: "Running Ledger" }).click();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#loginForm").isVisible(), false);
    await a.getByRole("link", { name: "Personal Tools" }).click();
    await a.getByRole("link", { name: /Weekly Life Planner/ }).click();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#loginForm").isVisible(), false);
    assert.deepEqual(database.row, running);

    await b.goto(origin + "weekly/");
    await login(b);
    await status(b, "Saved to cloud");
    assert.equal(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(await b.locator("#allocated").textContent(), "1.5h");

    await a.locator("#day").selectOption("2");
    await a.locator("#start").fill("11:00");
    await a.locator("#end").fill("12:00");
    await click(a, "Allocate time");
    await status(a, "Saved to cloud");
    await b.evaluate(() => document.getElementById("form").requestSubmit());
    await status(b, /Another device/);
    b.once("dialog", (native) => native.accept());
    await click(b, "Use cloud copy");
    await status(b, "Saved to cloud");
    assert.equal(await b.locator("#allocated").textContent(), "2.5h");

    database.failWrite = true;
    await b.locator("#day").selectOption("4");
    await b.locator("#start").fill("08:00");
    await b.locator("#end").fill("09:00");
    await click(b, "Allocate time");
    await status(b, /Save failed/);
    assert.equal(await b.locator("#allocated").textContent(), "3.5h");
    database.failWrite = false;
    await click(b, "Retry");
    await status(b, "Saved to cloud");
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await a.waitForFunction(
      () => document.getElementById("allocated").textContent === "3.5h",
    );
    assert.deepEqual(database.row, running);

    await click(b, "Sign out");
    await b.getByRole("button", { name: "Sign in" }).waitFor();
    assert.equal(await b.locator("#calendar").textContent(), "");
  },
);

test(
  "Strength Log rotates from history, syncs drafts, and isolates the other apps",
  { timeout: 90000 },
  async (t) => {
    const origin = await serveArtifact(t);
    const browser = await chromium.launch({
      executablePath: process.env.LEDGER_CHROME,
    });
    t.after(() => browser.close());
    const desktop = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const phone = await browser.newContext(devices["iPhone 13"]);
    const a = await desktop.newPage();
    const b = await phone.newPage();
    const running = { version: crypto.randomUUID(), data: emptyLedger() };
    const weekly = {
      version: crypto.randomUUID(),
      data: { marker: "synthetic weekly" },
    };
    const database = {
      row: structuredClone(running),
      weekly: structuredClone(weekly),
      strength: null,
      requests: 0,
    };
    for (const context of [desktop, phone]) {
      await context.route(origin + "shared/config.js", (route) =>
        route.fulfill({
          contentType: "application/javascript",
          body: `export const supabaseUrl = '${cloud}'; export const supabasePublishableKey = 'sb_publishable_synthetic';`,
        }),
      );
      await intercept(context, database);
    }
    for (const page of [a, b]) page.setDefaultTimeout(7500);

    const workout = (type, id, date, saved) => ({
      id,
      type,
      date,
      saved,
      note: "Synthetic strength note",
      exercises: strengthPlan[type].ex.map(([id], index) => ({
        id,
        sets: index === 0 ? [{ load: "15.5", reps: "10", done: true }] : [],
      })),
    });
    const fourth = workout(
      "4",
      "synthetic-fourth",
      "2025-01-21",
      "2025-01-22T11:00:00Z",
    );
    const second = workout(
      "2",
      "synthetic-second",
      "2025-01-10",
      "2025-07-14T11:00:00Z",
    );
    const draft = workout("3", "synthetic-draft", "2025-01-30", "");
    draft.exercises[1].sets.push({ load: "", reps: "", done: false });
    const legacy = {
      version: 1,
      program: "four-day-strength",
      exported: "2025-09-10T00:00:00Z",
      sessions: [fourth, second],
      draft,
    };
    const file = {
      name: "synthetic-four-day.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(legacy)),
    };

    await a.goto(origin);
    await a.getByRole("link", { name: /Strength Log/ }).click();
    const manifestUrl = new URL("strength/manifest.webmanifest", origin);
    const manifest = await (await a.request.get(manifestUrl.href)).json();
    const startUrl = new URL(manifest.start_url, manifestUrl);
    assert.equal(
      new URL(manifest.id, startUrl.origin).href,
      origin + "strength/",
    );
    assert.equal(new URL(manifest.scope, manifestUrl).href, startUrl.href);
    await a.getByRole("button", { name: "Sign in" }).waitFor();
    assert.equal(await a.locator("#shell").isVisible(), false);
    assert.equal(database.requests, 0);
    await login(a);
    await status(a, /Ready/);
    assert.equal(await a.locator("#nextWorkout").textContent(), "Workout A");
    assert.equal(
      await a.locator("#lastWorkout").textContent(),
      "No completed workouts yet",
    );
    await a
      .locator(".rotation")
      .getByText("Barbell back squats · 4 × 5", { exact: true })
      .waitFor();

    assert.deepEqual(await a.locator(".session b").allTextContents(), [
      "Workout A",
      "Workout B",
    ]);
    assert.equal(await a.locator(".rotation-exercises li").count(), 7);
    await click(a, "Start suggested workout");
    await status(a, "Saved to cloud");
    assert.equal(database.strength.data.draft.type, "A");
    a.once("dialog", (dialog) => dialog.accept());
    await click(a, "Discard");
    await status(a, "Saved to cloud");
    assert.deepEqual(database.strength.data, emptyStrength());

    const delayedRead = Promise.withResolvers();
    database.readBarrier = delayedRead.promise;
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await status(a, "Synchronising…");
    await click(a, "Data");
    await click(a, "Import backup (.json)");
    const importDialog = a.getByRole("dialog", { name: "Import JSON backup" });
    await importDialog
      .getByLabel("Strength Log backup file")
      .setInputFiles(file);
    await importDialog
      .getByText("Backup validated", { exact: false })
      .waitFor();
    assert.equal(
      await importDialog
        .getByRole("button", { name: "Merge backup" })
        .isEnabled(),
      false,
    );
    delayedRead.resolve();
    delete database.readBarrier;
    await click(a, "Merge backup");
    await status(a, "Saved to cloud");
    assert.deepEqual(database.strength.data, {
      sessions: legacy.sessions,
      draft: legacy.draft,
    });
    assert.equal(
      await a.locator("#lastWorkout").textContent(),
      "Day 4 · Lower & upper · 21 Jan 2025",
    );
    assert.equal(await a.locator("#nextWorkout").textContent(), "Workout A");
    await a
      .locator(".rotation")
      .getByRole("button", { name: /Resume Day 3/ })
      .waitFor();
    assert.deepEqual(database.row, running);
    assert.deepEqual(database.weekly, weekly);

    await b.goto(origin + "strength/");
    await login(b);
    await status(b, "Saved to cloud");
    assert.equal(
      await b.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    assert.equal(
      await a.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await b.getByRole("button", { name: /Resume Day 3/ }).click();
    await b.getByLabel("Hip thrusts set 1 load").fill("32.5");
    await b.getByLabel("Hip thrusts set 1 Reps", { exact: true }).fill("8");
    await b
      .getByLabel("Session notes", { exact: false })
      .fill("Synthetic changed draft");
    await status(b, "Saved to cloud");
    await b.getByRole("button", { name: "+ Set", exact: true }).first().click();
    await status(b, "Saved to cloud");
    assert.equal(database.strength.data.draft.exercises[0].sets.length, 2);
    await click(b, "− Last set");
    await status(b, "Saved to cloud");
    await b.reload();
    await status(b, "Saved to cloud");
    await b.getByRole("button", { name: /Resume Day 3/ }).click();
    assert.equal(
      await b.getByLabel("Hip thrusts set 1 load").inputValue(),
      "32.5",
    );
    assert.equal(
      await b
        .getByLabel("Hip thrusts set 1 Reps", { exact: true })
        .inputValue(),
      "8",
    );

    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await status(a, "Saved to cloud");
    await a.getByRole("button", { name: /Resume Day 3/ }).click();
    assert.equal(
      await a.getByLabel("Session notes", { exact: false }).inputValue(),
      "Synthetic changed draft",
    );

    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Save workout");
    await status(b, "Saved to cloud");
    await click(b, "Train");
    assert.equal(
      await b.locator("#lastWorkout").textContent(),
      "Day 3 · Lower body · 30 Jan 2025",
    );
    assert.equal(await b.locator("#nextWorkout").textContent(), "Workout A");
    assert.equal(database.strength.data.draft, null);
    await click(b, "Progress");
    await b.getByLabel("Exercise", { exact: true }).selectOption("hip-thrust");
    await b.getByRole("img", { name: "Progress chart in kg" }).waitFor();
    await b.getByText("32.5 kg", { exact: true }).waitFor();

    await a
      .getByRole("navigation", { name: "Strength Log" })
      .getByRole("button", { name: "History" })
      .click();
    await a.evaluate(() => dispatchEvent(new Event("focus")));
    await status(a, "Saved to cloud");
    await a.locator('[data-detail="synthetic-draft"]').click();
    await click(a, "Edit workout");
    await a.getByLabel("Workout date").fill("2025-01-01");
    a.once("dialog", (dialog) => dialog.accept());
    await click(a, "Save workout");
    await status(a, "Saved to cloud");
    await click(a, "Train");
    assert.equal(await a.locator("#nextWorkout").textContent(), "Workout A");
    await a
      .getByRole("navigation", { name: "Strength Log" })
      .getByRole("button", { name: "History" })
      .click();
    await a.locator('[data-detail="synthetic-fourth"]').click();
    a.once("dialog", (dialog) => dialog.accept());
    await click(a, "Delete");
    await status(a, "Saved to cloud");
    await click(a, "Train");
    assert.equal(
      await a.locator("#lastWorkout").textContent(),
      "Day 2 · Upper body · 10 Jan 2025",
    );
    assert.equal(await a.locator("#nextWorkout").textContent(), "Workout B");

    await a.locator('.session[data-start="A"]').click();
    await status(a, "Saved to cloud");
    assert.equal(
      await a.getByLabel("Barbell back squats set 1 load").inputValue(),
      "",
    );
    assert.equal(
      await a
        .getByLabel("Barbell back squats set 1 Reps", { exact: true })
        .inputValue(),
      "5",
    );

    await b.goto(origin + "strength/");
    await status(b, "Saved to cloud");
    await b.getByRole("button", { name: /Resume Workout A/ }).click();
    await a
      .getByLabel("Session notes", { exact: false })
      .fill("Synthetic edit from device A");
    await status(a, "Saved to cloud");
    await b.evaluate(() => {
      const field = document.getElementById("note");
      field.value = "Synthetic stale draft note";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await status(b, /Another device/);
    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Use cloud copy");
    await status(b, "Saved to cloud");
    assert.equal(
      await b.getByLabel("Session notes", { exact: false }).inputValue(),
      "Synthetic edit from device A",
    );

    database.failWrite = true;
    await b.getByLabel("Barbell back squats set 1 load").fill("37.5");
    await status(b, /Save failed/);
    const recovered = JSON.parse(await download(b, "Export backup"));
    assert.equal(
      recovered.draft.exercises.find(
        (exercise) => exercise.id === "barbell-back-squat",
      ).sets[0].load,
      "37.5",
    );
    database.failWrite = false;
    await click(b, "Retry");
    await status(b, "Saved to cloud");
    assert.equal(
      database.strength.data.draft.exercises.find(
        (exercise) => exercise.id === "barbell-back-squat",
      ).sets[0].load,
      "37.5",
    );

    await click(b, "Data");
    const csv = await download(b, "Export workout sets (.csv)");
    assert.match(csv, /synthetic-second/);
    assert.doesNotMatch(csv, /synthetic-fourth/);
    assert.doesNotMatch(csv, /37\.5/);
    assert.deepEqual(database.row, running);
    assert.deepEqual(database.weekly, weekly);

    await click(b, "Train");
    await b.getByRole("button", { name: /Resume Workout A/ }).click();
    await b.getByLabel("Complete Barbell back squats set 1").check();
    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Save workout");
    await status(b, "Saved to cloud");
    await click(b, "Train");
    assert.equal(await b.locator("#nextWorkout").textContent(), "Workout B");
    await click(b, "Start suggested workout");
    await status(b, "Saved to cloud");
    assert.equal(database.strength.data.draft.exercises.length, 6);
    await b.getByLabel("Complete Romanian deadlifts set 1").check();
    b.once("dialog", (dialog) => dialog.accept());
    await click(b, "Save workout");
    await status(b, "Saved to cloud");
    await click(b, "Train");
    assert.equal(await b.locator("#nextWorkout").textContent(), "Workout A");

    await click(b, "Sign out");
    await b.getByRole("button", { name: "Sign in" }).waitFor();
    assert.equal(await b.locator("#app").textContent(), "");
    await a.getByRole("link", { name: "Personal Tools" }).click();
    await a.getByRole("link", { name: /Running Ledger/ }).click();
    await status(a, "Saved to cloud");
    assert.equal(await a.locator("#loginForm").isVisible(), false);
  },
);
