const { test, expect } = require("/home/archfish/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/test");

test.use({ launchOptions: { executablePath: "/usr/bin/chromium" }, viewport: { width: 1440, height: 1000 } });

test("static Pages build runs without the Rust HTTP API", async ({ page }) => {
  const consoleErrors = [];
  const apiRequests = [];
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("request", request => {
    // Only this site's own API counts; the character preview is rendered by the FO2 art server.
    const url = new URL(request.url());
    if (url.origin === "http://127.0.0.1:4173" && url.pathname.startsWith("/api/")) apiRequests.push(request.url());
  });

  await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-runtime", "static");
  await expect(page.locator("#api-status")).toHaveClass(/online/, { timeout: 30000 });
  await expect(page.locator("#summary-state .stat-card")).toHaveCount(5);
  await expect(page.locator("#tab-encounter")).toHaveCount(0);
  await expect(page.locator("#panel-encounter")).toHaveCount(0);

  await page.locator("#tab-explorer").click();
  await expect(page.locator("#entity-list .entity-card").first()).toBeVisible();
  await page.locator("#entity-list .entity-card").first().click();
  await expect(page.locator("#detail-dialog")).toBeVisible();
  await page.locator("[data-close-dialog]").click();

  await page.locator("#tab-build").click();
  await expect(page.locator("#build-live-status")).toContainText(/Build valid|Valid/, { timeout: 30000 });
  await expect(page.locator("#build-result")).not.toHaveClass(/result-placeholder/);
  const visibleLoadoutTabs = page.locator(".loadout-tabs button:visible");
  const loadoutTabsBox = await page.locator(".loadout-tabs").boundingBox();
  const lastVisibleTabBox = await visibleLoadoutTabs.last().boundingBox();
  expect(Math.abs(lastVisibleTabBox.x + lastVisibleTabBox.width - loadoutTabsBox.x - loadoutTabsBox.width)).toBeLessThan(2);

  const normalSlotHeight = (await page.locator('[data-slot="face"]').boundingBox()).height;
  const normalBoardHeight = (await page.locator("#loadout-equipment").boundingBox()).height;
  const normalFormHeight = (await page.locator("#build-form").boundingBox()).height;
  await page.locator(".yokou-toggle").click();
  await expect(page.locator("#yokou-mode")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-yokou-mode", "true");
  const compactSlotHeight = (await page.locator('[data-slot="face"]').boundingBox()).height;
  const compactBoardHeight = (await page.locator("#loadout-equipment").boundingBox()).height;
  const compactFormBox = await page.locator("#build-form").boundingBox();
  const compactFormHeight = compactFormBox.height;
  expect(compactSlotHeight).toBeLessThan(normalSlotHeight);
  expect(compactBoardHeight).toBeLessThan(normalBoardHeight * 0.85);
  expect(compactFormHeight).toBeLessThan(normalFormHeight * 0.75);
  expect(compactFormBox.y + compactFormBox.height).toBeLessThanOrEqual(1000);
  const compactResultBox = await page.locator("#build-result").boundingBox();
  expect(compactResultBox.y + compactResultBox.height).toBeLessThanOrEqual(1000);
  const compactEquipmentGrid = await page.locator("#loadout-equipment").evaluate(board => {
    const styles = getComputedStyle(board);
    return {
      columns: styles.gridTemplateColumns.split(" ").length,
      rows: styles.gridTemplateRows.split(" ").length
    };
  });
  // Two slot columns either side of the character figure, three armor rows plus the weapon row.
  expect(compactEquipmentGrid).toEqual({ columns: 5, rows: 4 });
  const buffGroupBox = await page.locator(".active-effect-group").first().boundingBox();
  const petGroupBox = await page.locator(".active-effect-group").nth(1).boundingBox();
  expect(Math.abs(buffGroupBox.y - petGroupBox.y)).toBeLessThan(2);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("#yokou-mode")).toBeChecked();
  await page.locator("#tab-build").click();
  await page.locator(".yokou-toggle").click();
  await expect(page.locator("#yokou-mode")).not.toBeChecked();

  const relicBox = await page.locator('[data-slot="relic"]').boundingBox();
  const mountBox = await page.locator('[data-slot="mount"]').boundingBox();
  const guildBox = await page.locator('[data-slot="guild"]').boundingBox();
  const factionBox = await page.locator('[data-slot="faction"]').boundingBox();
  expect(relicBox.y).toBeLessThan(guildBox.y);
  expect(mountBox.y).toBeLessThan(factionBox.y);

  const assertRequiredLevelThenName = async locator => {
    const entries = await locator.evaluateAll(rows => rows.map(row => ({
      level: Number(row.dataset.requiredLevel),
      name: row.dataset.displayName
    })));
    expect(entries.length).toBeGreaterThan(1);
    for (let index = 1; index < entries.length; index += 1) {
      const previous = entries[index - 1];
      const current = entries[index];
      expect(current.level > previous.level || (current.level === previous.level && current.name >= previous.name)).toBeTruthy();
    }
  };

  await page.locator('[data-slot="face"]').click();
  await expect(page.locator("#picker-results .picker-item").first()).toBeVisible({ timeout: 30000 });
  await assertRequiredLevelThenName(page.locator("#picker-results .picker-item"));
  await page.locator("[data-close-picker]").click();

  await page.locator('[data-effect-role="buff"][data-effect-index="0"]').click();
  await expect(page.locator("#skill-picker-results .picker-item").first()).toBeVisible({ timeout: 30000 });
  await assertRequiredLevelThenName(page.locator("#skill-picker-results .picker-item"));
  await page.locator("#skill-picker-search").fill("Manhole Manifest");
  await expect(page.locator('[data-pick-skill="manhole-manifest-1st-edition-2848"]')).toBeVisible({ timeout: 30000 });
  await page.locator("[data-close-skill-picker]").click();

  // Stat points are added through the in-game style "Add <stat>" dialog and cleared with the red reset button.
  // The dialog edits the new total (current total » new total); Apply names the change and is off at zero.
  const setAttributePoints = async (attribute, allocatedTarget) => {
    await page.locator(`[data-attribute-edit="${attribute}"]`).click();
    await expect(page.locator("#attribute-dialog")).toBeVisible();
    const allocated = Number(await page.locator(`#build-${attribute}`).inputValue());
    const total = Number((await page.locator("#attribute-dialog-current").textContent()).replace(/,/g, ""));
    await page.locator("#attribute-dialog-input").fill(String(total + allocatedTarget - allocated));
    const apply = page.locator("#attribute-dialog-apply");
    if (await apply.isEnabled()) await apply.click();
    else await page.locator("#attribute-dialog [data-close-attribute]").last().click();
    await expect(page.locator("#attribute-dialog")).toBeHidden();
  };
  page.on("dialog", dialog => { throw new Error(`Unexpected native dialog: ${dialog.message()}`); });
  await page.locator("#build-progression").selectOption("spawn");
  await page.locator("#build-level").fill("1");
  await setAttributePoints("stamina", 1);
  await page.locator("#reset-attributes").click();
  await expect(page.locator("#reset-dialog")).toBeVisible();
  await expect(page.locator("#reset-dialog-points")).toHaveText("1");
  await page.locator("#reset-dialog .button.secondary[data-close-reset]").click();
  await expect(page.locator("#reset-dialog")).toBeHidden();
  await expect(page.locator("#build-stamina")).toHaveValue("1");
  await page.locator("#reset-attributes").click();
  await page.locator('#reset-dialog [value="reset"]').click();
  await expect(page.locator("#reset-dialog")).toBeHidden();
  for (const attribute of ["stamina", "strength", "agility", "intellect"]) {
    await expect(page.locator(`#build-${attribute}`)).toHaveValue("0");
  }
  await expect(page.locator("#points-unassigned")).toHaveText("2");
  await expect(page.locator("#build-total-stamina")).toHaveText("20");

  // Game-style controls: available points, current » new total, +N / Max, and "Apply (+N)".
  await page.locator('[data-attribute-edit="stamina"]').click();
  await expect(page.locator("#attribute-dialog-title")).toHaveText("Add Stamina");
  await expect(page.locator("#attribute-dialog-available")).toHaveText("2");
  await expect(page.locator("#attribute-dialog-current")).toHaveText("20");
  await expect(page.locator("#attribute-dialog-input")).toHaveValue("20");
  await expect(page.locator("#attribute-dialog-apply")).toBeDisabled();
  await page.locator("#attribute-dialog .attribute-quick [data-attribute-step='1']").click();
  await expect(page.locator("#attribute-dialog-input")).toHaveValue("21");
  await expect(page.locator("#attribute-dialog-apply")).toHaveText("Apply (+1)");
  await page.locator("#attribute-dialog [data-attribute-max]").click();
  await expect(page.locator("#attribute-dialog-input")).toHaveValue("22");
  await expect(page.locator("#attribute-dialog-apply")).toHaveText("Apply (+2)");
  await expect(page.locator("#attribute-dialog .attribute-quick [data-attribute-step='10']")).toBeDisabled();
  await page.locator("#attribute-dialog-apply").click();
  await expect(page.locator("#attribute-dialog")).toBeHidden();
  await expect(page.locator("#build-stamina")).toHaveValue("2");
  await expect(page.locator("#points-unassigned")).toHaveText("0");
  await expect(page.locator("#build-total-stamina")).toHaveText("22");

  // Lowering is allowed down to zero allocated points, and Apply then shows the negative change.
  await page.locator('[data-attribute-edit="stamina"]').click();
  await expect(page.locator("#attribute-dialog-current")).toHaveText("22");
  await page.locator("#attribute-dialog-input").fill("5");
  await expect(page.locator("#attribute-dialog-apply")).toHaveText("Apply (−2)");
  await page.locator("#attribute-dialog-apply").click();
  await expect(page.locator("#build-stamina")).toHaveValue("0");
  await expect(page.locator("#build-total-stamina")).toHaveText("20");

  // With no points left, another stat cannot be raised.
  await setAttributePoints("stamina", 2);
  await page.locator('[data-attribute-edit="strength"]').click();
  await expect(page.locator("#attribute-dialog-available")).toHaveText("0");
  await expect(page.locator("#attribute-dialog .attribute-change [data-attribute-step='1']")).toBeDisabled();
  await expect(page.locator("#attribute-dialog [data-attribute-max]")).toBeDisabled();
  await page.locator("#attribute-dialog-input").fill("99");
  await expect(page.locator("#attribute-dialog-apply")).toBeDisabled();
  await page.locator("#attribute-dialog [data-close-attribute]").last().click();
  await expect(page.locator("#build-strength")).toHaveValue("0");

  await page.locator("#build-level").fill("10");
  await setAttributePoints("stamina", 15);
  await setAttributePoints("strength", 5);
  await page.locator("#build-level").fill("1");
  await expect(page.locator("#build-stamina")).toHaveValue("2");
  await expect(page.locator("#build-strength")).toHaveValue("0");
  await expect(page.locator("#points-unassigned")).toHaveText("0");

  await page.locator("#build-form .advanced-editor summary").click();
  await page.locator("#copy-build-code").click();
  const buildCode = await page.locator("#build-code").inputValue();
  const compactPayload = JSON.parse(Buffer.from(buildCode, "base64url").toString("utf8"));
  const verboseV1Code = Buffer.from(JSON.stringify({ v: 1, build: JSON.parse(await page.locator("#build-json").inputValue()) }), "utf8").toString("base64url");
  expect(compactPayload[0]).toBe(2);
  expect(buildCode.length).toBeLessThan(100);
  expect(buildCode.length).toBeLessThan(verboseV1Code.length / 2);
  await page.locator("#build-level").fill("10");
  await page.locator("#build-code").fill(buildCode);
  await page.locator("#load-build-code").click();
  await expect(page.locator("#build-level")).toHaveValue("1");
  await expect(page.locator("#build-stamina")).toHaveValue("2");

  await page.locator("#tab-grinding").click();
  await expect(page.locator("#scenario-build-sync")).toBeVisible();
  await expect(page.locator('#grind-leaderboard-metric option[value="expected_coins_per_hour"]')).toHaveText("Pure coin drops per hour");
  await page.locator("#grind-leaderboard-metric").selectOption("expected_coins_per_hour");
  await page.locator("#grind-form").evaluate(form => form.requestSubmit());
  await expect(page.locator("#grind-result .leaderboard-result, #grind-result .result-error")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#grind-result .eyebrow")).toContainText("Pure coin drops/hour ranking");
  await expect(page.locator('#grind-result [data-rank-metric="expected_coins_per_hour"]')).toBeVisible();
  await expect(page.locator("#grind-result .result-header")).toContainText("61 daily-dungeon mobs excluded");
  await expect(page.locator("#grind-skill-list")).not.toContainText("Waiting for Build Lab");
  await expect(page.locator("#grind-form [data-build-slot]:visible")).toHaveCount(6);
  await expect(page.locator("#grind-loadout-summary")).toContainText("Shared build · Level 1");
  await expect(page.locator("#grind-auto-recovery")).toBeChecked();
  await expect(page.locator("#grind-leaderboard-hide-unsurvivable")).toBeChecked();
  await expect(page.locator("#grind-leaderboard-spawn-cap")).toBeChecked();
  await expect(page.locator("#grind-leaderboard-seasonal")).toBeChecked();
  await expect(page.locator("#grind-leaderboard-travel")).toHaveValue("0.5");
  await expect(page.locator("#grind-result .grinding-table th", { hasText: "Kill time" })).toBeVisible();
  await page.locator("#grind-result [data-grind-row]").first().click();
  await expect(page.locator("#detail-content")).toContainText("Kill cycle");
  await page.locator("[data-close-dialog]").click();

  expect(apiRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("legacy v1 shared build URL loads without local setup", async ({ page }) => {
  const build = {
    level: 10,
    progression: "spawn",
    allocated: { stamina: 0, strength: 20, agility: 0, intellect: 0 },
    equipment: [],
    skills: [],
    active_skill_effects: [],
    faction_notoriety: null,
    guild_level: null
  };
  const code = Buffer.from(JSON.stringify({ v: 1, build }), "utf8").toString("base64");
  await page.goto(`http://127.0.0.1:4173/?build=${encodeURIComponent(code)}#build`, { waitUntil: "networkidle" });
  await expect(page.locator("#tab-build")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#build-level")).toHaveValue("10");
  await expect(page.locator("#build-strength")).toHaveValue("20");
  await expect(page.locator("#build-code-status")).toContainText("Opened the shared build in the Shared slot");
});

test("shared build URL opens in the Shared slot once, keeps saved builds, and saves to a loadout", async ({ page }) => {
  const shared = Buffer.from(JSON.stringify({ v: 1, build: {
    level: 10, progression: "spawn", allocated: { stamina: 0, strength: 20, agility: 0, intellect: 0 },
    equipment: [], skills: [], active_skill_effects: [], faction_notoriety: null, guild_level: null
  } }), "utf8").toString("base64");
  await page.goto("http://127.0.0.1:4173/#build", { waitUntil: "networkidle" });
  await page.fill("#build-level", "42");
  await page.locator("#build-level").dispatchEvent("input");

  await page.goto(`http://127.0.0.1:4173/?build=${encodeURIComponent(shared)}#build`, { waitUntil: "networkidle" });
  await expect(page.locator("#build-level")).toHaveValue("10");
  await expect(page.locator("#build-code-status")).toContainText("Opened the shared build in the Shared slot; your builds 1–5 are unchanged (you were on build 1)");
  await expect(page.locator('#panel-build [data-build-slot="6"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('#panel-build [data-build-slot="6"]')).toBeVisible();
  expect(new URL(page.url()).searchParams.has("build")).toBe(false);

  await page.fill("#build-level", "11");
  await page.locator("#build-level").dispatchEvent("input");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("#build-level")).toHaveValue("11");
  await page.locator('#panel-build [data-build-slot="1"]').click();
  await expect(page.locator("#build-level")).toHaveValue("42");
  await expect(page.locator("#panel-build [data-save-shared]")).toBeHidden();

  await page.locator('#panel-build [data-build-slot="6"]').click();
  await expect(page.locator("#build-level")).toHaveValue("11");
  await page.locator("#panel-build [data-save-shared]").click();
  await expect(page.locator("#save-shared-dialog")).toBeVisible();
  await expect(page.locator('#save-shared-slots input[value="2"]')).toBeChecked();
  await page.locator('#save-shared-slots input[value="1"]').check();
  await expect(page.locator("#save-shared-warning")).toContainText("Build 1 will be replaced");
  await page.locator('#save-shared-slots input[value="2"]').check();
  await expect(page.locator("#save-shared-confirm")).toHaveText("Save to build 2");
  await page.locator("#save-shared-confirm").click();
  await expect(page.locator('#panel-build [data-build-slot="2"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#build-level")).toHaveValue("11");
  await expect(page.locator('#panel-build [data-build-slot="6"]')).toBeHidden();
  await page.locator('#panel-build [data-build-slot="1"]').click();
  await expect(page.locator("#build-level")).toHaveValue("42");
  await page.locator('#panel-build [data-build-slot="2"]').click();
  await expect(page.locator("#build-level")).toHaveValue("11");
});

test("compact v2 shared URL resolves item and skill IDs", async ({ page }) => {
  const payload = [2, 103, 2, 0, 0, 0, 0, [1, 0, 387], [2848], [0, 2848]];
  const code = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  expect(code.length).toBeLessThan(100);

  await page.goto(`http://127.0.0.1:4173/?build=${code}#build`, { waitUntil: "networkidle" });
  await expect(page.locator("#tab-build")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#build-level")).toHaveValue("103");
  await expect(page.locator('[data-slot="face"]')).toHaveAttribute("data-tooltip-slug", "moon-talisman-387");
  await expect(page.locator('[data-effect-role="buff"][data-effect-index="0"]')).toHaveAttribute("data-tooltip-slug", "manhole-manifest-1st-edition-2848");
  await expect(page.locator("#build-code-status")).toContainText("Opened the shared build in the Shared slot");
});

test("database v4 links import and export compatible build state", async ({ page }) => {
  const payload = {
    v: 4,
    e: [[1, 387]],
    i: [[4, 2615]],
    o: [[0, 525]],
    p: [2, 103],
    s: [22, 23, 24, 25]
  };
  const code = `v4.${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;

  await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
  await page.locator("#tab-build").click();
  await page.locator("#build-form .advanced-editor summary").click();
  await page.locator("#build-code").fill(`https://db.fantasyonline2.com/build/${code}`);
  await page.locator("#load-build-code").click();

  await expect(page.locator("#build-code-status")).toContainText("Fantasy Online 2 Database build opened in the Shared slot");
  await expect(page.locator("#build-level")).toHaveValue("103");
  await expect(page.locator("#build-progression")).toHaveValue("ascension");
  await expect(page.locator("#build-agility")).toHaveValue("2");
  await expect(page.locator("#build-strength")).toHaveValue("3");
  await expect(page.locator("#build-stamina")).toHaveValue("4");
  await expect(page.locator("#build-intellect")).toHaveValue("5");
  await expect(page.locator('[data-slot="face"]')).toHaveAttribute("data-tooltip-slug", "moon-talisman-387");
  await expect(page.locator('[data-slot="implant-left-leg"]')).toHaveAttribute("data-tooltip-slug", "alien-left-leg-implant-2615");
  await expect(page.locator('[data-slot="outfit-head"]')).toHaveAttribute("data-tooltip-slug", "acorn-warrior-helm-525");

  await page.locator("#copy-database-link").click();
  const exported = await page.locator("#build-code").inputValue();
  expect(exported.startsWith("v4.")).toBeTruthy();
  expect(JSON.parse(Buffer.from(exported.slice(3), "base64url").toString("utf8"))).toEqual(payload);
  await expect(page.locator("#build-code-status")).toContainText("Database link copied.");
});

const comparisonBuild = (weapon = "crystal-sword-654") => ({
  level: 50,
  progression: "spawn",
  allocated: { stamina: 0, strength: 98, agility: 0, intellect: 0 },
  equipment: [{ slot: "main-hand", slot_index: 0, item_slug: weapon }],
  skills: [],
  active_skill_effects: [],
  faction_notoriety: null,
  guild_level: null
});

async function openBuildLabWith(page, build) {
  await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
  await page.evaluate(value => { localStorage.clear(); localStorage.setItem("fo2-dps:build", JSON.stringify(value)); }, build);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("#tab-build").click();
  await expect(page.locator("#build-result .build-sheet")).toBeVisible({ timeout: 30000 });
}

const chip = (page, root, key) => page.locator(`${root} .delta-chip[data-delta-key="${key}"]`);

test("pinned baseline decorates the sheet with inline deltas and swap previews use chips", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await openBuildLabWith(page, comparisonBuild());
  await expect(page.locator("#build-compare")).toHaveCount(0);
  await page.locator("#build-result [data-compare-action=pin]").click();
  await expect(page.locator("#build-compare [data-compare-a]")).toContainText("A: Pinned baseline", { timeout: 30000 });
  await expect(page.locator("#build-compare [data-compare-b]")).toHaveText("B: Current build");
  await expect(page.locator("#build-result .delta-chip")).toHaveCount(0);
  await expect(page.locator("#build-result .compare-table")).toHaveCount(0);

  await page.locator('[data-slot="main-hand"]').click();
  await page.locator("#picker-search").fill("dark alien");
  await page.locator('[data-picker-compare="dark-alien-sword-819"]').click();
  await expect(chip(page, "#picker-compare", "damage-max")).toHaveAttribute("data-delta", "-35", { timeout: 30000 });
  await expect(chip(page, "#picker-compare", "damage-max")).toHaveAttribute("data-tone", "bad");
  await expect(chip(page, "#picker-compare", "attack-interval")).toHaveAttribute("data-delta", "-0.3s");
  await expect(chip(page, "#picker-compare", "attack-interval")).toHaveAttribute("data-tone", "good");
  await expect(chip(page, "#picker-compare", "attack_speed")).toHaveAttribute("data-tone", "good");
  await expect(chip(page, "#picker-compare", "required-strength")).toHaveAttribute("data-tone", "neutral");
  await expect(page.locator('#picker-compare [data-swap-stat="max-health"] .delta-chip')).toHaveCount(0);
  await expect(page.locator("#picker-compare-heading")).toBeFocused();
  await page.locator("#picker-compare [data-picker-compare-equip]").click();
  await expect(page.locator('[data-slot="main-hand"]')).toHaveAttribute("data-tooltip-slug", "dark-alien-sword-819");

  await expect(chip(page, "#build-result", "damage-max")).toHaveAttribute("data-delta", "-35", { timeout: 30000 });
  await expect(chip(page, "#build-result", "damage-max")).toHaveAttribute("title", /Build A: 288/);
  await expect(chip(page, "#build-result", "damage-max").locator(".sr-only")).toHaveText(", worse than Build A (288)");
  await expect(chip(page, "#build-result", "basic-dps")).toHaveAttribute("data-delta", "+6.08");
  await expect(chip(page, "#build-result", "attack-interval")).toHaveAttribute("data-tone", "good");
  await expect(chip(page, "#build-result", "strength-total")).toHaveAttribute("data-delta", "+5");
  await expect(chip(page, "#build-result", "damage-min")).toHaveCount(0);
  await expect(page.locator("#build-compare [data-compare-worse]")).toHaveText("1 worse");

  await page.locator("#build-compare [data-compare-action=swap]").click();
  await expect(page.locator("#build-compare [data-compare-b]")).toContainText("B: Pinned baseline");
  await expect(chip(page, "#build-result", "damage-max")).toHaveAttribute("data-delta", "+35", { timeout: 30000 });
  await expect(page.locator('[data-slot="main-hand"]')).toHaveAttribute("data-tooltip-slug", "dark-alien-sword-819");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("#tab-build").click();
  await expect(chip(page, "#build-result", "damage-max")).toHaveAttribute("data-delta", "+35", { timeout: 30000 });
  await page.locator("#build-compare [data-compare-action=clear]").click();
  await expect(page.locator("#build-compare")).toHaveCount(0);
  await expect(page.locator("#build-result .delta-chip")).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test("two imported build codes compare without changing the workspace", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  const workspace = { ...comparisonBuild("dull-wooden-sword-15"), level: 10, allocated: { stamina: 0, strength: 18, agility: 0, intellect: 0 } };
  const v1Code = build => Buffer.from(JSON.stringify({ v: 1, build }), "utf8").toString("base64");
  await openBuildLabWith(page, workspace);

  await page.locator("#build-result [data-compare-action=setup]").click();
  await expect(page.locator("#compare-dialog")).toBeVisible();
  await expect(page.locator('#compare-form input[name="compare-a"][value="pinned"]')).toBeDisabled();
  await page.locator("#compare-a-code").fill("definitely-not-a-build-code");
  await expect(page.locator('#compare-form input[name="compare-a"][value="code"]')).toBeChecked();
  await page.locator("#compare-b-code").fill(v1Code(comparisonBuild("dark-alien-sword-819")));
  await expect(page.locator('#compare-form input[name="compare-b"][value="code"]')).toBeChecked();
  await page.locator("#compare-submit").click();
  await expect(page.locator("#compare-a-error")).toHaveText("Build A: Unsupported or invalid build code");
  await expect(page.locator("#compare-dialog")).toBeVisible();

  await page.locator("#compare-a-code").fill(v1Code(comparisonBuild()));
  await page.locator("#compare-submit").click();
  await expect(page.locator("#compare-dialog")).toBeHidden();
  await expect(page.locator("#build-compare [data-compare-a]")).toHaveText("A: Build code · Lv 50 Spawn · Crystal Sword", { timeout: 30000 });
  await expect(page.locator("#build-compare [data-compare-b]")).toHaveText("B: Build code · Lv 50 Spawn · Dark Alien Sword");
  await expect(page.locator("#build-result .build-sheet-header .eyebrow")).toContainText("Build B");
  await expect(chip(page, "#build-result", "damage-max")).toHaveAttribute("data-delta", "-35", { timeout: 30000 });
  await expect(chip(page, "#build-result", "basic-dps")).toHaveAttribute("data-delta", "+6.08");
  await expect(page.locator("#build-level")).toHaveValue("10");
  await expect(page.locator('[data-slot="main-hand"]')).toHaveAttribute("data-tooltip-slug", "dull-wooden-sword-15");

  await page.locator("#build-compare [data-compare-action=view-current]").click();
  await expect(page.locator("#build-compare [data-compare-b]")).toHaveText("B: Current build");
  await expect(page.locator("#build-result .build-sheet-header h2")).toContainText("Level 10");
  await expect(chip(page, "#build-result", "level")).toHaveAttribute("data-delta", "-40", { timeout: 30000 });

  await page.locator("#build-compare [data-compare-action=setup]").click();
  await page.locator('#compare-form input[name="compare-b"][value="code"]').check();
  await page.locator("#compare-b-code").fill(v1Code(comparisonBuild("dark-alien-sword-819")));
  await page.locator("#compare-submit").click();
  await expect(page.locator("#build-compare [data-compare-action=load-b]")).toBeVisible({ timeout: 30000 });
  await page.locator("#build-compare [data-compare-action=load-b]").click();
  await expect(page.locator('[data-slot="main-hand"]')).toHaveAttribute("data-tooltip-slug", "dark-alien-sword-819");
  await expect(page.locator("#build-level")).toHaveValue("50");
  await expect(page.locator("#build-compare [data-compare-b]")).toHaveText("B: Current build");
  expect(consoleErrors).toEqual([]);
});

test("picker item tooltips show deltas against the equipped item and lazy build impact", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await openBuildLabWith(page, comparisonBuild());
  const tooltip = page.locator("#game-tooltip");

  await page.locator('[data-slot="main-hand"]').hover();
  await expect(tooltip.locator(".game-tooltip-heading")).toContainText("Crystal Sword", { timeout: 30000 });
  await expect(tooltip.locator("[data-tooltip-compare]")).toHaveCount(0);
  await expect(tooltip.locator(".game-tooltip-impact")).toHaveCount(0);
  await page.mouse.move(1, 1);

  await page.locator('[data-slot="main-hand"]').click();
  await page.locator("#picker-search").fill("dark alien");
  await page.locator('[data-pick="dark-alien-sword-819"]').hover();
  await expect(tooltip.locator("[data-tooltip-compare]")).toHaveText("vs equipped: Crystal Sword", { timeout: 30000 });
  await expect(tooltip.locator('.delta-chip[data-delta-key="damage_max"]')).toHaveAttribute("data-delta", "-30");
  await expect(tooltip.locator('.delta-chip[data-delta-key="damage_max"]')).toHaveAttribute("data-tone", "bad");
  await expect(tooltip.locator('.delta-chip[data-delta-key="attack_speed"]')).toHaveAttribute("data-delta", "-0.3s");
  await expect(tooltip.locator('.delta-chip[data-delta-key="attack_speed"]')).toHaveAttribute("data-tone", "good");
  await expect(tooltip.locator('.delta-chip[data-delta-key="required-strength"]')).toHaveAttribute("data-tone", "neutral");
  await expect(tooltip.locator('.game-tooltip-impact[data-impact-state="ready"]')).toBeVisible({ timeout: 30000 });
  await expect(tooltip.locator('[data-impact-key="basic-dps"] .delta-chip')).toHaveAttribute("data-delta", "+6.08");
  await expect(tooltip.locator('[data-impact-key="basic-dps"] .delta-chip')).toHaveAttribute("data-tone", "good");
  const box = await tooltip.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(1000);

  await page.mouse.move(1, 1);
  await page.locator("#picker-search").fill("dull wooden");
  await page.locator('[data-pick="dull-wooden-sword-15"]').focus();
  await expect(tooltip.locator(".game-tooltip-heading")).toContainText("Dull Wooden Sword", { timeout: 30000 });
  await expect(tooltip.locator('.game-tooltip-lost .delta-chip[data-delta-key="stat-strength"]')).toHaveAttribute("data-tone", "bad");
  expect(consoleErrors).toEqual([]);
});
