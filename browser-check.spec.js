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
  await expect(page.locator("#summary-state [data-browse]")).toHaveCount(7);
  await expect(page.locator("#tab-encounter")).toHaveCount(0);
  await expect(page.locator("#panel-encounter")).toHaveCount(0);

  await page.locator("#tab-explorer").click();
  await expect(page.locator("#entity-list [data-explorer-row]").first()).toBeVisible();
  await page.locator("#entity-list [data-explorer-row]").first().click();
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
  await page.locator("#display-menu > summary").click();
  await page.locator(".yokou-toggle").click();
  await page.keyboard.press("Escape");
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
  await page.locator("#display-menu > summary").click();
  await page.locator(".yokou-toggle").click();
  await page.keyboard.press("Escape");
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
  for (const removed of ["#enc-hit", "#enc-assume-survival", "#grind-auto-recovery", "#grind-leaderboard-hide-unsurvivable", "#grind-leaderboard-spawn-cap", "#grind-leaderboard-seasonal", "#grind-leaderboard-recovery", "#grind-leaderboard-respawn"]) {
    await expect(page.locator(removed)).toHaveCount(0);
  }
  await expect(page.locator("#grind-leaderboard-travel")).toHaveValue("0.5");
  await expect(page.locator("#grind-result .grinding-table th", { hasText: "Kill time" })).toBeVisible();
  await expect(page.locator("#grind-result .grind-pager").first()).toContainText("Page 1 of");
  await page.locator('#grind-result .grind-pager [data-grind-page="50"]').first().click();
  await expect(page.locator("#grind-result .grind-pager").first()).toContainText("Page 2 of", { timeout: 30000 });
  await expect(page.locator("#grind-result .grinding-table tbody tr").first()).toContainText("51");
  await page.locator("#grind-result [data-grind-row]").first().click();
  await expect(page.locator("#detail-content")).toContainText("Kill cycle");
  await page.locator("[data-close-dialog]").click();

  await page.locator("#tab-explorer").click();
  await page.locator('[data-explorer-type="mobs"]').click();
  await page.locator("#entity-search").fill("Angry Skele");
  await page.locator("#entity-list [data-explorer-row]", { hasText: "Angry Skele" }).first().click();
  await expect(page.locator("#detail-content [data-mob-gold] table")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#detail-content [data-mob-gold]")).toContainText("Gold / hour");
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

test("shared builds stay hidden until the Worker is configured", async ({ page }) => {
  await page.route("http://127.0.0.1:4173/", async route => {
    const response = await route.fetch();
    const html = (await response.text()).replace(/<meta name="(shared-builds-api|turnstile-site-key)" content="[^"]*">/g, '<meta name="$1" content="">');
    await route.fulfill({ response, body: html });
  });
  await page.goto("http://127.0.0.1:4173/#community", { waitUntil: "networkidle" });
  await expect(page.locator("#shared-build-list")).toContainText("aren’t switched on");
  await page.locator("#tab-build").click();
  await expect(page.locator("#open-share-build")).toBeHidden();
});

test("share a loadout, list it, and open it in the Shared slot", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  const API = "https://shared.test";
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const stored = [{ id: 1, code: encode([2, 10, 0, 0, 0, 0, 0, [], [], []]), outfit: [], name: "<img src=x onerror=alert(1)>", author: null, level: 10, progression: "spawn", itemCount: 0, createdAt: 1765000000, likes: 4 }];
  const posts = [];
  const likes = [];
  const listQueries = [];
  await page.route("http://127.0.0.1:4173/", async route => {
    const response = await route.fetch();
    const html = (await response.text())
      .replace(/<meta name="shared-builds-api" content="[^"]*">/, `<meta name="shared-builds-api" content="${API}">`)
      .replace(/<meta name="turnstile-site-key" content="[^"]*">/, '<meta name="turnstile-site-key" content="1x00000000000000000000AA">')
      .replace(/(http-equiv="Content-Security-Policy" content="[^"]*?)connect-src [^;]*/, `$1connect-src 'self' ${API}`);
    await route.fulfill({ response, body: html });
  });
  await page.route("https://challenges.cloudflare.com/**", route => route.fulfill({
    contentType: "text/javascript",
    body: "window.turnstile = { render(el, options) { setTimeout(() => options.callback('test-token'), 10); return 'widget'; }, reset() {}, remove() {} };"
  }));
  await page.route(`${API}/**`, async route => {
    const request = route.request();
    const headers = { "Access-Control-Allow-Origin": "http://127.0.0.1:4173", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "GET") {
      const params = new URL(request.url()).searchParams;
      listQueries.push(params.toString());
      const min = Number(params.get("minLevel") || 1);
      const max = Number(params.get("maxLevel") || 120);
      const builds = [...stored].reverse().filter(build => build.level >= min && build.level <= max);
      if (params.get("sort") === "likes") builds.sort((a, b) => b.likes - a.likes || b.id - a.id);
      return route.fulfill({ headers, json: { builds, next: null } });
    }
    const likeMatch = /\/builds\/(\d+)\/like$/.exec(new URL(request.url()).pathname);
    if (request.method() === "POST" && likeMatch) {
      const { liked } = request.postDataJSON();
      likes.push(liked);
      const build = stored.find(entry => entry.id === Number(likeMatch[1]));
      build.likes += liked ? 1 : -1;
      return route.fulfill({ headers, json: { id: build.id, liked, likes: build.likes } });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push(body);
      const build = { id: 2, code: body.code, outfit: body.outfit, name: body.name, author: body.author, level: 42, progression: "rebirth", itemCount: 3, createdAt: 1765100000, likes: 0 };
      stored.push(build);
      return route.fulfill({ status: 201, headers, json: { build } });
    }
    return route.fulfill({ status: 405, headers, json: { error: "Method not allowed" } });
  });

  await page.goto("http://127.0.0.1:4173/#build", { waitUntil: "networkidle" });
  await expect(page.locator("#build-live-status")).toContainText(/Build valid|Valid/, { timeout: 30000 });
  await page.locator("#open-share-build").click();
  const dialog = page.locator("#share-build-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[name="share-build-slot"][value="1"]')).toBeChecked();
  await expect(dialog.locator('input[name="share-build-slot"][value="2"]')).toBeDisabled();
  await dialog.locator("#share-build-name").fill("Test tank");
  await dialog.locator("#share-build-author").fill("Fishy");
  await expect(page.locator("#share-build-confirm")).toBeEnabled();
  await page.locator("#share-build-confirm").click();

  await expect(dialog).toBeHidden();
  await expect(page.locator("#tab-community")).toHaveAttribute("aria-selected", "true");
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ name: "Test tank", author: "Fishy", turnstileToken: "test-token" });
  expect(JSON.parse(Buffer.from(posts[0].code, "base64url").toString())[0]).toBe(2);
  expect(Array.isArray(posts[0].outfit)).toBe(true);

  const cards = page.locator(".shared-build-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("Test tank");
  await expect(cards.first()).toContainText("by Fishy");
  // Names are always rendered as text, never as markup.
  await expect(cards.nth(1).locator("h3")).toHaveText("<img src=x onerror=alert(1)>");
  await expect(cards.nth(1).locator("img")).toHaveCount(0);
  await expect(cards.nth(1)).toContainText("Anonymous");

  // Level slider: 30–50 leaves only the level 42 build; the thumbs at the ends mean no limit.
  const minThumb = page.locator("#shared-builds-min-level");
  const maxThumb = page.locator("#shared-builds-max-level");
  await expect(page.locator("#shared-builds-level-value")).toHaveText("1 – 120+");
  await minThumb.fill("30");
  await maxThumb.fill("50");
  await expect(page.locator("#shared-builds-level-value")).toHaveText("30 – 50");
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("Level 42");
  await expect.poll(() => listQueries.at(-1)).toBe("minLevel=30&maxLevel=50");
  // The thumbs cannot cross: dragging the minimum past the maximum stops at it.
  await minThumb.fill("80");
  await expect(minThumb).toHaveValue("50");
  await expect(page.locator("#shared-builds-level-value")).toHaveText("Level 50 only");
  await expect(page.locator("#shared-build-list")).toContainText("No shared builds match these filters.");
  // With both thumbs on 50, pushing the top thumb down opens the range downwards instead of jamming.
  await maxThumb.fill("40");
  await expect(page.locator("#shared-builds-level-value")).toHaveText("40 – 50");
  await expect(cards).toHaveCount(1);
  // Keyboard works too: End sends the maximum back to "no limit".
  await maxThumb.focus();
  await page.keyboard.press("End");
  await minThumb.fill("1");
  await expect(page.locator("#shared-builds-level-value")).toHaveText("1 – 120+");
  await expect(cards).toHaveCount(2);
  await expect.poll(() => listQueries.at(-1)).toBe("");
  // Visitors can only add builds; deleting is the site owner's job from the command line.
  await expect(page.locator("#shared-build-list button", { hasText: /delete/i })).toHaveCount(0);

  // Likes: Most liked puts the 4-like build first; the heart toggles and is remembered on reload.
  await page.locator("#shared-builds-sort").selectOption("likes");
  await expect.poll(() => listQueries.at(-1)).toBe("sort=likes");
  await expect(cards.first().locator("h3")).toHaveText("<img src=x onerror=alert(1)>");
  const heart = () => cards.first().locator("[data-like-shared]");
  await expect(heart()).toHaveText("4");
  await expect(heart()).toHaveAttribute("aria-pressed", "false");
  await heart().click();
  await expect(heart()).toHaveText("5");
  await expect(heart()).toHaveAttribute("aria-pressed", "true");
  await heart().click();
  await expect(heart()).toHaveText("4");
  await heart().click();
  await expect(heart()).toHaveAttribute("aria-pressed", "true");
  expect(likes).toEqual([true, false, true]);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("#tab-community").click();
  await expect(cards.nth(1).locator("[data-like-shared]")).toHaveAttribute("aria-pressed", "true");
  await expect(cards.first().locator("[data-like-shared]")).toHaveAttribute("aria-pressed", "false");

  await cards.nth(1).locator("[data-open-shared]").click();
  await expect(page.locator("#tab-build")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('#panel-build [data-build-slot="6"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#build-level")).toHaveValue("10");
  expect(consoleErrors).toEqual([]);
});

test("zone and fishing maps load under the Content-Security-Policy", async ({ page }) => {
  const violations = [];
  await page.exposeFunction("reportCspViolation", text => violations.push(text));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => window.reportCspViolation(`${event.violatedDirective} ${event.blockedURI}`)));
  await page.goto("http://127.0.0.1:4173/#zones", { waitUntil: "networkidle" });
  const map = page.locator(".zone-map-image").first();
  await expect(map).toBeAttached({ timeout: 30000 });
  await expect(map).toHaveAttribute("href", /^https:\/\/db\.fantasyonline2\.com\//);
  // The map image must actually decode, not just be in the markup.
  await expect.poll(() => map.evaluate(image => new Promise(resolve => {
    const probe = new Image();
    probe.onload = () => resolve(probe.naturalWidth > 0);
    probe.onerror = () => resolve(false);
    probe.src = image.getAttribute("href");
  })), { timeout: 15000 }).toBe(true);
  await page.locator("#tab-fishing").click();
  await page.waitForLoadState("networkidle");
  expect(violations).toEqual([]);
});

test("data explorer lists NPCs, quests, recipes, zones, and achievements", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await page.goto("http://127.0.0.1:4173/#explorer", { waitUntil: "networkidle" });
  await expect(page.locator("#api-status")).toHaveClass(/online/, { timeout: 30000 });
  const open = async (type, search, text) => {
    await page.locator(`[data-explorer-type="${type}"]`).click();
    await page.locator("#entity-search").fill(search);
    await page.locator("#entity-list [data-explorer-row]", { hasText: text }).first().click();
  };

  await open("npcs", "Shopkeep Sal", "Shopkeep Sal");
  await expect(page.locator("#detail-content")).toContainText("Sal's Wears");
  await page.locator("[data-close-dialog]").click();

  await open("quests", "Welcome", "Welcome to Fantasy Online 2");
  await expect(page.locator("#detail-content")).toContainText("Kill 1 × Scarecrow");
  await page.locator('#detail-content [data-detail-type="npcs"]').first().click();
  await expect(page.locator("#detail-kind")).toHaveText("NPC");
  await page.locator("[data-close-dialog]").click();

  await open("recipes", "Iron Slab", "Iron Slab");
  await expect(page.locator("#detail-content")).toContainText("Crafted at");
  await page.locator("[data-close-dialog]").click();

  await open("items", "Small Health Potion", "Small Health Potion");
  await expect(page.locator("#detail-content")).toContainText("Sold by");
  await expect(page.locator("#detail-content")).toContainText("Dropped by");
  await page.locator("[data-close-dialog]").click();

  await open("zones", "Noob", "Noob Island");
  await expect(page.locator("#tab-zones")).toHaveAttribute("aria-selected", "true");

  await page.locator("#tab-explorer").click();
  await open("achievements", "Level 10", "Level 10");
  await expect(page.locator("#tab-achievements")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#achievement-search")).toHaveValue("Level 10");
  expect(consoleErrors).toEqual([]);
});

test("overview searches every record type and shows the current build with its best mobs", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
  await expect(page.locator("#home-build")).toContainText("Set up your character", { timeout: 30000 });
  await expect(page.locator("#home-mobs")).toBeHidden();
  await expect(page.locator("#home-zones [data-home-zone]")).toHaveCount(3);

  const search = page.locator("#home-search-input");
  await search.fill("alien crab");
  await expect(page.locator('#home-search-results [data-home-result="mobs:alien-crab-101"]')).toBeVisible();
  await search.press("Escape");
  await expect(page.locator("#home-search-results")).toBeHidden();
  await search.fill("crab coast");
  await expect(page.locator('#home-search-results [data-home-result^="zones:"]').first()).toContainText("Crab Coast");
  await search.fill("alien crab");
  await page.locator('[data-home-result="mobs:alien-crab-101"]').click();
  await expect(page.locator("#detail-title")).toHaveText("Alien Crab");
  await page.locator("[data-close-dialog]").click();
  await search.fill("crab");
  await page.locator('[data-home-all="mobs"]').click();
  await expect(page.locator('[data-explorer-type="mobs"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#entity-search")).toHaveValue("crab");
  await expect(page.locator("#explorer-count")).toContainText("46 of 470 mobs");

  await page.evaluate(() => {
    const build = JSON.parse(document.querySelector("#build-json").value);
    localStorage.setItem("fo2-dps:build", JSON.stringify({ ...build, level: 40, equipment: [{ item_slug: "clam-shucker-551", slot: "main-hand", slot_index: 0 }] }));
  });
  await page.goto("http://127.0.0.1:4173/?geared", { waitUntil: "networkidle" });
  await expect(page.locator("#home-build")).toContainText("Level 40", { timeout: 30000 });
  await expect(page.locator("#home-mobs [data-home-mob]")).toHaveCount(5, { timeout: 30000 });
  const mob = await page.locator("#home-mobs [data-home-mob] strong").first().textContent();
  await page.locator("#home-mobs [data-home-mob]").first().click();
  await expect(page.locator("#detail-dialog")).toContainText(mob);
  await page.locator("[data-close-dialog]").click();

  await page.evaluate(() => {
    const build = JSON.parse(localStorage.getItem("fo2-dps:build"));
    localStorage.setItem("fo2-dps:build-slots", JSON.stringify({ active: 1, previous: 1, slots: { 2: { build: { ...build, level: 60 }, outfit: {} } } }));
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('[data-home-slot="2"]').click();
  await expect(page.locator("#home-build")).toContainText("Level 60");
  await expect(page.locator('[data-home-slot="2"]')).toHaveAttribute("aria-pressed", "true");
  expect(consoleErrors).toEqual([]);
});

test("navigation collapses into a menu on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
  const toggle = page.locator("#menu-toggle");
  await expect(page.locator("#tab-zones")).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator("#tab-zones")).toBeHidden();
  await toggle.click();
  await page.locator("#tab-zones").click();
  await expect(page.locator("#panel-zones")).toBeVisible();
  await expect(page.locator("#tab-zones")).toBeHidden();
  await expect(page.locator("#menu-current")).toHaveText("Zones");
  await page.setViewportSize({ width: 901, height: 800 });
  await expect(toggle).toBeHidden();
  const overflow = await page.locator("#tab-list").evaluate(list => list.scrollWidth - list.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("data explorer filters, sorts, and shows images", async ({ page }) => {
  const consoleErrors = [];
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  await page.goto("http://127.0.0.1:4173/#explorer", { waitUntil: "networkidle" });
  const rows = page.locator("#entity-list [data-explorer-row]");
  const count = page.locator("#explorer-count");
  await expect(rows).toHaveCount(100, { timeout: 30000 });
  await expect(count).toHaveText("3,644 items");
  await expect(page.locator("#explorer-sort")).toHaveValue("id");
  const ids = await rows.evaluateAll(list => list.map(row => Number(row.dataset.explorerRow.match(/\d+$/)[0])));
  expect(ids).toEqual([...ids].sort((a, b) => a - b));
  await expect.poll(() => rows.first().locator("img").evaluate(image => image.naturalWidth)).toBeGreaterThan(0);

  await page.locator('[data-explorer-category="Accessories"]').click();
  await page.locator("#explorer-filter-type").selectOption("Ring");
  await expect(count).toHaveText("67 of 3,644 items");
  await page.locator("#explorer-sort").selectOption("crit");
  await expect(page.locator("#explorer-direction")).toHaveText("High to low");
  await expect(rows.first()).toContainText("Crit");
  await page.locator("#explorer-level-max").fill("50");
  await expect(count).not.toHaveText("67 of 3,644 items");
  const levels = await rows.locator('td[data-label="Level"]').allTextContents();
  expect(levels.every(level => level === "—" || Number(level) <= 50)).toBe(true);
  await page.locator("#explorer-clear").click();
  await expect(count).toHaveText("3,644 items");
  const top = page.locator("#explorer-pager-top");
  const bottom = page.locator("#explorer-pager-bottom");
  const firstRow = await rows.first().getAttribute("data-explorer-row");
  await expect(top).toContainText("Page 1 of 37");
  await bottom.getByRole("button", { name: "Next" }).click();
  await expect(top).toContainText("Page 2 of 37");
  await expect(bottom).toContainText("101–200 of 3,644");
  await expect(page.locator(".explorer-toolbar")).toBeInViewport();
  await top.getByRole("button", { name: "Previous" }).click();
  await expect(rows.first()).toHaveAttribute("data-explorer-row", firstRow);
  await expect(top.getByRole("button", { name: "Previous" })).toBeDisabled();

  await page.locator('[data-explorer-type="skills"]').click();
  await page.locator("#entity-search").fill("sucker punch");
  await expect(rows).toHaveCount(3);
  await expect(rows.locator("img")).toHaveCount(3);
  await page.locator("#explorer-clear").click();

  await page.locator('[data-explorer-type="item-sets"]').click();
  await expect(top).toBeHidden();
  await expect(count).toHaveText("21 item sets");
  const staff = await page.evaluate(() => api("/api/items/staff-of-life-848").then(item => item.image_url));
  await expect(rows.filter({ hasText: "Adept Mage" }).locator("img")).toHaveAttribute("src", staff);
  await rows.filter({ hasText: "Adept Mage" }).click();
  await expect(page.locator("#detail-content")).toContainText("Set bonuses");
  await page.locator('#detail-content [data-detail-open="adept-mage-hat-783"]').click();
  await expect(page.locator("#detail-content .detail-game-card")).toContainText("Adept Mage Set Bonus");
  expect(consoleErrors).toEqual([]);
});

test("housing playground places, moves, saves, and shares a plot", async ({ page, context }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("http://127.0.0.1:4173/#housing");
  await expect(page.locator("#housing-workspace")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#housing-plot-select option")).toHaveCount(29);
  const plot = page.locator("#housing-plot");
  const pieces = page.locator(".housing-piece");
  // Client position of a tile's centre on the plot, a pixel off so that it never falls midway between snaps.
  const tile = (x, y) => plot.evaluate((svg, [column, row]) => {
    const border = svg.querySelector(".housing-border");
    const point = new DOMPoint(border.x.baseVal.value + (column + .5) * 32 + 1, border.y.baseVal.value + (row + .5) * 32 + 1).matrixTransform(svg.getScreenCTM());
    return { x: point.x, y: point.y };
  }, [x, y]);
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem("fo2-dps:housing")));
  const choose = name => page.locator("#housing-palette").getByRole("button", { name }).first().click();

  // Click to place, twice, then stop.
  await plot.scrollIntoViewIfNeeded();
  await choose("Scarecrow");
  let at = await tile(2, 3);
  await page.mouse.click(at.x, at.y);
  at = await tile(4, 3);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press("Escape");
  await expect(pieces).toHaveCount(2);
  expect((await stored()).layouts[1].pieces.map(({ x, y }) => [x, y])).toEqual([[72, 104], [136, 104]]);

  // Drag one across the plot: it snaps to 8 px, and one undo puts it back.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  at = await tile(7, 6);
  await page.mouse.move(at.x, at.y, { steps: 6 });
  await page.mouse.up();
  expect((await stored()).layouts[1].pieces[1]).toMatchObject({ x: 232, y: 200 });
  await page.keyboard.press("Control+z");
  expect((await stored()).layouts[1].pieces[1]).toMatchObject({ x: 136, y: 104 });

  // Arrow keys move by the chosen snap.
  at = await tile(4, 3);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press("ArrowRight");
  expect((await stored()).layouts[1].pieces[1].x).toBe(144);
  await page.locator("#housing-snap").selectOption("4");
  await plot.focus();
  await page.keyboard.press("ArrowLeft");
  expect((await stored()).layouts[1].pieces[1].x).toBe(140);
  await page.locator("#housing-snap").selectOption("8");

  // Drag a house from the list. It cannot leave the plot.
  await page.locator("#housing-search").fill("medium forge");
  await page.locator("[data-housing-piece]").hover();
  await page.mouse.down();
  at = await tile(10, 10);
  await page.mouse.move(at.x, at.y, { steps: 8 });
  await page.mouse.up();
  await expect(pieces).toHaveCount(3);
  expect((await stored()).layouts[1].pieces[2]).toMatchObject({ x: 160, y: 128 });
  await expect(page.locator("#housing-summary")).toContainText("55,000");
  await page.locator("#housing-search").fill("");

  // Garden beds stop at 18.
  await page.locator('[data-housing-tool="garden"]').click();
  for (const row of [0, 1]) {
    at = await tile(0, row);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    at = await tile(10, row);
    await page.mouse.move(at.x, at.y, { steps: 40 });
    await page.mouse.up();
  }
  await expect(page.locator(".housing-bed")).toHaveCount(18);

  // Crops: fill every bed, replant one, pull one up, and dig nothing past the limit.
  await page.locator("#housing-crop-choices").getByRole("button", { name: "Boneana" }).click();
  await page.locator('[data-housing-action="plant-all"]').click();
  const crops = page.locator(".housing-crop");
  await expect(crops).toHaveCount(18);
  await page.locator("#housing-crop-choices").getByRole("button", { name: "Cowbage" }).click();
  at = await tile(1, 0);
  await page.mouse.click(at.x, at.y);
  await expect(crops).toHaveCount(18);
  expect((await stored()).layouts[1].crops["1,0"]).toBe(22088);
  await expect(page.locator("#housing-summary")).toContainText("1,450");
  await page.mouse.click(at.x, at.y);
  await expect(crops).toHaveCount(17);
  await expect(page.locator(".housing-bed")).toHaveCount(18);
  await page.keyboard.press("Control+z");
  await expect(crops).toHaveCount(18);
  at = await tile(9, 9);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(".housing-bed")).toHaveCount(18);
  // Removing a bed takes its crop with it.
  await page.locator("#housing-crop-choices").getByRole("button", { name: "Empty bed" }).click();
  at = await tile(0, 0);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(".housing-bed")).toHaveCount(17);
  await expect(crops).toHaveCount(17);
  await page.keyboard.press("Control+z");
  await expect(crops).toHaveCount(18);

  // Keyboard placing works without a pointer.
  await page.locator("#housing-palette").getByRole("button", { name: "Snowman" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(pieces).toHaveCount(4);

  // The layout survives a reload.
  await page.reload();
  await expect(pieces).toHaveCount(4, { timeout: 30000 });
  await expect(page.locator(".housing-bed")).toHaveCount(18);

  // A shared link opens apart from the visitor's own layouts until they save it.
  await page.locator('[data-housing-action="share"]').click();
  const link = await page.locator("#housing-share-url").inputValue();
  await page.locator('[data-housing-action="clear"]').click();
  await page.locator("#housing-dialog-confirm").click();
  await expect(pieces).toHaveCount(0);
  await choose("Scarecrow");
  at = await tile(1, 1);
  await page.mouse.click(at.x, at.y);
  await page.goto(link);
  await expect(page.locator("#housing-shared")).toBeVisible({ timeout: 30000 });
  await expect(pieces).toHaveCount(4);
  await expect(crops).toHaveCount(18);
  expect((await stored()).layouts[1].pieces).toHaveLength(1);
  await page.locator("#housing-shared-save").click();
  await page.locator("#housing-dialog-confirm").click();
  await expect(page.locator("#housing-shared")).toBeHidden();
  expect((await stored()).layouts[1].pieces).toHaveLength(4);
  expect(new URL(page.url()).searchParams.has("plot")).toBe(false);

  // A roof may pass the back edge while the floor stays on the plot, and links keep that.
  await page.evaluate(() => localStorage.setItem("fo2-dps:housing", JSON.stringify({ unit: "px", plot: 1, layouts: { 1: { pieces: [{ id: 21504, x: 0, y: 0, z: 0 }], beds: [], crops: {} } } })));
  await page.reload();
  await expect(pieces).toHaveCount(1, { timeout: 30000 });
  at = await tile(2, 3);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  at = await tile(2, -4);
  await page.mouse.move(at.x, at.y, { steps: 5 });
  await page.mouse.up();
  expect((await stored()).layouts[1].pieces[0]).toMatchObject({ x: 0, y: -128 });
  // The door (x 80) needs the two tiles below the floor: rows 2 and 3, columns 2 and 3 of the bed grid.
  await expect(page.locator(".housing-doorway")).toHaveCount(1);
  await page.locator('[data-housing-tool="garden"]').click();
  at = await tile(2, 4);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(".housing-doorway.blocked")).toHaveCount(0);
  at = await tile(2, 3);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(".housing-doorway.blocked")).toHaveCount(1);
  await expect(page.locator("#housing-summary")).toContainText("blocks the door of Blue-Roof House");
  await page.locator('[data-housing-action="share"]').click();
  await page.goto(await page.locator("#housing-share-url").inputValue());
  await expect(page.locator("#housing-shared")).toBeVisible({ timeout: 30000 });
  await expect(page.locator(".housing-piece image")).toHaveAttribute("y", String(336 - 128));
  await page.locator("#housing-shared-close").click();

  // Links and saves from before crops existed still open.
  await page.evaluate(() => localStorage.setItem("fo2-dps:housing", JSON.stringify({ plot: 1, layouts: { 1: { pieces: [{ id: 22126, x: 2, y: 3, z: 0 }], beds: ["2,2"] } } })));
  await page.reload();
  await expect(page.locator(".housing-bed")).toHaveCount(1, { timeout: 30000 });
  await expect(crops).toHaveCount(0);
  await expect(page.locator(".housing-piece image")).toHaveAttribute("x", String(528 + 69));
  await page.goto("http://127.0.0.1:4173/?plot=1.1..3-3_4-3#housing");
  await expect(page.locator(".housing-bed")).toHaveCount(2, { timeout: 30000 });
  await page.locator("#housing-shared-close").click();

  // Another plot has its own layout, and a broken link is ignored.
  await page.locator("#housing-plot-select").selectOption("14");
  await expect(pieces).toHaveCount(0);
  await page.goto("http://127.0.0.1:4173/?plot=1.zz.x.y#housing");
  await expect(page.locator("#housing-workspace")).toBeVisible({ timeout: 30000 });
  await expect(page.locator("#housing-shared")).toBeHidden();

  // Nothing overflows on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
