"use strict";

const EXPECTED_WEB_BUILD_ID = "2026-12-31-negative-crit-v1";
const STATIC_RUNTIME = document.documentElement.dataset.runtime === "static";
// Filled in by `fo2-dps assemble-pages` with content hashes, so a browser never pairs a new page with stale cached files.
const STATIC_ASSET_VERSIONS = {};
const versionedAsset = path => STATIC_ASSET_VERSIONS[path] ? `${path}?v=${STATIC_ASSET_VERSIONS[path]}` : path;
let staticRuntimePromise = null;

const EXAMPLES = {
  build: {
    level: 1,
    progression: "spawn",
    allocated: { stamina: 0, strength: 0, agility: 0, intellect: 0 },
    equipment: [],
    skills: [],
    active_skill_effects: [],
    faction_notoriety: null,
    guild_level: null
  },

  grind: {
    encounter: {
      assume_player_survives: true,
      simultaneous_event_order: "player_first",
      expected_noncritical_player_hit: null,
      player_crit_percent: null,
      player_attack_interval_seconds: null,
      player_max_health: null,
      player_dodge_percent: null,
      expected_post_mitigation_mob_hit: null,
      energy: null
    },
    drop_profile_index: 0,
    travel_seconds_per_kill: 0.5,
    recovery_seconds_per_kill: 0,
    respawn_wait_seconds_per_kill: 0,
    apply_inferred_spawn_cap: true,
    coin_expectation_model: "midpoint_of_published_range",
    drop_quantity_model: "one_per_successful_roll",
    price_model: "shop",
    recently_sold_threshold_multiplier: 3,
    consumables: [],
    attack_skill_names: [],
    derive_recovery_from_regen: false
  }
};
EXAMPLES.compare = {
  ranking_metric: "expected_net_value_per_hour",
  targets: [
    { mob_slug: "angry-skele-8", assumptions: EXAMPLES.grind },
    { mob_slug: "alien-crab-101", assumptions: EXAMPLES.grind }
  ]
};

const THEMES = {
  latte: { label: "Latte", color: "#eff1f5" },
  frappe: { label: "Frappé", color: "#303446" },
  macchiato: { label: "Macchiato", color: "#24273a" },
  mocha: { label: "Mocha", color: "#1e1e2e" }
};

const state = {
  activeTab: "overview",
  explorer: { type: "all", search: "", filters: {}, minLevel: null, maxLevel: null, sort: "id", direction: 1, page: 0, results: [], loadedType: null, requestId: 0 },
  grindMode: "leaderboard",
  grindSkillNames: [],
  grindLeaderboardRequest: null,
  outfit: {},
  picker: null,
  pickerRequestId: 0,
  pickerController: null,
  skillPicker: null,
  skillPickerRequestId: 0,
  skillPickerController: null,
  itemNames: new Map(),
  itemImages: new Map(),
  itemDetails: new Map(),
  loadingItems: new Set(),
  skillDetails: new Map(),
  loadingSkills: new Set(),
  activeSkills: { buffs: Array(5).fill(null), pet: null },
  buildSlots: { active: 1, slots: {} },
  attributeDialog: null,
  character: { facing: "front", requestedUrl: null, shownUrl: null },
  itemTypes: new Map(),
  buildInspection: null,
  buildInspectionBuild: null,
  compare: { a: null, b: { source: "current" }, pinned: null, cache: new Map() },
  pickerCompareRequestId: 0,
  swapCache: new Map(),
  tooltipEvent: null,
  tooltipTarget: null,
  tooltipRequestId: 0,
  sharedBuilds: { builds: [], next: null, sort: "new", liked: null, query: "", minLevel: null, maxLevel: null, loading: false, loaded: false, error: null, controller: null, decoded: new Map(), share: { widgetId: null, token: null, submitting: false } }
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const pretty = value => JSON.stringify(value, null, 2);
const escapeHtml = value => String(value ?? "").replace(/[&<>'"]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
const humanize = value => String(value).replace(/[_-]+/g, " ").replace(/\b\w/g, letter => letter.toUpperCase());
const storageKey = name => `fo2-dps:${name}`;
const BUILD_CODE_VERSION = 2;
const LEGACY_BUILD_CODE_VERSION = 1;
const MAX_BUILD_CODE_LENGTH = 65_536;
const BUILD_CODE_MAX_U32 = 4_294_967_295;
const BUILD_CODE_PROGRESSIONS = ["spawn", "rebirth", "ascension"];
const BUILD_CODE_EQUIPMENT_SLOTS = [
  "head", "face", "shoulders", "back", "chest", "legs", "main-hand", "off-hand", "ring", "trinket",
  "implant-brain", "implant-heart", "implant-left-arm", "implant-right-arm", "implant-left-leg", "implant-right-leg",
  "relic", "mount", "guild", "faction", "bag", "fishing-gear"
];
const BUILD_CODE_ACTIVE_ROLES = ["buff", "pet", "morph"];
// Skills the app once rebuilt from teaching-item text, before the official
// API published their real records. Saved builds, build codes, and share links
// may still name the old slugs (or their numeric ids), so they are rewritten to
// the canonical skill on load.
const RETIRED_SKILL_SLUGS = {
  "hidden-reef-teleport-1st-edition-3015": "hidden-reef-teleport-340",
  "infested-undercity-teleport-1st-edition-2840": "infested-undercity-teleport-312",
  "manhole-manifest-1st-edition-2848": "manhole-manifest-319",
  "pet-anglerfish-egg-3000": "pet-anglerfish-336",
  "pet-goldfish-egg-3002": "pet-goldfish-334",
  "pet-rat-egg-2842": "pet-rat-313",
  "pet-seahorse-egg-3004": "pet-seahorse-332",
  "pet-tortoise-egg-3006": "pet-tortoise-338",
  "pet-toxic-slime-egg-2844": "pet-toxic-slime-315",
  "pet-zombie-egg-2846": "pet-crypt-zombie-317",
  "sewage-supremacy-1st-edition-2849": "sewage-supremacy-320",
  "uber-pet-anglerfish-egg-3001": "pet-anglerfish-337",
  "uber-pet-goldfish-egg-3003": "pet-goldfish-335",
  "uber-pet-rat-egg-2843": "pet-rat-314",
  "uber-pet-seahorse-egg-3005": "pet-seahorse-333",
  "uber-pet-tortoise-egg-3007": "pet-tortoise-339",
  "uber-pet-toxic-slime-egg-2845": "pet-toxic-slime-316",
  "uber-pet-zombie-egg-2847": "pet-crypt-zombie-318"
};
const RETIRED_SKILL_IDS = new Map(Object.entries(RETIRED_SKILL_SLUGS).map(([oldSlug, slug]) => [Number(oldSlug.match(/-(\d+)$/)[1]), Number(slug.match(/-(\d+)$/)[1])]));
const canonicalSkillSlug = slug => RETIRED_SKILL_SLUGS[slug] || slug;
const canonicalSkillId = id => RETIRED_SKILL_IDS.get(id) ?? id;
const DATABASE_BUILD_CODE_PREFIX = "v4.";
const DATABASE_BUILD_CODE_MAX_LENGTH = 1_536;
const DATABASE_BUILD_MAX_INTEGER = 2_147_483_647;
const DATABASE_BUILD_URL = "https://db.fantasyonline2.com/build/";
const DATABASE_EQUIPMENT_SLOTS = [
  ["HEAD", "head", 0], ["FACE", "face", 0], ["BACK", "back", 0], ["SHOULDERS", "shoulders", 0],
  ["CHEST", "chest", 0], ["LEGS", "legs", 0], ["MAIN_HAND", "main-hand", 0], ["LEFT_RING", "ring", 0],
  ["RIGHT_RING", "ring", 1], ["LEFT_TRINKET", "trinket", 0], ["RIGHT_TRINKET", "trinket", 1],
  ["GUILD", "guild", 0], ["FACTION", "faction", 0], ["OFFHAND", "off-hand", 0], ["RELIC", "relic", 0],
  ["MOUNT", "mount", 0]
];
const DATABASE_IMPLANT_SLOTS = [
  ["BRAIN", "implant-brain", 0], ["HEART", "implant-heart", 0], ["LEFT_ARM", "implant-left-arm", 0],
  ["RIGHT_ARM", "implant-right-arm", 0], ["LEFT_LEG", "implant-left-leg", 0], ["RIGHT_LEG", "implant-right-leg", 0]
];
const DATABASE_OUTFIT_SLOTS = [
  ["HEAD", "outfit-head", 0], ["CHEST", "outfit-chest", 0], ["FACE", "outfit-face", 0],
  ["LEGS", "outfit-legs", 0], ["BACK", "outfit-back", 0], ["MAIN_HAND", "outfit-main-hand", 0],
  ["SHOULDERS", "outfit-shoulders", 0], ["OFFHAND", "outfit-off-hand", 0],
  ["FIGHT_LINE", "outfit-fight-line", 0], ["MOUNT", "outfit-mount", 0]
];

function readStored(name, fallback) {
  try { return localStorage.getItem(storageKey(name)) || pretty(fallback); }
  catch { return pretty(fallback); }
}

function store(name, value) {
  try { localStorage.setItem(storageKey(name), value); } catch { /* Storage can be disabled. */ }
}

function buildCodeInteger(value, label, { nullable = false } = {}) {
  if (nullable && value == null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > BUILD_CODE_MAX_U32) {
    throw new Error(`${label} must be a non-negative whole number`);
  }
  return value;
}

function buildEntityId(slug, label) {
  const match = /-(\d+)$/.exec(String(slug || ""));
  if (!match) throw new Error(`${label} does not have a shareable numeric ID`);
  return buildCodeInteger(Number(match[1]), `${label} ID`);
}

function compactBuildV2(build) {
  const progression = BUILD_CODE_PROGRESSIONS.indexOf(build.progression);
  if (progression < 0) throw new Error("Build progression is not shareable");
  const allocated = build.allocated || {};
  const equipment = [];
  for (const entry of build.equipment || []) {
    const slot = BUILD_CODE_EQUIPMENT_SLOTS.indexOf(entry.slot);
    if (slot < 0) throw new Error(`Equipment slot ${entry.slot || "(empty)"} is not shareable`);
    equipment.push(
      slot,
      buildCodeInteger(entry.slot_index ?? 0, `${entry.slot} slot index`),
      buildEntityId(entry.item_slug, `Item ${entry.item_slug || "(empty)"}`)
    );
  }
  const skills = (build.skills || []).map(slug => buildEntityId(slug, `Skill ${slug || "(empty)"}`));
  const activeEffects = [];
  for (const effect of build.active_skill_effects || []) {
    const role = BUILD_CODE_ACTIVE_ROLES.indexOf(effect.role);
    if (role < 0) throw new Error(`Active skill role ${effect.role || "(empty)"} is not shareable`);
    activeEffects.push(role, buildEntityId(effect.skill_slug, `Skill ${effect.skill_slug || "(empty)"}`));
  }
  const payload = [
    BUILD_CODE_VERSION,
    buildCodeInteger(build.level, "Build level"),
    progression,
    buildCodeInteger(allocated.stamina ?? 0, "Stamina allocation"),
    buildCodeInteger(allocated.strength ?? 0, "Strength allocation"),
    buildCodeInteger(allocated.agility ?? 0, "Agility allocation"),
    buildCodeInteger(allocated.intellect ?? 0, "Intellect allocation"),
    equipment,
    skills,
    activeEffects
  ];
  const factionNotoriety = buildCodeInteger(build.faction_notoriety, "Faction notoriety", { nullable: true });
  const guildLevel = buildCodeInteger(build.guild_level, "Guild level", { nullable: true });
  if (factionNotoriety != null || guildLevel != null) payload.push(factionNotoriety);
  if (guildLevel != null) payload.push(guildLevel);
  return payload;
}

function encodeBase64Url(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

function decodeBase64Url(value, { fatal = false, relaxed = false } = {}) {
  const pattern = relaxed ? /^[A-Za-z0-9+/_-]+={0,2}$/ : /^[A-Za-z0-9_-]+$/;
  if (!value || !pattern.test(value)) throw new Error("Invalid Base64URL data");
  const unpadded = relaxed ? value.replace(/=+$/g, "") : value;
  if (unpadded.length % 4 === 1) throw new Error("Invalid Base64URL data");
  const base64 = unpadded.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return new TextDecoder("utf-8", { fatal }).decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
}

function encodeBuildCode(build) {
  return encodeBase64Url(JSON.stringify(compactBuildV2(build)));
}

function buildIdentifierFromInput(value) {
  let compact = String(value || "").trim();
  if (!compact || compact.length > MAX_BUILD_CODE_LENGTH) throw new Error("Build code is empty or too large");
  if (/^https?:\/\//i.test(compact)) {
    let url;
    try { url = new URL(compact); }
    catch { throw new Error("Build URL is invalid"); }
    const databasePath = url.hostname === "db.fantasyonline2.com" ? /^\/build\/([^/]+)\/?$/.exec(url.pathname) : null;
    const fromQuery = url.searchParams.get("build") || url.searchParams.get("id");
    if (databasePath) compact = decodeURIComponent(databasePath[1]);
    else if (fromQuery) compact = fromQuery.trim();
    else throw new Error("Build URL does not contain a build code");
  }
  if (!compact || compact.length > MAX_BUILD_CODE_LENGTH) throw new Error("Build code is empty or too large");
  return compact;
}

function parseBuildCodePayload(code) {
  return JSON.parse(decodeBase64Url(code, { relaxed: true }));
}

function checkedBuildCodeArray(value, label, maximumLength) {
  if (!Array.isArray(value) || value.length > maximumLength) throw new Error(`Invalid ${label} in build code`);
  return value;
}

async function expandBuildV2(payload) {
  if (payload.length < 10 || payload.length > 12) throw new Error("Invalid version 2 build code");
  const level = buildCodeInteger(payload[1], "Build level");
  const progressionCode = buildCodeInteger(payload[2], "Build progression");
  const progression = BUILD_CODE_PROGRESSIONS[progressionCode];
  if (!progression) throw new Error("Invalid build progression in build code");
  const allocated = {
    stamina: buildCodeInteger(payload[3], "Stamina allocation"),
    strength: buildCodeInteger(payload[4], "Strength allocation"),
    agility: buildCodeInteger(payload[5], "Agility allocation"),
    intellect: buildCodeInteger(payload[6], "Intellect allocation")
  };
  const compactEquipment = checkedBuildCodeArray(payload[7], "equipment", 192);
  const compactSkills = checkedBuildCodeArray(payload[8], "skills", 32);
  const compactEffects = checkedBuildCodeArray(payload[9], "active skills", 64);
  if (compactEquipment.length % 3 !== 0 || compactEffects.length % 2 !== 0) {
    throw new Error("Invalid equipment or active-skill data in build code");
  }

  const equipmentRecords = [];
  const itemIds = new Set();
  for (let index = 0; index < compactEquipment.length; index += 3) {
    const slotCode = buildCodeInteger(compactEquipment[index], "Equipment slot");
    const slot = BUILD_CODE_EQUIPMENT_SLOTS[slotCode];
    if (!slot) throw new Error("Invalid equipment slot in build code");
    const slotIndex = buildCodeInteger(compactEquipment[index + 1], "Equipment slot index");
    const itemId = buildCodeInteger(compactEquipment[index + 2], "Item ID");
    equipmentRecords.push({ slot, slot_index: slotIndex, itemId });
    itemIds.add(itemId);
  }

  const skillIds = new Set();
  const selectedSkillIds = compactSkills.map(value => {
    const id = canonicalSkillId(buildCodeInteger(value, "Skill ID"));
    skillIds.add(id);
    return id;
  });
  const activeRecords = [];
  for (let index = 0; index < compactEffects.length; index += 2) {
    const roleCode = buildCodeInteger(compactEffects[index], "Active skill role");
    const role = BUILD_CODE_ACTIVE_ROLES[roleCode];
    if (!role) throw new Error("Invalid active skill role in build code");
    const skillId = canonicalSkillId(buildCodeInteger(compactEffects[index + 1], "Skill ID"));
    activeRecords.push({ role, skillId });
    skillIds.add(skillId);
  }
  if (itemIds.size > 64 || skillIds.size > 32) throw new Error("Build code contains too many items or skills");

  const resolved = await api("/api/build/resolve-ids", {
    method: "POST",
    body: JSON.stringify({ item_ids: [...itemIds], skill_ids: [...skillIds] })
  });
  const resolvedSlug = (records, id, label) => {
    const slug = records?.[String(id)];
    if (!slug) throw new Error(`${label} ID ${id} is unavailable`);
    return slug;
  };
  return migrateBuild({
    level,
    progression,
    allocated,
    equipment: equipmentRecords.map(entry => ({
      slot: entry.slot,
      slot_index: entry.slot_index,
      item_slug: resolvedSlug(resolved.items, entry.itemId, "Item")
    })),
    skills: selectedSkillIds.map(id => resolvedSlug(resolved.skills, id, "Skill")),
    active_skill_effects: activeRecords.map(entry => ({
      skill_slug: resolvedSlug(resolved.skills, entry.skillId, "Skill"),
      role: entry.role
    })),
    faction_notoriety: payload.length > 10 ? buildCodeInteger(payload[10], "Faction notoriety", { nullable: true }) : null,
    guild_level: payload.length > 11 ? buildCodeInteger(payload[11], "Guild level", { nullable: true }) : null
  });
}

function databaseBuildInteger(value, label, minimum = 0, maximum = DATABASE_BUILD_MAX_INTEGER) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be a whole number between ${minimum} and ${maximum}`);
  }
  return value;
}

function databaseBuildPairs(value, definitions, label) {
  if (!Array.isArray(value) || value.length > definitions.length) throw new Error(`Invalid database build ${label}`);
  const seen = new Set();
  const pairs = value.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error(`Invalid database build ${label}`);
    const slot = databaseBuildInteger(pair[0], `${label} slot`, 0, definitions.length - 1);
    const itemId = databaseBuildInteger(pair[1], `${label} item ID`, 1);
    if (seen.has(slot)) throw new Error(`Duplicate database build ${label} slot`);
    seen.add(slot);
    return [slot, itemId];
  });
  return pairs.toSorted((left, right) => left[0] - right[0]);
}

function databaseBuildNameIsValid(value) {
  if (typeof value !== "string" || Array.from(value).length > 60) return false;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(new TextEncoder().encode(value)) === value; }
  catch { return false; }
}

function encodeDatabaseBuildPayload(payload) {
  const identifier = `${DATABASE_BUILD_CODE_PREFIX}${encodeBase64Url(JSON.stringify(payload))}`;
  if (identifier.length > DATABASE_BUILD_CODE_MAX_LENGTH) throw new Error("Database build code is too large");
  return identifier;
}

function parseDatabaseBuildPayload(identifier) {
  if (identifier.length > DATABASE_BUILD_CODE_MAX_LENGTH || !identifier.startsWith(DATABASE_BUILD_CODE_PREFIX)) {
    throw new Error("Invalid database build code");
  }
  let payload;
  try { payload = JSON.parse(decodeBase64Url(identifier.slice(DATABASE_BUILD_CODE_PREFIX.length), { fatal: true })); }
  catch { throw new Error("Invalid database build code"); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.getPrototypeOf(payload) !== Object.prototype) {
    throw new Error("Invalid database build code");
  }
  const required = ["v", "e", "i", "o", "p", "s"];
  const allowed = new Set([...required, "n"]);
  if (!required.every(key => Object.hasOwn(payload, key)) || Object.keys(payload).some(key => !allowed.has(key)) || payload.v !== 4) {
    throw new Error("Invalid database build code");
  }
  const equipment = databaseBuildPairs(payload.e, DATABASE_EQUIPMENT_SLOTS, "equipment");
  const implants = databaseBuildPairs(payload.i, DATABASE_IMPLANT_SLOTS, "implants");
  const outfits = databaseBuildPairs(payload.o, DATABASE_OUTFIT_SLOTS, "outfits");
  if (!Array.isArray(payload.p) || payload.p.length !== 2 || !Array.isArray(payload.s) || payload.s.length !== 4) {
    throw new Error("Invalid database build progression or stats");
  }
  const progression = databaseBuildInteger(payload.p[0], "Database build progression", 0, BUILD_CODE_PROGRESSIONS.length - 1);
  const level = databaseBuildInteger(payload.p[1], "Database build level", 1);
  const stats = payload.s.map((value, index) => databaseBuildInteger(value, `Database build stat ${index + 1}`, 20));
  if (Object.hasOwn(payload, "n") && !databaseBuildNameIsValid(payload.n)) throw new Error("Invalid database build name");
  const canonical = {
    v: 4,
    e: equipment,
    i: implants,
    o: outfits,
    p: [progression, level],
    s: stats,
    ...(Object.hasOwn(payload, "n") ? { n: payload.n } : {})
  };
  if (encodeDatabaseBuildPayload(canonical) !== identifier) throw new Error("Database build code is not canonical");
  return canonical;
}

function databaseSlotCode(definitions, slot, slotIndex) {
  return definitions.findIndex(([, candidateSlot, candidateIndex]) => candidateSlot === slot && candidateIndex === slotIndex);
}

function compactDatabaseBuild(build, outfit = state.outfit) {
  const progression = BUILD_CODE_PROGRESSIONS.indexOf(build.progression);
  if (progression < 0) throw new Error("Build progression is not database-compatible");
  const level = databaseBuildInteger(build.level, "Build level", 1);
  const equipment = [];
  const implants = [];
  const seenEquipment = new Set();
  const seenImplants = new Set();
  for (const entry of build.equipment || []) {
    const slotIndex = databaseBuildInteger(entry.slot_index ?? 0, `${entry.slot} slot index`);
    const isImplant = String(entry.slot || "").startsWith("implant-");
    const definitions = isImplant ? DATABASE_IMPLANT_SLOTS : DATABASE_EQUIPMENT_SLOTS;
    const target = isImplant ? implants : equipment;
    const seen = isImplant ? seenImplants : seenEquipment;
    const code = databaseSlotCode(definitions, entry.slot, slotIndex);
    if (code < 0) throw new Error(`Equipment slot ${entry.slot || "(empty)"}:${slotIndex} is not supported by database builds`);
    if (seen.has(code)) throw new Error(`Equipment slot ${entry.slot}:${slotIndex} is duplicated`);
    seen.add(code);
    target.push([code, databaseBuildInteger(buildEntityId(entry.item_slug, `Item ${entry.item_slug || "(empty)"}`), "Item ID", 1)]);
  }
  equipment.sort((left, right) => left[0] - right[0]);
  implants.sort((left, right) => left[0] - right[0]);

  const outfits = [];
  const seenOutfits = new Set();
  for (const [key, entry] of Object.entries(outfit || {})) {
    const code = DATABASE_OUTFIT_SLOTS.findIndex(([, slot, index]) => slotKey(slot, index) === key);
    if (code < 0) throw new Error(`Outfit slot ${key} is not supported by database builds`);
    if (seenOutfits.has(code)) throw new Error(`Outfit slot ${key} is duplicated`);
    seenOutfits.add(code);
    const slug = entry?.slug || entry?.item_slug;
    outfits.push([code, databaseBuildInteger(buildEntityId(slug, `Outfit ${slug || "(empty)"}`), "Outfit item ID", 1)]);
  }
  outfits.sort((left, right) => left[0] - right[0]);

  const allocated = build.allocated || {};
  return {
    v: 4,
    e: equipment,
    i: implants,
    o: outfits,
    p: [progression, level],
    s: [
      databaseBuildInteger(20 + (allocated.agility ?? 0), "Agility", 20),
      databaseBuildInteger(20 + (allocated.strength ?? 0), "Strength", 20),
      databaseBuildInteger(20 + (allocated.stamina ?? 0), "Stamina", 20),
      databaseBuildInteger(20 + (allocated.intellect ?? 0), "Intellect", 20)
    ]
  };
}

function encodeDatabaseBuildCode(build, outfit = state.outfit) {
  return encodeDatabaseBuildPayload(compactDatabaseBuild(build, outfit));
}

async function expandDatabaseBuildV4(identifier) {
  const payload = parseDatabaseBuildPayload(identifier);
  const itemIds = new Set([...payload.e, ...payload.i, ...payload.o].map(([, itemId]) => itemId));
  const resolved = await api("/api/build/resolve-ids", {
    method: "POST",
    body: JSON.stringify({ item_ids: [...itemIds], skill_ids: [] })
  });
  const resolvedSlug = itemId => {
    const slug = resolved.items?.[String(itemId)];
    if (!slug) throw new Error(`Item ID ${itemId} is unavailable`);
    return slug;
  };
  const equipment = [...payload.e.map(([slot, itemId]) => ({ definitions: DATABASE_EQUIPMENT_SLOTS, slot, itemId })),
    ...payload.i.map(([slot, itemId]) => ({ definitions: DATABASE_IMPLANT_SLOTS, slot, itemId }))]
    .map(entry => ({
      slot: entry.definitions[entry.slot][1],
      slot_index: entry.definitions[entry.slot][2],
      item_slug: resolvedSlug(entry.itemId)
    }));
  const outfit = Object.fromEntries(payload.o.map(([slot, itemId]) => {
    const definition = DATABASE_OUTFIT_SLOTS[slot];
    return [slotKey(definition[1], definition[2]), { slug: resolvedSlug(itemId) }];
  }));
  return {
    build: migrateBuild({
      level: payload.p[1],
      progression: BUILD_CODE_PROGRESSIONS[payload.p[0]],
      allocated: {
        agility: payload.s[0] - 20,
        strength: payload.s[1] - 20,
        stamina: payload.s[2] - 20,
        intellect: payload.s[3] - 20
      },
      equipment,
      skills: [],
      active_skill_effects: [],
      faction_notoriety: null,
      guild_level: null
    }),
    outfit,
    name: payload.n ?? null,
    source: "database"
  };
}

async function decodeBuildCode(value) {
  const code = buildIdentifierFromInput(value);
  if (code.startsWith(DATABASE_BUILD_CODE_PREFIX)) return expandDatabaseBuildV4(code);
  let payload;
  try { payload = parseBuildCodePayload(code); }
  catch { throw new Error("Unsupported or invalid build code"); }
  if (payload && payload.v === LEGACY_BUILD_CODE_VERSION && typeof payload.build === "object" && !Array.isArray(payload.build)) {
    return { build: migrateBuild(payload.build), outfit: null, source: "native" };
  }
  if (Array.isArray(payload) && payload[0] === BUILD_CODE_VERSION) {
    return { build: await expandBuildV2(payload), outfit: null, source: "native" };
  }
  throw new Error("Unsupported or invalid build code");
}

function shareUrlForBuild(build) {
  const url = new URL(window.location.href);
  url.searchParams.set("build", encodeBuildCode(build));
  url.hash = "build";
  return url.toString();
}

function databaseShareUrlForBuild(build, outfit = state.outfit) {
  return `${DATABASE_BUILD_URL}${encodeDatabaseBuildCode(build, outfit)}`;
}

async function copyText(value, fallbackField) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    fallbackField.value = value;
    fallbackField.select();
    if (!document.execCommand("copy")) throw new Error("Clipboard access is unavailable");
  }
}

function applyYokouMode(enabled, persist = true) {
  if (enabled) document.documentElement.dataset.yokouMode = "true";
  else delete document.documentElement.dataset.yokouMode;
  const toggle = $("#yokou-mode");
  if (toggle) toggle.checked = enabled;
  if (persist) store("yokou-mode", String(enabled));
}

function initYokouMode() {
  const toggle = $("#yokou-mode");
  if (!toggle) return;
  applyYokouMode(document.documentElement.dataset.yokouMode === "true", false);
  toggle.addEventListener("input", () => applyYokouMode(toggle.checked));
}

function applyTheme(theme, persist = true) {
  const selected = Object.hasOwn(THEMES, theme) ? theme : "mocha";
  document.documentElement.dataset.theme = selected;
  const themeColor = $('meta[name="theme-color"]');
  if (themeColor) themeColor.content = THEMES[selected].color;
  const selector = $("#theme-select");
  if (selector) selector.value = selected;
  if (persist) store("theme", selected);
}

function initDisplayMenu() {
  const menu = $("#display-menu");
  document.addEventListener("pointerdown", event => { if (!menu.contains(event.target)) menu.open = false; });
  menu.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !menu.open) return;
    menu.open = false;
    $("summary", menu).focus();
  });
}

function initThemeSwitcher() {
  const selector = $("#theme-select");
  if (!selector) return;
  applyTheme(document.documentElement.dataset.theme, false);
  selector.addEventListener("change", () => applyTheme(selector.value));
}

function readGrindingPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey("grinding-preferences")) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch { return {}; }
}

function saveGrindingPreferences() {
  const previous = readGrindingPreferences();
  const factionField = $("#grind-leaderboard-faction");
  const preferences = {
    mode: state.grindMode,
    metric: $("#grind-leaderboard-metric")?.value || "expected_net_value_per_hour",
    faction: factionField?.options.length > 1 ? factionField.value : previous.faction || "",
    maximumLootClicks: $("#grind-leaderboard-max-clicks")?.value || "",
    travel: $("#grind-leaderboard-travel")?.value || "0",
    attackSkills: [...state.grindSkillNames],
    attackSkillsBySlot: { ...(previous.attackSkillsBySlot || {}), [state.buildSlots.active]: [...state.grindSkillNames] },
    version: GRINDING_PREFERENCES_VERSION
  };
  store("grinding-preferences", JSON.stringify(preferences));
}

// Version 2 changed the travel default from 0 to 0.5 seconds for packed spawns.
// Version 3 dropped the survival, spawn-cap, seasonal, recovery, and respawn options:
// the player is always assumed to survive, and the spawn cap and seasonal mobs always apply.
const GRINDING_PREFERENCES_VERSION = 3;

function restoreGrindingPreferences() {
  const preferences = readGrindingPreferences();
  if ((preferences.version || 1) < 2) {
    if (preferences.travel == null || preferences.travel === "0") preferences.travel = "0.5";
  }
  const values = [
    ["#grind-leaderboard-metric", preferences.metric, ["expected_net_value_per_hour", "expected_coins_per_hour", "faction_xp_per_hour"]],
    ["#grind-leaderboard-max-clicks", preferences.maximumLootClicks],
    ["#grind-leaderboard-travel", preferences.travel]
  ];
  for (const [selector, value, allowed] of values) {
    const field = $(selector);
    if (field && value != null && (!allowed || allowed.includes(value))) field.value = value;
  }
  const slotSkills = preferences.attackSkillsBySlot?.[state.buildSlots.active];
  const savedSkills = Array.isArray(slotSkills) ? slotSkills : preferences.attackSkills;
  if (Array.isArray(savedSkills)) state.grindSkillNames = savedSkills.filter(name => typeof name === "string");
  if (["leaderboard", "single", "compare"].includes(preferences.mode)) state.grindMode = preferences.mode;
}

async function loadStaticRuntime() {
  if (!staticRuntimePromise) {
    staticRuntimePromise = Promise.all([
      import(versionedAsset("./pkg/fo2_dps.js")),
      fetch(versionedAsset("./data/app-data.v1.json"))
    ]).then(async ([wasm, bundleResponse]) => {
      if (!bundleResponse.ok) throw new Error(`Could not load static game data: ${bundleResponse.status} ${bundleResponse.statusText}`);
      const bundle = await bundleResponse.text();
      await wasm.default({ module_or_path: new URL(versionedAsset("./pkg/fo2_dps_bg.wasm"), document.baseURI) });
      wasm.initialize(bundle);
      return wasm;
    });
  }
  return staticRuntimePromise;
}

async function api(path, options = {}) {
  if (STATIC_RUNTIME) {
    if (options.signal?.aborted) throw new DOMException("Request aborted", "AbortError");
    const wasm = await loadStaticRuntime();
    try {
      const body = wasm.request(options.method || "GET", path, options.body || "");
      if (options.signal?.aborted) throw new DOMException("Request aborted", "AbortError");
      return JSON.parse(body);
    } catch (error) {
      if (error instanceof DOMException) throw error;
      throw new Error(typeof error === "string" ? error : error?.message || String(error));
    }
  }

  const response = await fetch(path, { headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}) }, ...options });
  const contentType = response.headers.get("content-type") || "";
  let body;
  if (contentType.includes("application/json")) {
    body = await response.json().catch(() => null);
  } else {
    body = await response.text();
  }
  if (!response.ok) {
    const detail = typeof body === "string" ? body : body?.error || body?.message || pretty(body);
    throw new Error(detail || `${response.status} ${response.statusText}`);
  }
  return body;
}

function setTab(name, { focus = false, updateHash = true } = {}) {
  const tab = $(`[data-tab="${name}"]`);
  const panel = $(`[data-panel="${name}"]`);
  if (!tab || !panel) return;
  state.activeTab = name;
  $$("[data-tab]").forEach(button => {
    const selected = button === tab;
    button.setAttribute("aria-selected", selected);
    button.tabIndex = selected ? 0 : -1;
  });
  $$("[data-panel]").forEach(item => { item.hidden = item !== panel; });
  $("#menu-current").textContent = tab.textContent.trim();
  if (focus) tab.focus();
  if (updateHash) history.replaceState(null, "", `#${name}`);
  if (name === "explorer" && !state.explorer.loadedType) {
    renderExplorer();
    loadExplorerCounts();
  }
  if (name === "overview") renderOverview();
  if (name === "fishing") loadFishing();
  if (name === "zones") loadZones();
  if (name === "achievements") loadAchievements();
  if (name === "housing") loadHousing();
  if (name === "guilds") loadGuilds();
  if (name === "leaderboard") loadPlayers();
  if (name === "community" && !state.sharedBuilds.loaded && !state.sharedBuilds.loading) loadSharedBuilds({ reset: true });
}

/** The tab list drops down from a menu button on narrow screens; on wide ones this has no visible effect. */
function setMenuOpen(open) {
  $(".tab-bar").classList.toggle("open", open);
  $("#menu-toggle").setAttribute("aria-expanded", String(open));
}

function initMenu() {
  const bar = $(".tab-bar");
  const toggle = $("#menu-toggle");
  toggle.addEventListener("click", () => setMenuOpen(!bar.classList.contains("open")));
  bar.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !bar.classList.contains("open")) return;
    setMenuOpen(false);
    toggle.focus();
  });
  bar.addEventListener("focusout", event => { if (event.relatedTarget && !bar.contains(event.relatedTarget)) setMenuOpen(false); });
  document.addEventListener("pointerdown", event => { if (!bar.contains(event.target)) setMenuOpen(false); });
}

function initTabs() {
  initMenu();
  $$("[data-tab]").forEach((tab, index, tabs) => {
    tab.addEventListener("click", () => {
      const fromMenu = $(".tab-bar").classList.contains("open");
      setTab(tab.dataset.tab);
      setMenuOpen(false);
      if (fromMenu) { $("#menu-toggle").focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: "instant" }); }
    });
    tab.addEventListener("keydown", event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      const inMenu = $(".tab-bar").classList.contains("open");
      if (!inMenu && event.key.match(/Up|Down/)) return;
      event.preventDefault();
      let target = index;
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") target = (index - 1 + tabs.length) % tabs.length;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") target = (index + 1) % tabs.length;
      if (event.key === "Home") target = 0;
      if (event.key === "End") target = tabs.length - 1;
      setTab(tabs[target].dataset.tab, { focus: true });
    });
  });
  $$('[data-go]').forEach(button => button.addEventListener("click", () => setTab(button.dataset.go)));
  $$('[data-tab-link]').forEach(link => link.addEventListener("click", event => { event.preventDefault(); setTab(link.dataset.tabLink); }));
  const initial = location.hash.slice(1);
  setTab($(`[data-tab="${initial}"]`) ? initial : "overview", { updateHash: false });
}

function icon(name, className = "icon") {
  return `<svg class="${className}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

const BROWSE_KINDS = [["items", "Items"], ["mobs", "Mobs"], ["skills", "Skills"], ["item-sets", "Item sets"], ["npcs", "NPCs"], ["quests", "Quests"], ["recipes", "Recipes"]];

/** Links into the Data Explorer, one per record type, with how many records each has. */
async function browseLinksMarkup(summary) {
  const links = await Promise.all(BROWSE_KINDS.map(async ([type, label]) => {
    const count = summary[type.replace("-", "_")] ?? await api(`/api/${type}?limit=1`).then(page => page.total, () => null);
    return `<button type="button" data-browse="${type}">${label}${count == null ? "" : ` <span>${escapeHtml(Number(count).toLocaleString())}</span>`}</button>`;
  }));
  return links.join("");
}

async function loadSummary() {
  const region = $("#summary-state");
  const status = $("#api-status");
  status.className = "api-status";
  $(".status-text", status).textContent = "Checking archive…";
  try {
    const data = await api("/api/summary");
    if (data?.web_build_id !== EXPECTED_WEB_BUILD_ID) {
      throw new Error(`Frontend/backend build mismatch: expected ${EXPECTED_WEB_BUILD_ID}, received ${data?.web_build_id || "an older server"}. Stop every existing fo2-dps server and restart it.`);
    }
    const factionSelect = $("#grind-leaderboard-faction");
    if (factionSelect && Array.isArray(data?.factions)) {
      const selectedFaction = factionSelect.value || readGrindingPreferences().faction || "";
      factionSelect.innerHTML = '<option value="">All factions (gold ranking only)</option>' + data.factions.map(faction => `<option value="${escapeHtml(faction)}">${escapeHtml(faction)}</option>`).join("");
      if (data.factions.includes(selectedFaction)) factionSelect.value = selectedFaction;
    }
    region.innerHTML = await browseLinksMarkup(data);
    status.classList.add("online");
    $(".status-text", status).textContent = "Archive online";
    $("#data-version").textContent = `Version ${data.web_build_id}`;
  } catch (error) {
    region.innerHTML = `<div class="notice error"><strong>Could not load the archive summary.</strong><br>${escapeHtml(error.message)}</div>`;
    status.classList.add("offline");
    $(".status-text", status).textContent = "Game data unavailable";
  }
}

function debounce(callback, delay = 350) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => callback(...args), delay); };
}

const EXPLORER_KINDS = { items: "Item", mobs: "Mob", skills: "Skill", "item-sets": "Item set", npcs: "NPC", quests: "Quest", recipes: "Recipe", zones: "Zone", achievements: "Achievement" };

// Each record type is loaded whole, once, and then searched, filtered, counted, and sorted here.
const explorerLists = new Map();
function explorerRecords(type) {
  if (!explorerLists.has(type)) {
    const list = type === "all"
      ? Promise.all(EXPLORER_OWN_TYPES.map(async kind => (await explorerRecords(kind)).map(record => ({ ...record, _type: kind })))).then(lists => lists.flat())
      : type === "zones"
      ? api("/api/zones").then(data => sortedZones(data.zones))
      : type === "achievements"
        ? api("/api/achievements").then(data => data.achievements.map(item => ({ ...item, slug: `achievement-${item.id}` })))
        : api(`/api/${type}?limit=all`).then(data => data.records);
    list.catch(() => explorerLists.delete(type));
    explorerLists.set(type, list);
  }
  return explorerLists.get(type);
}

async function localExplorerPage(type, search, offset, limit) {
  const term = search.toLowerCase();
  const matches = (await explorerRecords(type)).filter(record => explorerMatches(type, record, term));
  return { records: matches.slice(offset, offset + limit), total: matches.length, offset, limit };
}

const ITEM_GROUPS = [
  ["Weapons", ["One-Hand Sword", "One-Hand Hammer", "Axe", "Mace", "Wand", "Two-Hand Sword", "Two-Hand Hammer", "Two-Hand Axe", "Two-Hand Staff", "Spear", "Bow"]],
  ["Armor", ["Head", "Face", "Shoulders", "Back", "Chest", "Legs", "Off-Hand"]],
  ["Accessories", ["Ring", "Trinket", "Relic", "Guild", "Faction", "Mount", "Bag"]],
  ["Implants", ["Implant"]],
  ["Outfits", ["Outfit Head", "Outfit Face", "Outfit Shoulders", "Outfit Back", "Outfit Chest", "Outfit Legs", "Outfit Main Hand", "Outfit Off-Hand", "Outfit Mount", "Outfit Fight Line"]],
  ["Consumables", ["Consumable"]],
  ["Resources", ["Resource"]],
  ["Fishing gear", ["Fishing Gear"]],
  ["Tools", ["Mining Tool", "Wood Cutting Tool", "Unlocking Tool"]],
  ["Housing", ["Housing"]],
  ["Junk", ["Junk"]]
];
const ITEM_GROUP_BY_TYPE = new Map(ITEM_GROUPS.flatMap(([group, types]) => types.map(type => [type, group])));
const itemGroup = item => ITEM_GROUP_BY_TYPE.get(item.item_type) || "Other";

const iconImage = url => url ? `<img src="${escapeHtml(url)}" alt="" loading="lazy" width="36" height="36">` : "";
const spriteImage = url => url ? spriteFaceMarkup(url) : "";
const countText = value => value ? formatValue(value) : "—";
const levelText = value => value ? formatValue(value) : "—";
const unique = values => [...new Set(values.filter(Boolean))];
const rangeText = (min, max) => min == null ? "—" : min === max || max == null ? formatValue(min) : `${formatValue(min)}–${formatValue(max)}`;
const yesNo = (test, yes, no) => record => [test(record) ? yes : no];

function itemStatsText(item) {
  const parts = [];
  if (item.damage_min != null) parts.push(`${rangeText(item.damage_min, item.damage_max)} Damage`);
  for (const [key, label] of ITEM_TOOLTIP_STATS) if (item.stats?.[key] != null) parts.push(`${signedValue(item.stats[key])} ${label}`);
  return parts.join(" · ") || "—";
}

function questObjectiveText(quest) {
  const objective = quest.objective;
  if (!objective?.name) return "—";
  return `${humanize(objective.kind || "")} ${objective.count > 1 ? `${formatValue(objective.count)} × ` : ""}${objective.name}`.trim();
}

const secondsText = value => value == null ? "—" : `${formatValue(value)}s`;
const LEVEL_SORT = value => ["level", "Level", value, 1];

/**
 * What the explorer shows per record type.
 *   image(record)  markup for the thumbnail; sub(record)  the line under the name
 *   level(record)  enables the level range filter
 *   filters        [key, label, record => values]; the first is shown as a category list, the rest as dropdowns
 *   columns        [label, record => text, modifier]
 *   sorts          [key, label, record => value, default direction]; every type can also sort by ID (the default) and name
 */
const EXPLORER_TYPES = {
  items: {
    label: "Items", icon: "sword",
    search: item => [item.name, item.slug],
    image: item => iconImage(item.image_url),
    sub: item => [item.item_type, item.ascension ? "Ascension" : item.rebirth ? "Rebirth" : null],
    level: item => item.level_requirement || 0,
    filters: [
      ["group", "Category", item => [itemGroup(item)]],
      ["type", "Type", item => [item.item_type]],
      ["stat", "Has stat", item => ITEM_TOOLTIP_STATS.filter(([key]) => item.stats?.[key] != null).map(([, label]) => label)],
      ["progression", "Progression", item => [item.ascension ? "Ascension" : item.rebirth ? "Rebirth" : "Spawn"]]
    ],
    columns: [
      ["Level", item => levelText(item.level_requirement), "num"],
      ["Stats", itemStatsText, "wide"],
      ["Market price", item => countText(item.market_price), "num"],
      ["Shop value", item => countText(item.shop_price), "num"]
    ],
    sorts: [
      LEVEL_SORT(item => item.level_requirement || 0),
      ["market", "Market price", item => item.market_price, -1],
      ["shop", "Shop value", item => item.shop_price, -1],
      ["damage", "Weapon damage", item => item.damage_max ?? item.damage_min, -1],
      ...["armor", "stamina", "strength", "agility", "intellect", "attack_power", "crit"].map(key => [key, humanize(key), item => item.stats?.[key], -1])
    ]
  },
  mobs: {
    label: "Mobs", icon: "skull",
    search: mob => [mob.name, mob.slug],
    image: mob => spriteImage(mob.image_url),
    sub: mob => [unique(mob.zones).join(", "), mob.boss_candidate ? "Boss" : null, mob.season ? `${mob.season} event` : null],
    level: mob => mob.level || 0,
    filters: [
      ["behaviour", "Behaviour", mob => [mob.attacks === false ? "Doesn’t attack" : mob.aggressive ? "Aggressive" : "Passive", mob.boss_candidate && "Boss"].filter(Boolean)],
      ["zone", "Zone", mob => unique(mob.zones)],
      ["faction", "Faction", mob => unique([mob.faction])]
    ],
    columns: [
      ["Level", mob => levelText(mob.level), "num"],
      ["Health", mob => countText(mob.health), "num"],
      ["Damage", mob => mob.attacks === false || !mob.damage ? "—" : rangeText(mob.damage.min, mob.damage.max), "num"],
      ["Faction", mob => mob.faction || "—"]
    ],
    sorts: [
      LEVEL_SORT(mob => mob.level),
      ["health", "Health", mob => mob.health, -1],
      ["damage", "Damage", mob => mob.attacks === false ? null : mob.damage?.max, -1]
    ]
  },
  skills: {
    label: "Skills", icon: "sparkles",
    search: skill => [skill.name, skill.slug, `${skill.name} ${skill.rank}`, `${skill.name} rank ${skill.rank}`, skill.slug === "firoc-power-297" ? "firoctopus" : null],
    image: skill => iconImage(skill.image_url),
    sub: skill => [skill.rank ? `Rank ${skill.rank}` : null, unique(skill.effect_types || []).join(", ")],
    level: skill => skill.level_requirement || 0,
    filters: [["effect", "Effect", skill => unique(skill.effect_types || [])]],
    columns: [
      ["Level", skill => levelText(skill.level_requirement), "num"],
      ["Energy", skill => countText(skill.energy_cost), "num"],
      ["Cast time", skill => secondsText(skill.cast_time), "num"],
      ["Cooldown", skill => secondsText(skill.cooldown?.Seconds), "num"]
    ],
    sorts: [LEVEL_SORT(skill => skill.level_requirement || 0), ["energy", "Energy", skill => skill.energy_cost, -1]]
  },
  "item-sets": {
    label: "Item sets", icon: "layers",
    search: set => [set.name, set.slug],
    image: set => iconImage(set.image_url),
    sub: () => [],
    level: set => set.level_max || 0,
    filters: [],
    columns: [
      ["Level", set => rangeText(set.level_min, set.level_max), "num"],
      ["Pieces", set => countText(set.pieces), "num"],
      ["Bonus tiers", set => countText(set.tiers), "num"]
    ],
    sorts: [LEVEL_SORT(set => set.level_max), ["pieces", "Pieces", set => set.pieces, -1]]
  },
  npcs: {
    label: "NPCs", icon: "users",
    search: npc => [npc.name, npc.zone, npc.slug],
    image: npc => spriteImage(npcSpriteUrl(npc)),
    sub: npc => [npc.zone],
    filters: [
      ["role", "Offers", npc => [npc.shop_items != null && "Shop", npc.quests > 0 && "Quests", npc.recipes > 0 && "Crafting"].filter(Boolean)],
      ["zone", "Zone", npc => [npc.zone]]
    ],
    columns: [
      ["Shop items", npc => countText(npc.shop_items), "num"],
      ["Quests", npc => countText(npc.quests), "num"],
      ["Recipes", npc => countText(npc.recipes), "num"]
    ],
    sorts: [["shop", "Shop items", npc => npc.shop_items, -1], ["quests", "Quests", npc => npc.quests, -1], ["recipes", "Recipes", npc => npc.recipes, -1]]
  },
  quests: {
    label: "Quests", icon: "message",
    search: quest => [quest.name, quest.summary, quest.objective?.name, ...quest.givers.flatMap(giver => [giver.npc_name, giver.zone_name]), ...(quest.reward_items || []).map(item => item.name)],
    image: quest => spriteImage(npcSpriteUrl({ sprite: quest.givers[0]?.npc_sprite })),
    sub: quest => [quest.givers[0]?.npc_name, quest.givers[0]?.zone_name, quest.repeatable ? "Repeatable" : null],
    level: quest => quest.level || 0,
    filters: [
      ["kind", "Objective", quest => [quest.objective?.kind ? humanize(quest.objective.kind) : "Other"]],
      ["zone", "Zone", quest => unique(quest.givers.map(giver => giver.zone_name))],
      ["repeatable", "Repeatable", yesNo(quest => quest.repeatable, "Yes", "No")]
    ],
    columns: [
      ["Level", quest => levelText(quest.level), "num"],
      ["Objective", questObjectiveText, "wide"],
      ["XP", quest => countText(quest.xp), "num"],
      ["Gold", quest => countText(quest.gold), "num"]
    ],
    sorts: [LEVEL_SORT(quest => quest.level || 0), ["xp", "XP", quest => quest.xp, -1], ["gold", "Gold", quest => quest.gold, -1]]
  },
  recipes: {
    label: "Recipes", icon: "database",
    search: recipe => [recipe.name, ...(recipe.results || []).map(item => item.name), ...(recipe.ingredients || []).map(item => item.name), ...recipe.stations.map(station => station.npc_name)],
    image: recipe => iconImage(recipe.icon_url),
    sub: recipe => [recipe.stations[0]?.craft_type, recipe.stations[0]?.zone_name],
    filters: [
      ["zone", "Crafted in", recipe => unique(recipe.stations.map(station => station.zone_name))],
      ["craft", "Craft", recipe => unique(recipe.stations.map(station => station.craft_type))]
    ],
    columns: [
      ["Ingredients", recipe => (recipe.ingredients || []).map(item => `${item.quantity > 1 ? `${formatValue(item.quantity)} × ` : ""}${item.name}`).join(", ") || "—", "wide"],
      ["Cost", recipe => countText(recipe.cost), "num"],
      ["Time", recipe => craftTimeText(recipe.minutes), "num"]
    ],
    sorts: [["cost", "Cost", recipe => recipe.cost, -1], ["time", "Craft time", recipe => recipe.minutes, -1]]
  },
  zones: {
    label: "Zones", icon: "map",
    search: zone => [zone.name, zone.slug, ...(zone.mob_names || []), ...(zone.npc_names || [])],
    image: zone => spriteImage(zone.image_url),
    sub: zone => [zoneLevelText(zone)],
    filters: [],
    columns: [
      ["Required level", zone => levelText(zone.level_requirement), "num"],
      ["Mobs", zone => countText(zone.mob_count), "num"],
      ["NPCs", zone => countText(zone.npc_count), "num"],
      ["Shops", zone => countText(zone.shop_count), "num"],
      ["Quests", zone => countText(zone.quest_count), "num"]
    ],
    sorts: [["order", "Play order", zone => zone.play_order, 1], ["mobs", "Mobs", zone => zone.mob_count, -1], ["npcs", "NPCs", zone => zone.npc_count, -1]]
  },
  achievements: {
    label: "Achievements", icon: "trophy",
    search: item => [item.name, item.description, item.category, item.faction, item.water],
    image: item => iconImage(item.icon_url),
    sub: item => [item.description],
    filters: [["category", "Category", item => [achievementCategoryLabel(item.category)]]],
    columns: [["Points", item => countText(item.points), "num"]],
    sorts: [["points", "Points", item => item.points, -1]]
  }
};
// "All" searches every type at once; each row still looks and opens like its own type.
// It has no filters: to filter, pick the type itself.
const EXPLORER_OWN_TYPES = Object.keys(EXPLORER_TYPES);
const ownType = record => EXPLORER_TYPES[record._type];
EXPLORER_TYPES.all = {
  label: "Records", icon: "search",
  search: record => ownType(record).search(record),
  image: record => ownType(record).image(record),
  sub: record => ownType(record).sub(record),
  filters: [],
  columns: [
    ["Type", record => EXPLORER_KINDS[record._type]],
    ["Level", record => levelText(ownType(record).level?.(record) || null), "num"]
  ],
  sorts: [LEVEL_SORT(record => ownType(record).level?.(record) ?? null)]
};
const EXPLORER_PAGE_SIZE = 100;

/** The game's own ID, which every record's slug ends with. */
function explorerId(record) {
  const id = String(record.slug || "").match(/-(\d+)$/);
  return id ? Number(id[1]) : null;
}

const explorerSorts = type => [["id", "ID", explorerId, 1], ["name", "Name", null, 1], ...EXPLORER_TYPES[type].sorts];

function explorerMatches(type, record, term) {
  return !term || EXPLORER_TYPES[type].search(record).some(value => value && String(value).toLowerCase().includes(term));
}

/** Records passing everything except, optionally, one filter (so that filter can count its own options). */
function explorerFiltered(records, ignoredKey = null) {
  const { type, filters, minLevel, maxLevel } = state.explorer;
  const config = EXPLORER_TYPES[type];
  const term = state.explorer.search.toLowerCase();
  const active = config.filters.filter(([key]) => filters[key] && key !== ignoredKey);
  return records.filter(record => {
    if (config.level) {
      const level = config.level(record);
      if (minLevel != null && level < minLevel) return false;
      if (maxLevel != null && level > maxLevel) return false;
    }
    return active.every(([key, , values]) => values(record).includes(filters[key])) && explorerMatches(type, record, term);
  });
}

function explorerOptions(records, [key, , values]) {
  const counts = new Map();
  // Options with no match under the other filters drop out, except the one in use.
  for (const record of explorerFiltered(records, key)) for (const value of values(record)) counts.set(value, (counts.get(value) || 0) + 1);
  const selected = state.explorer.filters[key];
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  const order = key === "group" ? ITEM_GROUPS.map(([group]) => group) : key === "category" ? ACHIEVEMENT_CATEGORIES.map(([, label]) => label) : null;
  return [...counts].sort(([a], [b]) => order ? (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) : a.localeCompare(b));
}

function explorerSorted(records) {
  const { type, sort, direction } = state.explorer;
  // Leading quotes and brackets don't count, so "[SSC] …" sorts under S instead of ahead of everything.
  const names = new Map(records.map(record => [record, String(record.name || "").replace(/^[^\p{L}\p{N}]+/u, "")]));
  const collator = new Intl.Collator(undefined, { numeric: true });
  const byName = (a, b) => collator.compare(names.get(a), names.get(b));
  const value = explorerSorts(type).find(([key]) => key === sort)?.[2];
  if (!value) return [...records].sort((a, b) => direction * byName(a, b));
  return [...records].sort((a, b) => {
    const left = value(a), right = value(b);
    // Records without the value always go last, whichever way the list is sorted.
    if (left == null || right == null) return (left == null) - (right == null) || byName(a, b);
    return direction * (left - right) || byName(a, b);
  });
}

function renderExplorerTypes() {
  $$("[data-explorer-type]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.explorerType === state.explorer.type)));
}

async function loadExplorerCounts() {
  await Promise.all(EXPLORER_OWN_TYPES.map(async type => {
    try {
      const count = ["zones", "achievements"].includes(type) ? (await explorerRecords(type)).length : (await api(`/api/${type}?limit=1`)).total;
      $(`[data-explorer-type="${type}"] small`).textContent = count.toLocaleString();
      return count;
    } catch { return null; /* The type still works without its count. */ }
  })).then(counts => {
    if (counts.every(count => count != null)) $('[data-explorer-type="all"] small').textContent = counts.reduce((a, b) => a + b, 0).toLocaleString();
  });
}

function renderExplorerFilters(records) {
  const { type, filters } = state.explorer;
  const config = EXPLORER_TYPES[type];
  const [primary, ...others] = config.filters;
  const region = $("#explorer-filters");
  const focused = document.activeElement?.closest?.("#explorer-filters") ? document.activeElement.id : null;
  const categories = primary ? `<div class="explorer-categories" role="group" aria-label="${escapeHtml(primary[1])}">
      <h3>${escapeHtml(primary[1])}</h3>
      ${[["", explorerFiltered(records, primary[0]).length], ...explorerOptions(records, primary)].map(([value, count], index) => {
        const selected = (filters[primary[0]] || "") === value;
        return `<button type="button" class="achievement-category${selected ? " selected" : ""}" id="explorer-category-${index}" data-explorer-category="${escapeHtml(value)}" aria-pressed="${selected}"><span class="achievement-category-name">${escapeHtml(value || "All")}</span><span class="achievement-category-count">${formatValue(count)}</span></button>`;
      }).join("")}
    </div>` : "";
  const dropdowns = others.map(filter => {
    const [key, label] = filter;
    const options = explorerOptions(records, filter);
    return `<div class="field"><label for="explorer-filter-${key}">${escapeHtml(label)}</label><select id="explorer-filter-${key}" data-explorer-filter="${key}"><option value="">Any</option>${options.map(([value, count]) => `<option value="${escapeHtml(value)}"${filters[key] === value ? " selected" : ""}>${escapeHtml(value)} (${formatValue(count)})</option>`).join("")}</select></div>`;
  }).join("");
  region.innerHTML = categories + dropdowns;
  $("#explorer-level").hidden = !config.level;
  $("#explorer-filter-panel").hidden = !config.level && !config.filters.length;
  if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
}

function explorerFiltersActive() {
  const { search, filters, minLevel, maxLevel } = state.explorer;
  return Boolean(search || Object.values(filters).some(Boolean) || minLevel != null || maxLevel != null);
}

function explorerRowMarkup(type, record) {
  const config = EXPLORER_TYPES[type];
  const kind = record._type || type;
  const own = EXPLORER_TYPES[kind];
  const id = explorerId(record);
  const sub = [...config.sub(record), id == null ? null : `#${id}`].filter(Boolean).join(" · ");
  const tooltip = kind === "items" || kind === "skills" ? ` data-tooltip-kind="${kind === "items" ? "item" : "skill"}" data-tooltip-slug="${escapeHtml(record.slug)}"` : "";
  const name = String(record.name || "").trim() || record.slug;
  return `<tr data-explorer-row="${escapeHtml(record.slug)}" data-explorer-kind="${kind}">
    <th scope="row"><button type="button" class="explorer-name"${tooltip}><span class="explorer-image" aria-hidden="true">${config.image(record) || icon(own.icon)}</span><span><strong>${escapeHtml(name)}</strong>${sub ? `<small>${escapeHtml(sub)}</small>` : ""}</span></button></th>
    ${config.columns.map(([label, text, modifier = ""]) => {
      const value = text(record);
      return `<td class="${modifier}${value === "—" ? " empty" : ""}" data-label="${escapeHtml(label)}">${escapeHtml(value)}</td>`;
    }).join("")}
  </tr>`;
}

function explorerPagerMarkup(page, pages, total) {
  const first = page * EXPLORER_PAGE_SIZE + 1;
  return `<button type="button" class="button secondary" data-explorer-page="${page - 1}" ${page === 0 ? "disabled" : ""}>${icon("arrow-left")} Previous</button>
    <span>Page ${formatValue(page + 1)} of ${formatValue(pages)}<small>${formatValue(first)}–${formatValue(Math.min(first + EXPLORER_PAGE_SIZE - 1, total))} of ${formatValue(total)}</small></span>
    <button type="button" class="button secondary" data-explorer-page="${page + 1}" ${page >= pages - 1 ? "disabled" : ""}>Next ${icon("arrow-right")}</button>`;
}

function renderExplorerRows() {
  const { type, results, page } = state.explorer;
  const config = EXPLORER_TYPES[type];
  const start = page * EXPLORER_PAGE_SIZE;
  $("#entity-list").innerHTML = results.length
    ? `<table class="explorer-table"><thead><tr><th scope="col">Name</th>${config.columns.map(([label, , modifier = ""]) => `<th scope="col" class="${modifier}">${escapeHtml(label)}</th>`).join("")}</tr></thead><tbody>${results.slice(start, start + EXPLORER_PAGE_SIZE).map(record => explorerRowMarkup(type, record)).join("")}</tbody></table>`
    : '<div class="achievement-empty"><p>Nothing matches these filters.</p></div>';
  const pages = Math.ceil(results.length / EXPLORER_PAGE_SIZE);
  $$(".explorer-pager").forEach(pager => {
    pager.hidden = pages < 2;
    pager.innerHTML = pages < 2 ? "" : explorerPagerMarkup(page, pages, results.length);
  });
}

/** Turn the page. Using the bottom pager also scrolls back to the start of the list. */
function setExplorerPage(page, pager) {
  const step = page > state.explorer.page ? 1 : -1;
  state.explorer.page = page;
  hideGameTooltip();
  renderExplorerRows();
  const next = $$("[data-explorer-page]", pager)[step > 0 ? 1 : 0];
  (next.disabled ? $("[data-explorer-page]:not(:disabled)", pager) : next)?.focus({ preventScroll: true });
  if (pager.id === "explorer-pager-bottom") $(".explorer-results").scrollIntoView({ block: "start", behavior: "instant" });
}

/** Apply the current search, filters, and sort. Loads the record type first if needed. */
async function renderExplorer() {
  const explorer = state.explorer;
  const requestId = ++explorer.requestId;
  const config = EXPLORER_TYPES[explorer.type];
  const region = $("#entity-list");
  const errorBox = $("#explorer-error");
  renderExplorerTypes();
  $("#explorer-sort").innerHTML = explorerSorts(explorer.type).map(([key, label]) => `<option value="${key}"${key === explorer.sort ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
  $("#explorer-direction").textContent = explorer.sort === "name" ? (explorer.direction > 0 ? "A to Z" : "Z to A") : explorer.direction > 0 ? "Low to high" : "High to low";
  $("#explorer-clear").hidden = !explorerFiltersActive();
  region.setAttribute("aria-busy", "true");
  if (explorer.loadedType !== explorer.type) {
    $("#explorer-filters").innerHTML = "";
    $("#explorer-level").hidden = true;
    $("#explorer-count").textContent = "Loading…";
    $$(".explorer-pager").forEach(pager => { pager.hidden = true; });
    region.innerHTML = loadingMarkup(`Loading ${config.label.toLowerCase()}…`);
  }
  try {
    const records = await explorerRecords(explorer.type);
    if (requestId !== explorer.requestId) return;
    explorer.loadedType = explorer.type;
    explorer.results = explorerSorted(explorerFiltered(records));
    errorBox.hidden = true;
    $("#explorer-count").textContent = explorer.results.length === records.length
      ? `${formatValue(records.length)} ${config.label.toLowerCase()}`.replace("npcs", "NPCs")
      : `${formatValue(explorer.results.length)} of ${formatValue(records.length)} ${config.label.toLowerCase()}`.replace("npcs", "NPCs");
    renderExplorerFilters(records);
    renderExplorerRows();
  } catch (error) {
    if (requestId !== explorer.requestId) return;
    explorer.loadedType = null;
    region.innerHTML = "";
    $("#explorer-count").textContent = "";
    errorBox.textContent = `Could not load ${config.label.toLowerCase()}: ${error.message}`;
    errorBox.hidden = false;
  } finally {
    if (requestId === explorer.requestId) region.setAttribute("aria-busy", "false");
  }
}

function updateExplorer(changes) {
  Object.assign(state.explorer, changes, { page: 0 });
  renderExplorer();
}

function clearExplorerFilters() {
  $("#entity-search").value = "";
  $("#explorer-level-min").value = "";
  $("#explorer-level-max").value = "";
  return { search: "", filters: {}, minLevel: null, maxLevel: null };
}

/** Switch record type. The search carries over; filters and sorting belong to each type. */
function setExplorerType(type, search = state.explorer.search) {
  const cleared = clearExplorerFilters();
  $("#entity-search").value = search;
  updateExplorer({ ...cleared, type, search, sort: "id", direction: 1 });
}

function initExplorer() {
  const search = $("#entity-search");
  search.addEventListener("input", debounce(() => updateExplorer({ search: search.value.trim() }), 150));
  const level = debounce(() => {
    const read = selector => $(selector).value === "" ? null : Number($(selector).value);
    updateExplorer({ minLevel: read("#explorer-level-min"), maxLevel: read("#explorer-level-max") });
  }, 250);
  $("#explorer-level").addEventListener("input", level);
  // On narrow screens the filters start folded so the list is reachable.
  $("#explorer-filter-panel").open = !window.matchMedia("(max-width: 900px)").matches;
  $$("[data-explorer-type]").forEach(button => button.addEventListener("click", () => setExplorerType(button.dataset.explorerType)));
  $("#explorer-filters").addEventListener("click", event => {
    const button = event.target.closest("[data-explorer-category]");
    if (!button) return;
    const key = EXPLORER_TYPES[state.explorer.type].filters[0][0];
    const filters = { ...state.explorer.filters, [key]: button.dataset.explorerCategory };
    // An item type outside the new category would leave an empty list.
    if (key === "group") delete filters.type;
    updateExplorer({ filters });
  });
  $("#explorer-filters").addEventListener("change", event => {
    const key = event.target.dataset.explorerFilter;
    if (key) updateExplorer({ filters: { ...state.explorer.filters, [key]: event.target.value } });
  });
  $("#explorer-clear").addEventListener("click", () => { updateExplorer(clearExplorerFilters()); search.focus(); });
  $("#explorer-sort").addEventListener("change", event => {
    const sort = event.target.value;
    updateExplorer({ sort, direction: explorerSorts(state.explorer.type).find(([key]) => key === sort)?.[3] ?? 1 });
  });
  $("#explorer-direction").addEventListener("click", () => updateExplorer({ direction: -state.explorer.direction }));
  $$(".explorer-pager").forEach(pager => pager.addEventListener("click", event => {
    const button = event.target.closest("[data-explorer-page]");
    if (button) setExplorerPage(Number(button.dataset.explorerPage), pager);
  }));
  $("#entity-list").addEventListener("click", event => {
    const row = event.target.closest("[data-explorer-row]");
    if (!row) return;
    const { results } = state.explorer;
    const slug = row.dataset.explorerRow;
    const type = row.dataset.explorerKind;
    hideGameTooltip();
    if (type === "zones") openZone(slug);
    else if (type === "achievements") openAchievement(results.find(record => record.slug === slug && (record._type || type) === type));
    else openDetail(slug, type);
  });
}

function formatPercent(value) {
  if (value == null) return "—";
  return `${value >= 10 ? Math.round(value) : Number(value.toFixed(value >= 1 ? 1 : 2))}%`;
}

/** The mob dialog: sprite and combat stats, where it lives, and what it drops. */
function mobDetailMarkup(mob) {
  const damage = mob.damage ? (mob.damage.min === mob.damage.max ? formatValue(mob.damage.min) : `${formatValue(mob.damage.min)}–${formatValue(mob.damage.max)}`) : null;
  const seconds = mob.attack_speed_ms ? mob.attack_speed_ms / 1000 : null;
  const dps = mob.damage && seconds && mob.attacks !== false ? (mob.damage.min + mob.damage.max) / 2 / seconds : null;
  const behaviour = mob.attacks === false ? "Doesn’t attack" : mob.aggressive ? "Aggressive" : "Passive";
  const facts = [
    ["Level", mob.level != null ? formatValue(mob.level) : null],
    ["Health", mob.health != null ? formatValue(mob.health) : null],
    ["Damage", damage],
    ["Attack speed", seconds ? `${Number(seconds.toFixed(2))} s` : null],
    ["Damage per second", dps != null ? `~${dps >= 100 ? formatValue(Math.round(dps)) : Number(dps.toFixed(1))}` : null],
    ["Behaviour", behaviour],
    ["Faction", mob.faction ? `${mob.faction}${mob.faction_xp ? ` · +${formatValue(mob.faction_xp)} XP` : ""}` : null],
    ["Required weapon", mob.required_weapon && !/^no enforced/i.test(mob.required_weapon) ? mob.required_weapon : null]
  ].filter(([, value]) => value != null);
  const tags = [mob.boss_candidate ? '<span class="zone-tag instance">Boss</span>' : "", mob.season ? `<span class="zone-tag instance">${escapeHtml(mob.season)}</span>` : ""].join("");
  const locations = (mob.locations || []).map(location => {
    const count = location.map_location_count ? ` · ${formatValue(location.map_location_count)} spot${location.map_location_count === 1 ? "" : "s"}` : "";
    return location.zone_slug
      ? `<button type="button" class="achievement-zone" data-detail-zone="${escapeHtml(location.zone_slug)}" title="Open ${escapeHtml(location.zone)} in Zones">${escapeHtml(location.zone)}${count}</button>`
      : `<span class="mob-detail-place">${escapeHtml(location.zone)}${count}</span>`;
  }).join("");
  const profiles = (mob.drop_profiles || []).map(profile => {
    const coins = profile.solo_coins ? (profile.solo_coins.min === profile.solo_coins.max ? formatValue(profile.solo_coins.min) : `${formatValue(profile.solo_coins.min)}–${formatValue(profile.solo_coins.max)}`) : null;
    const drops = [...(profile.drops || [])].sort((a, b) => (b.solo_chance_at_least_one_percent ?? 0) - (a.solo_chance_at_least_one_percent ?? 0));
    const rows = drops.map(drop => {
      const name = drop.item_slug ? `<span class="zone-item" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(drop.item_slug)}">${escapeHtml(drop.item)}</span>` : escapeHtml(drop.item);
      const sources = [...new Set((drop.rolls || []).map(roll => roll.source).filter(Boolean))].join(", ");
      return `<tr><th>${name}</th><td>${formatPercent(drop.solo_chance_at_least_one_percent)}</td><td>${escapeHtml(sources || "—")}</td><td>${drop.maximum_quantity > 1 ? `×${formatValue(drop.maximum_quantity)}` : ""}</td></tr>`;
    }).join("");
    const heading = (mob.drop_profiles.length > 1 ? profile.zone || profile.summary : null) || "Drops";
    return `<section class="mob-detail-section">
      <header><h3>${escapeHtml(heading)}</h3>${coins ? `<span class="mob-detail-coins">${coins} coins</span>` : ""}</header>
      ${profile.notice ? `<p class="mob-detail-note">${escapeHtml(profile.notice)}</p>` : ""}
      ${rows ? `<div class="table-wrap"><table class="mob-drop-table"><thead><tr><th>Item</th><th>Chance</th><th>Source</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="mob-detail-note">No item drops listed.</p>'}
    </section>`;
  }).join("");
  return `<div class="mob-detail-hero">
      ${mob.image_url ? `<span class="sprite-face mob-detail-sprite" style="background-image: url('${escapeHtml(mob.image_url)}')" aria-hidden="true"></span>` : ""}
      <div class="detail-facts mob-detail-facts">${facts.map(([label, value]) => `<div class="detail-fact"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>
    </div>
    ${tags ? `<p class="mob-detail-tags">${tags}</p>` : ""}
    ${mob.drop_profiles?.length ? '<section class="mob-detail-section" data-mob-gold aria-live="polite"><header><h3>Expected gold</h3></header><p class="mob-detail-note">Estimating with your current build…</p></section>' : ""}
    ${locations ? `<section class="mob-detail-section"><header><h3>Found in</h3></header><p class="mob-detail-places">${locations}</p></section>` : ""}
    ${mob.debuffs?.length ? `<section class="mob-detail-section"><header><h3>Debuffs</h3></header><ul class="mob-detail-debuffs">${mob.debuffs.map(text => `<li>${escapeHtml(text)}</li>`).join("")}</ul></section>` : ""}
    ${profiles || '<section class="mob-detail-section"><p class="mob-detail-note">No drop information is recorded for this mob.</p></section>'}`;
}

let detailRequestId = 0;

/** Expected gold/hour for each of a mob's drop profiles, using the current build and Grinding settings. */
async function loadMobGold(mob, requestId) {
  const region = $("[data-mob-gold]");
  if (!region) return;
  const note = message => `<header><h3>Expected gold</h3></header><p class="mob-detail-note">${escapeHtml(message)}</p>`;
  const problem = buildCombatProblem();
  if (problem) { region.innerHTML = note(`Can't estimate with your current build. ${problem}`); return; }
  const build = buildFromGuided();
  const base = leaderboardAssumptions();
  const results = [];
  for (let index = 0; index < mob.drop_profiles.length; index += 1) {
    try {
      const data = await api(`/api/grind/${encodeURIComponent(mob.slug)}`, { method: "POST", body: JSON.stringify({ build, assumptions: { ...base, drop_profile_index: index } }) });
      results.push({ index, gold: data.known_gold_per_hour, estimate: data.grinding });
    } catch (error) {
      results.push({ index, error: error.message });
    }
    if (requestId !== detailRequestId) return;
  }
  // A mob with one drop profile drops the same loot everywhere it spawns, so list all its zones.
  const everywhere = [...new Set((mob.locations || []).map(location => location.zone).filter(Boolean))].join(", ");
  const label = index => {
    const profile = mob.drop_profiles[index];
    return (mob.drop_profiles.length > 1 ? profile.zone || profile.summary : everywhere || profile.zone) || "Unknown location";
  };
  const rows = results.map(result => result.error
    ? `<tr><th>${escapeHtml(label(result.index))}</th><td colspan="3" class="unknown-money">${escapeHtml(result.error)}</td></tr>`
    : `<tr><th>${escapeHtml(label(result.index))}</th><td class="money-cell">${escapeHtml(formatValue(result.gold))}</td><td>${escapeHtml(formatValue(result.estimate.kills_per_hour))}${result.estimate.spawn_cap_applied ? '<small class="spawn-cap-label">Spawn-capped</small>' : ""}</td><td>${escapeHtml(formatValue(result.estimate.encounter?.expected_event_timeline?.elapsed_seconds))}s</td></tr>`).join("");
  const skills = base.attack_skill_names.length ? `basic attacks plus ${base.attack_skill_names.join(", ")}` : "basic attacks only";
  region.innerHTML = `<header><h3>Expected gold</h3><span class="mob-detail-coins">${escapeHtml(slotLabel(state.buildSlots.active))}</span></header>
    <div class="table-wrap"><table class="mob-drop-table"><thead><tr><th>Location</th><th>Gold / hour</th><th>Kills / hour</th><th>Kill time</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="mob-detail-note">Uses your current build with ${escapeHtml(skills)}, ${escapeHtml(formatValue(base.travel_seconds_per_kill))}s travel per kill, shop prices, and the spawn cap, and assumes you survive. Change these on the Grinding tab.</p>`;
}

async function openDetail(slug, explicitType = state.explorer.type) {
  if (!slug) return;
  const requestId = ++detailRequestId;
  const dialog = $("#detail-dialog");
  const type = explicitType;
  $("#detail-kind").textContent = EXPLORER_KINDS[type] || humanize(type);
  $("#detail-title").textContent = slug;
  $("#detail-content").innerHTML = '<div class="result-loading"><div><div class="spinner"></div>Opening archive record…</div></div>';
  if (!dialog.open) dialog.showModal();
  try {
    const data = await api(`/api/${type}/${encodeURIComponent(slug)}`);
    if (requestId !== detailRequestId) return;
    const record = type === "npcs" ? data.npc : data;
    $("#detail-title").textContent = type === "npcs" ? npcName(data.npc) : data?.name || data?.label || slug;
    const summary = type === "mobs" ? mobDetailMarkup(data)
      : type === "npcs" ? `${npcDetailMarkup(data.npc, data.zone)}<p class="mob-detail-places detail-open-zone"><button type="button" class="achievement-zone" data-detail-zone="${escapeHtml(data.zone.slug)}">Open ${escapeHtml(data.zone.name)} in Zones</button></p>`
      : type === "quests" ? questDetailMarkup(data)
      : type === "recipes" ? recipeDetailMarkup(data)
      : type === "items" ? `<div class="detail-game-card">${itemTooltipMarkup(data)}</div>${itemSourcesMarkup(data.sources)}`
      : type === "skills" ? `<div class="detail-game-card">${skillTooltipMarkup(data)}</div>`
      : type === "item-sets" ? itemSetDetailMarkup(data)
      : "";
    $("#detail-content").innerHTML = `${summary}
      <details class="raw-result"><summary>Full record JSON</summary><pre>${escapeHtml(pretty(type === "items" ? { ...data, sources: undefined } : record))}</pre></details>`;
    $("#detail-content").scrollTop = 0;
    if (type === "mobs") loadMobGold(data, requestId);
  } catch (error) {
    $("#detail-content").innerHTML = errorMarkup(error, "Could not open record");
  }
}

/** A link inside the detail dialog that opens another record in it. */
function detailLink(type, slug, label, { tooltip = false } = {}) {
  if (!slug) return escapeHtml(label || "Unknown");
  const tip = tooltip && type === "items" ? ` data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(slug)}"` : "";
  return `<button type="button" class="zone-inline-link" data-detail-open="${escapeHtml(slug)}" data-detail-type="${escapeHtml(type)}"${tip}>${escapeHtml(label || slug)}</button>`;
}

const itemLink = (slug, name) => detailLink("items", slug, name, { tooltip: true });
const npcPlace = reference => `${detailLink("npcs", reference.npc_slug, reference.npc_name)} <button type="button" class="achievement-zone" data-detail-zone="${escapeHtml(reference.zone_slug)}">${escapeHtml(reference.zone_name)}</button>`;

function detailFactsMarkup(facts) {
  const shown = facts.filter(([, value]) => value != null && value !== "");
  return shown.length ? `<div class="detail-facts mob-detail-facts">${shown.map(([label, value]) => `<div class="detail-fact"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>` : "";
}

function detailSection(title, body, count) {
  return `<section class="mob-detail-section"><header><h3>${escapeHtml(title)}</h3>${count == null ? "" : `<span class="mob-detail-coins">${formatValue(count)}</span>`}</header>${body}</section>`;
}

function questObjectiveMarkup(quest) {
  const objective = quest.objective;
  if (!objective) return escapeHtml(quest.summary || "No objective recorded.");
  const target = objective.kind === "kill" ? detailLink("mobs", objective.slug, objective.name) : itemLink(objective.slug, objective.name);
  return `${objective.kind === "kill" ? "Kill" : "Collect"} ${formatValue(objective.count)} × ${target}`;
}

function questDetailMarkup(quest) {
  const rewards = quest.reward_items.filter(item => item.name);
  return `${detailFactsMarkup([
      ["Level", formatValue(quest.level ?? 0)],
      ["Repeatable", quest.repeatable ? "Yes" : "No"],
      ["XP", quest.xp ? formatValue(quest.xp) : null],
      ["Gold", quest.gold ? formatValue(quest.gold) : null]
    ])}
    ${detailSection("Objective", `<p class="mob-detail-places">${questObjectiveMarkup(quest)}</p>${quest.summary ? `<p class="mob-detail-note">${escapeHtml(quest.summary)}</p>` : ""}`)}
    ${detailSection(quest.givers.length === 1 ? "Given by" : "Given by any of", `<ul class="detail-link-list">${quest.givers.map(giver => `<li>${npcPlace(giver)}</li>`).join("")}</ul>`)}
    ${rewards.length ? detailSection("Item rewards", `<ul class="detail-link-list">${rewards.map(item => `<li>${itemLink(item.slug, item.name)}</li>`).join("")}</ul>`, rewards.length) : ""}`;
}

function recipeDetailMarkup(recipe) {
  const results = recipe.results.map(item => itemLink(item.item_slug, item.name)).join(" + ");
  const ingredients = recipe.ingredients
    ? `<div class="table-wrap"><table class="mob-drop-table"><thead><tr><th>Ingredient</th><th>Amount</th></tr></thead><tbody>${recipe.ingredients.map(item => `<tr><th>${itemLink(item.item_slug, item.name)}</th><td>${item.quantity != null ? `${formatValue(item.quantity)}` : formatValue(item.instances)}${item.stack_size ? ` <small class="npc-stacks">${formatValue(item.instances)} stack${item.instances === 1 ? "" : "s"} of ${formatValue(item.stack_size)}</small>` : ""}</td></tr>`).join("")}</tbody></table></div><p class="mob-detail-note">Stackable ingredients are used in full stacks.</p>`
    : `<p class="mob-detail-note">Ingredients weren't recorded; <a href="${escapeHtml(recipe.url)}" target="_blank" rel="noreferrer">see the recipe on the player database</a>.</p>`;
  return `<div class="mob-detail-hero">
      ${recipe.icon_url ? `<img class="recipe-detail-icon" src="${escapeHtml(recipe.icon_url)}" alt="" width="48" height="48">` : ""}
      ${detailFactsMarkup([
        ["Cost", recipe.cost != null ? `${formatValue(recipe.cost)} gold` : null],
        ["Craft time", recipe.minutes != null ? craftTimeText(recipe.minutes) : null],
        ["Gems to finish now", recipe.finish_gems != null ? formatValue(recipe.finish_gems) : null],
        ["Makes", recipe.quantity > 1 ? `${formatValue(recipe.quantity)} per craft` : "1 per craft"]
      ])}
    </div>
    ${detailSection("Makes", `<p class="mob-detail-places">${results}</p>`)}
    ${detailSection("Ingredients", ingredients)}
    ${detailSection("Crafted at", `<ul class="detail-link-list">${recipe.stations.map(station => `<li>${npcPlace(station)}${station.craft_type ? ` <small class="mob-detail-note">${escapeHtml(station.craft_type)}</small>` : ""}</li>`).join("")}</ul>`, recipe.stations.length)}`;
}

/** The item dialog's "where to get it / used in" sections. */
function itemSetDetailMarkup(set) {
  const pieces = set.pieces.map(piece => `<li>${iconImage(piece.image_url)}<span>${itemLink(piece.slug, piece.name)}<small>${escapeHtml(piece.item_type || "")}${piece.level_requirement ? ` · Lv ${formatValue(piece.level_requirement)}` : ""}</small></span></li>`);
  const bonuses = set.bonuses.map(bonus => `<tr><th>${formatValue(bonus.required_pieces)} pieces</th><td>${escapeHtml(bonus.effects.map(effect => `${effect.value} ${effect.stat}`).join(" · "))}</td></tr>`);
  return `${detailSection("Set bonuses", `<div class="table-wrap"><table class="mob-drop-table set-bonus-table"><tbody>${bonuses.join("")}</tbody></table></div><p class="mob-detail-note">Only the highest tier you reach applies.</p>`)}
    ${detailSection("Pieces", `<ul class="set-piece-list">${pieces.join("")}</ul>`, set.pieces.length)}`;
}

function itemSourcesMarkup(sources) {
  if (!sources) return "";
  const list = rows => `<ul class="detail-link-list">${rows.join("")}</ul>`;
  const questRow = quest => `<li>${detailLink("quests", quest.slug, quest.name)} <span class="zone-tag level">Lv ${formatValue(quest.level ?? 0)}</span>${quest.givers[0] ? ` · ${npcPlace(quest.givers[0])}` : ""}</li>`;
  const recipeRow = (recipe, amount) => `<li>${detailLink("recipes", recipe.slug, recipe.name)}${amount ? ` <small class="mob-detail-note">${amount}</small>` : ""}${recipe.stations[0] ? ` · ${npcPlace(recipe.stations[0])}${recipe.stations.length > 1 ? ` <small class="mob-detail-note">+${recipe.stations.length - 1} more</small>` : ""}` : ""}</li>`;
  const drops = sources.dropped_by.slice(0, 25);
  const sections = [
    sources.sold_by.length && detailSection("Sold by", `<div class="table-wrap"><table class="mob-drop-table"><thead><tr><th>NPC</th><th>Price</th></tr></thead><tbody>${sources.sold_by.map(seller => `<tr><th>${npcPlace(seller)}</th><td>${escapeHtml(shopPriceText(seller))}${seller.faction_requirement ? ` <small class="npc-stacks">${escapeHtml(seller.faction_requirement.rank || `${formatValue(seller.faction_requirement.points)} points`)} ${escapeHtml(seller.faction_requirement.faction || "")}</small>` : ""}</td></tr>`).join("")}</tbody></table></div>`, sources.sold_by.length),
    sources.dropped_by.length && detailSection("Dropped by", `<div class="table-wrap"><table class="mob-drop-table"><thead><tr><th>Mob</th><th>Level</th><th>Best chance</th></tr></thead><tbody>${drops.map(mob => `<tr><th>${detailLink("mobs", mob.mob_slug, mob.mob_name)}</th><td>${formatValue(mob.level)}</td><td>${formatPercent(mob.best_chance_percent)}</td></tr>`).join("")}</tbody></table></div>${sources.dropped_by.length > drops.length ? `<p class="mob-detail-note">Showing the ${drops.length} best of ${formatValue(sources.dropped_by.length)} mobs.</p>` : ""}`, sources.dropped_by.length),
    sources.crafted_by.length && detailSection("Crafted from", list(sources.crafted_by.map(recipe => recipeRow(recipe, recipe.quantity > 1 ? `makes ${formatValue(recipe.quantity)}` : "")))),
    sources.quest_reward.length && detailSection("Quest reward from", list(sources.quest_reward.map(questRow)), sources.quest_reward.length),
    sources.ingredient_in.length && detailSection("Ingredient in", list(sources.ingredient_in.map(recipe => recipeRow(recipe, `needs ${formatValue(recipe.ingredient_quantity)}`))), sources.ingredient_in.length),
    sources.quest_objective.length && detailSection("Collected for quests", list(sources.quest_objective.map(questRow)), sources.quest_objective.length)
  ].filter(Boolean);
  return sections.join("") || '<section class="mob-detail-section"><p class="mob-detail-note">No shop, mob drop, quest, or crafting source is recorded for this item.</p></section>';
}

function openAchievement(record) {
  if (!record) return;
  const search = $("#achievement-search");
  search.value = record.name;
  achievementsState.search = record.name;
  achievementsState.category = "";
  achievementsState.status = "all";
  const all = $('input[name="achievement-status"][value="all"]');
  if (all) all.checked = true;
  setTab("achievements");
  if (achievementsState.list) renderAchievements();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function dropHandling(drop) {
  if (drop.valuation_source === "shop") return { label: "Sold to shop", className: "shop" };
  if (drop.valuation_source === "recently_sold_observation") return { label: "Not sold to shop · Recently sold price", className: "external" };
  if (drop.valuation_source === "market_observation") return { label: "Not sold to shop · Market price", className: "external" };
  return { label: "Not sold · No selected value", className: "unknown" };
}

function openGrindingBreakdown(row) {
  detailRequestId += 1;
  const estimate = row?.estimate || {};
  const dialog = $("#detail-dialog");
  const coins = estimate.coins;
  const drops = estimate.drops || [];
  const consumables = estimate.consumables || [];
  const knownGold = row?.known_gold_per_hour;
  const unknownValues = drops.filter(drop => drop.expected_value_per_hour == null).length;
  const valuationModel = estimate.assumptions?.price_model === "shop_or_recently_sold" ? "Shop or recently sold" : humanize(estimate.assumptions?.price_model || "Unknown");
  const automaticSpawnBound = estimate.cycle_seconds === 0 && estimate.spawn_cap_applied && !estimate.assumptions?.apply_inferred_spawn_cap;
  const spawnCapacity = estimate.inferred_spawn_cap_kills_per_hour == null
    ? "Unknown"
    : `${formatValue(estimate.inferred_spawn_cap_kills_per_hour)} kills/hour${automaticSpawnBound ? " · automatic for zero-second cycle" : estimate.assumptions?.apply_inferred_spawn_cap ? " · enabled" : " · not applied"}`;

  $("#detail-kind").textContent = "Grinding gold breakdown";
  $("#detail-title").textContent = row?.mob_name || estimate.mob_slug || "Grinding route";
  $("#detail-content").innerHTML = `
    <div class="detail-facts">
      <div class="detail-fact"><span>Expected gold / hour</span><strong>${escapeHtml(formatValue(knownGold))}</strong></div>
      <div class="detail-fact"><span>Kills / hour</span><strong>${escapeHtml(formatValue(estimate.kills_per_hour))}</strong></div>
      <div class="detail-fact"><span>Location</span><strong>${escapeHtml(estimate.zone || estimate.profile_summary || "Unknown")}</strong></div>
      <div class="detail-fact"><span>Published map spawns</span><strong>${escapeHtml(formatValue(estimate.published_map_location_count))}</strong></div>
      <div class="detail-fact"><span>Spawn capacity</span><strong>${escapeHtml(spawnCapacity)}</strong></div>
      <div class="detail-fact"><span>Cap affected result</span><strong>${estimate.spawn_cap_applied ? "Yes" : "No"}</strong></div>
    </div>
    ${killCycleMarkup(estimate)}
    <section class="grind-breakdown-section">
      <div class="breakdown-heading"><div><h3>Expected income per hour</h3><p>${escapeHtml(valuationModel)} valuation</p></div>${unknownValues ? `<span class="breakdown-warning">${unknownValues} unvalued ${unknownValues === 1 ? "item" : "items"}</span>` : ""}</div>
      <div class="table-wrap"><table class="stat-table gold-breakdown-table"><thead><tr><th>Source</th><th>Expected / hour</th><th>Unit value</th><th>Handling</th><th>Gold / hour</th></tr></thead><tbody>
        ${coins ? `<tr class="coin-row"><th>Pure coin drops<small>${escapeHtml(formatValue(coins.expected_per_kill))} expected per kill</small></th><td>—</td><td>1 coin</td><td><span class="handling-badge coins">Dropped as coins</span></td><td class="money-cell">${escapeHtml(formatValue(coins.expected_per_hour))}</td></tr>` : '<tr><th>Pure coin drops</th><td colspan="4">No published coin range</td></tr>'}
        ${drops.map(drop => {
          const handling = dropHandling(drop);
          const itemLabel = drop.item_slug ? `<span class="breakdown-item" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(drop.item_slug)}">${escapeHtml(drop.item_label)}</span>` : escapeHtml(drop.item_label);
          return `<tr><th>${itemLabel}<small>${escapeHtml(formatValue(drop.expected_quantity_per_kill))} expected per kill</small></th><td>${escapeHtml(formatValue(drop.expected_quantity_per_hour))}</td><td>${drop.selected_unit_price == null ? "Unknown" : escapeHtml(formatValue(drop.selected_unit_price))}</td><td><span class="handling-badge ${handling.className}">${escapeHtml(handling.label)}</span></td><td class="money-cell ${drop.expected_value_per_hour == null ? "unknown-money" : ""}">${drop.expected_value_per_hour == null ? "Unknown" : escapeHtml(formatValue(drop.expected_value_per_hour))}</td></tr>`;
        }).join("") || '<tr><td colspan="5">No item drops in this profile.</td></tr>'}
      </tbody><tfoot><tr><th colspan="4">Known income subtotal</th><td class="money-cell">${escapeHtml(formatValue((coins?.expected_per_hour || 0) + drops.reduce((sum, drop) => sum + (drop.expected_value_per_hour || 0), 0)))}</td></tr>${consumables.length ? `<tr class="cost-row"><th colspan="4">Consumable costs</th><td>−${escapeHtml(formatValue(estimate.expected_consumable_cost_per_hour))}</td></tr>` : ""}<tr class="total-row"><th colspan="4">Expected gold / hour</th><td class="money-cell">${escapeHtml(formatValue(knownGold))}</td></tr></tfoot></table></div>
      ${unknownValues ? '<p class="breakdown-note">Unknown item values contribute zero to the leaderboard’s known gold/hour subtotal. They are not assumed worthless.</p>' : ""}
    </section>
    ${consumables.length ? `<section class="grind-breakdown-section"><div class="breakdown-heading"><div><h3>Consumable costs</h3><p>Subtracted from expected income</p></div></div><ul class="breakdown-cost-list">${consumables.map(item => `<li><span>${escapeHtml(item.label)} · ${escapeHtml(formatValue(item.expected_quantity_per_kill))}/kill</span><strong>−${escapeHtml(formatValue(item.expected_cost_per_hour))} / hour</strong></li>`).join("")}</ul></section>` : ""}`;
  if (!dialog.open) dialog.showModal();
}

function parseJson(textarea, label) {
  try { return JSON.parse(textarea.value); }
  catch (error) { throw new Error(`${label} contains invalid JSON: ${error.message}`); }
}

function validateTextarea(textarea, output) {
  try {
    JSON.parse(textarea.value);
    output.innerHTML = `${icon("check")} Valid JSON`;
    output.className = "json-validity valid";
    textarea.removeAttribute("aria-invalid");
    return true;
  } catch (error) {
    output.textContent = `Invalid JSON · ${error.message}`;
    output.className = "json-validity invalid";
    textarea.setAttribute("aria-invalid", "true");
    return false;
  }
}

function formatValue(value, key = "") {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (value === null) return "—";
  if (typeof value === "number") {
    // Negative zero (or a tiny negative that rounds to zero) must not display as "-0".
    const formatted = (Number.isInteger(value) ? value.toLocaleString() : value.toLocaleString(undefined, { maximumFractionDigits: 2 }))
      .replace(/^-(0(?:[.,]0+)?)$/, "$1");
    if (/percent/i.test(key)) return `${formatted}%`;
    if (/seconds/i.test(key)) return `${formatted}s`;
    return formatted;
  }
  return String(value);
}

function flattenMetrics(value, prefix = "", depth = 0, result = []) {
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 2) return result;
  Object.entries(value).forEach(([key, item]) => {
    const path = prefix ? `${prefix} · ${humanize(key)}` : humanize(key);
    if (["number", "boolean"].includes(typeof item)) result.push({ key, label: path, value: item });
    else if (item && typeof item === "object" && !Array.isArray(item)) flattenMetrics(item, path, depth + 1, result);
  });
  return result;
}

const PRIORITIES = [
  "expected_outgoing_dps", "expected_time_to_kill_seconds", "survives_in_expectation", "expected_remaining_health",
  "kills_per_hour", "cycle_seconds", "expected_net_value_per_hour", "expected_total_coins_and_items_per_hour",
  "level", "allocated_points", "unspent_points", "allocation_budget", "is_valid", "valid", "ranking_value"
];

function selectMetrics(data) {
  const metrics = flattenMetrics(data);
  return metrics.sort((a, b) => {
    const aIndex = PRIORITIES.findIndex(key => a.key === key);
    const bIndex = PRIORITIES.findIndex(key => b.key === key);
    return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
  }).slice(0, 9);
}

function resultTitle(data, fallback) {
  return data?.mob_slug || data?.name || data?.build?.name || fallback;
}

function renderResult(container, data, title) {
  container.classList.remove("result-placeholder");
  const metrics = selectMetrics(data);
  const notes = Array.isArray(data?.notes) ? data.notes : Array.isArray(data?.encounter?.notes) ? data.encounter.notes : [];
  const errors = Array.isArray(data?.errors) ? data.errors : [];
  const warnings = Array.isArray(data?.warnings) ? data.warnings : [];
  container.innerHTML = `
    <div class="result-header"><div><p class="eyebrow">Calculation complete</p><h2>${escapeHtml(resultTitle(data, title))}</h2></div></div>
    ${metrics.length ? `<div class="result-metrics">${metrics.map(metric => `<div class="metric"><span class="metric-label">${escapeHtml(metric.label)}</span><strong class="metric-value">${escapeHtml(formatValue(metric.value, metric.key))}</strong></div>`).join("")}</div>` : ""}
    ${errors.length ? `<section class="result-section"><h3>Validation errors</h3><ul class="note-list">${errors.map(note => `<li>${escapeHtml(typeof note === "string" ? note : pretty(note))}</li>`).join("")}</ul></section>` : ""}
    ${warnings.length ? `<section class="result-section"><h3>Warnings</h3><ul class="note-list">${warnings.map(note => `<li>${escapeHtml(typeof note === "string" ? note : pretty(note))}</li>`).join("")}</ul></section>` : ""}
    ${notes.length ? `<section class="result-section"><h3>Model notes</h3><ul class="note-list">${notes.map(note => `<li>${escapeHtml(note)}</li>`).join("")}</ul></section>` : ""}
    <details class="raw-result"><summary>View raw JSON</summary><pre>${escapeHtml(pretty(data))}</pre></details>`;
}

function renderBuildSheet(container, data, build = buildFromGuided(), view = {}) {
  container.classList.remove("result-placeholder");
  const inspection = data.build;
  const comparison = view.comparison || null;
  const chip = (key, prefix = "") => deltaChip(comparison?.get(key), { prefix, baseName: "Build A" });
  const derived = inspection.confirmed_derived_stats || {};
  const itemStats = inspection.item_stats || {};
  const setStats = inspection.set_bonus_stats || {};
  const activeStats = inspection.active_effect_stats || {};
  const activeEnergyRegen = inspection.active_energy_regen || { expected_per_second: 0, effects: [] };
  const activeHealthRegen = inspection.active_health_regen || { expected_per_second: 0, effects: [] };
  const finalAttributes = inspection.final_attributes || {};
  const errors = (inspection.issues || []).filter(issue => issue.kind === "error");
  const unresolvedIssues = (inspection.issues || []).filter(issue => issue.kind === "unresolved");
  const damage = derived.panel_damage_min == null ? "Unresolved" : `${formatValue(derived.panel_damage_min)}–${formatValue(derived.panel_damage_max)}`;
  const dodge = derived.displayed_dodge_percent;
  const statCards = [
    ["Maximum health", derived.maximum_health, chip("max-health")],
    ["Maximum energy", derived.maximum_energy, chip("max-energy")],
    ["Damage", damage, chip("damage-min", "min ") + chip("damage-max", "max ")],
    ["Expected basic-attack DPS", derived.expected_basic_attack_dps ?? "Unresolved", chip("basic-dps")],
    ["Attack Power", derived.attack_power ?? "Unresolved", chip("attack-power")],
    ["Armor", derived.armor, chip("armor")],
    ["Attack interval", `${formatValue(derived.attack_interval_seconds)}s`, chip("attack-interval")],
    ["Critical chance", derived.displayed_crit_percent == null ? "Unresolved" : `${formatValue(derived.displayed_crit_percent)}%`, chip("crit")],
    ["Dodge chance", dodge == null ? "Unresolved" : `${formatValue(dodge)}%`, chip("dodge")],
    ["Out-of-combat HP regen", `${formatValue(derived.out_of_combat_health_regen_per_tick_candidate)} / ${derived.out_of_combat_regen_tick_seconds}s`, chip("ooc-hp-regen") + chip("regen-tick", "tick ")],
    ["Out-of-combat Energy regen", `${formatValue(derived.out_of_combat_energy_regen_per_tick_candidate)} / ${derived.out_of_combat_regen_tick_seconds}s`, chip("ooc-energy-regen")],
    ["In-combat HP regen", `${formatValue(activeHealthRegen.expected_per_second)} / sec`, chip("combat-hp-regen")],
    ["In-combat Energy regen", `${formatValue(activeEnergyRegen.expected_per_second)} / sec`, chip("combat-energy-regen")]
  ];
  const attributes = ["stamina", "strength", "agility", "intellect"];
  const modifiers = [
    ["attack_power", "Attack Power", itemStats.attack_power, setStats.attack_power, activeStats.attack_power], ["crit", "Crit", itemStats.crit, setStats.crit, activeStats.crit],
    ["flat_damage", "Flat Damage", itemStats.flat_damage, setStats.flat_damage, activeStats.flat_damage], ["max_health", "Maximum Health", itemStats.max_health, setStats.max_health, activeStats.max_health],
    ["max_energy", "Maximum Energy", itemStats.max_energy, setStats.max_energy, activeStats.max_energy], ["health_regen", "Health Regen", itemStats.health_regen, setStats.health_regen, activeStats.health_regen],
    ["energy_regen", "Energy Regen", itemStats.energy_regen, setStats.energy_regen, activeStats.energy_regen], ["cast_time_reduction", "Cast Time Reduction", itemStats.cast_time_reduction, setStats.cast_time_reduction, activeStats.cast_time_reduction],
    ["attack_speed_reduction_ms", "Attack Speed Reduction (ms)", 0, 0, activeStats.attack_speed_reduction_ms]
  ].filter(([key, , item, set, active]) => item || set || active || comparison?.get(`modifier-${key}-total`)?.delta.changed);
  const attackRecommendations = inspection.recommended_attack_skills || { top: [], model_notes: [] };
  const isWorkspace = !view.targetLabel;

  container.innerHTML = `<div class="build-sheet${comparison ? " is-comparing" : ""}">
    ${view.bar || ""}
    <header class="build-sheet-header"><div><p class="eyebrow">${isWorkspace ? "Live character sheet" : `Build B · ${escapeHtml(view.targetLabel)}`}</p><h2>Level ${escapeHtml(inspection.level)} ${escapeHtml(humanize(inspection.progression))}${chip("level")}${chip("progression")}</h2><p>${inspection.allocated_points.toLocaleString()} assigned${chip("allocated-points")} · ${inspection.unspent_points.toLocaleString()} unassigned${chip("unspent-points")}</p></div><div class="build-sheet-actions"><span class="build-state ${errors.length ? "invalid" : "valid"}">${errors.length ? `${errors.length} invalid` : "Valid build"}</span>${chip("errors", "errors ")}${view.active ? "" : '<button class="text-button" type="button" data-compare-action="pin" title="Snapshot this build as Build A and see later edits as inline changes">Pin as baseline</button><button class="text-button" type="button" data-compare-action="setup">Compare builds…</button>'}</div></header>
    <section class="derived-stat-grid">${statCards.map(([label, value, delta]) => `<article class="derived-stat"><span>${escapeHtml(label)}</span><strong>${escapeHtml(formatValue(value))}${delta}</strong></article>`).join("")}</section>
    <section class="sheet-section"><div class="sheet-heading"><h3>Attribute breakdown</h3><span>Base values are 20</span></div><div class="table-wrap"><table class="stat-table"><thead><tr><th>Attribute</th><th>Base</th><th>Allocated</th><th>Gear</th><th>Set</th><th>Buff / pet</th><th>Total</th></tr></thead><tbody>${attributes.map(attribute => `<tr><th>${humanize(attribute)}</th><td>20</td><td>${formatValue(build.allocated?.[attribute] || 0)}${chip(`${attribute}-allocated`)}</td><td>${formatValue(itemStats[attribute] || 0)}${chip(`${attribute}-gear`)}</td><td>${formatValue(setStats[attribute] || 0)}${chip(`${attribute}-set`)}</td><td>${formatValue(activeStats[attribute] || 0)}${chip(`${attribute}-active`)}</td><td><strong>${formatValue(finalAttributes[attribute])}</strong>${chip(`${attribute}-total`)}</td></tr>`).join("")}</tbody></table></div></section>

    <section class="sheet-section"><div class="sheet-heading"><h3>Direct modifiers</h3><span>Gear, set, buffs, and pet</span></div>${modifiers.length ? `<div class="modifier-grid">${modifiers.map(([key, label, item, set, active]) => `<div><span>${escapeHtml(label)}</span><strong>${formatValue((item || 0) + (set || 0) + (active || 0))}${chip(`modifier-${key}-total`)}</strong><small>Gear ${formatValue(item || 0)}${chip(`modifier-${key}-gear`)} · Set ${formatValue(set || 0)}${chip(`modifier-${key}-set`)} · Active ${formatValue(active || 0)}${chip(`modifier-${key}-active`)}</small></div>`).join("")}</div>` : '<p class="sheet-empty">No direct modifiers.</p>'}</section>
    <section class="sheet-section"><div class="sheet-heading"><h3>Top castable attack skills</h3><span>${attackRecommendations.castable_distinct_skills || 0} eligible${chip("castable-skills")} · ${escapeHtml(formatValue(activeEnergyRegen.expected_per_second))} Energy/s</span></div>${attackRecommendations.top.length ? `<div class="attack-recommendation-grid">${attackRecommendations.top.map((skill, index) => `<article data-tooltip-kind="skill" data-tooltip-slug="${escapeHtml(skill.skill_slug)}"><span class="recommendation-rank">#${index + 1}</span><div><strong>${escapeHtml(skill.skill_name)}${skill.rank == null ? "" : ` · Rank ${escapeHtml(skill.rank)}`}${index < 3 ? chip(`skill-${index}-name`) : ""}</strong><span>${escapeHtml(formatValue(skill.sustained_expected_dps))} sustained DPS${index < 3 ? chip(`skill-${index}-sustained`) : ""}</span><small>${escapeHtml(formatValue(skill.standalone_expected_dps))} burst DPS${index < 3 ? chip(`skill-${index}-burst`) : ""} · ${escapeHtml(formatValue(skill.expected_damage_per_cast))} damage/cast · ${escapeHtml(formatValue(skill.energy_cost))} Energy</small><small>${skill.is_energy_sustainable ? "Fully sustained by active Energy regen" : `${escapeHtml(formatValue(skill.full_energy_casts))} casts from full Energy · needs ${escapeHtml(formatValue(skill.energy_per_second_at_timing_limit))} Energy/s for full speed`}</small></div></article>`).join("")}</div><p class="recommendation-note">Ranked by sustained DPS using active buff, morph, and pet Energy ticks as long-run Energy/second; ties use burst DPS. Out-of-combat regeneration is excluded. Initial Energy is shown as full-energy casts rather than amortized over an invented fight duration.</p>` : '<p class="sheet-empty">No direct-damage skill meets this build’s local level, progression, attribute, and one-cast Energy requirements.</p>'}</section>

    ${(errors.length || unresolvedIssues.length) ? `<section class="sheet-section issues-section"><div class="sheet-heading"><h3>Validation and unresolved rules</h3><span>${errors.length + unresolvedIssues.length} notices${chip("unresolved", "unresolved ")}</span></div><ul class="note-list">${[...errors, ...unresolvedIssues].map(issue => `<li class="${issue.kind}"><strong>${humanize(issue.kind)}:</strong> ${escapeHtml(issue.message)}</li>`).join("")}</ul></section>` : ""}
    <section class="sheet-section unresolved-section"><div class="sheet-heading"><h3>Mechanics still unresolved</h3><span>Not silently guessed</span></div><ul class="note-list">${(derived.unresolved || []).map(note => `<li>${escapeHtml(note)}</li>`).join("")}</ul></section>
    <details class="raw-result"><summary>View raw JSON</summary><pre>${escapeHtml(pretty(data))}</pre></details>
  </div>`;
}

const COMPARE_STATE_KEY = "compare-state";
const LEGACY_COMPARE_BASELINE_KEY = "build-baseline";
const HIGHER = "higher";
const LOWER = "lower";
const CURRENT_SIDE = Object.freeze({ source: "current" });

function snapshotSide(build, label, origin, extra = {}) {
  return { source: "snapshot", build: JSON.parse(JSON.stringify(migrateBuild(build))), label, origin, saved_at: new Date().toISOString(), ...extra };
}

function validSide(value) {
  if (value?.source === "current") return CURRENT_SIDE;
  if (value?.source === "snapshot" && value.build && typeof value.build === "object" && !Array.isArray(value.build)) {
    return { ...value, build: migrateBuild(value.build) };
  }
  return null;
}

function readCompareState() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey(COMPARE_STATE_KEY)) || "null");
    if (stored) return { a: validSide(stored.a), b: validSide(stored.b) || CURRENT_SIDE, pinned: validSide(stored.pinned) };
    const legacy = JSON.parse(localStorage.getItem(storageKey(LEGACY_COMPARE_BASELINE_KEY)) || "null");
    if (legacy?.build) {
      const pinned = { ...snapshotSide(legacy.build, "Pinned baseline", "pinned"), saved_at: legacy.saved_at || null };
      return { a: pinned, b: CURRENT_SIDE, pinned };
    }
  } catch { /* Storage can be disabled or malformed. */ }
  return { a: null, b: CURRENT_SIDE, pinned: null };
}

function saveCompareState() {
  const { a, b, pinned } = state.compare;
  store(COMPARE_STATE_KEY, JSON.stringify({ a, b, pinned }));
  try { localStorage.removeItem(storageKey(LEGACY_COMPARE_BASELINE_KEY)); } catch { /* Storage can be disabled. */ }
}

function sideLabel(side) {
  if (!side) return "—";
  if (side.source === "current") return "Current build";
  const when = side.saved_at ? new Date(side.saved_at) : null;
  const time = when && !Number.isNaN(when.getTime()) ? when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
  return side.origin === "code" ? side.label : [side.label, time].filter(Boolean).join(" · ");
}

function codeSideLabel(decoded) {
  const build = decoded.build || {};
  const weaponSlug = (build.equipment || []).find(entry => entry.slot === "main-hand")?.item_slug;
  const weapon = weaponSlug ? state.itemNames.get(weaponSlug) || humanize(weaponSlug.replace(/-\d+$/, "")) : null;
  const summary = [`Lv ${build.level ?? "?"} ${humanize(build.progression || "spawn")}`, weapon].filter(Boolean).join(" · ");
  if (decoded.name) return `${decoded.name} · ${summary}`;
  return `${decoded.source === "database" ? "Database code" : "Build code"} · ${summary}`;
}

function comparisonNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return value ?? null;
  return Object.is(value, -0) ? 0 : value;
}

// Every numeric value the live character sheet shows, flattened into comparable rows keyed for inline chips.
// `better` is "higher", "lower", or null (neutral: no colour).
function comparisonEntries(inspection, build) {
  const rows = [];
  const add = (key, label, value, options = {}) => rows.push({ key, label, value: comparisonNumber(value), better: null, unit: "", missing: "—", ...options });
  const derived = inspection.confirmed_derived_stats || {};
  const itemStats = inspection.item_stats || {};
  const setStats = inspection.set_bonus_stats || {};
  const activeStats = inspection.active_effect_stats || {};
  const finalAttributes = inspection.final_attributes || {};
  const energyRegen = inspection.active_energy_regen || {};
  const healthRegen = inspection.active_health_regen || {};
  const unresolved = "Unresolved";

  add("max-health", "Maximum health", derived.maximum_health, { better: HIGHER, missing: unresolved });
  add("max-energy", "Maximum energy", derived.maximum_energy, { better: HIGHER, missing: unresolved });
  add("damage-min", "Damage (min)", derived.panel_damage_min, { better: HIGHER, missing: unresolved });
  add("damage-max", "Damage (max)", derived.panel_damage_max, { better: HIGHER, missing: unresolved });
  add("basic-dps", "Expected basic-attack DPS", derived.expected_basic_attack_dps, { better: HIGHER, missing: unresolved });
  add("attack-power", "Attack Power", derived.attack_power, { better: HIGHER, missing: unresolved });
  add("armor", "Armor", derived.armor, { better: HIGHER, missing: unresolved });
  add("attack-interval", "Attack interval", derived.attack_interval_seconds, { better: LOWER, unit: "s", missing: unresolved });
  add("crit", "Critical chance", derived.displayed_crit_percent, { better: HIGHER, unit: "%", missing: unresolved });
  add("dodge", "Dodge chance", derived.displayed_dodge_percent, { better: HIGHER, unit: "%", missing: unresolved });
  add("ooc-hp-regen", "Out-of-combat HP regen", derived.out_of_combat_health_regen_per_tick_candidate, { better: HIGHER, missing: unresolved });
  add("ooc-energy-regen", "Out-of-combat Energy regen", derived.out_of_combat_energy_regen_per_tick_candidate, { better: HIGHER, missing: unresolved });
  add("regen-tick", "Out-of-combat regen tick", derived.out_of_combat_regen_tick_seconds, { unit: "s", missing: unresolved });
  add("combat-hp-regen", "In-combat HP regen", healthRegen.expected_per_second, { better: HIGHER, missing: unresolved });
  add("combat-energy-regen", "In-combat Energy regen", energyRegen.expected_per_second, { better: HIGHER, missing: unresolved });

  add("level", "Level", inspection.level);
  add("progression", "Progression", inspection.progression == null ? null : humanize(inspection.progression));
  add("allocated-points", "Assigned points", inspection.allocated_points);
  add("unspent-points", "Unassigned points", inspection.unspent_points);

  for (const attribute of ALLOCATED_ATTRIBUTES) {
    const name = humanize(attribute);
    add(`${attribute}-total`, `${name} total`, finalAttributes[attribute], { better: HIGHER });
    add(`${attribute}-allocated`, `${name} allocated`, build?.allocated?.[attribute] ?? 0);
    add(`${attribute}-gear`, `${name} from gear`, itemStats[attribute] ?? 0, { better: HIGHER });
    add(`${attribute}-set`, `${name} from set`, setStats[attribute] ?? 0, { better: HIGHER });
    add(`${attribute}-active`, `${name} from buffs / pet`, activeStats[attribute] ?? 0, { better: HIGHER });
  }

  const modifierDefinitions = [
    ["attack_power", "Attack Power"], ["crit", "Crit"], ["flat_damage", "Flat Damage"], ["max_health", "Maximum Health"],
    ["max_energy", "Maximum Energy"], ["health_regen", "Health Regen"], ["energy_regen", "Energy Regen"],
    ["cast_time_reduction", "Cast Time Reduction"], ["attack_speed_reduction_ms", "Attack Speed Reduction (ms)"]
  ];
  for (const [key, label] of modifierDefinitions) {
    const item = key === "attack_speed_reduction_ms" ? 0 : itemStats[key] || 0;
    const set = key === "attack_speed_reduction_ms" ? 0 : setStats[key] || 0;
    const active = activeStats[key] || 0;
    add(`modifier-${key}-total`, `${label} modifier`, item + set + active, { better: HIGHER });
    add(`modifier-${key}-gear`, `${label} from gear`, item, { better: HIGHER });
    add(`modifier-${key}-set`, `${label} from set`, set, { better: HIGHER });
    add(`modifier-${key}-active`, `${label} from buffs / pet`, active, { better: HIGHER });
  }

  const recommendations = inspection.recommended_attack_skills || {};
  const top = recommendations.top || [];
  add("castable-skills", "Eligible attack skills", recommendations.castable_distinct_skills ?? null, { better: HIGHER });
  for (let index = 0; index < 3; index += 1) {
    const skill = top[index];
    add(`skill-${index}-name`, `#${index + 1} attack skill`, skill ? `${skill.skill_name}${skill.rank == null ? "" : ` · Rank ${skill.rank}`}` : null, { missing: "None" });
    add(`skill-${index}-sustained`, `#${index + 1} sustained DPS`, skill ? skill.sustained_expected_dps : null, { better: HIGHER, missing: "None" });
    add(`skill-${index}-burst`, `#${index + 1} burst DPS`, skill ? skill.standalone_expected_dps : null, { better: HIGHER, missing: "None" });
  }

  add("build-cost", "Build cost", inspection.build_cost?.total ?? null, { better: LOWER, unit: " coins" });

  const issues = inspection.issues || [];
  add("errors", "Validation errors", issues.filter(issue => issue.kind === "error").length, { better: LOWER });
  add("unresolved", "Unresolved rules", issues.filter(issue => issue.kind === "unresolved").length);
  return rows;
}

function comparisonCell(row) {
  if (!row || row.value == null) return row?.missing ?? "—";
  if (typeof row.value === "number") return `${formatValue(row.value)}${row.unit || ""}`;
  return formatValue(row.value);
}

function comparisonDelta(base, next, better, unit = "") {
  const a = base?.value;
  const b = next?.value;
  if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) {
    return { text: "—", tone: "none", changed: comparisonCell(base) !== comparisonCell(next) };
  }
  let delta = b - a;
  if (Math.abs(delta) < 1e-9) delta = 0;
  const magnitude = Math.abs(delta) < 0.005 ? Math.abs(delta) : Math.round(Math.abs(delta) * 100) / 100;
  const text = delta === 0 ? `0${unit}` : `${delta > 0 ? "+" : "-"}${formatValue(magnitude)}${unit}`;
  const tone = delta === 0 || !better ? "neutral" : ((delta > 0) === (better === HIGHER) ? "good" : "bad");
  return { text, tone, changed: delta !== 0 };
}

function diffComparison(baseRows, nextRows) {
  const baseByKey = new Map(baseRows.map(row => [row.key, row]));
  const rows = nextRows.map(next => {
    const base = baseByKey.get(next.key);
    return { ...next, base, next, delta: comparisonDelta(base, next, next.better, next.unit) };
  });
  return new Map(rows.map(row => [row.key, row]));
}

function comparisonCounts(comparison) {
  const rows = [...comparison.values()];
  return { better: rows.filter(row => row.delta.tone === "good").length, worse: rows.filter(row => row.delta.tone === "bad").length };
}

// Small inline chip appended to an existing value; nothing is rendered when the value is unchanged.
function deltaChip(row, { prefix = "", baseName = "Build A", focusable = true } = {}) {
  if (!row || !row.delta.changed) return "";
  const { tone, text } = row.delta;
  const baseline = comparisonCell(row.base);
  const verdict = tone === "good" ? "better" : tone === "bad" ? "worse" : "changed";
  return `<span class="delta-chip delta-${tone}" data-delta-key="${escapeHtml(row.key)}" data-delta="${escapeHtml(text)}" data-tone="${tone}"${focusable ? ' tabindex="0"' : ""} title="${escapeHtml(`${row.label} · ${baseName}: ${baseline}`)}">${escapeHtml(prefix)}${escapeHtml(text)}<span class="sr-only">, ${verdict} than ${escapeHtml(baseName)} (${escapeHtml(baseline)})</span></span>`;
}

function snapshotKey(side) { return JSON.stringify(side.build); }

function ensureSideInspection(side) {
  if (!side || side.source !== "snapshot") return Promise.resolve();
  const key = snapshotKey(side);
  const cached = state.compare.cache.get(key);
  if (cached) return cached.promise;
  const entry = {};
  entry.promise = api("/api/build/inspect", { method: "POST", body: JSON.stringify(side.build) })
    .then(data => { entry.inspection = data.build; }, error => { entry.error = error; state.compare.cache.delete(key); });
  state.compare.cache.set(key, entry);
  return entry.promise;
}

function resolveSide(side) {
  if (!side) return null;
  if (side.source === "current") return state.buildInspection ? { inspection: state.buildInspection, build: state.buildInspectionBuild || buildFromGuided() } : { loading: true };
  const entry = state.compare.cache.get(snapshotKey(side));
  if (entry?.inspection) return { inspection: entry.inspection, build: side.build };
  if (entry?.error) return { error: entry.error };
  return { loading: true };
}

function comparisonBarMarkup({ a, b, aSide, comparison }) {
  const counts = comparison ? comparisonCounts(comparison) : null;
  const status = aSide?.error ? `<span class="compare-bar-error" role="alert">Build A could not be inspected: ${escapeHtml(aSide.error.message || aSide.error)}</span>`
    : !comparison ? '<span class="compare-bar-muted">Inspecting Build A…</span>'
    : `<span class="compare-summary"><span class="compare-chip delta-good" data-compare-better="${counts.better}">${counts.better} better</span><span class="compare-chip delta-bad" data-compare-worse="${counts.worse}">${counts.worse} worse</span></span>`;
  const viewingSnapshot = b.source === "snapshot";
  return `<div class="compare-bar" id="build-compare" role="region" aria-label="Build comparison">
    <p class="compare-bar-text"><span class="compare-bar-kicker">Comparing</span> <strong data-compare-b>B: ${escapeHtml(sideLabel(b))}</strong> <span class="compare-bar-muted">vs</span> <strong data-compare-a>A: ${escapeHtml(sideLabel(a))}</strong> ${status}</p>
    <div class="compare-bar-actions">${viewingSnapshot ? '<button class="text-button" type="button" data-compare-action="view-current">View current build</button><button class="text-button" type="button" data-compare-action="load-b">Load B into workspace</button>' : ""}<button class="text-button" type="button" data-compare-action="swap">Swap A/B</button><button class="text-button" type="button" data-compare-action="setup">Change…</button><button class="text-button" type="button" data-compare-action="clear">Clear</button></div>
  </div>`;
}

function renderBuildView() {
  const container = $("#build-result");
  const { a } = state.compare;
  const b = state.compare.b || CURRENT_SIDE;
  const active = Boolean(a);
  const bSide = resolveSide(b);
  const aSide = active ? resolveSide(a) : null;
  if (!bSide.inspection) {
    if (b.source === "current" && !state.buildInspection) return;
    container.classList.remove("result-placeholder");
    const bar = active ? comparisonBarMarkup({ a, b, aSide, comparison: null }) : "";
    container.innerHTML = `<div class="build-sheet">${bar}${bSide.error ? errorMarkup(bSide.error, "Could not inspect Build B") : loadingMarkup("Inspecting Build B…")}</div>`;
    return;
  }
  const comparison = active && aSide?.inspection ? diffComparison(comparisonEntries(aSide.inspection, aSide.build), comparisonEntries(bSide.inspection, bSide.build)) : null;
  renderBuildCost(bSide.inspection, comparison, { includeOutfit: b.source === "current" });
  renderBuildSheet(container, { build: bSide.inspection }, bSide.build, {
    active,
    comparison,
    targetLabel: b.source === "snapshot" ? sideLabel(b) : null,
    bar: active ? comparisonBarMarkup({ a, b, aSide, comparison }) : ""
  });
}

async function refreshBuildView() {
  renderBuildView();
  await Promise.all([ensureSideInspection(state.compare.a), ensureSideInspection(state.compare.b)]);
  renderBuildView();
}

function setComparison(a, b = CURRENT_SIDE) {
  state.compare.a = a;
  state.compare.b = b || CURRENT_SIDE;
  saveCompareState();
  return refreshBuildView();
}

function pinCurrentBuild() {
  const pinned = snapshotSide(buildFromGuided(), "Pinned baseline", "pinned");
  state.compare.pinned = pinned;
  if (state.buildInspection) state.compare.cache.set(snapshotKey(pinned), { inspection: state.buildInspection, promise: Promise.resolve() });
  return pinned;
}

function focusCompareControl(action) {
  $(`#build-result [data-compare-action="${action}"]`)?.focus();
}

async function handleCompareAction(action) {
  const { a, b } = state.compare;
  if (action === "pin") {
    await setComparison(pinCurrentBuild(), CURRENT_SIDE);
    toast("Pinned as Build A · edits now show inline changes");
    focusCompareControl("clear");
  } else if (action === "setup") {
    openCompareDialog();
  } else if (action === "clear") {
    await setComparison(null, CURRENT_SIDE);
    toast("Comparison cleared");
    focusCompareControl("setup");
  } else if (action === "swap" && a) {
    await setComparison(b, a);
    toast("Swapped Build A and Build B");
    focusCompareControl("swap");
  } else if (action === "view-current" && b.source === "snapshot") {
    await setComparison(a?.source === "current" ? b : a, CURRENT_SIDE);
    focusCompareControl("swap");
  } else if (action === "load-b" && b.source === "snapshot") {
    const previous = snapshotSide(buildFromGuided(), "Previous workspace", "pinned");
    if (b.outfit) applyDecodedOutfit(b.outfit);
    $("#build-json").value = pretty(b.build);
    applyBuildToGuided(b.build);
    syncBuildFromGuided();
    await setComparison(a?.source === "current" ? previous : a, CURRENT_SIDE);
    toast("Build B loaded into your workspace");
    focusCompareControl("swap");
  }
}

function setCompareDialogSide(side, value, code = "") {
  const radio = $(`#compare-form input[name="compare-${side}"][value="${value}"]`);
  if (radio && !radio.disabled) radio.checked = true;
  if (code) $(`#compare-${side}-code`).value = code;
}

function openCompareDialog({ codeForA = "" } = {}) {
  const { a, b, pinned } = state.compare;
  const pinnedRadio = $('#compare-form input[name="compare-a"][value="pinned"]');
  pinnedRadio.disabled = !pinned;
  $("#compare-a-pinned-label").textContent = pinned ? sideLabel(pinned) : "Nothing pinned yet — use “Pin current now”";
  for (const side of ["a", "b"]) { $(`#compare-${side}-error`).hidden = true; $(`#compare-${side}-error`).textContent = ""; }
  const current = side => side?.source === "current" ? "current" : side?.origin === "code" ? "code" : side ? "pinned" : null;
  setCompareDialogSide("a", codeForA ? "code" : current(a) === "pinned" && pinned && JSON.stringify(a.build) === JSON.stringify(pinned.build) ? "pinned" : current(a) || (pinned ? "pinned" : "code"), codeForA || (a?.origin === "code" ? a.code || "" : ""));
  setCompareDialogSide("b", current(b) === "code" ? "code" : "current", b?.origin === "code" ? b.code || "" : "");
  const dialog = $("#compare-dialog");
  if (!dialog.open) dialog.showModal();
  $(`#compare-form input[name="compare-a"]:checked`)?.focus();
}

async function resolveDialogSide(side) {
  const choice = $(`#compare-form input[name="compare-${side}"]:checked`)?.value;
  const error = $(`#compare-${side}-error`);
  const name = side === "a" ? "Build A" : "Build B";
  if (choice === "current") return CURRENT_SIDE;
  if (choice === "pinned") {
    if (state.compare.pinned) return state.compare.pinned;
    throw Object.assign(new Error("Nothing is pinned yet."), { side });
  }
  const code = $(`#compare-${side}-code`).value.trim();
  if (!code) throw Object.assign(new Error(`Paste a build code or link for ${name}.`), { side });
  try {
    const decoded = await decodeBuildCode(code);
    return snapshotSide(decoded.build, codeSideLabel(decoded), "code", { code, outfit: decoded.outfit || null });
  } catch (cause) {
    error.hidden = false;
    throw Object.assign(new Error(`${name}: ${cause.message || cause}`), { side });
  }
}

async function submitCompareDialog(event) {
  event.preventDefault();
  const button = $("#compare-submit");
  button.disabled = true;
  for (const side of ["a", "b"]) { $(`#compare-${side}-error`).hidden = true; $(`#compare-${side}-error`).textContent = ""; }
  try {
    const results = await Promise.allSettled([resolveDialogSide("a"), resolveDialogSide("b")]);
    let failed = false;
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        failed = true;
        const side = index === 0 ? "a" : "b";
        $(`#compare-${side}-error`).textContent = result.reason.message || String(result.reason);
        $(`#compare-${side}-error`).hidden = false;
      }
    });
    if (failed) { $("#compare-form .compare-code-error:not([hidden])")?.closest("fieldset")?.querySelector("textarea, input:checked")?.focus(); return; }
    const [a, b] = results.map(result => result.value);
    if (a.source === "current" && b.source === "current") {
      $("#compare-b-error").textContent = "Build A and Build B are both the current build — choose a pinned snapshot or a code for one of them.";
      $("#compare-b-error").hidden = false;
      return;
    }
    $("#compare-dialog").close();
    await setComparison(a, b);
    toast(b.source === "snapshot" ? "Showing Build B with changes from Build A · your workspace is unchanged" : "Comparison updated");
  } finally {
    button.disabled = false;
  }
}

function initBuildComparison() {
  Object.assign(state.compare, readCompareState());
  const result = $("#build-result");
  result.addEventListener("click", event => {
    const button = event.target.closest("[data-compare-action]");
    if (button) handleCompareAction(button.dataset.compareAction);
  });
  const dialog = $("#compare-dialog");
  $("[data-close-compare]").addEventListener("click", () => dialog.close());
  $("#compare-cancel").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  $("#compare-form").addEventListener("submit", submitCompareDialog);
  $("#compare-pin-now").addEventListener("click", () => {
    pinCurrentBuild();
    saveCompareState();
    const radio = $('#compare-form input[name="compare-a"][value="pinned"]');
    radio.disabled = false;
    radio.checked = true;
    $("#compare-a-pinned-label").textContent = sideLabel(state.compare.pinned);
    toast("Current build pinned");
  });
  for (const side of ["a", "b"]) {
    $(`#compare-${side}-code`).addEventListener("input", () => setCompareDialogSide(side, "code"));
  }
}

// Equipment swap preview inside the item picker: inspect the build with the candidate substituted.
const SWAP_KEY_STATS = ["basic-dps", "damage", "attack-interval", "attack-power", "armor", "max-health", "max-energy", "crit", "dodge"];
const itemCompareFields = () => [
  ["damage_min", "Damage (min)", HIGHER, item => item.damage_min],
  ["damage_max", "Damage (max)", HIGHER, item => item.damage_max],
  ["attack_speed", "Attack speed", LOWER, item => item.attack_speed, false, "s"],
  ...ITEM_TOOLTIP_STATS.map(([key, label]) => [`stat-${key}`, label, HIGHER, item => item.stats?.[key], true]),
  ["required-level", "Required level", null, item => item.requirements?.level ?? item.level_requirement],
  ...["stamina", "strength", "agility", "intellect"].map(key => [`required-${key}`, `Required ${humanize(key)}`, null, item => item.requirements?.[key]]),
  ["market-price", "Market price", null, item => item.market_price]
];

function itemComparisonRows(currentItem, candidateItem) {
  return itemCompareFields().map(([key, label, better, read, isBonus, unit = ""]) => {
    const base = currentItem ? comparisonNumber(read(currentItem)) : null;
    const next = candidateItem ? comparisonNumber(read(candidateItem)) : null;
    const baseRow = { value: base, unit, missing: "—" };
    const nextRow = { value: next, unit, missing: "—" };
    // An absent stat bonus is a known "no bonus", so bonus deltas compare it as zero; other fields stay unknown.
    const delta = isBonus && (base != null || next != null)
      ? comparisonDelta({ value: base ?? 0 }, { value: next ?? 0 }, better, unit)
      : comparisonDelta(baseRow, nextRow, better, unit);
    return { key, label, base: baseRow, next: nextRow, delta };
  }).filter(row => row.base.value != null || row.next.value != null);
}

async function itemDetailForCompare(slug) {
  const cached = state.itemDetails.get(slug);
  if (cached?.stats) return cached;
  const detail = await api(`/api/items/${encodeURIComponent(slug)}`);
  state.itemDetails.set(slug, detail);
  state.itemNames.set(slug, detail.name);
  if (detail.image_url) state.itemImages.set(slug, detail.image_url);
  return detail;
}

function hidePickerComparison() {
  const pane = $("#picker-compare");
  state.pickerCompareRequestId += 1;
  pane.hidden = true;
  pane.innerHTML = "";
  $("#picker-results").hidden = false;
}

function swapItemCardMarkup(item, heading) {
  if (!item) return `<div class="swap-item empty"><span class="eyebrow">${escapeHtml(heading)}</span><span class="picker-icon" aria-hidden="true">${icon("plus")}</span><strong>Empty slot</strong></div>`;
  return `<div class="swap-item"><span class="eyebrow">${escapeHtml(heading)}</span><span class="picker-icon" aria-hidden="true">${item.image_url ? `<img src="${escapeHtml(item.image_url)}" alt="">` : escapeHtml((item.name?.[0] || "◆").toUpperCase())}</span><strong>${escapeHtml(item.name || item.slug)}</strong><small>${escapeHtml(item.item_type || "")}</small></div>`;
}

function swapPreviewMarkup(comparison, itemRows, hasEquipped) {
  const chip = (key, prefix = "") => deltaChip(comparison.get(key), { prefix, baseName: "Equipped" });
  const tile = (key, label, value, chips) => `<article class="derived-stat" data-swap-stat="${key}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}${chips}</strong></article>`;
  const tiles = SWAP_KEY_STATS.map(key => {
    if (key === "damage") {
      const min = comparison.get("damage-min");
      const max = comparison.get("damage-max");
      const value = min?.next?.value == null ? "Unresolved" : `${formatValue(min.next.value)}–${formatValue(max?.next?.value)}`;
      return tile(key, "Damage", value, chip("damage-min", "min ") + chip("damage-max", "max "));
    }
    const row = comparison.get(key);
    return tile(key, row.label, comparisonCell(row.next), chip(key));
  }).join("");
  const shown = new Set([...SWAP_KEY_STATS, "damage-min", "damage-max"]);
  const others = [...comparison.values()].filter(row => !shown.has(row.key) && row.delta.changed);
  const otherMarkup = others.length
    ? `<ul class="swap-change-list">${others.map(row => `<li><span>${escapeHtml(row.label)}</span><strong>${escapeHtml(comparisonCell(row.next))}${chip(row.key)}</strong></li>`).join("")}</ul>`
    : '<p class="sheet-empty">No other character-sheet values change.</p>';
  const itemMarkup = itemRows.length
    ? `<ul class="swap-change-list swap-item-stats">${itemRows.map(row => `<li data-item-stat="${escapeHtml(row.key)}"><span>${escapeHtml(row.label)}</span><strong><span class="swap-was" title="Equipped">${escapeHtml(comparisonCell(row.base))}</span><span aria-hidden="true"> → </span><span class="sr-only"> to </span>${escapeHtml(comparisonCell(row.next))}${deltaChip({ ...row, label: row.label }, { baseName: hasEquipped ? "Equipped" : "Empty slot" })}</strong></li>`).join("")}</ul>`
    : '<p class="sheet-empty">Neither item lists comparable stats.</p>';
  return `<section class="derived-stat-grid swap-stat-grid" aria-label="Key stats with the candidate equipped">${tiles}</section>
    <section class="sheet-section"><div class="sheet-heading"><h3>Other changes</h3><span>${others.length} ${others.length === 1 ? "value" : "values"}</span></div>${otherMarkup}</section>
    <section class="sheet-section"><div class="sheet-heading"><h3>Item stats</h3><span>Missing bonuses count as no bonus</span></div>${itemMarkup}</section>`;
}

// Inspect the build with `slug` substituted into the picker slot; cached per (build, slot, index, candidate).
function swapInspection(context, slug) {
  const key = slotKey(context.slot, context.index);
  const baseBuild = buildFromGuided();
  const candidateBuild = { ...baseBuild, equipment: baseBuild.equipment.filter(entry => slotKey(entry.slot, Number(entry.slot_index || 0)) !== key) };
  candidateBuild.equipment.push({ slot: context.slot, slot_index: context.index, item_slug: slug });
  const cacheKey = JSON.stringify([baseBuild, context.slot, context.index, slug]);
  const cached = state.swapCache.get(cacheKey);
  if (cached) return cached;
  const baseJson = JSON.stringify(baseBuild);
  const basePromise = state.buildInspection && JSON.stringify(state.buildInspectionBuild) === baseJson
    ? Promise.resolve({ build: state.buildInspection })
    : api("/api/build/inspect", { method: "POST", body: baseJson });
  const promise = Promise.all([basePromise, api("/api/build/inspect", { method: "POST", body: JSON.stringify(candidateBuild) })])
    .then(([baseData, nextData]) => ({
      baseData,
      nextData,
      comparison: diffComparison(comparisonEntries(baseData.build, baseBuild), comparisonEntries(nextData.build, candidateBuild))
    }));
  promise.catch(() => state.swapCache.delete(cacheKey));
  state.swapCache.set(cacheKey, promise);
  if (state.swapCache.size > 80) state.swapCache.delete(state.swapCache.keys().next().value);
  return promise;
}

async function showPickerComparison(item) {
  const context = state.picker;
  if (!context || !item) return;
  const pane = $("#picker-compare");
  const requestId = ++state.pickerCompareRequestId;
  const equipped = currentPickerSelection();
  const backToResults = () => {
    hidePickerComparison();
    $$("[data-picker-compare]", $("#picker-results")).find(button => button.dataset.pickerCompare === item.slug)?.focus();
  };
  $("#picker-results").hidden = true;
  pane.hidden = false;
  pane.innerHTML = loadingMarkup(`Previewing ${item.name}…`);
  try {
    const [{ baseData, nextData, comparison }, currentItem] = await Promise.all([
      swapInspection(context, item.slug),
      equipped?.item_slug ? itemDetailForCompare(equipped.item_slug) : Promise.resolve(null)
    ]);
    if (requestId !== state.pickerCompareRequestId || state.picker !== context) return;
    const sameItem = currentItem?.slug === item.slug;
    const counts = comparisonCounts(comparison);
    const baseErrors = new Set((baseData.build.issues || []).filter(issue => issue.kind === "error").map(issue => issue.message));
    const newErrors = (nextData.build.issues || []).filter(issue => issue.kind === "error" && !baseErrors.has(issue.message));
    pane.innerHTML = `<div class="picker-compare-head"><button class="text-button" type="button" data-picker-compare-back>${icon("arrow-left")} Back to results</button><h3 id="picker-compare-heading" tabindex="-1">Swap preview</h3><span class="compare-summary"><span class="compare-chip delta-good">${counts.better} better</span><span class="compare-chip delta-bad">${counts.worse} worse</span></span></div>
      <div class="swap-items">${swapItemCardMarkup(currentItem, "Equipped")}<span class="swap-arrow" aria-hidden="true">${icon("arrow-right")}</span>${swapItemCardMarkup(item, "Candidate")}</div>
      ${sameItem ? '<p class="compare-note">This item is already equipped in this slot.</p>' : ""}
      ${newErrors.length ? `<div class="compare-errors" role="alert"><strong>Equipping it would add ${newErrors.length} validation ${newErrors.length === 1 ? "error" : "errors"}:</strong><ul class="note-list">${newErrors.map(issue => `<li>${escapeHtml(issue.message)}</li>`).join("")}</ul></div>` : ""}
      ${swapPreviewMarkup(comparison, itemComparisonRows(currentItem, item), Boolean(currentItem))}
      <div class="picker-compare-actions"><button class="button secondary" type="button" data-picker-compare-back>Back to results</button><button class="button primary" type="button" data-picker-compare-equip ${sameItem ? "disabled" : ""}>Equip ${escapeHtml(item.name)}</button></div>`;
    $$("[data-picker-compare-back]", pane).forEach(button => button.addEventListener("click", backToResults));
    $("[data-picker-compare-equip]", pane).addEventListener("click", () => { hidePickerComparison(); selectPickerItem(item); });
    $("#picker-compare-heading").focus();
  } catch (error) {
    if (requestId !== state.pickerCompareRequestId) return;
    pane.innerHTML = `${errorMarkup(error, "Could not preview this swap")}<div class="picker-compare-actions"><button class="button secondary" type="button" data-picker-compare-back>Back to results</button></div>`;
    $("[data-picker-compare-back]", pane).addEventListener("click", backToResults);
  }
}

function loadingMarkup(label) { return `<div class="result-loading"><div><div class="spinner"></div>${escapeHtml(label)}</div></div>`; }
function errorMarkup(error, heading = "Request failed") { return `<div class="result-error" role="alert"><h2>${escapeHtml(heading)}</h2><p>${escapeHtml(error.message || error)}</p></div>`; }

async function runPost({ form, button, result, path, body, loading, title, renderer = renderResult }) {
  button.disabled = true;
  result.classList.remove("result-placeholder");
  result.innerHTML = loadingMarkup(loading);
  try {
    const data = await api(path, { method: "POST", body: JSON.stringify(body()) });
    renderer(result, data, title);
  } catch (error) {
    result.innerHTML = errorMarkup(error);
  } finally { button.disabled = false; }
}

let buildInspectionTimer;
function scheduleBuildInspection() {
  clearTimeout(buildInspectionTimer);
  $("#build-live-status").textContent = "Checking build…";
  buildInspectionTimer = setTimeout(inspectBuildLive, 250);
}

async function inspectBuildLive() {
  const result = $("#build-result");
  const status = $("#build-live-status");
  try {
    const inspectedBuild = buildFromGuided();
    const [data] = await Promise.all([
      api("/api/build/inspect", { method: "POST", body: JSON.stringify(inspectedBuild) }),
      ensureSideInspection(state.compare.a),
      ensureSideInspection(state.compare.b)
    ]);
    const inspection = data.build;
    state.buildInspection = inspection;
    state.buildInspectionBuild = inspectedBuild;
    applyBuildStatsToScenarios();
    const errors = (inspection.issues || []).filter(issue => issue.kind === "error");
    const unresolved = (inspection.issues || []).filter(issue => issue.kind === "unresolved");
    updatePointBudget(buildFromGuided(), inspection.final_attributes);
    status.textContent = errors.length ? `${errors.length} validation ${errors.length === 1 ? "error" : "errors"}` : unresolved.length ? `Valid · ${unresolved.length} unresolved` : "Build valid · Live";
    status.parentElement.classList.toggle("invalid", errors.length > 0);
    renderActiveSetSummary(inspection.active_set_tiers || []);
    renderBuildCost(inspection);
    renderGameStats(inspection);
    renderBuildView();
    renderOverview();
  } catch (error) {
    $("#home-build").innerHTML = errorMarkup(error, "Could not load your build");
    $("#home-mobs").innerHTML = '<p class="home-note">Mob rankings need a working build.</p>';
    status.textContent = "Validation unavailable";
    status.parentElement.classList.add("invalid");
    result.classList.remove("result-placeholder");
    result.innerHTML = errorMarkup(error, "Could not validate build");
  }
}

const EQUIPMENT_SLOTS = [
  ["face", 0, "Face"], ["head", 0, "Head"], ["ring", 0, "Left ring"], ["ring", 1, "Right ring"],
  ["shoulders", 0, "Shoulders"], ["back", 0, "Back"], ["trinket", 0, "Left trinket"], ["trinket", 1, "Right trinket"],
  ["legs", 0, "Legs"], ["chest", 0, "Chest"], ["relic", 0, "Relic"], ["mount", 0, "Mount"],
  ["main-hand", 0, "Main hand"], ["off-hand", 0, "Off hand"], ["guild", 0, "Guild"], ["faction", 0, "Faction"]
];
const IMPLANT_SLOTS = [
  ["implant-brain", 0, "Brain"],
  ["implant-left-arm", 0, "Left arm"], ["implant-heart", 0, "Heart"], ["implant-right-arm", 0, "Right arm"],
  ["implant-left-leg", 0, "Left leg"], ["implant-right-leg", 0, "Right leg"]
];
const OUTFIT_SLOTS = [
  ["outfit-face", 0, "Face"], ["outfit-head", 0, "Head"], ["outfit-shoulders", 0, "Shoulders"], ["outfit-back", 0, "Back"],
  ["outfit-legs", 0, "Legs"], ["outfit-chest", 0, "Chest"], ["outfit-main-hand", 0, "Main hand"], ["outfit-off-hand", 0, "Off hand"],
  ["outfit-mount", 0, "Mount"], ["outfit-fight-line", 0, "Fight line"]
];

function numericValue(selector, fallback = 0) {
  const value = Number($(selector).value);
  return Number.isFinite(value) ? value : fallback;
}

const ALLOCATED_ATTRIBUTES = ["stamina", "strength", "agility", "intellect"];
// Character level cap per progression.
const MAX_LEVEL = { spawn: 60, rebirth: 100, ascension: 120 };
// Hidden bypass: clicking the Level label five times quickly toggles uncapped levels, for fun builds.
const UNCAPPED_MAX_LEVEL = 99999;
let uncappedLevels = (() => { try { return localStorage.getItem(storageKey("uncapped-levels")) === "1"; } catch { return false; } })();
const levelCap = progression => uncappedLevels ? UNCAPPED_MAX_LEVEL : MAX_LEVEL[progression] ?? MAX_LEVEL.spawn;
const clampLevel = (value, progression) => Math.min(levelCap(progression), Math.max(1, Math.trunc(Number(value)) || 1));

function allocationBudget(level, progression) {
  const base = level * 2;
  if (progression === "spawn") return base;
  const rebirth = base + Math.floor(level / 4);
  return progression === "ascension" ? rebirth + Math.max(0, level - 100) * 20 : rebirth;
}

function normalizeGuidedAllocations(changedAttribute = null) {
  const level = clampLevel(numericValue("#build-level", 1), $("#build-progression").value);
  const budget = allocationBudget(level, $("#build-progression").value || "spawn");
  const values = Object.fromEntries(ALLOCATED_ATTRIBUTES.map(attribute => [
    attribute,
    Math.max(0, Math.trunc(numericValue(`#build-${attribute}`)))
  ]));
  const order = changedAttribute && ALLOCATED_ATTRIBUTES.includes(changedAttribute)
    ? [...ALLOCATED_ATTRIBUTES.filter(attribute => attribute !== changedAttribute), changedAttribute]
    : ALLOCATED_ATTRIBUTES;
  let remaining = budget;
  for (const attribute of order) {
    values[attribute] = Math.min(values[attribute], remaining);
    remaining -= values[attribute];
  }
  for (const attribute of ALLOCATED_ATTRIBUTES) $(`#build-${attribute}`).value = values[attribute];
  return values;
}

function updatePointBudget(build, finalAttributes = null) {
  const level = clampLevel(build.level, build.progression);
  $("#build-level").max = levelCap(build.progression);
  const allocated = build.allocated || {};
  const values = Object.fromEntries(ALLOCATED_ATTRIBUTES.map(attribute => [
    attribute,
    Math.max(0, Math.trunc(Number(allocated[attribute]) || 0))
  ]));
  const spent = ALLOCATED_ATTRIBUTES.reduce((sum, attribute) => sum + values[attribute], 0);
  const budget = allocationBudget(level, build.progression || "spawn");
  const unassigned = budget - spent;
  $("#points-unassigned").textContent = unassigned.toLocaleString();
  $("#point-budget").classList.toggle("overspent", unassigned < 0);
  $("#game-window-level").textContent = `Level ${level.toLocaleString()}`;
  $("#game-window-progression").textContent = humanize(build.progression || "spawn");
  for (const attribute of ALLOCATED_ATTRIBUTES) {
    $(`#build-${attribute}`).max = Math.max(0, budget - (spent - values[attribute]));
    const fallback = 20 + values[attribute];
    $(`#build-total-${attribute}`).textContent = Number(finalAttributes?.[attribute] ?? fallback).toLocaleString();
    const alloc = $(`#build-alloc-${attribute}`);
    alloc.textContent = `+${values[attribute].toLocaleString()}`;
    alloc.classList.toggle("has-points", values[attribute] > 0);
  }
}

function migrateBuild(build) {
  if (!build || typeof build !== "object") return build;
  if (Array.isArray(build.skills)) build.skills = [...new Set(build.skills.map(canonicalSkillSlug))];
  if (Array.isArray(build.active_skill_effects)) {
    const seen = new Set();
    build.active_skill_effects = build.active_skill_effects
      .map(effect => ({ ...effect, skill_slug: canonicalSkillSlug(effect.skill_slug) }))
      .filter(effect => !seen.has(`${effect.skill_slug}:${effect.role}`) && seen.add(`${effect.skill_slug}:${effect.role}`));
  }
  build.equipment = (build.equipment || []).map(entry => {
    if (entry.slot !== "implant") return entry;
    const slug = entry.item_slug || "";
    const bodyPart = slug === "sacred-gauntlet-implant-1492"
      ? "left-arm"
      : ["brain", "heart", "left-arm", "right-arm", "left-leg", "right-leg"].find(part => slug.includes(part));
    return bodyPart ? { ...entry, slot: `implant-${bodyPart}`, slot_index: 0 } : entry;
  });
  return build;
}

function safeJson(textarea, fallback) {
  try { return migrateBuild(JSON.parse(textarea.value)); } catch { return structuredClone(fallback); }
}

function slotKey(slot, index) { return `${slot}:${index}`; }

function applyDecodedOutfit(outfit) {
  if (outfit == null) return;
  state.outfit = outfit;
  store("outfit", JSON.stringify(state.outfit));
}

function slotButton(config, selected, category) {
  const [slot, index, label] = config;
  const slug = selected?.item_slug || selected?.slug || "";
  const name = state.itemNames.get(slug) || selected?.name || slug || "Empty";
  const image = state.itemImages.get(slug) || selected?.image_url;
  return `<button class="equipment-slot slot-${slot} slot-index-${index} ${slug ? "equipped" : ""}" type="button" aria-label="${escapeHtml(`${label}: ${name}`)}" data-slot="${slot}" data-index="${index}" data-label="${escapeHtml(label)}" data-category="${category}" ${slug ? `data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(slug)}"` : ""}>
    <span class="slot-icon" aria-hidden="true">${image ? `<img src="${escapeHtml(image)}" alt="">` : slug ? escapeHtml((name[0] || "◆").toUpperCase()) : icon("plus")}</span>
    <span class="slot-label">${escapeHtml(label)}</span>
    <span class="slot-item">${escapeHtml(name)}</span>
  </button>`;
}

function renderSlotBoard(equipment = []) {
  const byKey = new Map(equipment.map(entry => [slotKey(entry.slot, Number(entry.slot_index || 0)), entry]));
  $("#loadout-equipment").innerHTML = EQUIPMENT_SLOTS.map(config => slotButton(config, byKey.get(slotKey(config[0], config[1])), "equipment")).join("") + characterViewMarkup();
  $("#loadout-implants").innerHTML = IMPLANT_SLOTS.map(config => slotButton(config, byKey.get(slotKey(config[0], config[1])), "implants")).join("");
  // The outfit tab shows the same preview so outfit changes can be checked without switching tabs.
  $("#loadout-outfit").innerHTML = OUTFIT_SLOTS.map(config => slotButton(config, state.outfit[slotKey(config[0], config[1])], "outfit")).join("") + characterViewMarkup();
  $$('[data-rotate-character]').forEach(button => button.addEventListener("click", () => rotateCharacter(Number(button.dataset.rotateCharacter))));
  updateCharacterView(equipment);
  $("#equipment-count").textContent = `${equipment.filter(entry => !entry.slot.startsWith("implant-")).length}/16`;
  $("#implant-count").textContent = `${equipment.filter(entry => entry.slot.startsWith("implant-")).length}/6`;
  $("#outfit-count").textContent = `${Object.keys(state.outfit).length}/10`;
  refreshOutfitCost();
  $$('[data-slot][data-category]').forEach(button => button.addEventListener("click", () => openItemPicker({
    slot: button.dataset.slot, index: Number(button.dataset.index), label: button.dataset.label, category: button.dataset.category
  })));
  const displayedSlugs = [
    ...equipment.map(entry => entry.item_slug),
    ...Object.values(state.outfit).map(entry => entry?.slug || entry?.item_slug)
  ];
  [...new Set(displayedSlugs.filter(Boolean))].filter(slug => !state.itemNames.has(slug)).forEach(loadEquippedName);
}

async function loadEquippedName(slug) {
  if (state.loadingItems.has(slug)) return;
  state.loadingItems.add(slug);
  try {
    const item = await api(`/api/items/${encodeURIComponent(slug)}`);
    state.itemNames.set(slug, item.name);
    if (item.image_url) state.itemImages.set(slug, item.image_url);
    if (item.item_type) state.itemTypes.set(slug, item.item_type);
    state.itemDetails.set(slug, item);
    renderSlotBoard(buildFromGuided(false).equipment);
  } catch { /* Validation will surface missing item slugs. */ }
  finally { state.loadingItems.delete(slug); }
}

function activeSkillSlotButton(role, index, slug, disabled = false) {
  const detail = slug ? state.skillDetails.get(slug) : null;
  const name = detail?.name || slug || (role === "pet" ? "No active pet" : "Empty buff slot");
  const rank = detail?.rank == null ? (slug ? "Rank unknown" : "Choose skill") : `Rank ${detail.rank}`;
  const image = detail?.image_url;
  const label = role === "pet" ? "Pet" : `Buff ${index + 1}`;
  return `<button class="equipment-slot effect-slot ${slug ? "equipped" : ""}" type="button" ${disabled ? "disabled" : ""} aria-label="${escapeHtml(`${label}: ${name} · ${rank}`)}" data-effect-role="${role}" data-effect-index="${index}" ${slug ? `data-tooltip-kind="skill" data-tooltip-slug="${escapeHtml(slug)}"` : ""}>
    <span class="slot-icon" aria-hidden="true">${image ? `<img src="${escapeHtml(image)}" alt="">` : slug ? escapeHtml((name[0] || "◆").toUpperCase()) : icon("plus")}</span>
    <span class="slot-label">${escapeHtml(label)}</span>
    <span class="slot-item">${escapeHtml(name)}</span>
    <span class="slot-rank">${escapeHtml(disabled ? "Unlocks at Rebirth" : rank)}</span>
  </button>`;
}

function renderActiveSetSummary(sets = []) {
  const region = $("#active-set-summary");
  if (!region) return;
  region.innerHTML = sets.length ? sets.map(set => {
    const name = set.set_name || humanize(String(set.set_slug || "Set").replace(/-\d+$/, ""));
    const effects = (set.effects || []).map(effect => `<span><strong>${escapeHtml(effect.value)}</strong>${escapeHtml(effect.stat)}</span>`).join("");
    return `<article class="active-set-card"><div class="active-set-identity"><span>Active Set</span><strong>${escapeHtml(name)}</strong><em>${formatValue(set.equipped_pieces)} pieces</em></div><div class="active-set-tier"><small>${formatValue(set.required_pieces)}-piece bonus active</small><div class="active-set-effects">${effects}</div></div></article>`;
  }).join("") : '<p class="active-set-empty">No active set bonus from the current equipment.</p>';
}

// Outfit prices come from /api/items/prices, fetched once per outfit.
const outfitPrices = { key: null, items: [], request: null };
let buildCostView = { inspection: null, comparison: null, includeOutfit: true };

function outfitSlugs() {
  return Object.values(state.outfit || {}).map(item => item?.slug).filter(Boolean);
}

function refreshOutfitCost() {
  const slugs = outfitSlugs();
  const key = [...slugs].sort().join("|");
  if (key === outfitPrices.key) return;
  outfitPrices.key = key;
  outfitPrices.items = slugs.length ? null : [];
  if (slugs.length) {
    const request = api("/api/items/prices", { method: "POST", body: JSON.stringify({ slugs }) });
    outfitPrices.request = request;
    request
      .then(data => { if (outfitPrices.request === request) outfitPrices.items = data.items || []; })
      .catch(() => { if (outfitPrices.request === request) outfitPrices.items = slugs.map(slug => ({ slug, name: state.itemNames.get(slug) || slug, price: null })); })
      .finally(() => { if (outfitPrices.request === request) renderBuildCost(buildCostView.inspection, buildCostView.comparison, { includeOutfit: buildCostView.includeOutfit }); });
  }
  renderBuildCost(buildCostView.inspection, buildCostView.comparison, { includeOutfit: buildCostView.includeOutfit });
}

const BUILD_COST_SOURCES = { market_median: "Market median", recently_sold: "Last sale", shop: "Shop", guild_shop: "Guild Shop" };

function buildCostRows(items) {
  return [...items]
    .sort((a, b) => (b.price ?? -1) - (a.price ?? -1))
    .map(item => `<li><span class="build-cost-name">${escapeHtml(item.name)}</span>${item.price == null
      ? '<em class="build-cost-source none">No price</em><strong>—</strong>'
      : `<em class="build-cost-source">${BUILD_COST_SOURCES[item.price_source] || "Price"}</em><strong>${formatValue(item.price)}</strong>`}</li>`)
    .join("");
}

function costCoverage(items, priced) {
  const missing = items.length - priced;
  return missing ? `${formatValue(priced)} of ${formatValue(items.length)} priced` : `All ${formatValue(items.length)} priced`;
}

// Gold to buy the build: gear (stat items) and outfit separately, and both together.
// Prices: player market (median, else the last recorded sale), or NPC shops.
function renderBuildCost(inspection, comparison = null, { includeOutfit = true } = {}) {
  buildCostView = { inspection, comparison, includeOutfit };
  const region = $("#build-cost-summary");
  if (!region || !inspection) return;
  const equipment = inspection.equipment || [];
  const cost = inspection.build_cost || { total: 0, priced_items: 0, unpriced_items: [] };
  const outfitCount = includeOutfit ? outfitSlugs().length : 0;
  if (!equipment.length && !outfitCount) {
    region.innerHTML = '<p class="active-set-empty">Equip items or an outfit to estimate what the build costs.</p>';
    return;
  }
  const chip = deltaChip(comparison?.get("build-cost"), { baseName: "Build A" });
  const note = "<p>Player-market prices from the last data refresh, or an NPC shop's price when it is cheaper or the market has none (the Guild Shop only as a last resort; gem prices are not counted). Items with neither (drops, quest rewards, untradeable gear) are not counted.</p>";
  if (!includeOutfit) {
    region.innerHTML = `<article class="build-cost-card"><div class="build-cost-identity"><span>Estimated gear cost</span><strong>${formatValue(cost.total)} <small>coins</small>${chip}</strong><em>${escapeHtml(costCoverage(equipment, cost.priced_items))}</em></div><details class="build-cost-details"><summary>Price per item</summary><ul>${buildCostRows(equipment)}</ul>${note}</details></article>`;
    return;
  }
  const outfit = outfitPrices.items;
  const outfitLoading = outfit == null;
  const outfitTotal = (outfit || []).reduce((sum, item) => sum + (item.price || 0), 0);
  const outfitPriced = (outfit || []).filter(item => item.price != null).length;
  const total = cost.total + outfitTotal;
  const outfitText = !outfitCount ? "No outfit equipped" : outfitLoading ? "Pricing…" : costCoverage(outfit, outfitPriced);
  const part = (label, value, detail, extra = "", cls = "") => `<div class="build-cost-part${cls}"><span>${label}</span><strong>${value}${extra}</strong><em>${escapeHtml(detail)}</em></div>`;
  region.innerHTML = `<article class="build-cost-card">
      <div class="build-cost-split">
        ${part("Total (gear + outfit)", outfitLoading ? "…" : formatValue(total), "coins", "", " total")}
        ${part("Gear (stat items)", formatValue(cost.total), equipment.length ? costCoverage(equipment, cost.priced_items) : "No gear equipped", chip)}
        ${part("Outfit", outfitLoading ? "…" : formatValue(outfitTotal), outfitText)}
      </div>
      <details class="build-cost-details"><summary>Price per item</summary>
        ${equipment.length ? `<h4>Gear</h4><ul>${buildCostRows(equipment)}</ul>` : ""}
        ${outfitCount && !outfitLoading ? `<h4>Outfit</h4><ul>${buildCostRows(outfit)}</ul>` : ""}
        ${note}
      </details>
    </article>`;
}

function renderActiveSkillBoard() {
  const progression = $("#build-progression").value;
  $("#buff-slots").innerHTML = state.activeSkills.buffs.map((slug, index) => activeSkillSlotButton("buff", index, slug)).join("");
  $("#pet-slot").innerHTML = activeSkillSlotButton("pet", 0, state.activeSkills.pet, progression === "spawn");
  $("#buff-count").textContent = `${state.activeSkills.buffs.filter(Boolean).length}/5 active`;
  $("#pet-availability").textContent = progression === "spawn" ? "Unlocks at Rebirth" : state.activeSkills.pet ? "1/1 active" : "Available · 0/1 active";
  $$('[data-effect-role]').forEach(button => button.addEventListener("click", () => openSkillPicker({
    kind: "skill", role: button.dataset.effectRole, index: Number(button.dataset.effectIndex), label: button.dataset.effectRole === "pet" ? "Active pet" : `Active buff ${Number(button.dataset.effectIndex) + 1}`
  })));
  [...state.activeSkills.buffs, state.activeSkills.pet].filter(Boolean).forEach(loadActiveSkillDetail);
}

async function loadActiveSkillDetail(slug) {
  if (state.skillDetails.has(slug) || state.loadingSkills.has(slug)) return;
  state.loadingSkills.add(slug);
  try {
    const skill = await api(`/api/skills/${encodeURIComponent(slug)}`);
    state.skillDetails.set(slug, skill);
    renderActiveSkillBoard();
  } catch { /* Build validation reports unavailable skills. */ }
  finally { state.loadingSkills.delete(slug); }
}


function applyBuildToGuided(build) {
  build = migrateBuild(build);
  $("#build-progression").value = build.progression || "spawn";
  $("#build-level").value = clampLevel(build.level ?? 1, $("#build-progression").value);
  for (const attribute of ALLOCATED_ATTRIBUTES) $(`#build-${attribute}`).value = build.allocated?.[attribute] ?? 0;
  const allocated = normalizeGuidedAllocations();
  const ascended = build.progression === "ascension";
  $("#implants-tab").hidden = !ascended;
  if (!ascended && $("[data-loadout-tab=implants]")?.getAttribute("aria-selected") === "true") setLoadoutTab("equipment");
  updatePointBudget({ ...build, allocated });
  renderSlotBoard(build.equipment || []);
  const activeEffects = build.active_skill_effects || [];
  const buffs = [...new Set(activeEffects
    .filter(effect => effect.role === "buff" || effect.role === "morph")
    .map(effect => effect.skill_slug))].slice(0, 5);
  state.activeSkills = { buffs: [...buffs, ...Array(5 - buffs.length).fill(null)], pet: activeEffects.find(effect => effect.role === "pet")?.skill_slug || null };
  renderActiveSkillBoard();
}

function buildFromGuided(changedAttribute = null) {
  const previous = safeJson($("#build-json"), EXAMPLES.build);
  const allocated = normalizeGuidedAllocations(changedAttribute);
  const equipment = Array.isArray(previous.equipment) ? previous.equipment : [];
  const activeEffects = [
    ...state.activeSkills.buffs.filter(Boolean).map(skill_slug => ({ skill_slug, role: "buff" })),
    ...(state.activeSkills.pet ? [{ skill_slug: state.activeSkills.pet, role: "pet" }] : [])
  ];
  const skills = [...new Set([...state.activeSkills.buffs, state.activeSkills.pet].filter(Boolean))];
  return {
    ...previous,
    level: clampLevel(numericValue("#build-level", 1), $("#build-progression").value),
    progression: $("#build-progression").value,
    allocated,
    equipment,
    skills,
    active_skill_effects: activeEffects,
    faction_notoriety: previous.faction_notoriety ?? null,
    guild_level: previous.guild_level ?? null,
    uncapped_level: uncappedLevels || undefined
  };
}

function renderUncappedLevels() {
  const label = $('label[for="build-level"]');
  label.textContent = uncappedLevels ? "Level ∞" : "Level";
  label.title = uncappedLevels ? "Level cap lifted (click 5 times to restore it)" : "";
  $("#build-level").classList.toggle("uncapped", uncappedLevels);
}

function toggleUncappedLevels() {
  uncappedLevels = !uncappedLevels;
  try { localStorage.setItem(storageKey("uncapped-levels"), uncappedLevels ? "1" : "0"); } catch { /* Storage can be disabled. */ }
  renderUncappedLevels();
  syncBuildFromGuided();
  applyBuildToGuided(buildFromGuided());
}

function syncBuildFromGuided(changedAttribute = null) {
  const textarea = $("#build-json");
  const build = buildFromGuided(changedAttribute);
  textarea.value = pretty(build);
  store("build", textarea.value);
  validateTextarea(textarea, $("#build-validity"));
  updatePointBudget(build);
  scheduleBuildInspection();
}

function buildValidationErrors() {
  return (state.buildInspection?.issues || []).filter(issue => issue.kind === "error");
}

/** Why the current build can't be used for grinding, or null when it can. */
function buildCombatProblem() {
  const inspection = state.buildInspection;
  if (!inspection) return "Build Lab is still inspecting the current build. Try again in a moment.";
  const errors = buildValidationErrors();
  if (errors.length) return `Build Lab has ${errors.length} validation ${errors.length === 1 ? "error" : "errors"}. Fix ${errors.length === 1 ? "it" : "them"} in Build Lab first.`;
  const derived = inspection.confirmed_derived_stats || {};
  const missing = [
    !(derived.expected_noncritical_basic_attack_hit > 0) && "basic attack damage",
    !(derived.attack_interval_seconds > 0) && "attack interval",
    derived.displayed_crit_percent == null && "Crit"
  ].filter(Boolean);
  return missing.length ? `Build Lab can't work out this build's ${missing.join(", ")}.` : null;
}

/** Combat inputs come straight from the current build, and the player always survives. */
function buildEncounter(base = {}) {
  const derived = state.buildInspection?.confirmed_derived_stats || {};
  return {
    ...EXAMPLES.grind.encounter,
    ...base,
    assume_player_survives: true,
    expected_post_mitigation_mob_hit: null,
    energy: null,
    expected_noncritical_player_hit: derived.expected_noncritical_basic_attack_hit ?? 0,
    player_attack_interval_seconds: derived.attack_interval_seconds ?? 0,
    player_crit_percent: derived.displayed_crit_percent ?? 0,
    player_max_health: derived.maximum_health ?? 0,
    player_dodge_percent: derived.displayed_dodge_percent ?? 0
  };
}

function applyBuildStatsToScenarios() {
  if (!state.buildInspection) return;
  renderGrindSkillPicker();
  renderGrindLoadoutSummary();
  const buildErrors = buildValidationErrors();
  const status = $("#scenario-build-sync");
  status.hidden = !buildErrors.length;
  status.innerHTML = buildErrors.length
    ? `<div class="compare-errors" role="alert"><strong>Build Lab has ${buildErrors.length} validation ${buildErrors.length === 1 ? "error" : "errors"}, so grinding can't use this build until ${buildErrors.length === 1 ? "it is" : "they are"} fixed:</strong><ul class="note-list">${buildErrors.map(issue => `<li>${issue.source_slug ? `<strong>${escapeHtml(humanize(issue.source_slug))}:</strong> ` : ""}${escapeHtml(issue.message)}</li>`).join("")}</ul></div>`
    : "";
  syncGrindFromGuided();
}

function renderGrindLoadoutSummary() {
  const summary = $("#grind-loadout-summary");
  const inspection = state.buildInspection;
  if (!summary || !inspection) return;
  const weapon = (inspection.equipment || []).find(item => item.slot === "main-hand");
  const errors = (inspection.issues || []).filter(issue => issue.kind === "error").length;
  summary.textContent = [
    slotLabel(state.buildSlots.active),
    `Level ${inspection.level} ${humanize(inspection.progression)}`,
    weapon ? weapon.name : "No weapon",
    `${formatValue(inspection.confirmed_derived_stats?.maximum_health)} Health`,
    errors ? `${errors} validation ${errors === 1 ? "error" : "errors"}` : null
  ].filter(Boolean).join(" · ");
}

function castableGrindSkills() {
  return (state.buildInspection?.recommended_attack_skills?.castable || []).filter(skill => !skill.costs_health);
}

function renderGrindSkillPicker() {
  const container = $("#grind-skill-list");
  if (!container) return;
  const inspection = state.buildInspection;
  if (!inspection) { container.innerHTML = '<p class="sheet-empty">Waiting for Build Lab inspection…</p>'; return; }
  const all = inspection.recommended_attack_skills?.castable || [];
  const castable = castableGrindSkills();
  const healthCost = all.length - castable.length;
  const castableNames = new Set(castable.map(skill => skill.skill_name.toLowerCase()));
  const unavailable = state.grindSkillNames.filter(name => !castableNames.has(name.toLowerCase()));
  const selected = new Set(state.grindSkillNames.map(name => name.toLowerCase()));
  container.innerHTML = castable.length
    ? `<div class="grind-skill-options">${castable.map(skill => `<label class="grind-skill-option" data-tooltip-kind="skill" data-tooltip-slug="${escapeHtml(skill.skill_slug)}"><input type="checkbox" value="${escapeHtml(skill.skill_name)}" ${selected.has(skill.skill_name.toLowerCase()) ? "checked" : ""}><span><strong>${escapeHtml(skill.skill_name)}${skill.rank == null ? "" : ` · Rank ${escapeHtml(skill.rank)}`}</strong><small>${escapeHtml(formatValue(skill.expected_damage_per_cast))} dmg/cast · every ${escapeHtml(formatValue(skill.effective_repeat_seconds))}s · ${escapeHtml(formatValue(skill.energy_cost))} Energy</small></span></label>`).join("")}</div>`
      + `<p class="recommendation-note">Selected skills share one cast channel and the Energy you regain in combat (buff, morph, and pet ticks) plus out-of-combat regen between kills. Basic attacks keep going while you cast.${healthCost ? ` ${healthCost} Health-costing ${healthCost === 1 ? "skill is" : "skills are"} hidden because they aren't sustainable.` : ""}</p>`
    : '<p class="sheet-empty">This build has no castable direct-damage skills; only basic attacks are counted.</p>';
  if (unavailable.length) container.insertAdjacentHTML("beforeend", `<p class="breakdown-warning">Not castable by this build, so ignored: ${escapeHtml(unavailable.join(", "))}</p>`);
  $$('input[type="checkbox"]', container).forEach(input => input.addEventListener("change", () => {
    const keep = state.grindSkillNames.filter(name => !castableNames.has(name.toLowerCase()));
    const chosen = $$('input[type="checkbox"]', container).filter(box => box.checked).map(box => box.value);
    state.grindSkillNames = [...chosen, ...keep];
    saveGrindingPreferences();
    syncGrindFromGuided();
  }));
}

function renderConsumableRows(consumables = []) {
  const region = $("#consumable-rows");
  region.innerHTML = consumables.map((entry, index) => `<div class="editor-row consumable-row" data-index="${index}">
    <input class="row-label" value="${escapeHtml(entry.label || "")}" placeholder="Label" aria-label="Consumable label">
    <input class="row-quantity" type="number" min="0" step="any" value="${Number(entry.expected_quantity_per_kill || 0)}" aria-label="Quantity per kill">
    <input class="row-cost" type="number" min="0" step="any" value="${Number(entry.unit_cost || 0)}" aria-label="Unit cost">
    <button class="remove-row" type="button" aria-label="Remove consumable">${icon("x")}</button>
  </div>`).join("") || '<p class="collection-empty">No consumable costs.</p>';
  $$(".consumable-row", region).forEach(row => {
    row.querySelectorAll("input").forEach(input => input.addEventListener("input", syncGrindFromGuided));
    $(".remove-row", row).addEventListener("click", () => { row.remove(); syncGrindFromGuided(); if (!$(".consumable-row", region)) renderConsumableRows([]); });
  });
}

function applyGrindToGuided(value) {
  if (Array.isArray(value.attack_skill_names)) state.grindSkillNames = value.attack_skill_names.filter(name => typeof name === "string");
  renderGrindSkillPicker();
  $("#grind-profile").value = value.drop_profile_index ?? 0;
  $("#grind-travel").value = value.travel_seconds_per_kill ?? 0;
  $("#grind-price").value = ["shop", "shop_or_recently_sold"].includes(value.price_model) ? value.price_model : "shop";
  $("#grind-threshold").value = value.recently_sold_threshold_multiplier ?? 3;
  renderConsumableRows(value.consumables || []);
}

function grindFromGuided() {
  return {
    encounter: buildEncounter(),
    drop_profile_index: Math.max(0, Math.trunc(numericValue("#grind-profile"))),
    travel_seconds_per_kill: Math.max(0, numericValue("#grind-travel")),
    recovery_seconds_per_kill: 0,
    respawn_wait_seconds_per_kill: 0,
    apply_inferred_spawn_cap: true,
    coin_expectation_model: "midpoint_of_published_range",
    drop_quantity_model: "one_per_successful_roll",
    price_model: $("#grind-price").value,
    recently_sold_threshold_multiplier: Math.max(1, numericValue("#grind-threshold")),
    consumables: $$(".consumable-row").map(row => ({
      label: $(".row-label", row).value.trim() || "Consumable",
      expected_quantity_per_kill: Number($(".row-quantity", row).value) || 0,
      unit_cost: Number($(".row-cost", row).value) || 0
    })),
    attack_skill_names: [...state.grindSkillNames],
    derive_recovery_from_regen: false
  };
}

function syncGrindFromGuided() {
  const textarea = $("#grind-json");
  textarea.value = pretty(grindFromGuided());
  store("grind", textarea.value);
  validateTextarea(textarea, $("#grind-validity"));
}

function leaderboardAssumptions() {
  const assumptions = grindFromGuided();
  return {
    ...assumptions,
    drop_profile_index: 0,
    travel_seconds_per_kill: Math.max(0, numericValue("#grind-leaderboard-travel")),
    drop_quantity_model: "one_per_successful_roll",
    price_model: "shop",
    recently_sold_threshold_multiplier: 3,
    consumables: []
  };
}

function debuffLabel(estimate) {
  const debuffs = estimate?.unmodeled_mob_debuffs || [];
  return debuffs.length ? `<small class="spawn-cap-label debuff-label" title="${escapeHtml(`Not modeled: ${debuffs.join(", ")}`)}">Debuffs</small>` : "";
}

function killTimeCell(estimate) {
  const combat = estimate?.encounter?.expected_event_timeline?.elapsed_seconds;
  const regen = estimate?.derived_recovery_seconds_per_kill || 0;
  return `${formatValue(combat)}s${regen > 0 ? `<small class="spawn-cap-label">+${escapeHtml(formatValue(regen))}s regen</small>` : ""}`;
}

function rotationSummary(rows) {
  const rotation = rows.find(row => row.estimate?.skill_rotation)?.estimate?.assumptions;
  const names = (rotation?.rotation_skills || []).map(skill => skill.skill_name);
  const ignored = rotation?.unavailable_attack_skills || [];
  if (!names.length && !ignored.length) return '<p class="recommendation-note">Basic attacks only. Pick attack skills above to include them.</p>';
  return `<p class="recommendation-note">${names.length ? `Casting ${escapeHtml(names.join(", "))} alongside basic attacks.` : "Basic attacks only."}${ignored.length ? ` Ignored (not castable): ${escapeHtml(ignored.join(", "))}.` : ""}</p>`;
}

function killCycleMarkup(estimate) {
  const encounter = estimate?.encounter || {};
  const timeline = encounter.expected_event_timeline || {};
  const rotation = estimate?.skill_rotation;
  const debuffs = estimate?.unmodeled_mob_debuffs || [];
  const rows = [
    ["Combat", `${formatValue(timeline.elapsed_seconds)}s`, `${formatValue(timeline.player_attacks)} basic attacks`],
    ["Travel", `${formatValue(estimate?.travel_seconds_per_kill)}s`, "Per kill"]
  ];
  return `<section class="grind-breakdown-section">
    <div class="breakdown-heading"><div><h3>Kill cycle</h3><p>${escapeHtml(formatValue(estimate?.cycle_seconds))}s per kill · ${escapeHtml(formatValue(encounter.expected_outgoing_dps))} DPS (${escapeHtml(formatValue(encounter.expected_basic_attack_dps))} basic + ${escapeHtml(formatValue(encounter.expected_skill_dps))} skills)</p></div>${debuffs.length ? `<span class="breakdown-warning">Debuffs not modeled: ${escapeHtml(debuffs.join(", "))}</span>` : ""}</div>
    <ul class="breakdown-cost-list">${rows.map(([label, value, detail]) => `<li><span>${escapeHtml(label)} · ${escapeHtml(detail)}</span><strong>${escapeHtml(value)}</strong></li>`).join("")}</ul>
    ${rotation ? `<div class="table-wrap"><table class="stat-table"><thead><tr><th>Skill</th><th>Casts / kill</th><th>DPS</th><th>Energy / s</th></tr></thead><tbody>${rotation.skills.map(skill => `<tr><th>${escapeHtml(skill.skill_name)}</th><td>${escapeHtml(formatValue(skill.casts_per_kill))}</td><td>${escapeHtml(formatValue(skill.expected_dps))}</td><td>${escapeHtml(formatValue(skill.energy_per_second))}</td></tr>`).join("")}</tbody></table></div>
    <p class="breakdown-note">${rotation.energy_limited ? `Energy-limited: ${escapeHtml(formatValue(rotation.energy_budget_per_combat_second))} Energy per combat second is available (in-combat ticks plus regen between kills), so skills can't be cast at full speed.` : `Not Energy-limited: ${escapeHtml(formatValue(rotation.energy_budget_per_combat_second))} Energy per combat second available.`} Cast channel ${escapeHtml(formatValue(rotation.cast_channel_utilization * 100))}% busy.</p>` : ""}
  </section>`;
}

function renderGrindingEstimate(container, data, title) {
  renderResult(container, data, title);
  const estimate = data?.grinding;
  if (!estimate) return;
  const header = $(".result-metrics", container) || $(".result-header", container);
  header?.insertAdjacentHTML("afterend", killCycleMarkup(estimate));
}

function renderGrindingLeaderboard(container, data) {
  const leaderboard = data.leaderboard;
  const rows = leaderboard?.rows || [];
  const metric = leaderboard?.ranking_metric;
  const faction = leaderboard?.faction_filter;
  const metricLabel = ({
    expected_net_value_per_hour: "Gold/hour",
    expected_coins_per_hour: "Pure coin drops/hour",
    faction_xp_per_hour: "Faction XP/hour"
  })[metric] || humanize(metric);
  const scopeLabel = faction ? `${faction} · ${metricLabel}` : metricLabel;
  const heading = faction ? `${faction} grinding targets` : "Grinding targets";
  const offset = leaderboard?.offset || 0;
  const pageSize = leaderboard?.limit || GRIND_PAGE_SIZE;
  const ranked = leaderboard?.ranked_mob_count || 0;
  const page = Math.floor(offset / pageSize) + 1;
  const pages = Math.max(1, Math.ceil(ranked / pageSize));
  const pager = pages > 1 ? `<nav class="grind-pager" aria-label="Leaderboard pages"><button type="button" class="button mini secondary" data-grind-page="${offset - pageSize}" ${offset <= 0 ? "disabled" : ""}>${icon("arrow-left")} Previous</button><span>Page ${formatValue(page)} of ${formatValue(pages)} · ranks ${formatValue(offset + 1)}–${formatValue(offset + rows.length)} of ${formatValue(ranked)}</span><button type="button" class="button mini secondary" data-grind-page="${offset + pageSize}" ${offset + pageSize >= ranked ? "disabled" : ""}>Next ${icon("arrow-right")}</button></nav>` : "";
  const noRowsReason = `Of ${formatValue(leaderboard?.evaluated_mob_count || 0)} candidate mobs, ${formatValue(leaderboard?.excluded_resource_mob_count || 0)} resource targets, ${formatValue(leaderboard?.excluded_boss_candidate_count || 0)} boss candidates, and ${formatValue(leaderboard?.excluded_daily_dungeon_mob_count || 0)} daily-dungeon mobs were excluded; ${formatValue(leaderboard?.failed_route_count || 0)} routes failed estimation, ${formatValue(leaderboard?.unrankable_route_count || 0)} lacked the selected metric, and ${formatValue(leaderboard?.click_filtered_route_count || 0)} exceeded the loot-click limit.`;
  container.innerHTML = `<div class="leaderboard-result">
    <div class="result-header"><div><p class="eyebrow">${escapeHtml(scopeLabel)} ranking</p><h2>${escapeHtml(heading)}</h2><p>${formatValue(leaderboard?.ranked_mob_count || 0)} rankable of ${formatValue(leaderboard?.evaluated_mob_count || 0)} ${faction ? `${escapeHtml(faction)} ` : ""}mobs · ${formatValue(leaderboard?.excluded_resource_mob_count || 0)} resources, ${formatValue(leaderboard?.excluded_boss_candidate_count || 0)} boss candidates, and ${formatValue(leaderboard?.excluded_daily_dungeon_mob_count || 0)} daily-dungeon mobs excluded${leaderboard?.excluded_unverified_seasonal_mob_count ? ` · ${formatValue(leaderboard.excluded_unverified_seasonal_mob_count)} seasonal mobs without in-season stats` : ""}</p>${rotationSummary(rows)}</div></div>
    ${pager}
    ${rows.length ? `<div class="table-wrap"><table class="stat-table grinding-table"><thead><tr><th>#</th><th>Mob</th><th>Level</th><th>Best location</th><th><button type="button" data-rank-metric="expected_net_value_per_hour">Gold/h</button></th><th><button type="button" data-rank-metric="expected_coins_per_hour">Pure coins/h</button></th><th>Faction</th><th>XP/kill</th><th><button type="button" data-rank-metric="faction_xp_per_hour">Faction XP/h</button></th><th>Kill time</th><th>Kills/h</th><th>Loot clicks/h</th></tr></thead><tbody>${rows.map(row => {
      const estimate = row.estimate || {};
      const goldPerHour = row.known_gold_per_hour;
      return `<tr><td><strong>${formatValue(row.rank)}</strong></td><th><button type="button" class="table-link" data-grind-row="${escapeHtml(row.rank - 1 - offset)}">${escapeHtml(row.mob_name)}</button>${row.season ? `<small class="spawn-cap-label season-label">${escapeHtml(row.season)} event</small>` : ""}${debuffLabel(estimate)}</th><td>${formatValue(row.mob_level)}</td><td>${escapeHtml(estimate.zone || estimate.profile_summary || "—")}</td><td class="money-cell">${formatValue(goldPerHour)}</td><td class="money-cell">${formatValue(estimate.coins?.expected_per_hour)}</td><td>${escapeHtml(estimate.mob_faction_label || "—")}</td><td>${formatValue(estimate.faction_xp_per_kill)}</td><td>${formatValue(estimate.expected_faction_xp_per_hour)}</td><td>${killTimeCell(estimate)}</td><td>${formatValue(estimate.kills_per_hour)}${estimate.spawn_cap_applied ? '<small class="spawn-cap-label">Spawn-capped</small>' : ""}</td><td>${formatValue(estimate.expected_loot_clicks_per_hour)}</td></tr>`;
    }).join("")}</tbody></table></div>${pager}` : `<div class="result-error"><h2>No rankable mobs</h2><p>${escapeHtml(noRowsReason)}</p></div>`}
    <section class="result-section"><h3>MVP model</h3><ul class="note-list"><li>${faction ? `Only mobs belonging to ${escapeHtml(faction)} are evaluated.` : "No faction filter is applied."} Each mob's drop profiles are evaluated; only its highest-ranked route is shown.</li><li>Combat uses your current build's stats, and you are assumed to survive every fight: check tough mobs in game.</li><li>Seasonal event mobs are always included, using vetted in-season stats: out of season the game makes them unkillable, so those values are never used. They are only farmable while their event runs.</li><li>Kill time uses basic attacks plus the selected attack skills. Skill casts are limited by cooldowns, one shared cast channel, and the Energy regained per kill cycle. Mobs marked “Debuffs” have debuffs that are not modeled yet.</li><li>An opening one-shot resets the attack interval immediately.</li><li>Kills per hour are capped at published map spawns × 120 (each spawn point respawns every 30 seconds).</li><li>Each successful independent roll means one item and one loot click.</li><li>Mining, unlocking, and wood-cutting targets are excluded. Boss candidates and Crablands/Pirate Shores daily-dungeon mobs are also excluded because they are not sustainable farming targets.</li><li>Gold/hour combines published coins with known shop-valued item drops; unknown shop values contribute zero. Pure coin drops/hour uses only the midpoint of the published solo coin range and excludes item loot.</li></ul></section>
    <details class="raw-result"><summary>View raw leaderboard JSON</summary><pre>${escapeHtml(pretty(data))}</pre></details>
  </div>`;
  $$('[data-grind-row]', container).forEach(button => button.addEventListener("click", () => openGrindingBreakdown(rows[Number(button.dataset.grindRow)])));
  $$('[data-rank-metric]', container).forEach(button => button.addEventListener("click", () => {
    $("#grind-leaderboard-metric").value = button.dataset.rankMetric;
    $("#grind-form").requestSubmit();
  }));
  $$('[data-grind-page]', container).forEach(button => button.addEventListener("click", () => {
    runGrindingLeaderboard(Math.max(0, Number(button.dataset.grindPage)));
    $("#grind-result").scrollIntoView({ block: "start", behavior: "smooth" });
  }));
}


// 12×12 pixel-art stat icons. X = stat colour, o = highlight, k = shadow, . = transparent.
const STAT_ICONS = {
  armor: [
    "..XXXXXXXX..",
    ".XooXXXXXXX.",
    ".XoXXXXXXXk.",
    ".XoXXXXXXXk.",
    ".XoXXXXXXXk.",
    ".XXXXXXXXXk.",
    "..XXXXXXXk..",
    "..XXXXXXXk..",
    "...XXXXXk...",
    "....XXXk....",
    ".....Xk.....",
    "............"
  ],
  damage: [
    "...XXXXXX...",
    "..XoXXXXXX..",
    ".XoXXXXXXXX.",
    ".XXXXXXXXXX.",
    ".XkkXXXXkkX.",
    ".XkkXXXXkkX.",
    ".XXXXkkXXXX.",
    "..XXXXXXXX..",
    "...XXXXXX...",
    "...XkXkXk...",
    "...XXXXXX...",
    "............"
  ],
  "attack-power": [
    "..........oX",
    ".........oXX",
    "........oXX.",
    ".......oXX..",
    "......oXX...",
    ".....oXX....",
    ".k..oXX.....",
    "..kXXX......",
    "...kk.......",
    "..kXXk......",
    ".kk..k......",
    "kk.........."
  ],
  "attack-speed": [
    "......XXXX..",
    ".....XooX...",
    "....XoXX....",
    "...XXXX.....",
    "..XXXXXXXX..",
    "......XXX...",
    ".....XXX....",
    "....XXX.....",
    "...XXk......",
    "..XXk.......",
    "..Xk........",
    "............"
  ],
  critical: [
    ".....XX.....",
    ".....XX.....",
    "..X..XX..X..",
    "...X.XX.X...",
    "....XXXX....",
    "XXXXXooXXXXX",
    "XXXXXooXXXXX",
    "....XXXX....",
    "...X.XX.X...",
    "..X..XX..X..",
    ".....XX.....",
    ".....XX....."
  ],
  dodge: [
    "......XXX...",
    ".....XoXX...",
    ".....XoXX...",
    ".....XXXX...",
    "XX...XXXX...",
    ".....XXXXX..",
    "XXX..XXXXXX.",
    ".....XXXXXXX",
    ".XX..XXXXXXX",
    ".....kkkkkkk",
    "............",
    "............"
  ],
  stamina: [
    "............",
    ".XXX....XXX.",
    "XooXX..XXXXX",
    "XoXXXXXXXXXX",
    "XXXXXXXXXXXk",
    "XXXXXXXXXXXk",
    ".XXXXXXXXXk.",
    "..XXXXXXXk..",
    "...XXXXXk...",
    "....XXXk....",
    ".....Xk.....",
    "............"
  ],
  strength: [
    "............",
    ".oX......oX.",
    ".XX......XX.",
    "oXX......oXX",
    "XXXooooooXXX",
    "XXXXXXXXXXXX",
    "XXX......XXX",
    ".XX......XX.",
    ".XX......XX.",
    "............",
    "............",
    "............"
  ],
  agility: [
    "............",
    "Xo....Xo....",
    ".XX....XX...",
    "..XX....XX..",
    "...XX....XX.",
    "....XX....XX",
    "...XX....XX.",
    "..XX....XX..",
    ".XX....XX...",
    "Xk....Xk....",
    "............",
    "............"
  ],
  intellect: [
    "........o...",
    "........X...",
    "......XXoXX.",
    "........X...",
    "........X...",
    "......X.....",
    ".....XX.....",
    "....XX......",
    "...XX.......",
    "..XX........",
    ".Xk.........",
    "kk.........."
  ]
};
const STAT_ICON_FILLS = { X: "currentColor", o: "var(--stat-icon-highlight)", k: "var(--stat-icon-shadow)" };

function statIconSvg(rows) {
  const rects = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const fill = STAT_ICON_FILLS[row[x]];
      let end = x + 1;
      while (end < row.length && row[end] === row[x]) end += 1;
      if (fill) rects.push(`<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`);
      x = end;
    }
  });
  return `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">${rects.join("")}</svg>`;
}

function renderStatIcons() {
  $$('[data-stat-icon]').forEach(element => {
    const rows = STAT_ICONS[element.dataset.statIcon];
    if (rows) element.innerHTML = statIconSvg(rows);
  });
}

// Character preview drawn by the FO2 art server, layered the same way as the FO2 Database build planner.
// The sprite sheet is 3 frames × 4 facings (back, right, front, left); the middle frame is the standing pose.
const CHARACTER_RENDER_URL = "https://art.fantasyonline2.com/api/character/ss";
const CHARACTER_BASE_LAYERS = { body: "body-0", eyes: "eyes-standard-blue", hair: "hair-close-black" };
const CHARACTER_LAYER_SLOTS = ["legs", "chest", "face", "head", "shoulders", "back", "main-hand", "off-hand"];
const CHARACTER_FACINGS = ["front", "left", "back", "right"];
const CHARACTER_FACING_ROWS = { back: 0, right: 1, front: 2, left: 3 };
// Outfit pieces that leave the hair visible, and those that hide weapons while mounted (FO2 Database appearance flags).
const OUTFIT_SHOWS_HAIR = new Set([
  "alpha-halo", "armor-legion-helmet", "cosmetic-santa-hat-2023", "cosmetic-santa-hat-2024", "nude-head",
  "outfit-army-beret", "outfit-bat-crown", "outfit-blobfish", "outfit-brain-jar", "outfit-butterfly-hairclip-green",
  "outfit-butterfly-hairclip-pink", "outfit-butterfly-hairclip-purple", "outfit-butterfly-hairclip-yellow",
  "outfit-butterfly-headpiece", "outfit-cactus-blossom", "outfit-candy-corn-head", "outfit-carrot-top",
  "outfit-cat-ears", "outfit-cat-hat-base", "outfit-cat-hat-black", "outfit-cat-hat-ice", "outfit-cat-hat-skele",
  "outfit-cat-hat-suave", "outfit-chef-hat", "outfit-common-hat", "outfit-common-hat-feather",
  "outfit-common-hat-tiger", "outfit-crab-eyes-blue", "outfit-crab-eyes-brown", "outfit-crab-eyes-red",
  "outfit-cyber-warrior-head", "outfit-dark-halo", "outfit-demon-warrior-head", "outfit-devil-horns",
  "outfit-dutchmans-cap", "outfit-egg-chick", "outfit-egg-nest", "outfit-elfa-hat", "outfit-elfo-hat",
  "outfit-floppy-bunny-ears", "outfit-fox-hat", "outfit-frog-cap", "outfit-gnome-cap-blue", "outfit-gnome-cap-red",
  "outfit-grad-cap", "outfit-gym-bro-head", "outfit-head-elf-hat", "outfit-ice-crown", "outfit-ice-cube",
  "outfit-infinity-halo", "outfit-jack-hat", "outfit-lei-headband", "outfit-leprechaun-hat", "outfit-lifeguard-head",
  "outfit-lumber-lord-helmet", "outfit-molten-crown", "outfit-new-years-2025-hat", "outfit-new-years-2026-hat",
  "outfit-owl-head", "outfit-pot-head", "outfit-princess-crown", "outfit-propeller-hat", "outfit-ps-coral-crown",
  "outfit-ps-first-mate-cap", "outfit-ps-naval-officer-hat", "outfit-ps-pirate-headband", "outfit-rams-horns",
  "outfit-reindeer-starter-kit", "outfit-sand-castle-head", "outfit-sandwitch-hat", "outfit-santa-hat-black",
  "outfit-skunk-hat", "outfit-snowglobe", "outfit-sombrero", "outfit-spudling-sprout", "outfit-squirrel-head",
  "outfit-straw-hat", "outfit-tiki-mask", "outfit-viking-helmet", "outfit-witch-hat", "outfit-wizard-cap"
]);
const OUTFIT_SUPPRESSES_MOUNT = new Set(["mount-nude"]);
const SPRITE_RENAMES = { "item-bonko-ticket-basic-icon": "item-bonko-ticket-basic", "item-bonko-ticket-jackpot-icon": "item-bonko-ticket-jackpot", "item-bonko-ticket-icon": "item-bonko-ticket" };

function itemSprite(slug, entry = null) {
  const url = entry?.image_url || state.itemImages.get(slug) || "";
  const match = /\/items\/([a-z0-9-]+)-icon\.png$/.exec(url);
  if (!match) return null;
  const sprite = SPRITE_RENAMES[match[1]] || match[1].replace(/^outfit-octohydro-/, "outfit-octohydra-");
  return /^[a-z0-9-]+$/.test(sprite) ? sprite : null;
}

// Returns the render URL, or null while any worn item's sprite is still unknown.
function characterRenderUrl(equipment, outfitSlots = state.outfit) {
  const equipped = new Map(equipment.filter(entry => !Number(entry.slot_index || 0)).map(entry => [entry.slot, entry.item_slug]));
  let pending = false;
  const layerFor = slot => {
    const outfit = outfitSlots[slotKey(`outfit-${slot}`, 0)];
    const outfitSlug = outfit?.slug || outfit?.item_slug;
    const slug = outfitSlug || equipped.get(slot);
    if (!slug) return null;
    const sprite = itemSprite(slug, outfitSlug ? outfit : null);
    if (!sprite) { pending = true; return null; }
    return { sprite, outfit: Boolean(outfitSlug), itemType: state.itemTypes.get(slug) };
  };
  const head = layerFor("head");
  const mount = layerFor("mount");
  const mounted = Boolean(mount && !OUTFIT_SUPPRESSES_MOUNT.has(mount.sprite));
  const layers = [CHARACTER_BASE_LAYERS.body, CHARACTER_BASE_LAYERS.eyes];
  if (!head || (head.outfit && OUTFIT_SHOWS_HAIR.has(head.sprite))) layers.push(CHARACTER_BASE_LAYERS.hair);
  for (const slot of CHARACTER_LAYER_SLOTS) {
    if (mounted && (slot === "main-hand" || slot === "off-hand")) continue;
    const layer = slot === "head" ? head : layerFor(slot);
    if (!layer) continue;
    if (slot === "back") layers.push(`${layer.sprite}!2`);
    else if (slot === "off-hand") layers.push(`${layer.sprite}!1`);
    else if (slot === "main-hand") layers.push(`${layer.sprite}!${!layer.outfit && layer.itemType === "Bow" ? 1 : 0}`);
    else layers.push(layer.sprite);
  }
  if (pending) return null;
  const figure = mounted ? `${mount.sprite}-u_${layers.join("_")}_${mount.sprite}-a` : layers.join("_");
  return `${CHARACTER_RENDER_URL}?${new URLSearchParams({ f: figure })}`;
}

function characterViewMarkup() {
  return `<div class="character-view" role="img" aria-label="Character preview">
    <div class="character-sprite"></div>
    <div class="character-rotate"><button type="button" data-rotate-character="-1" aria-label="Rotate character left" title="Rotate left">${icon("rotate-ccw")}</button><button type="button" data-rotate-character="1" aria-label="Rotate character right" title="Rotate right">${icon("rotate-cw")}</button></div>
  </div>`;
}

function paintCharacterView() {
  const { shownUrl, facing } = state.character;
  $$(".character-sprite").forEach(sprite => {
    sprite.style.backgroundImage = shownUrl ? `url("${shownUrl}")` : "none";
    sprite.style.backgroundPosition = `50% ${CHARACTER_FACING_ROWS[facing] * 100 / 3}%`;
    sprite.closest(".character-view").classList.toggle("empty", !shownUrl);
  });
}

// Preload before swapping so the figure never flashes; a failed render leaves the spot empty.
function updateCharacterView(equipment) {
  paintCharacterView();
  const url = characterRenderUrl(equipment);
  if (!url || url === state.character.requestedUrl) return;
  state.character.requestedUrl = url;
  const image = new Image();
  image.onload = () => { if (state.character.requestedUrl === url) { state.character.shownUrl = url; paintCharacterView(); } };
  image.onerror = () => { if (state.character.requestedUrl === url) { state.character.shownUrl = null; paintCharacterView(); } };
  image.src = url;
}

function rotateCharacter(step) {
  const index = CHARACTER_FACINGS.indexOf(state.character.facing);
  state.character.facing = CHARACTER_FACINGS[(index + step + CHARACTER_FACINGS.length) % CHARACTER_FACINGS.length];
  paintCharacterView();
}

function renderGameStats(inspection) {
  const derived = inspection?.confirmed_derived_stats || {};
  const number = value => value == null ? "—" : formatValue(value);
  const percent = value => value == null ? "—" : `${formatValue(value)} %`;
  const values = {
    armor: number(derived.armor),
    damage: derived.panel_damage_min == null ? "—" : `(${formatValue(derived.panel_damage_min)}–${formatValue(derived.panel_damage_max)})`,
    "attack-power": number(derived.attack_power),
    "attack-speed": derived.attack_interval_seconds == null ? "—" : Number(derived.attack_interval_seconds).toFixed(2),
    critical: percent(derived.displayed_crit_percent),
    dodge: percent(derived.displayed_dodge_percent)
  };
  for (const [key, value] of Object.entries(values)) $(`#game-stat-${key}`).textContent = value;
}

// The "Add <stat>" dialog works like the in-game one: it changes the stat by a number of points
// (delta), shown as current total » new total, and Apply names the change. Lowering is allowed down
// to zero allocated points (−1/−5/−10/Min); raising is capped by the unassigned points (+1/+5/+10/Max).
function openAttributeDialog(attribute) {
  const build = buildFromGuided();
  const allocated = Number(build.allocated?.[attribute]) || 0;
  const spent = ALLOCATED_ATTRIBUTES.reduce((sum, name) => sum + (Number(build.allocated?.[name]) || 0), 0);
  const unassigned = Math.max(0, allocationBudget(build.level, build.progression || "spawn") - spent);
  // `total` is the raw sum (base + allocated + gear + set + buffs), which negative gear can push
  // below zero; the game floors the shown attribute at zero, so only displayed values are floored.
  // Rebuilding it from the breakdown also keeps it right when the last inspection lags a change.
  const inspection = state.buildInspection;
  const bonus = ["item_stats", "set_bonus_stats", "active_effect_stats"]
    .reduce((sum, key) => sum + (Number(inspection?.[key]?.[attribute]) || 0), 0);
  const total = 20 + allocated + bonus;
  state.attributeDialog = { attribute, allocated, unassigned, total, delta: 0 };
  const input = $("#attribute-dialog-input");
  input.min = Math.max(0, total - allocated);
  input.max = Math.max(0, total + unassigned);
  $("#attribute-dialog-title").textContent = `Add ${humanize(attribute)}`;
  $("#attribute-dialog-name").textContent = humanize(attribute);
  $("#attribute-dialog-current").textContent = Math.max(0, total).toLocaleString();
  renderAttributeDialog();
  $("#attribute-dialog").showModal();
  input.select();
}

function setAttributeDialogDelta(delta) {
  const dialog = state.attributeDialog;
  if (!dialog) return;
  dialog.delta = Math.min(dialog.unassigned, Math.max(-dialog.allocated, Math.trunc(Number(delta)) || 0));
  renderAttributeDialog();
}

function renderAttributeDialog({ keepInput = false } = {}) {
  const { total, delta } = state.attributeDialog;
  if (!keepInput) $("#attribute-dialog-input").value = Math.max(0, total + delta);
  // Available points preview what is left after this change, so lowering a stat frees points.
  $("#attribute-dialog-available").textContent = (state.attributeDialog.unassigned - delta).toLocaleString();
  const apply = $("#attribute-dialog-apply");
  apply.disabled = delta === 0;
  apply.textContent = delta === 0 ? "Apply" : `Apply (${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString()})`;
  apply.classList.toggle("lowering", delta < 0);
  $$('#attribute-dialog [data-attribute-step]').forEach(button => {
    const step = Number(button.dataset.attributeStep);
    button.disabled = step > 0 ? delta >= state.attributeDialog.unassigned : delta <= -state.attributeDialog.allocated;
  });
  $("#attribute-dialog [data-attribute-max]").disabled = delta >= state.attributeDialog.unassigned;
  $("#attribute-dialog [data-attribute-min]").disabled = delta <= -state.attributeDialog.allocated;
}

function applyAttributeDialog() {
  const dialog = state.attributeDialog;
  if (!dialog || dialog.delta === 0) return;
  $(`#build-${dialog.attribute}`).value = dialog.allocated + dialog.delta;
  syncBuildFromGuided(dialog.attribute);
}

function openResetDialog() {
  const build = buildFromGuided();
  const assigned = ALLOCATED_ATTRIBUTES.reduce((sum, attribute) => sum + (Number(build.allocated?.[attribute]) || 0), 0);
  if (assigned <= 0) return;
  $("#reset-dialog-points").textContent = assigned.toLocaleString();
  $("#reset-dialog-build").textContent = slotLabel(state.buildSlots.active).toLowerCase();
  $("#reset-dialog").showModal();
}

function resetAttributes() {
  for (const attribute of ALLOCATED_ATTRIBUTES) $(`#build-${attribute}`).value = 0;
  syncBuildFromGuided();
  toast("Stat points reset");
}

const BUILD_SLOT_COUNT = 5;
// Slot 6 holds a build opened from someone else's code or link, so it never replaces one of the five loadouts.
const SHARED_SLOT = BUILD_SLOT_COUNT + 1;

function slotLabel(slot) {
  return slot === SHARED_SLOT ? "Shared build" : `Build ${slot}`;
}

function readBuildSlots() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey("build-slots")) || "null");
    const active = Number(stored?.active);
    if (stored && Number.isInteger(active) && active >= 1 && active <= SHARED_SLOT) {
      const previous = Number(stored.previous);
      return {
        active,
        slots: stored.slots && typeof stored.slots === "object" ? stored.slots : {},
        previous: Number.isInteger(previous) && previous >= 1 && previous <= BUILD_SLOT_COUNT ? previous : 1
      };
    }
  } catch { /* Fall back to a single active slot. */ }
  return { active: 1, slots: {}, previous: 1 };
}

function hasSharedBuild() {
  return state.buildSlots.active === SHARED_SLOT || Boolean(state.buildSlots.slots[SHARED_SLOT]);
}

function visibleBuildSlots() {
  const slots = Array.from({ length: BUILD_SLOT_COUNT }, (_, index) => index + 1);
  return hasSharedBuild() ? [...slots, SHARED_SLOT] : slots;
}

function renderBuildSlots() {
  const { active, slots } = state.buildSlots;
  $$('[data-build-slot]').forEach(button => {
    const slot = Number(button.dataset.buildSlot);
    const isActive = slot === active;
    button.setAttribute("aria-checked", String(isActive));
    button.tabIndex = isActive ? 0 : -1;
    button.classList.toggle("saved", isActive || Boolean(slots[slot]));
    if (slot === SHARED_SLOT) {
      button.hidden = !hasSharedBuild();
      button.title = isActive ? "Shared build (editing). Save it to a loadout to keep it." : "Switch to the shared build";
    } else {
      button.title = isActive ? `Build ${slot} (editing)` : slots[slot] ? `Switch to build ${slot}` : `Start build ${slot} (empty)`;
    }
  });
  $$("[data-save-shared]").forEach(button => { button.hidden = active !== SHARED_SLOT; });
}

function clearSharedBuildFromUrl() {
  const url = new URL(window.location.href);
  url.searchParams.delete("build");
  url.searchParams.delete("id");
  history.replaceState(history.state, "", url);
}

// Opening a share link must never overwrite a saved build: the shared build always opens in the shared
// slot, and the build being edited moves to the stored slots. Runs before the slot state is initialised.
function placeSharedBuild(currentBuild) {
  const slots = readBuildSlots();
  if (slots.active !== SHARED_SLOT) {
    slots.slots[slots.active] = { build: currentBuild, outfit: structuredClone(state.outfit) };
    slots.previous = slots.active;
    slots.active = SHARED_SLOT;
  }
  delete slots.slots[SHARED_SLOT];
  store("build-slots", JSON.stringify(slots));
  // The previous shared build's grinding skill picks do not apply to this one.
  const preferences = readGrindingPreferences();
  if (preferences.attackSkillsBySlot?.[SHARED_SLOT]) {
    preferences.attackSkillsBySlot[SHARED_SLOT] = [];
    store("grinding-preferences", JSON.stringify(preferences));
  }
  return slots.previous;
}

// Opens a decoded build code in the shared slot while the page is running.
function openInSharedSlot(decoded) {
  const slots = state.buildSlots;
  if (slots.active !== SHARED_SLOT) {
    slots.slots[slots.active] = { build: buildFromGuided(), outfit: structuredClone(state.outfit) };
    slots.previous = slots.active;
    slots.active = SHARED_SLOT;
  }
  delete slots.slots[SHARED_SLOT];
  store("build-slots", JSON.stringify(slots));
  state.outfit = {};
  applyDecodedOutfit(decoded.outfit);
  store("outfit", JSON.stringify(state.outfit));
  $("#build-json").value = pretty(decoded.build);
  applyBuildToGuided(decoded.build);
  syncBuildFromGuided();
  renderBuildSlots();
  state.grindSkillNames = [];
  saveGrindingPreferences();
  renderGrindSkillPicker();
  syncGrindFromGuided();
}

function openSaveSharedDialog() {
  const { slots } = state.buildSlots;
  const describe = slot => {
    const saved = slots[slot]?.build;
    if (!saved) return "Empty";
    const items = Array.isArray(saved.equipment) ? saved.equipment.filter(Boolean).length : 0;
    return `Level ${saved.level ?? "?"} ${humanize(saved.progression || "spawn")} · ${items} ${items === 1 ? "item" : "items"}`;
  };
  const firstEmpty = Array.from({ length: BUILD_SLOT_COUNT }, (_, index) => index + 1).find(slot => !slots[slot]);
  $("#save-shared-slots").innerHTML = `<legend class="sr-only">Target build</legend>` + Array.from({ length: BUILD_SLOT_COUNT }, (_, index) => {
    const slot = index + 1;
    return `<label><input type="radio" name="save-shared-slot" value="${slot}"${slot === firstEmpty ? " checked" : ""}><strong>Build ${slot}</strong><small>${escapeHtml(describe(slot))}</small></label>`;
  }).join("");
  updateSaveSharedWarning();
  $("#save-shared-dialog").showModal();
}

function selectedSaveSharedSlot() {
  return Number($("#save-shared-slots input:checked")?.value) || 0;
}

function updateSaveSharedWarning() {
  const slot = selectedSaveSharedSlot();
  const occupied = slot && state.buildSlots.slots[slot];
  $("#save-shared-warning").textContent = !slot ? "Pick a build to save into." : occupied ? `Build ${slot} will be replaced by the shared build.` : "";
  const confirm = $("#save-shared-confirm");
  confirm.disabled = !slot;
  confirm.textContent = occupied ? `Replace build ${slot}` : slot ? `Save to build ${slot}` : "Save";
  confirm.classList.toggle("danger", Boolean(occupied));
}

function saveSharedToSlot(target) {
  if (state.buildSlots.active !== SHARED_SLOT || target < 1 || target > BUILD_SLOT_COUNT) return;
  const preferences = readGrindingPreferences();
  const skills = [...state.grindSkillNames];
  state.buildSlots.slots[target] = { build: buildFromGuided(), outfit: structuredClone(state.outfit) };
  store("grinding-preferences", JSON.stringify({ ...preferences, attackSkillsBySlot: { ...(preferences.attackSkillsBySlot || {}), [target]: skills } }));
  switchBuildSlot(target, { quiet: true });
  delete state.buildSlots.slots[SHARED_SLOT];
  store("build-slots", JSON.stringify(state.buildSlots));
  renderBuildSlots();
  toast(`Shared build saved to build ${target}`);
}

function discardSharedBuild() {
  if (!hasSharedBuild()) return;
  if (state.buildSlots.active === SHARED_SLOT) switchBuildSlot(state.buildSlots.previous || 1, { quiet: true });
  delete state.buildSlots.slots[SHARED_SLOT];
  store("build-slots", JSON.stringify(state.buildSlots));
  renderBuildSlots();
  toast("Shared build discarded");
}

// The active slot lives in the regular "build"/"outfit" storage; inactive slots are kept in "build-slots".
function switchBuildSlot(slot, { quiet = false } = {}) {
  const current = state.buildSlots.active;
  if (slot === current || slot < 1 || slot > SHARED_SLOT) return;
  if (slot === SHARED_SLOT && !state.buildSlots.slots[SHARED_SLOT]) return;
  // Remember the loadout to return to when the shared build is discarded.
  state.buildSlots.previous = slot === SHARED_SLOT ? current : slot;
  const build = buildFromGuided();
  state.buildSlots.slots[current] = { build, outfit: structuredClone(state.outfit) };
  const saved = state.buildSlots.slots[slot];
  const next = saved?.build
    ? migrateBuild(structuredClone(saved.build))
    : { ...structuredClone(EXAMPLES.build), level: build.level, progression: build.progression };
  state.outfit = saved?.outfit ? structuredClone(saved.outfit) : {};
  delete state.buildSlots.slots[slot];
  state.buildSlots.active = slot;
  store("build-slots", JSON.stringify(state.buildSlots));
  store("outfit", JSON.stringify(state.outfit));
  $("#build-json").value = pretty(next);
  applyBuildToGuided(next);
  syncBuildFromGuided();
  renderBuildSlots();
  const slotSkills = readGrindingPreferences().attackSkillsBySlot?.[slot];
  state.grindSkillNames = Array.isArray(slotSkills) ? slotSkills.filter(name => typeof name === "string") : [];
  renderGrindSkillPicker();
  syncGrindFromGuided();
  if (!quiet) toast(slot === SHARED_SLOT ? "Switched to the shared build" : saved ? `Switched to build ${slot}` : `Started empty build ${slot}`);
}

function setLoadoutTab(name) {
  $$('[data-loadout-tab]').forEach(button => button.setAttribute("aria-selected", button.dataset.loadoutTab === name));
  $$('[data-loadout-panel]').forEach(panel => { panel.hidden = panel.dataset.loadoutPanel !== name; });
}

function currentPickerSelection() {
  if (!state.picker) return null;
  const key = slotKey(state.picker.slot, state.picker.index);
  if (state.picker.category === "outfit") return state.outfit[key] || null;
  return buildFromGuided().equipment.find(entry => slotKey(entry.slot, Number(entry.slot_index || 0)) === key) || null;
}

async function openItemPicker(context) {
  state.pickerController?.abort();
  state.picker = { ...context, kind: "item" };
  $("#picker-kind").textContent = "Choose an item";
  $("#item-picker-title").textContent = context.label;
  $("#picker-search-label").textContent = "Search this slot";
  $("#picker-search").placeholder = "Search compatible items…";
  $("#picker-search").value = "";
  $("#picker-count").textContent = "";
  const dialog = $("#item-picker");
  if (!dialog.open) dialog.showModal();
  await loadPickerItems();
  $("#picker-search").focus();
}

async function openSkillPicker(context) {
  state.skillPickerController?.abort();
  state.skillPicker = context;
  $("#skill-picker-kind").textContent = context.role === "pet" ? "Choose a pet" : "Choose a buff";
  $("#skill-picker-title").textContent = context.label;
  $("#skill-picker-search-label").textContent = `Search ${context.role} skills`;
  $("#skill-picker-search").placeholder = `Search ${context.role} skills by name or rank…`;
  $("#skill-picker-search").value = "";
  $("#skill-picker-count").textContent = "";
  const dialog = $("#skill-picker");
  if (!dialog.open) dialog.showModal();
  await loadPickerSkills();
  $("#skill-picker-search").focus();
}

const ITEM_TOOLTIP_STATS = [
  ["armor", "Armor"], ["stamina", "Stamina"], ["strength", "Strength"], ["agility", "Agility"], ["intellect", "Intellect"],
  ["attack_power", "Attack Power"], ["crit", "Crit"], ["damage", "Damage"], ["cast_time_reduction", "Cast Time Reduction"],
  ["max_health", "Maximum Health"], ["max_energy", "Maximum Energy"], ["health_regen", "Health Regen"], ["energy_regen", "Energy Regen"]
];

function signedValue(value) {
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${formatValue(number)}`;
}

function tooltipShell(image, title, subtitle, content) {
  return `<div class="game-tooltip-heading">${image ? `<img src="${escapeHtml(image)}" alt="">` : ""}<div><strong>${escapeHtml(title)}</strong>${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ""}</div></div>${content}`;
}

// `compare` (picker only): { equipped: item | null, impact: boolean }. Lines then carry deltas against the equipped item;
// a bonus the candidate lacks is listed as a dimmed 0 line so its loss stays visible.
function itemTooltipMarkup(item, compare = null) {
  const rows = compare ? new Map(itemComparisonRows(compare.equipped, item).map(row => [row.key, row])) : null;
  const equipped = compare?.equipped || null;
  const chip = (key, prefix = "") => {
    const row = rows?.get(key);
    if (!row || (!equipped && !key.startsWith("stat-"))) return "";
    return deltaChip(row, { prefix, baseName: equipped ? "Equipped" : "Empty slot", focusable: false });
  };
  const line = (text, chips = "", dim = false) => `<span class="${dim ? "game-tooltip-lost" : ""}">${escapeHtml(text)}${chips}</span>`;
  const combatLines = [];
  if (item.damage_min != null) combatLines.push(line(`${formatValue(item.damage_min)}–${formatValue(item.damage_max ?? item.damage_min)} Damage`, chip("damage_min", "min ") + chip("damage_max", "max ")));
  else if (equipped?.damage_min != null) combatLines.push(line("— Damage", chip("damage_max"), true));
  if (item.attack_speed != null) combatLines.push(line(`${formatValue(item.attack_speed)} Attack Speed`, chip("attack_speed")));
  else if (equipped?.attack_speed != null) combatLines.push(line("— Attack Speed", chip("attack_speed"), true));
  for (const [key, label] of ITEM_TOOLTIP_STATS) {
    if (item.stats?.[key] != null) combatLines.push(line(`${signedValue(item.stats[key])} ${label}`, chip(`stat-${key}`)));
    else if (equipped?.stats?.[key] != null) combatLines.push(line(`0 ${label}`, chip(`stat-${key}`), true));
  }
  const fishing = item.fishing || {};
  if (fishing.power != null) combatLines.push(line(`Fishing Power: ${signedValue(fishing.power)}`));
  if (fishing.line_strength != null) combatLines.push(line(`Line Strength: ${signedValue(fishing.line_strength)}`));
  if (fishing.regions?.length) combatLines.push(line(`Fishing Region: ${fishing.regions.join(", ")}`));
  const catchInfo = state.fishing?.fish?.get(item.slug);
  if (catchInfo) {
    combatLines.push(line(`${catchInfo.region} fish · needs ${formatValue(catchInfo.min_power)} Fishing Power`));
    combatLines.push(line(`Bait: ${catchInfo.bait_slugs.map(slug => state.fishing.gear.get(slug)?.name || slug).join(", ")}`));
    combatLines.push(line(`Donation value ${formatValue(catchInfo.donation_value)} · ${formatValue(catchInfo.fishing_xp)} fishing XP`));
  }
  const requirements = [];
  if (fishing.level != null) requirements.push(line(`Fishing Level ${formatValue(fishing.level)}`));
  if (item.ascension) requirements.push(line("Ascension"));
  else if (item.rebirth) requirements.push(line("Rebirth"));
  if (item.requirements?.level != null) requirements.push(line(`Level ${formatValue(item.requirements.level)}`, chip("required-level")));
  for (const key of ["stamina", "strength", "agility", "intellect", "faction_notoriety", "guild_level"]) {
    if (item.requirements?.[key] != null) requirements.push(line(`${humanize(key)} ${formatValue(item.requirements[key])}`, chip(`required-${key}`)));
  }
  const sets = (item.item_sets || []).map(set => `<div class="game-tooltip-set"><strong>${escapeHtml(set.name)} Set Bonus</strong>${(set.bonuses || []).map(bonus => `<span>Bonus at ${formatValue(bonus.required_pieces)} Pieces: ${escapeHtml((bonus.effects || []).map(effect => `${effect.stat} ${effect.value}`).join(" · "))}</span>`).join("")}</div>`).join("");
  const prices = [
    item.market_price == null ? "" : `<span>Market median price: <strong>${formatValue(item.market_price)} coins</strong>${chip("market-price")}</span>`,
    item.recently_sold_price == null ? "" : `<span>Recently sold for: <strong>${formatValue(item.recently_sold_price)} coins</strong></span>`,
    item.sellable_to_shops ? (item.shop_price == null ? "" : `<span>Shop value: <strong>${formatValue(item.shop_price)} coins</strong></span>`) : "<span>NOT SELLABLE TO SHOPS</span>"
  ].filter(Boolean).join("");
  const sameItem = Boolean(equipped && equipped.slug === item.slug);
  const compareHead = !compare ? ""
    : sameItem ? '<div class="game-tooltip-compare" data-tooltip-compare>Currently equipped in this slot</div>'
    : equipped ? `<div class="game-tooltip-compare" data-tooltip-compare>vs equipped: <strong>${escapeHtml(equipped.name || equipped.slug)}</strong></div>`
    : '<div class="game-tooltip-compare" data-tooltip-compare>Empty slot · bonuses shown as gains</div>';
  const impact = compare?.impact && !sameItem
    ? '<div class="game-tooltip-impact" data-impact-state="loading" aria-live="polite"><strong>Build impact</strong><div class="game-tooltip-impact-body"><span class="game-tooltip-impact-loading">Calculating…</span></div></div>'
    : "";
  const content = `${compareHead}${item.description ? `<p class="game-tooltip-description">${escapeHtml(item.description)}</p>` : ""}
    ${combatLines.length ? `<div class="game-tooltip-lines">${combatLines.join("")}</div>` : ""}
    ${impact}${sets}${prices ? `<div class="game-tooltip-prices">${prices}</div>` : ""}
    ${requirements.length ? `<div class="game-tooltip-requirements">${requirements.join("")}</div>` : ""}`;
  return tooltipShell(item.image_url, item.name || item.slug, item.item_type, content);
}

const TOOLTIP_IMPACT_STATS = [["basic-dps", "DPS"], ["attack-power", "Attack Power"], ["armor", "Armor"], ["max-health", "Health"], ["crit", "Crit"]];

function tooltipImpactMarkup(comparison) {
  const stats = TOOLTIP_IMPACT_STATS.map(([key, label]) => {
    const row = comparison.get(key);
    return `<span class="impact-stat" data-impact-key="${key}"><small>${escapeHtml(label)}</small>${escapeHtml(comparisonCell(row?.next))}${deltaChip(row, { baseName: "Equipped", focusable: false })}</span>`;
  }).join("");
  const errors = comparison.get("errors");
  const warning = errors?.delta.tone === "bad" ? `<span class="impact-warning">Adds ${escapeHtml(errors.delta.text.replace(/^\+/, ""))} validation ${errors.delta.text === "+1" ? "error" : "errors"}</span>` : "";
  return stats + warning;
}

function pickerTooltipContext(target) {
  const context = state.picker;
  if (!context || context.kind !== "item" || context.category === "outfit" || !target.closest("#picker-results") || !$("#item-picker").open) return null;
  return { context, equippedSlug: currentPickerSelection()?.item_slug || null };
}

function scheduleTooltipImpact(target, requestId, context, slug) {
  clearTimeout(state.tooltipImpactTimer);
  state.tooltipImpactTimer = setTimeout(async () => {
    if (requestId !== state.tooltipRequestId) return;
    let markup;
    let status = "ready";
    try { markup = tooltipImpactMarkup((await swapInspection(context, slug)).comparison); }
    catch (error) { markup = `<span class="impact-warning">${escapeHtml(error.message || error)}</span>`; status = "error"; }
    if (requestId !== state.tooltipRequestId || state.tooltipTarget !== target || state.picker !== context) return;
    const section = $("#game-tooltip .game-tooltip-impact");
    if (!section) return;
    section.dataset.impactState = status;
    $(".game-tooltip-impact-body", section).innerHTML = markup;
    positionGameTooltip(state.tooltipEvent, target);
  }, 200);
}

function skillTooltipMarkup(skill) {
  const facts = [];
  if (skill.level_requirement != null) facts.push(`Level ${formatValue(skill.level_requirement)}`);
  for (const requirement of skill.attribute_requirements || []) facts.push(`${humanize(requirement.attribute)} ${requirement.amount == null ? requirement.value : formatValue(requirement.amount)}`);
  if (skill.cast_time != null) facts.push(`Cast time: ${formatValue(skill.cast_time)}s`);
  if (skill.duration?.Seconds != null) facts.push(`Duration: ${formatValue(skill.duration.Seconds / 60)} minutes`);
  if (skill.energy_cost != null) facts.push(`Energy cost: ${formatValue(skill.energy_cost)}`);
  const effects = (skill.effects || []).map(effect => `<span>${escapeHtml(effect.details || effect.effect_type)}</span>`).join("");
  const content = `${effects ? `<div class="game-tooltip-lines game-tooltip-effects">${effects}</div>` : ""}${facts.length ? `<div class="game-tooltip-requirements">${facts.map(fact => `<span>${escapeHtml(fact)}</span>`).join("")}</div>` : ""}`;
  return tooltipShell(skill.image_url, skill.name || skill.slug, skill.rank == null ? "Skill" : `Rank ${skill.rank}`, content);
}

function setGameTooltipVisible(visible) {
  const tooltip = $("#game-tooltip");
  if (typeof tooltip.showPopover === "function") {
    const open = tooltip.matches(":popover-open");
    if (visible && !open) tooltip.showPopover();
    else if (!visible && open) tooltip.hidePopover();
  } else {
    tooltip.hidden = !visible;
  }
}

function positionGameTooltip(event, target) {
  const tooltip = $("#game-tooltip");
  const targetRect = target.getBoundingClientRect();
  const xOrigin = event?.clientX || targetRect.right;
  const yOrigin = event?.clientY || targetRect.top;
  const gap = 14;
  const bounds = tooltip.getBoundingClientRect();
  let left = xOrigin + gap;
  let top = yOrigin + gap;
  if (left + bounds.width > window.innerWidth - 8) left = xOrigin - bounds.width - gap;
  if (top + bounds.height > window.innerHeight - 8) top = window.innerHeight - bounds.height - 8;
  tooltip.style.left = `${Math.max(8, left)}px`;
  tooltip.style.top = `${Math.max(8, top)}px`;
}

function hideGameTooltip() {
  clearTimeout(state.tooltipImpactTimer);
  state.tooltipTarget = null;
  state.tooltipRequestId += 1;
  setGameTooltipVisible(false);
}

async function showGameTooltip(target, event) {
  const kind = target.dataset.tooltipKind;
  const slug = target.dataset.tooltipSlug;
  if (!kind || !slug) return;
  state.tooltipTarget = target;
  const requestId = ++state.tooltipRequestId;
  const tooltip = $("#game-tooltip");
  tooltip.innerHTML = '<div class="game-tooltip-loading">Loading details…</div>';
  setGameTooltipVisible(true);
  positionGameTooltip(event, target);
  try {
    const cache = kind === "item" ? state.itemDetails : state.skillDetails;
    let detail = cache.get(slug);
    const incomplete = !detail || (kind === "item" ? !Array.isArray(detail.item_sets) : !Array.isArray(detail.effects));
    if (incomplete) {
      detail = await api(`/api/${kind === "item" ? "items" : "skills"}/${encodeURIComponent(slug)}`);
      cache.set(slug, detail);
      if (kind === "item") {
        state.itemNames.set(slug, detail.name);
        if (detail.image_url) state.itemImages.set(slug, detail.image_url);
      }
    }
    const picker = kind === "item" ? pickerTooltipContext(target) : null;
    let equipped = null;
    if (picker?.equippedSlug) {
      try { equipped = await itemDetailForCompare(picker.equippedSlug); }
      catch { equipped = null; }
    }
    if (requestId !== state.tooltipRequestId || state.tooltipTarget !== target) return;
    const compare = picker && (equipped || !picker.equippedSlug) ? { equipped, impact: true } : null;
    tooltip.innerHTML = kind === "item" ? itemTooltipMarkup(detail, compare) : skillTooltipMarkup(detail);
    positionGameTooltip(event, target);
    if (compare && equipped?.slug !== slug) scheduleTooltipImpact(target, requestId, picker.context, slug);
  } catch (error) {
    if (requestId !== state.tooltipRequestId || state.tooltipTarget !== target) return;
    tooltip.innerHTML = `<div class="game-tooltip-loading">${escapeHtml(error.message || error)}</div>`;
    positionGameTooltip(event, target);
  }
}

function initGameTooltips() {
  document.addEventListener("pointerover", event => {
    const target = event.target.closest?.("[data-tooltip-kind][data-tooltip-slug]");
    if (!target || target === state.tooltipTarget) return;
    state.tooltipEvent = { clientX: event.clientX, clientY: event.clientY };
    showGameTooltip(target, event);
  });
  document.addEventListener("pointermove", event => {
    if (!state.tooltipTarget) return;
    state.tooltipEvent = { clientX: event.clientX, clientY: event.clientY };
    positionGameTooltip(event, state.tooltipTarget);
  });
  document.addEventListener("pointerout", event => {
    const from = event.target.closest?.("[data-tooltip-kind][data-tooltip-slug]");
    const to = event.relatedTarget?.closest?.("[data-tooltip-kind][data-tooltip-slug]");
    if (from && from !== to) hideGameTooltip();
  });
  document.addEventListener("focusin", event => {
    const target = event.target.closest?.("[data-tooltip-kind][data-tooltip-slug]");
    if (target) { state.tooltipEvent = null; showGameTooltip(target, null); }
  });
  document.addEventListener("focusout", event => {
    if (event.target.closest?.("[data-tooltip-kind][data-tooltip-slug]")) hideGameTooltip();
  });
}

function requirementText(item) {
  const parts = [];
  const requirements = item.requirements || {};
  if (requirements.level) parts.push(`Level ${requirements.level}`);
  for (const attribute of ["stamina", "strength", "agility", "intellect"]) if (requirements[attribute]) parts.push(`${humanize(attribute)} ${requirements[attribute]}`);
  return parts.length ? `Requires ${parts.join(" · ")}` : "No attribute requirement";
}

async function loadPickerItems() {
  const region = $("#picker-results");
  const context = state.picker;
  if (!context || context.kind !== "item") return;
  const requestId = ++state.pickerRequestId;
  state.pickerController?.abort();
  const controller = new AbortController();
  state.pickerController = controller;
  const timeout = setTimeout(() => controller.abort(), 10_000);
  hidePickerComparison();
  region.innerHTML = loadingMarkup(`Searching ${context.label.toLowerCase()} items…`);
  const params = new URLSearchParams({ slot: context.slot, search: $("#picker-search").value.trim(), sort: "required-level-name", limit: 100 });
  try {
    const data = await api(`/api/items?${params}`, { signal: controller.signal });
    if (requestId !== state.pickerRequestId || state.picker !== context) return;
    $("#picker-count").textContent = `${Number(data.total || 0).toLocaleString()} matching items`;
    const selected = currentPickerSelection();
    const comparable = context.category !== "outfit";
    const unequip = selected ? `<button class="picker-unequip" type="button" data-unequip>Unequip current item</button>` : "";
    region.innerHTML = unequip + (data.records || []).map(item => `<article class="picker-item ${selected?.item_slug === item.slug || selected?.slug === item.slug ? "selected" : ""}" data-required-level="${Number(item.level_requirement || 0)}" data-display-name="${escapeHtml(item.name.toLocaleLowerCase())}">
      <button class="picker-select" type="button" data-pick="${escapeHtml(item.slug)}" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(item.slug)}">
        <span class="picker-icon" aria-hidden="true">${item.image_url ? `<img src="${escapeHtml(item.image_url)}" alt="">` : escapeHtml((item.name?.[0] || "◆").toUpperCase())}</span>
        <span class="picker-copy"><strong>${escapeHtml(item.name)}</strong>${item.description ? `<small class="picker-description">${escapeHtml(item.description)}</small>` : ""}<small>${escapeHtml(item.item_type)}</small><small>${escapeHtml(requirementText(item))}</small></span>
      </button>
      <span class="picker-actions">${comparable ? `<button class="picker-details" type="button" data-picker-compare="${escapeHtml(item.slug)}" aria-label="${escapeHtml(`Compare ${item.name} with the equipped item`)}">Compare</button>` : ""}<button class="picker-details" type="button" data-picker-details="${escapeHtml(item.slug)}">Details</button></span>
    </article>`).join("") || '<div class="empty-state">No compatible items match this search.</div>';
    $$('[data-pick]', region).forEach(button => button.addEventListener("click", () => selectPickerItem((data.records || []).find(item => item.slug === button.dataset.pick))));
    $$('[data-picker-compare]', region).forEach(button => button.addEventListener("click", () => showPickerComparison((data.records || []).find(item => item.slug === button.dataset.pickerCompare))));
    $$('[data-picker-details]', region).forEach(button => button.addEventListener("click", () => openDetail(button.dataset.pickerDetails, "items")));
    $('[data-unequip]', region)?.addEventListener("click", () => selectPickerItem(null));
  } catch (error) {
    if (requestId === state.pickerRequestId && state.picker === context) {
      const message = error.name === "AbortError" ? "The item search timed out. Try again." : error;
      region.innerHTML = errorMarkup(message, "Could not load compatible items");
    }
  } finally {
    clearTimeout(timeout);
    if (state.pickerController === controller) state.pickerController = null;
  }
}

async function loadPickerSkills() {
  const region = $("#skill-picker-results");
  const context = state.skillPicker;
  if (!context) return;
  const requestId = ++state.skillPickerRequestId;
  state.skillPickerController?.abort();
  const controller = new AbortController();
  state.skillPickerController = controller;
  const timeout = setTimeout(() => controller.abort(), 10_000);
  region.innerHTML = loadingMarkup(`Searching ${context.role} skills…`);
  const params = new URLSearchParams({ role: context.role, search: $("#skill-picker-search").value.trim(), sort: "required-level-name", limit: 100 });
  try {
    const data = await api(`/api/skills?${params}`, { signal: controller.signal });
    if (requestId !== state.skillPickerRequestId || state.skillPicker !== context) return;
    $("#skill-picker-count").textContent = `${Number(data.total || 0).toLocaleString()} matching ${context.role}s`;
    const selectedSlug = context.role === "pet" ? state.activeSkills.pet : state.activeSkills.buffs[context.index];
    const selected = selectedSlug ? { skill_slug: selectedSlug, ...(state.skillDetails.get(selectedSlug) || {}) } : null;
    const activeSlugs = new Set([...state.activeSkills.buffs, state.activeSkills.pet].filter(Boolean));
    const unequip = selected ? `<button class="picker-unequip" type="button" data-unequip>Clear current ${context.role}</button>` : "";
    region.innerHTML = unequip + (data.records || []).map(skill => {
      const usedElsewhere = activeSlugs.has(skill.slug) && selected?.skill_slug !== skill.slug;
      const rank = skill.rank == null ? "Rank unknown" : `Rank ${skill.rank}`;
      return `<article class="picker-item ${selected?.skill_slug === skill.slug ? "selected" : ""}" data-required-level="${Number(skill.level_requirement || 0)}" data-display-name="${escapeHtml(skill.name.toLocaleLowerCase())}" data-tooltip-kind="skill" data-tooltip-slug="${escapeHtml(skill.slug)}">
        <button class="picker-select" type="button" data-pick-skill="${escapeHtml(skill.slug)}" data-tooltip-kind="skill" data-tooltip-slug="${escapeHtml(skill.slug)}" ${usedElsewhere ? "disabled" : ""}>
          <span class="picker-icon" aria-hidden="true">${skill.image_url ? `<img src="${escapeHtml(skill.image_url)}" alt="">` : escapeHtml((skill.name?.[0] || "◆").toUpperCase())}</span>
          <span class="picker-copy"><strong>${escapeHtml(skill.name)} <span class="picker-rank">${escapeHtml(rank)}</span></strong><small>${escapeHtml((skill.effect_types || []).join(" · ") || humanize(context.role))}</small><small>${skill.level_requirement ? `Requires level ${escapeHtml(skill.level_requirement)}` : "No level requirement"}</small>${usedElsewhere ? "<small>Already active in another slot</small>" : ""}</span>
        </button>
        <button class="picker-details" type="button" data-picker-skill-details="${escapeHtml(skill.slug)}">Details</button>
      </article>`;
    }).join("") || `<div class="empty-state">No ${escapeHtml(context.role)} skills match this search.</div>`;
    $$('[data-pick-skill]', region).forEach(button => button.addEventListener("click", () => selectPickerSkill((data.records || []).find(skill => skill.slug === button.dataset.pickSkill))));
    $$('[data-picker-skill-details]', region).forEach(button => button.addEventListener("click", () => openDetail(button.dataset.pickerSkillDetails, "skills")));
    $('[data-unequip]', region)?.addEventListener("click", () => selectPickerSkill(null));
  } catch (error) {
    if (requestId === state.skillPickerRequestId && state.skillPicker === context) {
      const message = error.name === "AbortError" ? `The ${context.role} search timed out. Try again.` : error;
      region.innerHTML = errorMarkup(message, `Could not load ${context.role} skills`);
    }
  } finally {
    clearTimeout(timeout);
    if (state.skillPickerController === controller) state.skillPickerController = null;
  }
}

function selectPickerSkill(skill) {
  const context = state.skillPicker;
  if (!context) return;
  const slug = skill?.slug || null;
  if (context.role === "pet") state.activeSkills.pet = slug;
  else state.activeSkills.buffs[context.index] = slug;
  if (skill) state.skillDetails.set(skill.slug, skill);
  const build = buildFromGuided();
  $("#build-json").value = pretty(build);
  applyBuildToGuided(build);
  syncBuildFromGuided();
  $("#skill-picker").close();
}

function selectPickerItem(item) {
  const context = state.picker;
  if (!context) return;
  const key = slotKey(context.slot, context.index);
  if (context.category === "outfit") {
    if (item) { state.outfit[key] = item; state.itemNames.set(item.slug, item.name); if (item.image_url) state.itemImages.set(item.slug, item.image_url); if (item.item_type) state.itemTypes.set(item.slug, item.item_type); } else delete state.outfit[key];
    store("outfit", JSON.stringify(state.outfit));
    renderSlotBoard(buildFromGuided().equipment);
  } else {
    const build = buildFromGuided();
    build.equipment = build.equipment.filter(entry => slotKey(entry.slot, Number(entry.slot_index || 0)) !== key);
    if (item) {
      build.equipment.push({ slot: context.slot, slot_index: context.index, item_slug: item.slug });
      state.itemNames.set(item.slug, item.name);
      if (item.image_url) state.itemImages.set(item.slug, item.image_url);
      if (item.item_type) state.itemTypes.set(item.slug, item.item_type);
    }
    $("#build-json").value = pretty(build);
    applyBuildToGuided(build);
    syncBuildFromGuided();
  }
  $("#item-picker").close();
}

async function loadSuggestions(type, search, datalistSelector) {
  if (search.trim().length < 2) return;
  try {
    const data = await api(`/api/${type}?search=${encodeURIComponent(search.trim())}&limit=20`);
    $(datalistSelector).innerHTML = (data.records || []).map(record => `<option value="${escapeHtml(record.slug)}">${escapeHtml(record.name || "")}</option>`).join("");
  } catch { /* Suggestions are optional; form submission still reports exact errors. */ }
}

async function initEditors() {
  const fields = {
    build: [$("#build-json"), $("#build-validity")],
    grind: [$("#grind-json"), $("#grind-validity")], compare: [$("#compare-json"), $("#grind-validity")]
  };
  try { state.outfit = JSON.parse(localStorage.getItem(storageKey("outfit")) || "{}"); } catch { state.outfit = {}; }
  Object.entries(fields).forEach(([name, [textarea, output]]) => {
    textarea.value = readStored(name, EXAMPLES[name]);
    textarea.addEventListener("input", () => { store(name, textarea.value); validateTextarea(textarea, output); });
  });
  const sharedCode = new URL(window.location.href).searchParams.get("build");
  let initialBuild = safeJson(fields.build[0], EXAMPLES.build);
  if (sharedCode) {
    // Forget the code once read, or every reload would import the shared build again.
    clearSharedBuildFromUrl();
    $("#build-code").value = sharedCode;
    try {
      const decoded = await decodeBuildCode(sharedCode);
      const kept = placeSharedBuild(initialBuild);
      initialBuild = decoded.build;
      state.outfit = {};
      applyDecodedOutfit(decoded.outfit);
      store("outfit", JSON.stringify(state.outfit));
      fields.build[0].value = pretty(initialBuild);
      store("build", fields.build[0].value);
      const from = decoded.source === "database" ? "Fantasy Online 2 Database build" : "build";
      $("#build-code-status").textContent = `Opened the shared ${from} in the Shared slot; your builds 1–${BUILD_SLOT_COUNT} are unchanged (you were on build ${kept}). Use "Save to loadout…" to keep it.`;
      toast("Shared build opened in the Shared slot");
    } catch {
      $("#build-code-status").textContent = "The shared build code is invalid; your saved build was kept.";
    }
  }
  const grindValue = safeJson(fields.grind[0], EXAMPLES.grind);
  applyBuildToGuided(initialBuild);
  applyGrindToGuided(grindValue);
  restoreGrindingPreferences();
  validateTextarea(...fields.build); validateTextarea(...fields.grind);

  renderUncappedLevels();
  let levelLabelClicks = [];
  $('label[for="build-level"]').addEventListener("click", () => {
    const now = Date.now();
    levelLabelClicks = [...levelLabelClicks.filter(time => now - time < 2000), now];
    if (levelLabelClicks.length >= 5) { levelLabelClicks = []; toggleUncappedLevels(); }
  });
  $("#build-level").addEventListener("input", () => syncBuildFromGuided());
  $("#build-level").addEventListener("change", event => { event.target.value = clampLevel(event.target.value, $("#build-progression").value); syncBuildFromGuided(); });
  for (const attribute of ALLOCATED_ATTRIBUTES) {
    $(`#build-${attribute}`).addEventListener("input", () => syncBuildFromGuided(attribute));
  }
  $("#build-progression").addEventListener("input", () => { syncBuildFromGuided(); applyBuildToGuided(buildFromGuided()); });
  $$('[data-loadout-tab]').forEach(button => button.addEventListener("click", () => setLoadoutTab(button.dataset.loadoutTab)));
  $$('[data-attribute-edit]').forEach(button => button.addEventListener("click", () => openAttributeDialog(button.dataset.attributeEdit)));
  $("#reset-attributes").addEventListener("click", openResetDialog);
  $$('[data-close-reset]').forEach(button => button.addEventListener("click", () => $("#reset-dialog").close("cancel")));
  $("#reset-form").addEventListener("submit", resetAttributes);
  // Typing a new total updates the change live; the box is normalised to the clamped total on blur.
  $("#attribute-dialog-input").addEventListener("input", event => {
    const dialog = state.attributeDialog;
    if (!dialog || event.target.value === "") return;
    dialog.delta = Math.min(dialog.unassigned, Math.max(-dialog.allocated, Math.trunc(Number(event.target.value) - dialog.total) || 0));
    renderAttributeDialog({ keepInput: true });
  });
  $("#attribute-dialog-input").addEventListener("change", () => renderAttributeDialog());
  $$('[data-attribute-step]').forEach(button => button.addEventListener("click", () => setAttributeDialogDelta(state.attributeDialog.delta + Number(button.dataset.attributeStep))));
  $("[data-attribute-max]").addEventListener("click", () => setAttributeDialogDelta(state.attributeDialog.unassigned));
  $("[data-attribute-min]").addEventListener("click", () => setAttributeDialogDelta(-state.attributeDialog.allocated));
  $$('[data-close-attribute]').forEach(button => button.addEventListener("click", () => $("#attribute-dialog").close("cancel")));
  $("#attribute-form").addEventListener("submit", () => applyAttributeDialog());
  renderStatIcons();
  state.buildSlots = readBuildSlots();
  renderBuildSlots();
  $$('[data-build-slot]').forEach(button => {
    button.addEventListener("click", () => switchBuildSlot(Number(button.dataset.buildSlot)));
    button.addEventListener("keydown", event => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const order = visibleBuildSlots();
      const target = order[(order.indexOf(state.buildSlots.active) + step + order.length) % order.length];
      switchBuildSlot(target);
      button.closest(".build-slots")?.querySelector(`[data-build-slot="${target}"]`)?.focus();
    });
  });
  $$("[data-save-shared]").forEach(button => button.addEventListener("click", openSaveSharedDialog));
  $("#save-shared-slots").addEventListener("change", updateSaveSharedWarning);
  $$("[data-close-save-shared]").forEach(button => button.addEventListener("click", () => $("#save-shared-dialog").close("cancel")));
  $("#save-shared-form").addEventListener("submit", () => saveSharedToSlot(selectedSaveSharedSlot()));
  $("#discard-shared").addEventListener("click", () => { $("#save-shared-dialog").close("discard"); discardSharedBuild(); });
  ["#grind-profile", "#grind-travel", "#grind-price", "#grind-threshold"].forEach(selector => $(selector).addEventListener("input", syncGrindFromGuided));
  ["#grind-leaderboard-metric", "#grind-leaderboard-faction", "#grind-leaderboard-max-clicks", "#grind-leaderboard-travel"].forEach(selector => $(selector).addEventListener("input", saveGrindingPreferences));

  $("#add-consumable").addEventListener("click", () => { const grind = grindFromGuided(); grind.consumables.push({ label: "", expected_quantity_per_kill: 0, unit_cost: 0 }); renderConsumableRows(grind.consumables); });
  $("#download-build").addEventListener("click", () => {
    syncBuildFromGuided();
    const url = URL.createObjectURL(new Blob([fields.build[0].value], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `fo2-build-level-${$("#build-level").value}.json`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0); toast("Build JSON downloaded");
  });
  $("#copy-build-code").addEventListener("click", async () => {
    try {
      const code = encodeBuildCode(buildFromGuided());
      $("#build-code").value = code;
      await copyText(code, $("#build-code"));
      $("#build-code-status").textContent = "Short build code copied.";
    } catch (error) {
      $("#build-code-status").textContent = error.message;
    }
  });
  $("#copy-share-url").addEventListener("click", async () => {
    try {
      const url = shareUrlForBuild(buildFromGuided());
      $("#build-code").value = new URL(url).searchParams.get("build");
      await copyText(url, $("#build-code"));
      $("#build-code-status").textContent = "Share URL copied.";
    } catch (error) {
      $("#build-code-status").textContent = error.message;
    }
  });
  $("#copy-database-link").addEventListener("click", async () => {
    try {
      const url = databaseShareUrlForBuild(buildFromGuided());
      $("#build-code").value = url.slice(DATABASE_BUILD_URL.length);
      await copyText(url, $("#build-code"));
      $("#build-code-status").textContent = "Database link copied. Skills and active effects remain available only in the native build code.";
    } catch (error) {
      $("#build-code-status").textContent = error.message;
    }
  });
  $("#load-build-code").addEventListener("click", async () => {
    const button = $("#load-build-code");
    button.disabled = true;
    try {
      const decoded = await decodeBuildCode($("#build-code").value);
      openInSharedSlot(decoded);
      $("#build-code-status").textContent = `${decoded.source === "database" ? "Fantasy Online 2 Database build" : "Build code"} opened in the Shared slot; your builds 1–${BUILD_SLOT_COUNT} are unchanged. Use "Save to loadout…" to keep it.`;
      toast("Build opened in the Shared slot");
    } catch (error) {
      $("#build-code-status").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  $("#compare-build-code").addEventListener("click", () => openCompareDialog({ codeForA: $("#build-code").value.trim() }));
  $("#import-build").addEventListener("change", async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      const value = migrateBuild(JSON.parse(await file.text())); fields.build[0].value = pretty(value); applyBuildToGuided(value); syncBuildFromGuided(); toast(`Imported ${file.name}`);
    } catch (error) { $("#build-result").innerHTML = errorMarkup(error, "Could not import build"); }
    event.target.value = "";
  });
  fields.build[0].addEventListener("blur", () => { try { applyBuildToGuided(parseJson(fields.build[0], "Build")); syncBuildFromGuided(); } catch {} });

  fields.grind[0].addEventListener("blur", () => { try { const value = parseJson(fields.grind[0], "Grinding"); applyGrindToGuided(value); applyBuildStatsToScenarios(); } catch {} });
  $("#grind-mob").addEventListener("input", debounce(event => loadSuggestions("mobs", event.target.value, "#mob-slugs"), 200));

  $$('[data-reset]').forEach(button => button.addEventListener("click", () => {
    const name = button.dataset.reset; const [textarea, output] = fields[name];
    textarea.value = pretty(EXAMPLES[name]); store(name, textarea.value); validateTextarea(textarea, output);
    if (name === "build") applyBuildToGuided(EXAMPLES.build);
    if (name === "grind") { applyGrindToGuided(EXAMPLES.grind); applyBuildStatsToScenarios(); }
    textarea.focus(); toast(`${humanize(name)} example restored`);
  }));

  $("#build-form").addEventListener("submit", event => { event.preventDefault(); syncBuildFromGuided(); });

  scheduleBuildInspection();

  $("#grind-form").addEventListener("submit", event => {
    event.preventDefault(); const result = $("#grind-result"); const button = $('button[type="submit"]', event.currentTarget); syncBuildFromGuided();
    if (state.grindMode === "leaderboard") {
      const rankingMetric = $("#grind-leaderboard-metric").value;
      const faction = $("#grind-leaderboard-faction").value;
      saveGrindingPreferences();
      if (rankingMetric === "faction_xp_per_hour" && !faction) { result.innerHTML = errorMarkup("Choose the faction you are grinding before ranking by faction XP.", "Faction required"); return; }
      const problem = buildCombatProblem();
      if (problem) { result.innerHTML = errorMarkup(problem, "Build not ready"); return; }
      state.grindLeaderboardRequest = {
        build: buildFromGuided(),
        assumptions: leaderboardAssumptions(),
        ranking_metric: rankingMetric,
        faction: faction || null,
        include_seasonal_mobs: true,
        limit: GRIND_PAGE_SIZE,
        maximum_loot_clicks_per_hour: $("#grind-leaderboard-max-clicks").value.trim() === ""
          ? null
          : Math.max(0, Number($("#grind-leaderboard-max-clicks").value))
      };
      runGrindingLeaderboard(0);
      return;
    }
    if (state.grindMode === "compare") {
      let comparison; try { comparison = parseJson(fields.compare[0], "Comparison"); } catch (error) { result.innerHTML = errorMarkup(error, "Check the comparison JSON"); return; }
      const problem = buildCombatProblem();
      if (problem) { result.innerHTML = errorMarkup(problem, "Build not ready"); return; }
      comparison = { ...comparison, targets: (comparison.targets || []).map(target => ({ ...target, assumptions: { ...target.assumptions, recovery_seconds_per_kill: 0, respawn_wait_seconds_per_kill: 0, apply_inferred_spawn_cap: true, derive_recovery_from_regen: false, encounter: buildEncounter(target.assumptions?.encounter) } })) };
      runPost({ button, result, path: "/api/grind/compare", body: () => ({ build: buildFromGuided(), comparison }), loading: "Ranking farming routes…", title: "Route comparison" }); return;
    }
    const mob = $("#grind-mob").value.trim(); if (!mob) { result.innerHTML = errorMarkup("Enter a mob slug before calculating the route.", "Mob required"); return; }
    const problem = buildCombatProblem();
    if (problem) { result.innerHTML = errorMarkup(problem, "Build not ready"); return; }
    syncGrindFromGuided();
    runPost({ button, result, path: `/api/grind/${encodeURIComponent(mob)}`, body: () => ({ build: buildFromGuided(), assumptions: grindFromGuided() }), loading: "Calculating hourly yield…", title: "Grinding estimate", renderer: renderGrindingEstimate });
  });
}

const GRIND_PAGE_SIZE = 50;

/** Runs (or pages) the leaderboard with the settings captured when Rank was pressed. */
function runGrindingLeaderboard(offset) {
  const request = state.grindLeaderboardRequest;
  if (!request) return;
  const faction = request.faction;
  runPost({
    button: $('#grind-form button[type="submit"]'),
    result: $("#grind-result"),
    path: "/api/grind/leaderboard",
    body: () => ({ ...request, offset }),
    loading: faction ? `Evaluating ${faction} mobs and drop profiles…` : "Evaluating every mob and drop profile…",
    title: "Grinding targets",
    renderer: renderGrindingLeaderboard
  });
}

function setGrindingMode(mode) {
  state.grindMode = mode;
  saveGrindingPreferences();
  $$('[data-grind-mode]').forEach(item => item.setAttribute("aria-selected", item.dataset.grindMode === mode));
  $("#grind-leaderboard-fields").hidden = mode !== "leaderboard";
  $("#grind-single-fields").hidden = mode !== "single";
  $("#grind-compare-fields").hidden = mode !== "compare";
  $("#grind-layout").classList.toggle("leaderboard-layout", mode === "leaderboard");
  $("#grind-submit-label").textContent = mode === "leaderboard" ? "Rank mobs" : mode === "single" ? "Calculate yield" : "Compare routes";
  if (mode === "leaderboard") {
    $("#grind-validity").textContent = "Uses current Build Lab";
    $("#grind-validity").className = "json-validity valid";
  } else {
    const activeTextarea = mode === "single" ? $("#grind-json") : $("#compare-json");
    validateTextarea(activeTextarea, $("#grind-validity"));
  }
}

function initGrindingMode() {
  $$('[data-grind-mode]').forEach(button => button.addEventListener("click", () => setGrindingMode(button.dataset.grindMode)));
  setGrindingMode(state.grindMode);
}

function toast(message) {
  const item = document.createElement("div");
  item.className = "toast";
  item.textContent = message;
  $("#toast-region").append(item);
  setTimeout(() => item.remove(), 2600);
}

function initDialog() {
  const dialog = $("#detail-dialog");
  $('[data-close-dialog]').addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  const picker = $("#item-picker");
  $('[data-close-picker]').addEventListener("click", () => { state.pickerController?.abort(); picker.close(); });
  picker.addEventListener("click", event => { if (event.target === picker) { state.pickerController?.abort(); picker.close(); } });
  $("#picker-search").addEventListener("input", debounce(loadPickerItems, 250));
  const skillPicker = $("#skill-picker");
  $('[data-close-skill-picker]').addEventListener("click", () => { state.skillPickerController?.abort(); skillPicker.close(); });
  skillPicker.addEventListener("click", event => { if (event.target === skillPicker) { state.skillPickerController?.abort(); skillPicker.close(); } });
  $("#skill-picker-search").addEventListener("input", debounce(loadPickerSkills, 250));
}

// ---------------------------------------------------------------------------
// Shared builds (Cloudflare Worker in worker/, configured by <meta> tags in index.html)
// ---------------------------------------------------------------------------

const SHARED_BUILDS_API = (document.querySelector('meta[name="shared-builds-api"]')?.content || "").trim().replace(/\/+$/, "");
const TURNSTILE_SITE_KEY = (document.querySelector('meta[name="turnstile-site-key"]')?.content || "").trim();
const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const SHARED_BUILD_AUTHOR_KEY = "shared-build-author";
// The server allows one like per IP per build; this remembers which hearts to fill on this device.
const SHARED_BUILD_LIKES_KEY = "shared-build-likes";
let turnstilePromise = null;

function sharedBuildsEnabled() {
  // HTTPS only, except a Worker running locally under `wrangler dev`.
  return /^(https:\/\/[^/]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$)/.test(SHARED_BUILDS_API) && Boolean(TURNSTILE_SITE_KEY);
}

async function sharedBuildsRequest(path, options = {}) {
  const response = await fetch(`${SHARED_BUILDS_API}${path}`, {
    ...options,
    credentials: "omit",
    headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `Request failed (${response.status})`);
  return body;
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstilePromise) {
    turnstilePromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("The verification check did not start"));
      script.onerror = () => { turnstilePromise = null; script.remove(); reject(new Error("Could not load the verification check")); };
      document.head.append(script);
    });
  }
  return turnstilePromise;
}

function compactOutfit(outfit) {
  return Object.entries(outfit || {}).flatMap(([key, entry]) => {
    const code = DATABASE_OUTFIT_SLOTS.findIndex(([, slot, index]) => slotKey(slot, index) === key);
    const slug = entry?.slug || entry?.item_slug;
    return code >= 0 && slug ? [[code, buildEntityId(slug, `Outfit ${slug}`)]] : [];
  }).sort((left, right) => left[0] - right[0]);
}

async function expandOutfit(pairs) {
  if (!Array.isArray(pairs) || !pairs.length) return {};
  const resolved = await api("/api/build/resolve-ids", { method: "POST", body: JSON.stringify({ item_ids: pairs.map(([, itemId]) => itemId), skill_ids: [] }) });
  return Object.fromEntries(pairs.flatMap(([code, itemId]) => {
    const definition = DATABASE_OUTFIT_SLOTS[code];
    const slug = resolved.items?.[String(itemId)];
    return definition && slug ? [[slotKey(definition[1], definition[2]), { slug }]] : [];
  }));
}

function describeLoadout(build) {
  const items = Array.isArray(build.equipment) ? build.equipment.filter(Boolean).length : 0;
  return `Level ${build.level ?? "?"} ${humanize(build.progression || "spawn")} · ${items} ${items === 1 ? "item" : "items"}`;
}

// The loadout being edited lives in the form; the others are stored in state.buildSlots.
function loadoutForSharing(slot) {
  if (slot === state.buildSlots.active) return { build: buildFromGuided(), outfit: structuredClone(state.outfit) };
  const saved = state.buildSlots.slots[slot];
  return saved?.build ? { build: migrateBuild(structuredClone(saved.build)), outfit: structuredClone(saved.outfit || {}) } : null;
}

function selectedShareSlot() {
  return Number($("#share-build-slots input:checked")?.value) || 0;
}

function updateShareBuildButton() {
  const share = state.sharedBuilds.share;
  $("#share-build-confirm").disabled = !selectedShareSlot() || !share.token || share.submitting;
}

function setShareStatus(message) {
  $("#share-build-status").textContent = message;
}

function resetShareTurnstile() {
  const share = state.sharedBuilds.share;
  share.token = null;
  if (share.widgetId != null) window.turnstile?.reset(share.widgetId);
  updateShareBuildButton();
}

async function openShareBuildDialog() {
  if (!sharedBuildsEnabled()) return;
  const share = state.sharedBuilds.share;
  const defaultSlot = state.buildSlots.active <= BUILD_SLOT_COUNT ? state.buildSlots.active : state.buildSlots.previous || 1;
  $("#share-build-slots").innerHTML = `<legend class="sr-only">Loadout to share</legend>` + Array.from({ length: BUILD_SLOT_COUNT }, (_, index) => {
    const slot = index + 1;
    const loadout = loadoutForSharing(slot);
    return `<label${loadout ? "" : ' class="disabled"'}><input type="radio" name="share-build-slot" value="${slot}"${loadout ? "" : " disabled"}${loadout && slot === defaultSlot ? " checked" : ""}><strong>Build ${slot}${slot === state.buildSlots.active ? " (editing)" : ""}</strong><small>${escapeHtml(loadout ? describeLoadout(loadout.build) : "Empty")}</small></label>`;
  }).join("");
  if (!selectedShareSlot()) $("#share-build-slots input:not(:disabled)")?.click();
  $("#share-build-name").value = "";
  try { $("#share-build-author").value = localStorage.getItem(storageKey(SHARED_BUILD_AUTHOR_KEY)) || ""; } catch { /* Storage can be disabled. */ }
  share.token = null;
  share.submitting = false;
  setShareStatus("");
  updateShareBuildButton();
  $("#share-build-dialog").showModal();
  $("#share-build-name").focus();
  try {
    const turnstile = await loadTurnstile();
    if (!$("#share-build-dialog").open || share.widgetId != null) return;
    share.widgetId = turnstile.render("#share-turnstile", {
      sitekey: TURNSTILE_SITE_KEY,
      action: "share-build",
      theme: document.documentElement.dataset.theme === "latte" ? "light" : "dark",
      size: "flexible",
      callback: token => { share.token = token; updateShareBuildButton(); },
      "expired-callback": () => { share.token = null; updateShareBuildButton(); },
      "error-callback": () => { share.token = null; updateShareBuildButton(); setShareStatus("The verification check failed. Close this window and try again."); }
    });
  } catch (error) {
    setShareStatus(error.message);
  }
}

function closeShareBuildDialog() {
  const share = state.sharedBuilds.share;
  if (share.widgetId != null) { window.turnstile?.remove(share.widgetId); share.widgetId = null; }
  share.token = null;
}

async function submitShareBuild(event) {
  event.preventDefault();
  const share = state.sharedBuilds.share;
  const slot = selectedShareSlot();
  const loadout = slot ? loadoutForSharing(slot) : null;
  if (!loadout || !share.token || share.submitting) return;
  let code, outfit;
  try {
    code = encodeBuildCode(loadout.build);
    outfit = compactOutfit(loadout.outfit);
  } catch (error) {
    setShareStatus(`This build can't be shared: ${error.message}`);
    return;
  }
  const name = $("#share-build-name").value.trim();
  const author = $("#share-build-author").value.trim();
  share.submitting = true;
  updateShareBuildButton();
  setShareStatus("Sharing…");
  try {
    const result = await sharedBuildsRequest("/builds", { method: "POST", body: JSON.stringify({ code, outfit, name, author, turnstileToken: share.token }) });
    store(SHARED_BUILD_AUTHOR_KEY, author);
    $("#share-build-dialog").close("shared");
    state.sharedBuilds.builds = [result.build, ...state.sharedBuilds.builds.filter(build => build.id !== result.build.id)];
    if (sharedBuildFiltersActive()) { clearSharedBuildFilters(); state.sharedBuilds.loaded = false; }
    setTab("community");
    if (state.sharedBuilds.loaded) renderSharedBuilds();
    toast(`Shared ${result.build.name ? `“${result.build.name}”` : `build ${slot}`}`);
  } catch (error) {
    setShareStatus(error.message);
    resetShareTurnstile();
  } finally {
    share.submitting = false;
    updateShareBuildButton();
  }
}

const SHARED_BUILD_MAX_LEVEL = 120;

// Paints the slider's filled stretch and readout. Thumbs at the ends of the track mean "no limit".
function renderSharedBuildLevelRange() {
  const minInput = $("#shared-builds-min-level");
  const maxInput = $("#shared-builds-max-level");
  const min = Number(minInput.value);
  const max = Number(maxInput.value);
  const percent = level => (level - 1) / (SHARED_BUILD_MAX_LEVEL - 1) * 100;
  const range = $("#shared-builds-level-range");
  range.style.setProperty("--range-start", `${percent(min)}%`);
  range.style.setProperty("--range-end", `${percent(max)}%`);
  // When the thumbs meet, keep the one that can still move on top: near the top end only the minimum can go down.
  minInput.classList.toggle("on-top", min === max && min > SHARED_BUILD_MAX_LEVEL / 2);
  const upper = max === SHARED_BUILD_MAX_LEVEL ? `${SHARED_BUILD_MAX_LEVEL}+` : String(max);
  $("#shared-builds-level-value").textContent = min === max ? `Level ${min} only` : `${min} – ${upper}`;
  minInput.setAttribute("aria-valuetext", `Level ${min}`);
  maxInput.setAttribute("aria-valuetext", max === SHARED_BUILD_MAX_LEVEL ? "No maximum" : `Level ${max}`);
}

// Stops the thumbs crossing, then returns the filter: null at either end of the track.
// When both thumbs sit on one level only the top one can be grabbed, so pushing it the "wrong" way
// moves the other thumb instead, and the range can still open in either direction.
function readSharedBuildLevelRange(moved) {
  const minInput = $("#shared-builds-min-level");
  const maxInput = $("#shared-builds-max-level");
  const { minLevel: previousMin, maxLevel: previousMax } = state.sharedBuilds;
  const wereTogether = (previousMin ?? 1) === (previousMax ?? SHARED_BUILD_MAX_LEVEL);
  if (Number(minInput.value) > Number(maxInput.value)) {
    if (wereTogether) {
      const together = moved === minInput ? maxInput.value : minInput.value;
      const other = moved === minInput ? maxInput : minInput;
      other.value = moved.value;
      moved.value = together;
      other.focus();
    } else if (moved === minInput) minInput.value = maxInput.value;
    else maxInput.value = minInput.value;
  }
  const min = Number(minInput.value);
  const max = Number(maxInput.value);
  return { minLevel: min > 1 ? min : null, maxLevel: max < SHARED_BUILD_MAX_LEVEL ? max : null };
}

function sharedBuildFiltersActive() {
  const { query, minLevel, maxLevel } = state.sharedBuilds;
  return Boolean(query) || minLevel != null || maxLevel != null;
}

function clearSharedBuildFilters() {
  Object.assign(state.sharedBuilds, { query: "", minLevel: null, maxLevel: null });
  $("#shared-builds-search").value = "";
  $("#shared-builds-min-level").value = 1;
  $("#shared-builds-max-level").value = SHARED_BUILD_MAX_LEVEL;
  renderSharedBuildLevelRange();
}

function sharedBuildTitle(build) {
  return build.name || "Untitled build";
}

function sharedBuildCardMarkup(build) {
  const date = new Date(build.createdAt * 1000).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const items = Number(build.itemCount) || 0;
  return `<article class="shared-build-card" data-shared-build="${escapeHtml(build.id)}">
    <div class="shared-build-figure empty" data-shared-figure="${escapeHtml(build.id)}" role="img" aria-label="Character preview"></div>
    <div class="shared-build-body">
      <h3>${escapeHtml(sharedBuildTitle(build))}</h3>
      <p class="shared-build-author">by ${build.author ? `<strong>${escapeHtml(build.author)}</strong>` : "Anonymous"}</p>
      <p class="shared-build-meta">Level ${escapeHtml(build.level)} ${escapeHtml(humanize(build.progression))} · ${items} ${items === 1 ? "item" : "items"} · ${escapeHtml(date)}</p>
      <div class="shared-build-actions">
        <button class="button mini primary" type="button" data-open-shared="${escapeHtml(build.id)}">Open in Build Lab</button>
        <button class="button mini secondary" type="button" data-copy-shared="${escapeHtml(build.id)}">Copy link</button>
        ${sharedBuildLikeMarkup(build)}
      </div>
    </div>
  </article>`;
}

function sharedBuildLikeMarkup(build) {
  const liked = likedSharedBuilds().has(build.id);
  const likes = Number(build.likes) || 0;
  const label = `${liked ? "Unlike" : "Like"} this build (${likes} ${likes === 1 ? "like" : "likes"})`;
  return `<button class="button mini secondary shared-build-like" type="button" data-like-shared="${escapeHtml(build.id)}" aria-pressed="${liked}" aria-label="${escapeHtml(label)}" title="${liked ? "Unlike" : "Like"}"><svg class="icon" aria-hidden="true"><use href="#i-heart"/></svg> ${escapeHtml(likes)}</button>`;
}

// Read lazily: the list can render during start-up, before initSharedBuilds runs.
function likedSharedBuilds() {
  if (!state.sharedBuilds.liked) {
    try {
      const ids = JSON.parse(localStorage.getItem(storageKey(SHARED_BUILD_LIKES_KEY)) || "[]");
      state.sharedBuilds.liked = new Set(Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : []);
    } catch { state.sharedBuilds.liked = new Set(); }
  }
  return state.sharedBuilds.liked;
}

function saveLikedSharedBuilds() {
  try { localStorage.setItem(storageKey(SHARED_BUILD_LIKES_KEY), JSON.stringify([...likedSharedBuilds()].slice(-2000))); } catch { /* Private mode: likes still count, hearts just won't stay filled. */ }
}

async function toggleSharedBuildLike(id, button) {
  const build = findSharedBuild(id);
  if (!build || button.disabled) return;
  const liked = !likedSharedBuilds().has(build.id);
  button.disabled = true;
  try {
    const result = await sharedBuildsRequest(`/builds/${encodeURIComponent(build.id)}/like`, { method: "POST", body: JSON.stringify({ liked }) });
    build.likes = Number(result.likes) || 0;
    if (result.liked) likedSharedBuilds().add(build.id); else likedSharedBuilds().delete(build.id);
    saveLikedSharedBuilds();
    button.outerHTML = sharedBuildLikeMarkup(build);
  } catch (error) {
    toast(`Could not ${liked ? "like" : "unlike"} this build: ${error.message}`);
    button.disabled = false;
  }
}

function renderSharedBuilds() {
  const { builds, next, loading, error } = state.sharedBuilds;
  const filtered = sharedBuildFiltersActive();
  const list = $("#shared-build-list");
  if (!sharedBuildsEnabled()) {
    list.innerHTML = '<div class="empty-state"><strong>Shared builds aren’t switched on yet.</strong><br>Check back soon.</div>';
  } else if (error && !builds.length) {
    list.innerHTML = `<div class="empty-state"><strong>Could not load shared builds.</strong><br>${escapeHtml(error)}</div>`;
  } else if (!builds.length) {
    list.innerHTML = loading ? '<div class="loading-card"></div>'.repeat(3) : `<div class="empty-state"><strong>${filtered ? "No shared builds match these filters." : "No builds have been shared yet."}</strong><br>${filtered ? "Try another name or a wider level range." : "Be the first: use Share build in the Build Lab."}</div>`;
  } else {
    list.innerHTML = builds.map(sharedBuildCardMarkup).join("");
    builds.forEach(paintSharedBuildFigure);
  }
  const more = $("#more-shared-builds");
  more.hidden = !next;
  more.disabled = loading;
  more.textContent = loading && builds.length ? "Loading…" : "Load more";
}

async function loadSharedBuilds({ reset = false } = {}) {
  const shared = state.sharedBuilds;
  if (!sharedBuildsEnabled()) { renderSharedBuilds(); return; }
  if (shared.loading && !reset) return;
  shared.controller?.abort();
  const controller = new AbortController();
  shared.controller = controller;
  if (reset) { shared.builds = []; shared.next = null; }
  shared.loading = true;
  shared.error = null;
  renderSharedBuilds();
  const params = new URLSearchParams();
  if (shared.sort === "likes") params.set("sort", "likes");
  if (shared.query) params.set("q", shared.query);
  if (shared.minLevel != null) params.set("minLevel", shared.minLevel);
  if (shared.maxLevel != null) params.set("maxLevel", shared.maxLevel);
  if (!reset && shared.next) params.set("before", shared.next);
  try {
    const page = await sharedBuildsRequest(`/builds${params.size ? `?${params}` : ""}`, { signal: controller.signal });
    if (!Array.isArray(page.builds)) throw new Error("Unexpected response");
    shared.builds = [...shared.builds, ...page.builds.filter(build => !shared.builds.some(existing => existing.id === build.id))];
    shared.next = page.next ?? null;
    shared.loaded = true;
  } catch (error) {
    if (error.name === "AbortError") return;
    shared.error = error.message;
  } finally {
    if (shared.controller === controller) { shared.loading = false; renderSharedBuilds(); }
  }
}

function decodeSharedBuild(build) {
  const cache = state.sharedBuilds.decoded;
  if (!cache.has(build.id)) {
    const decoded = Promise.all([decodeBuildCode(build.code), expandOutfit(build.outfit)])
      .then(([result, outfit]) => ({ build: result.build, outfit }));
    decoded.catch(() => cache.delete(build.id));
    cache.set(build.id, decoded);
  }
  return cache.get(build.id);
}

async function paintSharedBuildFigure(build) {
  try {
    const decoded = await decodeSharedBuild(build);
    const slugs = [...decoded.build.equipment.map(entry => entry.item_slug), ...Object.values(decoded.outfit).map(entry => entry.slug)];
    await Promise.all([...new Set(slugs)].filter(slug => !state.itemImages.has(slug)).map(async slug => {
      const detail = await itemDetailForCompare(slug);
      if (detail.item_type) state.itemTypes.set(slug, detail.item_type);
    }));
    const url = characterRenderUrl(decoded.build.equipment, decoded.outfit);
    const figure = $(`[data-shared-figure="${CSS.escape(String(build.id))}"]`);
    if (!url || !figure) return;
    const image = new Image();
    image.onload = () => { figure.style.backgroundImage = `url("${url}")`; figure.classList.remove("empty"); };
    image.src = url;
  } catch { /* The card still works without a preview. */ }
}

function findSharedBuild(id) {
  return state.sharedBuilds.builds.find(build => String(build.id) === String(id));
}

async function openSharedBuild(id, button) {
  const build = findSharedBuild(id);
  if (!build) return;
  button.disabled = true;
  try {
    const decoded = await decodeSharedBuild(build);
    openInSharedSlot({ build: structuredClone(decoded.build), outfit: structuredClone(decoded.outfit) });
    setTab("build");
    toast(`Opened “${sharedBuildTitle(build)}” in the shared slot`);
  } catch (error) {
    toast(`Could not open this build: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function copySharedBuildLink(id) {
  const build = findSharedBuild(id);
  if (!build) return;
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("build", build.code);
  url.hash = "build";
  try {
    await copyText(url.toString(), $("#build-code"));
    toast("Build link copied (gear, skills, and stats; outfits are only kept on this tab)");
  } catch (error) {
    toast(error.message);
  }
}

function initSharedBuilds() {
  const enabled = sharedBuildsEnabled();
  $("#open-share-build").hidden = !enabled;
  $$("[data-share-from-community]").forEach(button => {
    button.hidden = !enabled;
    button.addEventListener("click", () => { setTab("build"); openShareBuildDialog(); });
  });
  $("#open-share-build").addEventListener("click", openShareBuildDialog);
  const dialog = $("#share-build-dialog");
  $$("[data-close-share-build]").forEach(button => button.addEventListener("click", () => dialog.close("cancel")));
  dialog.addEventListener("close", closeShareBuildDialog);
  $("#share-build-slots").addEventListener("change", updateShareBuildButton);
  $("#share-build-form").addEventListener("submit", submitShareBuild);

  $("#shared-build-list").addEventListener("click", event => {
    const open = event.target.closest("[data-open-shared]");
    if (open) return openSharedBuild(open.dataset.openShared, open);
    const copy = event.target.closest("[data-copy-shared]");
    if (copy) return copySharedBuildLink(copy.dataset.copyShared);
    const like = event.target.closest("[data-like-shared]");
    if (like) toggleSharedBuildLike(like.dataset.likeShared, like);
  });
  $("#shared-builds-sort").addEventListener("change", event => {
    state.sharedBuilds.sort = event.target.value === "likes" ? "likes" : "new";
    loadSharedBuilds({ reset: true });
  });
  $("#shared-builds-search").addEventListener("input", debounce(event => {
    state.sharedBuilds.query = event.target.value.trim().slice(0, 40);
    loadSharedBuilds({ reset: true });
  }, 350));
  // The readout follows the thumb at once; the list reloads once dragging pauses.
  const reloadForLevels = debounce(() => loadSharedBuilds({ reset: true }), 300);
  const onLevelInput = event => {
    const { minLevel, maxLevel } = readSharedBuildLevelRange(event.target);
    renderSharedBuildLevelRange();
    if (minLevel === state.sharedBuilds.minLevel && maxLevel === state.sharedBuilds.maxLevel) return;
    Object.assign(state.sharedBuilds, { minLevel, maxLevel });
    reloadForLevels();
  };
  $("#shared-builds-min-level").addEventListener("input", onLevelInput);
  $("#shared-builds-max-level").addEventListener("input", onLevelInput);
  renderSharedBuildLevelRange();
  $("#refresh-shared-builds").addEventListener("click", () => loadSharedBuilds({ reset: true }));
  $("#more-shared-builds").addEventListener("click", () => loadSharedBuilds());
  if (state.activeTab === "community" && !state.sharedBuilds.loaded && !state.sharedBuilds.loading) loadSharedBuilds({ reset: true });
}

// ---------------------------------------------------------------------------
// Fishing
// ---------------------------------------------------------------------------

const FISHING_SLOTS = [
  ["rod", "Rod"],
  ["line", "Line"],
  ["hook", "Hook"],
  ["tackle", "Tackle"],
  ["bait", "Bait"]
];
const FISH_STATUS = {
  catchable: { label: "Catchable", short: "✓" },
  needs_power: { label: "Needs more Fishing Power", short: "power" },
  bait_not_taken: { label: "Does not take this bait", short: "bait" },
  bait_region: { label: "Bait is for other water", short: "water" },
  rod_region: { label: "Rod cannot fish this water", short: "rod" }
};

function readFishingPreferences() {
  let stored = {};
  try { stored = JSON.parse(readStored("fishing", {})) || {}; } catch { stored = {}; }
  return {
    loadout: stored && typeof stored.loadout === "object" && stored.loadout ? stored.loadout : {},
    area: typeof stored?.area === "string" ? stored.area : ""
  };
}

function saveFishingPreferences() {
  store("fishing", JSON.stringify({ loadout: state.fishing.loadout, area: state.fishing.area }));
}

function fishingGearLabel(item) {
  const f = item.fishing || {};
  const parts = [];
  if (f.power != null) parts.push(`${signedValue(f.power)} FP`);
  if (f.line_strength != null) parts.push(`${signedValue(f.line_strength)} LS`);
  parts.push(f.level != null ? `Lv ${f.level}` : "Lv —");
  return `${item.name} · ${parts.join(" · ")}`;
}

function fishingGearOptions(slot, items) {
  const option = item => `<option value="${escapeHtml(item.slug)}">${escapeHtml(fishingGearLabel(item))}</option>`;
  const groupKey = slot === "rod" ? item => (item.fishing?.regions || []).join(" + ")
    : slot === "bait" ? item => item.fishing?.bait_region || "Other"
    : null;
  if (!groupKey) return items.map(option).join("");
  const groups = new Map();
  for (const item of items) {
    const key = groupKey(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  const order = state.fishing.data.regions;
  const rank = key => { const index = order.indexOf(key.split(" + ")[0]); return index < 0 ? order.length : index; };
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]))
    .map(([key, list]) => `<optgroup label="${escapeHtml(key)}">${list.map(option).join("")}</optgroup>`).join("");
}

function renderFishingForm() {
  const { data, loadout } = state.fishing;
  $("#fishing-gear-fields").innerHTML = FISHING_SLOTS.map(([slot, label]) => `
    <div class="field"><label for="fishing-${slot}">${label}</label>
      <select id="fishing-${slot}" data-fishing-slot="${slot}"><option value="">No ${label.toLowerCase()}</option>${fishingGearOptions(slot, data.gear[slot] || [])}</select></div>`).join("");
  for (const [slot] of FISHING_SLOTS) {
    const select = $(`#fishing-${slot}`);
    select.value = loadout[slot] || "";
    if (select.value !== (loadout[slot] || "")) delete loadout[slot];
  }
  $("#fishing-level").value = loadout.fishing_level ?? "";
  $("#fishing-region").innerHTML = `<option value="">All waters</option>${data.regions.map(region => `<option>${escapeHtml(region)}</option>`).join("")}`;
  const source = data.source;
  const sourceName = source.url ? `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title)}</a>` : escapeHtml(source.title);
  $("#fishing-source").innerHTML = `Spots, spot positions, catch tables, minimum Fishing Power, bait preferences, donation values, and fishing XP come from the ${sourceName}, captured from the game server (imported ${escapeHtml(source.retrieved)}). Gear stats and shop prices come from the public database.`;
  $("#fishing-assumptions").innerHTML = data.assumptions.map(text => `<li>${escapeHtml(text)}</li>`).join("");
}

async function loadFishing() {
  if (state.fishing.data || state.fishing.loading) return;
  state.fishing.loading = true;
  const error = $("#fishing-error");
  try {
    const data = await api("/api/fishing");
    state.fishing.data = data;
    state.fishing.fish = new Map(data.fish.map(fish => [fish.item_slug, fish]));
    state.fishing.gear = new Map(Object.values(data.gear).flat().map(item => [item.slug, item]));
    state.fishing.where = new Map();
    for (const area of data.areas) {
      for (const spot of area.spots) {
        for (const slug of spot.fish_slugs) {
          if (!state.fishing.where.has(slug)) state.fishing.where.set(slug, []);
          state.fishing.where.get(slug).push({ area, spot: spot.number });
        }
      }
    }
    if (!data.areas.some(area => area.id === state.fishing.area)) state.fishing.area = data.areas[0]?.id || "";
    renderFishingForm();
    error.hidden = true;
    await evaluateFishing();
  } catch (failure) {
    error.textContent = `Could not load fishing data: ${failure.message || failure}`;
    error.hidden = false;
    $("#fishing-area-detail").innerHTML = "";
  } finally {
    state.fishing.loading = false;
  }
}

async function evaluateFishing() {
  const requestId = ++state.fishing.requestId;
  const body = {};
  for (const [slot] of FISHING_SLOTS) if (state.fishing.loadout[slot]) body[slot] = state.fishing.loadout[slot];
  if (state.fishing.loadout.fishing_level) body.fishing_level = state.fishing.loadout.fishing_level;
  try {
    const result = await api("/api/fishing/evaluate", { method: "POST", body: JSON.stringify(body) });
    if (requestId !== state.fishing.requestId) return;
    state.fishing.evaluation = result;
    state.fishing.status = new Map(result.fish.map(fish => [fish.slug, fish]));
    $("#fishing-error").hidden = true;
    renderFishingResults();
  } catch (failure) {
    if (requestId !== state.fishing.requestId) return;
    $("#fishing-error").textContent = failure.message || String(failure);
    $("#fishing-error").hidden = false;
  }
}

function renderFishingResults() {
  const { evaluation } = state.fishing;
  const level = evaluation.required_level;
  $("#fishing-totals").innerHTML = `
    <div class="derived-stat"><span>Fishing Power</span><strong>${formatValue(evaluation.total_power)}</strong></div>
    <div class="derived-stat"><span>Line Strength</span><strong>${formatValue(evaluation.total_line_strength)}</strong></div>
    <div class="derived-stat"><span>Gear needs level</span><strong>${level == null ? "—" : formatValue(level)}</strong></div>`;
  $("#fishing-warnings").innerHTML = evaluation.warnings.length
    ? `<div class="notice warning" role="status"><ul class="note-list">${evaluation.warnings.map(text => `<li>${escapeHtml(text)}</li>`).join("")}</ul></div>`
    : "";
  renderFishingAreas();
  renderFishingArea();
  renderFishTable();
}

function areaLabel(area) {
  return `${area.zone_name} · ${area.region}`;
}

function renderFishingAreas() {
  const { data, evaluation, area: selected } = state.fishing;
  const results = new Map(evaluation.areas.map(area => [area.id, area]));
  $("#fishing-areas").innerHTML = data.areas.map(area => {
    const result = results.get(area.id);
    const unusable = result?.rod_fits === false;
    const unrecorded = area.spots.every(spot => !spot.recorded);
    const count = unrecorded ? "not recorded" : unusable ? "rod can’t fish" : `${result?.catchable ?? 0} catchable`;
    return `<button type="button" role="tab" class="fishing-area${unusable || unrecorded ? " muted" : ""}" aria-selected="${area.id === selected}" data-fishing-area="${escapeHtml(area.id)}"><strong>${escapeHtml(area.zone_name)}</strong><span>${escapeHtml(area.region)}${area.season ? ` (${escapeHtml(area.season)} event)` : ""} · ${escapeHtml(count)}</span></button>`;
  }).join("");
}

function fishChip(slug) {
  const fish = state.fishing.fish.get(slug);
  const status = state.fishing.status?.get(slug);
  const kind = status?.status || "catchable";
  const reason = kind === "needs_power" ? `+${formatValue(status.power_shortfall)} FP` : kind === "catchable" ? "" : FISH_STATUS[kind].short;
  const image = fish.image_url ? `<img src="${escapeHtml(fish.image_url)}" alt="" loading="lazy" width="22" height="22">` : "";
  const title = `${fish.name}: ${FISH_STATUS[kind].label}${kind === "needs_power" ? ` (${fish.min_power} needed)` : ""}`;
  return `<span class="fish-chip status-${kind}" tabindex="0" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(slug)}" aria-label="${escapeHtml(title)}">${image}<span>${escapeHtml(fish.name)}</span>${reason ? `<small>${escapeHtml(reason)}</small>` : ""}</span>`;
}

function bestBaitsForArea(area) {
  const { evaluation, data, loadout } = state.fishing;
  const result = evaluation.areas.find(entry => entry.id === area.id);
  if (result?.rod_fits === false) return [];
  const currentBait = loadout.bait ? state.fishing.gear.get(loadout.bait) : null;
  const powerWithoutBait = evaluation.total_power - (currentBait?.fishing?.power || 0);
  const areaFish = [...new Set(area.spots.flatMap(spot => spot.fish_slugs))].map(slug => state.fishing.fish.get(slug));
  return (data.gear.bait || [])
    .filter(bait => bait.fishing?.bait_region === area.region)
    .map(bait => {
      const power = powerWithoutBait + (bait.fishing?.power || 0);
      const catches = areaFish.filter(fish => fish.bait_slugs.includes(bait.slug) && fish.min_power <= power);
      return { bait, power, catches };
    })
    .filter(entry => entry.catches.length)
    .sort((a, b) => b.catches.length - a.catches.length || Math.max(...b.catches.map(f => f.donation_value)) - Math.max(...a.catches.map(f => f.donation_value)));
}

// Crop the database zone map to the area's spots unless the whole zone is requested.
function fishingMapViewBox(area) {
  const { width, height } = area.map;
  const points = area.spots.map(spot => spot.position).filter(Boolean);
  if (state.fishing.wholeMap || !points.length) return [0, 0, width, height];
  const pad = Math.max(260, width * 0.06);
  let x0 = Math.min(...points.map(p => p.x)) - pad;
  let x1 = Math.max(...points.map(p => p.x)) + pad;
  let y0 = Math.min(...points.map(p => p.y)) - pad;
  let y1 = Math.max(...points.map(p => p.y)) + pad;
  const aspect = width / height;
  let w = Math.max(x1 - x0, 1200, (y1 - y0) * aspect);
  let h = w / aspect;
  if (w > width) { w = width; h = height; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  x0 = Math.min(Math.max(cx - w / 2, 0), width - w);
  y0 = Math.min(Math.max(cy - h / 2, 0), height - h);
  return [Math.round(x0), Math.round(y0), Math.round(w), Math.round(h)];
}

function fishingMapMarkup(area, spotResults) {
  const [x, y, w, h] = fishingMapViewBox(area);
  const r = Math.round(w / 48);
  const located = area.spots.filter(spot => spot.position);
  const markers = located.map(spot => {
    const counts = spotResults.get(spot.number);
    const kind = !spot.recorded ? "unrecorded" : counts?.catchable ? "catchable" : "none";
    const label = `Spot ${spot.number}: ${spot.recorded ? `${counts?.catchable ?? 0} of ${spot.fish_slugs.length} fish catchable` : "not recorded"}`;
    const { x: px, y: py } = spot.position;
    return `<g class="spot-marker ${kind}" role="button" tabindex="0" data-fishing-spot="${spot.number}" aria-label="${escapeHtml(label)}"><title>${escapeHtml(label)}</title><circle cx="${px}" cy="${py}" r="${r}"/><text x="${px}" y="${py}" font-size="${Math.round(r * 1.15)}">${spot.number}</text></g>`;
  }).join("");
  const missing = area.spots.length - located.length;
  return `<figure class="fishing-map">
    <div class="fishing-map-frame"><svg viewBox="${x} ${y} ${w} ${h}" role="img" aria-label="${escapeHtml(areaLabel(area))} map with ${located.length} numbered fishing spots" preserveAspectRatio="xMidYMid meet">
      <image href="${escapeHtml(area.map.image_url)}" x="0" y="0" width="${area.map.width}" height="${area.map.height}" preserveAspectRatio="none"/>${markers}</svg>
      <button type="button" class="fishing-map-toggle" data-fishing-map-toggle aria-pressed="${state.fishing.wholeMap}">${state.fishing.wholeMap ? "Zoom to spots" : "Whole zone"}</button></div>
    <figcaption><span class="legend-dot catchable"></span>catchable here <span class="legend-dot none"></span>nothing catchable yet <span class="legend-dot unrecorded"></span>not recorded · Map: <a href="https://db.fantasyonline2.com/zones/${escapeHtml(area.zone_slug)}" target="_blank" rel="noopener noreferrer">Fantasy Online 2 Database</a>, spot positions from the ${escapeHtml(state.fishing.data.source.title)}${missing ? ` · ${missing} spot${missing === 1 ? "" : "s"} not placed on the map yet` : ""}</figcaption>
  </figure>`;
}

function focusFishingSpot(number) {
  const card = document.getElementById(`fishing-spot-${number}`);
  if (!card) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  card.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
  card.classList.remove("flash");
  void card.offsetWidth;
  card.classList.add("flash");
}

function renderFishingArea() {
  const { data, evaluation } = state.fishing;
  const area = data.areas.find(entry => entry.id === state.fishing.area);
  const container = $("#fishing-area-detail");
  if (!area) { container.innerHTML = ""; return; }
  const result = evaluation.areas.find(entry => entry.id === area.id);
  const notices = [];
  if (area.season) notices.push(`${area.region} water is only fishable during the ${area.season} event.`);
  if (result?.rod_fits === false) notices.push(`Your rod cannot fish ${area.region} water. Pick a rod with the ${area.region} region.`);
  if (result?.bait_fits === false) notices.push(`Your bait is for ${evaluation.bait_region} water, not ${area.region}.`);
  if (!state.fishing.loadout.rod) notices.push("No rod selected: region and bait checks are skipped, and Fishing Power only counts the gear you picked.");
  const unrecorded = area.spots.filter(spot => !spot.recorded).map(spot => spot.number);
  const baits = bestBaitsForArea(area);
  const spotResults = new Map((result?.spots || []).map(spot => [spot.number, spot]));
  container.innerHTML = `
    ${fishingMapMarkup(area, spotResults)}
    ${notices.map(text => `<div class="notice warning" role="status">${escapeHtml(text)}</div>`).join("")}
    ${unrecorded.length === area.spots.length ? `<div class="notice" role="status">The source sheet has not recorded which fish bite at these spots yet.</div>` : unrecorded.length ? `<div class="notice" role="status">Spots ${unrecorded.join(", ")} are not recorded in the source sheet yet.</div>` : ""}
    ${baits.length ? `<div class="fishing-bait-hint"><strong>Best bait here with your other gear</strong><ol>${baits.slice(0, 3).map(({ bait, power, catches }) => `<li><span class="fish-chip bait${bait.slug === state.fishing.loadout.bait ? " selected" : ""}" tabindex="0" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(bait.slug)}">${bait.image_url ? `<img src="${escapeHtml(bait.image_url)}" alt="" loading="lazy" width="22" height="22">` : ""}<span>${escapeHtml(bait.name)}</span></span> ${catches.length} fish · ${formatValue(power)} FP</li>`).join("")}</ol></div>` : ""}
    <div class="fishing-spots">${area.spots.map(spot => {
      const counts = spotResults.get(spot.number);
      return `<article class="fishing-spot${spot.recorded ? "" : " unrecorded"}" id="fishing-spot-${spot.number}"><header><span class="spot-number">${spot.number}</span><strong>Spot ${spot.number}</strong><span>${spot.recorded ? `${counts?.catchable ?? 0}/${spot.fish_slugs.length} catchable` : "Not recorded"}</span></header>
        <div class="fish-chips">${[...spot.fish_slugs].sort((a, b) => state.fishing.fish.get(a).min_power - state.fishing.fish.get(b).min_power).map(slug => fishChip(slug)).join("")}</div></article>`;
    }).join("")}</div>`;
}

function renderFishTable() {
  const { data, filter } = state.fishing;
  const search = filter.search.trim().toLowerCase();
  const rows = data.fish.filter(fish => {
    if (filter.region && fish.region !== filter.region) return false;
    if (filter.catchableOnly && state.fishing.status?.get(fish.item_slug)?.status !== "catchable") return false;
    if (!search) return true;
    if (fish.name.toLowerCase().includes(search)) return true;
    return fish.bait_slugs.some(slug => state.fishing.gear.get(slug)?.name.toLowerCase().includes(search));
  });
  $("#fishing-fish-count").textContent = `${rows.length} of ${data.fish.length} fish`;
  if (!rows.length) {
    $("#fishing-fish-table").innerHTML = '<p class="empty-state">No fish match these filters.</p>';
    return;
  }
  $("#fishing-fish-table").innerHTML = `<div class="table-wrap"><table class="stat-table fishing-table"><thead><tr><th>Fish</th><th>Water</th><th>Min FP</th><th>Bait</th><th>Donation</th><th>XP</th><th>Shop</th><th>Where</th></tr></thead><tbody>${rows.map(fish => {
    const where = state.fishing.where.get(fish.item_slug) || [];
    const byArea = new Map();
    for (const { area, spot } of where) {
      if (!byArea.has(area.id)) byArea.set(area.id, { area, spots: [] });
      byArea.get(area.id).spots.push(spot);
    }
    const whereText = fish.region === "Harvest" ? '<span class="muted-text">Harvest event</span>'
      : byArea.size ? [...byArea.values()].map(({ area, spots }) => `<button type="button" class="table-link" data-fishing-area="${escapeHtml(area.id)}">${escapeHtml(area.zone_name)} #${spots.join(", #")}</button>`).join("<br>")
      : '<span class="muted-text">Not recorded</span>';
    const baits = fish.bait_slugs.map(slug => state.fishing.gear.get(slug)?.name || slug);
    return `<tr><th>${fishChip(fish.item_slug)}</th><td>${escapeHtml(fish.region)}</td><td>${formatValue(fish.min_power)}</td><td class="wrap">${escapeHtml(baits.join(", "))}</td><td>${formatValue(fish.donation_value)}</td><td>${formatValue(fish.fishing_xp)}</td><td>${fish.shop_price == null ? "—" : formatValue(fish.shop_price)}</td><td class="wrap">${whereText}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function selectFishingArea(id, { scroll = false } = {}) {
  if (!state.fishing.data?.areas.some(area => area.id === id)) return;
  state.fishing.area = id;
  saveFishingPreferences();
  renderFishingAreas();
  renderFishingArea();
  if (scroll) $("#fishing-area-heading").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

function initFishing() {
  const preferences = readFishingPreferences();
  state.fishing = {
    data: null, loading: false, evaluation: null, status: null, requestId: 0,
    loadout: preferences.loadout, area: preferences.area, wholeMap: false,
    filter: { search: "", region: "", catchableOnly: false }
  };
  const evaluateSoon = debounce(evaluateFishing, 150);
  $("#fishing-form").addEventListener("submit", event => event.preventDefault());
  $("#fishing-form").addEventListener("change", event => {
    const slot = event.target.dataset?.fishingSlot;
    if (slot) {
      if (event.target.value) state.fishing.loadout[slot] = event.target.value;
      else delete state.fishing.loadout[slot];
    } else if (event.target.id !== "fishing-level") return;
    saveFishingPreferences();
    evaluateSoon();
  });
  $("#fishing-level").addEventListener("input", event => {
    const level = Number.parseInt(event.target.value, 10);
    if (Number.isFinite(level) && level > 0) state.fishing.loadout.fishing_level = level;
    else delete state.fishing.loadout.fishing_level;
    saveFishingPreferences();
    evaluateSoon();
  });
  $("#fishing-reset").addEventListener("click", () => {
    state.fishing.loadout = {};
    saveFishingPreferences();
    if (state.fishing.data) { renderFishingForm(); evaluateFishing(); }
  });
  $("#fishing-areas").addEventListener("click", event => {
    const button = event.target.closest("[data-fishing-area]");
    if (button) selectFishingArea(button.dataset.fishingArea);
  });
  $("#fishing-areas").addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const buttons = $$("#fishing-areas [data-fishing-area]");
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    selectFishingArea(buttons[target].dataset.fishingArea);
    $(`#fishing-areas [data-fishing-area="${CSS.escape(buttons[target].dataset.fishingArea)}"]`)?.focus();
  });
  $("#fishing-area-detail").addEventListener("click", event => {
    if (event.target.closest("[data-fishing-map-toggle]")) {
      state.fishing.wholeMap = !state.fishing.wholeMap;
      renderFishingArea();
      $("[data-fishing-map-toggle]")?.focus();
      return;
    }
    const marker = event.target.closest("[data-fishing-spot]");
    if (marker) focusFishingSpot(marker.dataset.fishingSpot);
  });
  $("#fishing-area-detail").addEventListener("keydown", event => {
    const marker = event.target.closest?.("[data-fishing-spot]");
    if (!marker || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    focusFishingSpot(marker.dataset.fishingSpot);
  });
  $("#fishing-fish-table").addEventListener("click", event => {
    const button = event.target.closest("[data-fishing-area]");
    if (button) selectFishingArea(button.dataset.fishingArea, { scroll: true });
  });
  const refilter = debounce(() => { if (state.fishing.data) renderFishTable(); }, 120);
  $("#fishing-search").addEventListener("input", event => { state.fishing.filter.search = event.target.value; refilter(); });
  $("#fishing-region").addEventListener("change", event => { state.fishing.filter.region = event.target.value; renderFishTable(); });
  $("#fishing-catchable-only").addEventListener("change", event => { state.fishing.filter.catchableOnly = event.target.checked; renderFishTable(); });
}

// ---- Zones -------------------------------------------------------------------------------------
// Zone list, map with mob spawn areas and NPC markers, and NPC shops/quests. Map coordinates are
// map-image pixels (origin top left), so the overlay SVG shares the image's viewBox.

const zonesState = { list: null, loading: false, selected: null, details: new Map(), search: "", layers: { mobs: true, npcs: true } };

function zoneLevelText(zone) {
  const min = zone.mob_level_min, max = zone.mob_level_max;
  if (min == null) return "No mobs";
  const range = min === max ? `Lv ${min}` : `Lv ${min}–${max}`;
  const typical = zone.typical_mob_level;
  return typical != null && min !== max ? `Mobs mostly ~Lv ${Math.round(typical)} (${range})` : `Mobs ${range}`;
}

async function loadZones() {
  if (zonesState.list || zonesState.loading) return;
  zonesState.loading = true;
  const error = $("#zones-error");
  try {
    const data = await api("/api/zones");
    zonesState.list = data.zones;
    let stored = {};
    try { stored = JSON.parse(readStored("zones", {})) || {}; } catch { stored = {}; }
    if (stored.layers) zonesState.layers = { ...zonesState.layers, ...stored.layers };
    const initial = data.zones.find(zone => zone.slug === stored.selected) || sortedZones(data.zones).find(zone => zone.map_url) || data.zones[0];
    renderZoneList();
    error.hidden = true;
    if (initial) await selectZone(initial.slug);
  } catch (failure) {
    error.textContent = `Could not load zones: ${failure.message || failure}`;
    error.hidden = false;
    $("#zone-detail").innerHTML = "";
  } finally {
    zonesState.loading = false;
  }
}

function sortedZones(zones) {
  // Play order comes from the server: by the zone's typical (median) mob level, so zones
  // appear roughly in the order players reach them; zones without mobs come last.
  return [...zones].sort((a, b) => (a.play_order ?? Infinity) - (b.play_order ?? Infinity) || a.id - b.id);
}

function storeZones() {
  store("zones", JSON.stringify({ selected: zonesState.selected, layers: zonesState.layers }));
}

function renderZoneList() {
  const region = $("#zone-list");
  if (!region || !zonesState.list) return;
  const term = zonesState.search.trim().toLowerCase();
  const matches = sortedZones(zonesState.list).map(zone => {
    if (!term) return { zone, hit: null };
    if (zone.name.toLowerCase().includes(term)) return { zone, hit: null };
    const mob = zone.mob_names.find(name => name.toLowerCase().includes(term));
    if (mob) return { zone, hit: `Mob: ${mob}` };
    const npc = zone.npc_names.find(name => name.toLowerCase().includes(term));
    return npc ? { zone, hit: `NPC: ${npc}` } : null;
  }).filter(Boolean);
  $("#zone-list-count").textContent = term ? `${matches.length} of ${zonesState.list.length} zones` : `${zonesState.list.length} zones, in the order you reach them`;
  region.innerHTML = matches.length ? matches.map(({ zone, hit }) => {
    const selected = zone.slug === zonesState.selected;
    const tags = [
      zone.level_requirement ? `<span class="zone-tag level">Req Lv ${zone.level_requirement}</span>` : '<span class="zone-tag">No level req</span>',
      zone.instanced ? '<span class="zone-tag instance">Instance</span>' : "",
      zone.map_url ? "" : '<span class="zone-tag muted">No map</span>'
    ].join("");
    return `<button type="button" class="zone-entry${selected ? " selected" : ""}" role="option" aria-selected="${selected}" data-zone="${escapeHtml(zone.slug)}">
      <strong>${escapeHtml(zone.name)}</strong>
      <span class="zone-entry-tags">${tags}</span>
      <small>${escapeHtml(zoneLevelText(zone))} · ${formatValue(zone.npc_count)} NPCs${zone.shop_count ? ` · ${formatValue(zone.shop_count)} shops` : ""}${zone.quest_count ? ` · ${formatValue(zone.quest_count)} quests` : ""}</small>
      ${hit ? `<em>${escapeHtml(hit)}</em>` : ""}
    </button>`;
  }).join("") : '<p class="sheet-empty">No zone, mob, or NPC matches that search.</p>';
}

async function selectZone(slug) {
  zonesState.selected = slug;
  storeZones();
  renderZoneList();
  const region = $("#zone-detail");
  let zone = zonesState.details.get(slug);
  if (!zone) {
    region.innerHTML = '<div class="result-loading"><div><div class="spinner"></div>Opening zone…</div></div>';
    try {
      zone = await api(`/api/zones/${encodeURIComponent(slug)}`);
      zonesState.details.set(slug, zone);
    } catch (failure) {
      region.innerHTML = errorMarkup(failure, "Could not open this zone");
      return;
    }
    if (zonesState.selected !== slug) return;
  }
  renderZoneDetail(zone);
}

// Map markers: the mob's or NPC's front-facing sprite at every zoom level (a coloured dot
// for the few without one). Sprites grow as the map is zoomed in, more slowly than the map
// itself. Markers that would overlap are spread out side by side around their shared centre.
const ZONE_SPRITE_WIDTH = 32;   // one frame of a 3x4 sprite sheet, in map pixels
const ZONE_SPRITE_HEIGHT = 48;
const ZONE_SPRITE_MIN_SIZE = 1;    // smallest on-screen size, as a fraction of the native 32x48
const ZONE_MAX_SCALE = 4;
const ZONE_DOT_RADIUS = 7;      // screen pixels
const ZONE_CLUSTER_COLUMNS = 6;
const ZONE_STACK_MIN = 6;       // crowds this big that would overlap collapse into one stack marker
const ZONE_STACK_SPRITES = 3;   // sprites drawn on a stack marker
const NPC_TEXTURE_URL = "https://art.fantasyonline2.com/textures/npcs/";

function zoneMapMarkers(zone) {
  const mobs = zone.mobs.flatMap(mob => (mob.areas || []).map(area => ({
    kind: "mob",
    key: mob.slug,
    role: "mob",
    x: area.x + area.width / 2,
    y: area.y + area.height / 2,
    sprite: mob.image_url || null,
    label: `${mob.name} · Lv ${mob.level ?? "?"}`
  })));
  const npcs = zone.npcs.filter(npc => npc.x != null && npc.y != null).map(npc => ({
    kind: "npc",
    key: String(npc.id),
    role: npc.shop ? "shop" : npc.quests.length ? "quest" : "npc",
    x: npc.x,
    y: npc.y,
    sprite: npc.sprite ? `${NPC_TEXTURE_URL}${encodeURIComponent(npc.sprite)}.png` : null,
    label: `${npc.name}${npc.shop ? ` · ${npc.shop.name || "Shop"}` : ""}${npc.quests.length ? ` · ${npc.quests.length} quest${npc.quests.length === 1 ? "" : "s"}` : ""}`
  }));
  return [...mobs, ...npcs];
}

/**
 * Place markers of size width x height (map units) so none overlap: markers whose boxes
 * touch are merged into a cluster laid out as a grid around the members' mean position,
 * repeating until no cluster overlaps another. Returns positions in marker order.
 */
function layoutZoneMarkers(markers, width, height) {
  let clusters = markers.map((marker, index) => ({ members: [index], cx: marker.x, cy: marker.y }));
  const box = cluster => {
    const columns = Math.min(cluster.members.length, ZONE_CLUSTER_COLUMNS);
    const rows = Math.ceil(cluster.members.length / ZONE_CLUSTER_COLUMNS);
    return { w: columns * width, h: rows * height, columns };
  };
  for (let pass = 0; pass < markers.length; pass += 1) {
    let merged = false;
    outer: for (let i = 0; i < clusters.length; i += 1) {
      const a = clusters[i], boxA = box(a);
      for (let j = i + 1; j < clusters.length; j += 1) {
        const b = clusters[j], boxB = box(b);
        if (Math.abs(a.cx - b.cx) < (boxA.w + boxB.w) / 2 && Math.abs(a.cy - b.cy) < (boxA.h + boxB.h) / 2) {
          const members = [...a.members, ...b.members];
          clusters[i] = {
            members,
            cx: members.reduce((sum, index) => sum + markers[index].x, 0) / members.length,
            cy: members.reduce((sum, index) => sum + markers[index].y, 0) / members.length
          };
          clusters.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
    if (!merged) break;
  }
  const positions = new Array(markers.length);
  for (const cluster of clusters) {
    const { columns } = box(cluster);
    const rows = Math.ceil(cluster.members.length / columns);
    // Keep left-to-right order close to where each marker really is.
    const members = [...cluster.members].sort((a, b) => markers[a].y - markers[b].y || markers[a].x - markers[b].x);
    const ordered = [];
    for (let row = 0; row < rows; row += 1) {
      ordered.push(...members.slice(row * columns, (row + 1) * columns).sort((a, b) => markers[a].x - markers[b].x));
    }
    ordered.forEach((index, slot) => {
      const row = Math.floor(slot / columns);
      const inRow = Math.min(columns, ordered.length - row * columns);
      const column = slot % columns;
      positions[index] = {
        x: cluster.cx + (column - (inRow - 1) / 2) * width,
        y: cluster.cy + (row - (rows - 1) / 2) * height
      };
    });
  }
  return positions;
}

/**
 * Group visible markers whose boxes (width x height, map units) would overlap where they
 * really are. Groups of ZONE_STACK_MIN or more become stacks; the rest stay single.
 * Returns { singles: [marker index], stacks: [{ members, x, y }] }.
 */
function groupZoneMarkers(indices, width, height) {
  const parent = new Map(indices.map(index => [index, index]));
  const find = index => {
    while (parent.get(index) !== index) {
      parent.set(index, parent.get(parent.get(index)));
      index = parent.get(index);
    }
    return index;
  };
  const sorted = [...indices].sort((a, b) => zoneMap.markers[a].x - zoneMap.markers[b].x);
  for (let i = 0; i < sorted.length; i += 1) {
    const a = zoneMap.markers[sorted[i]];
    for (let j = i + 1; j < sorted.length; j += 1) {
      const b = zoneMap.markers[sorted[j]];
      if (b.x - a.x >= width) break;
      if (Math.abs(a.y - b.y) < height) parent.set(find(sorted[i]), find(sorted[j]));
    }
  }
  const groups = new Map();
  for (const index of indices) {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  }
  const singles = [], stacks = [];
  for (const members of groups.values()) {
    if (members.length < ZONE_STACK_MIN) { singles.push(...members); continue; }
    stacks.push({
      members,
      x: members.reduce((sum, index) => sum + zoneMap.markers[index].x, 0) / members.length,
      y: members.reduce((sum, index) => sum + zoneMap.markers[index].y, 0) / members.length
    });
  }
  return { singles, stacks };
}

function zoneStackMarkup(stack, index) {
  const members = stack.members.map(member => zoneMap.markers[member]);
  const names = members.map(marker => marker.label.split(" · ")[0]);
  const shown = names.slice(0, 8).join(", ") + (names.length > 8 ? `, and ${names.length - 8} more` : "");
  // Up to three sprites side by side and overlapping, the middle one in front.
  const faces = members.filter(marker => marker.sprite).slice(0, ZONE_STACK_SPRITES);
  const offsets = [[0, 0], [-11, -3], [11, -3]].slice(0, faces.length);
  const sprites = faces.map((marker, i) => ({ marker, offset: offsets[i] })).reverse()
    .map(({ marker, offset }) => `<g transform="translate(${offset[0]} ${offset[1]})">${zoneSpriteMarkup(marker.sprite)}</g>`).join("");
  const keys = members.map(marker => `${marker.kind}:${marker.key}`).join(" ");
  return `<g class="zone-stack" data-zone-stack="${index}" data-stack-keys="${escapeHtml(keys)}"><title>${escapeHtml(`${members.length} here: ${shown}. Click to zoom in.`)}</title><ellipse class="zone-ring" rx="${ZONE_SPRITE_WIDTH / 2 + 13}" ry="${ZONE_SPRITE_HEIGHT / 2 + 4}"/>${sprites}<g class="zone-stack-badge" transform="translate(${ZONE_SPRITE_WIDTH / 2 + 6} ${-ZONE_SPRITE_HEIGHT / 2 + 4})"><circle r="9"/><text>${members.length}</text></g></g>`;
}

function zoneSpriteMarkup(url) {
  // viewBox 1 2 1 1 over a 3x4 image picks the middle column of the third row: the
  // standing, front-facing frame, whatever the sheet's pixel size.
  return `<svg class="zone-sprite" x="${-ZONE_SPRITE_WIDTH / 2}" y="${-ZONE_SPRITE_HEIGHT / 2}" width="${ZONE_SPRITE_WIDTH}" height="${ZONE_SPRITE_HEIGHT}" viewBox="1 2 1 1" preserveAspectRatio="none"><image href="${escapeHtml(url)}" width="3" height="4" preserveAspectRatio="none"/></svg>`;
}

function zoneMapMarkup(zone) {
  if (!zone.map_url) {
    return '<div class="zone-map-empty"><svg class="icon" aria-hidden="true"><use href="#i-map"/></svg><p>No map is published for this zone.</p></div>';
  }
  const width = zone.width || 4096, height = zone.height || 3072;
  const markers = zoneMapMarkers(zone);
  const markerMarkup = kind => markers.map((marker, index) => marker.kind !== kind ? "" :
    `<g class="zone-marker ${marker.role}${marker.sprite ? "" : " no-sprite"}" data-marker-index="${index}" ${kind === "mob" ? `data-zone-mob="${escapeHtml(marker.key)}"` : `data-zone-npc="${escapeHtml(marker.key)}"`}><title>${escapeHtml(marker.label)}</title><ellipse class="zone-ring" rx="${ZONE_SPRITE_WIDTH / 2 + 2}" ry="${ZONE_SPRITE_HEIGHT / 2 + 2}"/><circle class="zone-dot" r="${ZONE_DOT_RADIUS}"/>${marker.sprite ? zoneSpriteMarkup(marker.sprite) : ""}</g>`).join("");
  const spawn = zone.spawn?.x != null && zone.spawn?.y != null
    ? `<g class="zone-entry-point" data-x="${zone.spawn.x}" data-y="${zone.spawn.y}"><title>Zone entry point</title><path d="M0 -10l8 10-8 10-8-10z"/></g>` : "";
  const layerToggle = (key, label) => `<label class="zone-layer"><input type="checkbox" data-zone-layer="${key}" ${zonesState.layers[key] ? "checked" : ""}><span>${label}</span></label>`;
  return `<div class="zone-map-tools">${layerToggle("mobs", "Mobs")}${layerToggle("npcs", "NPCs")}
      <span class="zone-legend"><i class="mob"></i>Mob<i class="shop"></i>Shop<i class="quest"></i>Quests<i class="npc"></i>Other<i class="diamond"></i>Entry</span>
      <span class="zone-zoom" role="group" aria-label="Map zoom"><button type="button" class="zone-zoom-button" data-zone-zoom="out" aria-label="Zoom out">−</button><output class="zone-zoom-level" aria-live="polite">1×</output><button type="button" class="zone-zoom-button" data-zone-zoom="in" aria-label="Zoom in">+</button><button type="button" class="zone-zoom-button fit" data-zone-zoom="fit">Fit</button></span></div>
    <div class="zone-map${zonesState.layers.mobs ? "" : " hide-mobs"}${zonesState.layers.npcs ? "" : " hide-npcs"}" style="aspect-ratio: ${width} / ${height}" data-width="${width}" data-height="${height}">
      <svg class="zone-map-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(`${zone.name} map`)}">
        <image class="zone-map-image" href="${escapeHtml(zone.map_url)}" width="${width}" height="${height}" preserveAspectRatio="none"/>
        <g class="zone-mobs">${markerMarkup("mob")}</g><g class="zone-npcs">${markerMarkup("npc")}</g><g class="zone-stacks"></g>${spawn}
      </svg>
    </div>
    <p class="zone-map-note">Map from the Fantasy Online 2 Database. Scroll, double-click, or use + to zoom in for bigger sprites; drag to move around. Crowds that would overlap are stacked while zoomed out (click a stack to zoom in on it), small overlaps are spread side by side, and each mob marker sits at the middle of one of its spawn areas.</p>`;
}

/** Live state of the zone map on screen: its markers and the visible map region. */
const zoneMap = { element: null, markers: [], width: 0, height: 0, view: null, stacks: [], highlight: null, resize: null, pointers: new Map(), drag: null, suppressClick: false };

function setupZoneMap(zone) {
  zoneMap.resize?.disconnect();
  const element = $("#zone-detail .zone-map");
  zoneMap.element = element;
  if (!element) return;
  zoneMap.markers = zoneMapMarkers(zone);
  zoneMap.width = Number(element.dataset.width);
  zoneMap.height = Number(element.dataset.height);
  zoneMap.view = { x: 0, y: 0, w: zoneMap.width };
  zoneMap.lastLayout = null;
  zoneMap.highlight = null;
  zoneMap.resize = new ResizeObserver(() => applyZoneView());
  zoneMap.resize.observe(element);
  applyZoneView();
}

function zoneMapScale() {
  const width = zoneMap.element?.getBoundingClientRect().width || 0;
  return width ? width / zoneMap.view.w : 0;
}

function clampZoneView(view) {
  const screen = zoneMap.element.getBoundingClientRect().width || 1;
  const w = Math.min(zoneMap.width, Math.max(screen / ZONE_MAX_SCALE, view.w));
  const h = w * zoneMap.height / zoneMap.width;
  return {
    w,
    x: Math.min(Math.max(0, view.x), zoneMap.width - w),
    y: Math.min(Math.max(0, view.y), zoneMap.height - h)
  };
}

function applyZoneView() {
  const element = zoneMap.element;
  if (!element?.isConnected) return;
  const scale = zoneMapScale();
  if (!scale) return;
  zoneMap.view = clampZoneView(zoneMap.view);
  const { x, y, w } = zoneMap.view;
  const svg = $(".zone-map-svg", element);
  svg.setAttribute("viewBox", `${x} ${y} ${w} ${w * zoneMap.height / zoneMap.width}`);
  // Sprites shrink with the map when zoomed out and grow with it when zoomed in, but more
  // slowly than the map (square root of the zoom): 1.6x native size at one screen
  // pixel per map pixel, never below native size, and not huge at full zoom.
  const unit = 1 / scale;
  const spriteScale = Math.max(ZONE_SPRITE_MIN_SIZE, 1.6 * Math.sqrt(scale)) * unit;
  const layoutKey = spriteScale.toFixed(4);
  if (zoneMap.lastLayout !== layoutKey) {
    zoneMap.lastLayout = layoutKey;
    const boxWidth = (ZONE_SPRITE_WIDTH + 4) * spriteScale, boxHeight = (ZONE_SPRITE_HEIGHT + 2) * spriteScale;
    // Only markers on a shown layer take part, so hiding mobs or NPCs re-forms the stacks.
    const shown = zoneMap.markers.map((marker, index) => index)
      .filter(index => zonesState.layers[zoneMap.markers[index].kind === "mob" ? "mobs" : "npcs"]);
    const { singles, stacks } = groupZoneMarkers(shown, boxWidth, boxHeight);
    zoneMap.stacks = stacks;
    const items = [...singles.map(index => zoneMap.markers[index]), ...stacks];
    const positions = layoutZoneMarkers(items, boxWidth, boxHeight);
    const placed = new Map(singles.map((index, i) => [index, positions[i]]));
    $$(".zone-marker", svg).forEach(group => {
      const position = placed.get(Number(group.dataset.markerIndex));
      group.classList.toggle("stacked", !position);
      if (position) group.setAttribute("transform", `translate(${position.x.toFixed(1)} ${position.y.toFixed(1)}) scale(${spriteScale.toFixed(4)})`);
      // Markers without a sprite show a dot of constant on-screen size instead.
      const dot = $(".zone-dot", group);
      if (dot) dot.setAttribute("r", (ZONE_DOT_RADIUS * unit / spriteScale).toFixed(2));
    });
    $(".zone-stacks", svg).innerHTML = stacks.map((stack, i) => {
      const position = positions[singles.length + i];
      return zoneStackMarkup(stack, i).replace('<g class="zone-stack"', `<g class="zone-stack" transform="translate(${position.x.toFixed(1)} ${position.y.toFixed(1)}) scale(${spriteScale.toFixed(4)})"`);
    }).join("");
    applyZoneHighlight();
  }
  const entry = $(".zone-entry-point", svg);
  if (entry) entry.setAttribute("transform", `translate(${entry.dataset.x} ${entry.dataset.y}) scale(${unit.toFixed(4)})`);
  const level = $(".zone-zoom-level", element.parentElement);
  if (level) level.textContent = `${(zoneMap.width / w).toFixed(zoneMap.width / w < 10 ? 1 : 0).replace(/\.0$/, "")}×`;
}

/** Zoom by factor keeping the map point under (clientX, clientY) in place. */
function zoomZoneMap(factor, clientX, clientY) {
  const rect = zoneMap.element?.getBoundingClientRect();
  if (!rect?.width) return;
  const px = clientX == null ? 0.5 : (clientX - rect.left) / rect.width;
  const py = clientY == null ? 0.5 : (clientY - rect.top) / rect.height;
  const { x, y, w } = zoneMap.view;
  const h = w * zoneMap.height / zoneMap.width;
  const next = clampZoneView({ x, y, w: w / factor });
  const nextH = next.w * zoneMap.height / zoneMap.width;
  zoneMap.view = clampZoneView({ w: next.w, x: x + px * w - px * next.w, y: y + py * h - py * nextH });
  applyZoneView();
}

/** Zoom in until a stack's members have room to stand apart, centred on the stack. */
function zoomToZoneStack(index) {
  const stack = zoneMap.stacks[index];
  if (!stack) return;
  const xs = stack.members.map(member => zoneMap.markers[member].x);
  const ys = stack.members.map(member => zoneMap.markers[member].y);
  const ratio = zoneMap.width / zoneMap.height;
  const padding = 260;
  const fit = Math.max(Math.max(...xs) - Math.min(...xs) + padding, (Math.max(...ys) - Math.min(...ys) + padding) * ratio);
  const w = Math.min(fit, zoneMap.view.w / 2);
  zoneMap.view = { w, x: stack.x - w / 2, y: stack.y - w / ratio / 2 };
  applyZoneView();
}

function initZoneMapControls(detail) {
  const onMap = event => event.target.closest?.(".zone-map");
  detail.addEventListener("wheel", event => {
    if (!onMap(event) || !zoneMap.element) return;
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
    zoomZoneMap(Math.exp(-delta * 0.0015), event.clientX, event.clientY);
  }, { passive: false });
  detail.addEventListener("dblclick", event => {
    if (!onMap(event) || event.target.closest?.("[data-zone-stack]")) return;
    event.preventDefault();
    zoomZoneMap(event.shiftKey ? 1 / 2 : 2, event.clientX, event.clientY);
  });
  detail.addEventListener("pointerdown", event => {
    const map = onMap(event);
    if (!map || event.button !== 0) return;
    zoneMap.suppressClick = false;
    zoneMap.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    zoneMap.drag = { startX: event.clientX, startY: event.clientY, moved: false, view: { ...zoneMap.view }, pinch: null };
    if (zoneMap.pointers.size === 2) {
      const [a, b] = [...zoneMap.pointers.values()];
      zoneMap.drag.pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), w: zoneMap.view.w };
    }
  });
  detail.addEventListener("pointermove", event => {
    const drag = zoneMap.drag;
    if (!drag || !zoneMap.pointers.has(event.pointerId)) return;
    zoneMap.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = zoneMap.element.getBoundingClientRect();
    if (zoneMap.pointers.size === 2 && drag.pinch) {
      const [a, b] = [...zoneMap.pointers.values()];
      const factor = Math.hypot(a.x - b.x, a.y - b.y) / (drag.pinch.distance || 1);
      const current = zoneMap.view.w;
      zoomZoneMap(current / (drag.pinch.w / factor), (a.x + b.x) / 2, (a.y + b.y) / 2);
      drag.moved = true;
      return;
    }
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      zoneMap.element.classList.add("dragging");
      zoneMap.element.setPointerCapture?.(event.pointerId);
    }
    const perPixel = drag.view.w / rect.width;
    zoneMap.view = { ...drag.view, x: drag.view.x - dx * perPixel, y: drag.view.y - dy * perPixel };
    applyZoneView();
  });
  const end = event => {
    if (!zoneMap.pointers.delete(event.pointerId)) return;
    if (zoneMap.drag?.moved) zoneMap.suppressClick = true;
    if (!zoneMap.pointers.size) {
      zoneMap.drag = null;
      zoneMap.element?.classList.remove("dragging");
    } else if (zoneMap.drag) {
      // One finger left after a pinch: continue as a pan from here.
      const [rest] = zoneMap.pointers.values();
      zoneMap.drag = { startX: rest.x, startY: rest.y, moved: true, view: { ...zoneMap.view }, pinch: null };
    }
  };
  detail.addEventListener("pointerup", end);
  detail.addEventListener("pointercancel", end);
  detail.addEventListener("click", event => {
    const button = event.target.closest("[data-zone-zoom]");
    if (!button || !zoneMap.element) return;
    const action = button.dataset.zoneZoom;
    if (action === "fit") {
      zoneMap.view = { x: 0, y: 0, w: zoneMap.width };
      applyZoneView();
    } else {
      zoomZoneMap(action === "in" ? 1.6 : 1 / 1.6);
    }
  });
}

/** The standing, front-facing frame (middle column, third row) of a 3x4 sprite sheet. */
function spriteFaceMarkup(url) {
  return `<span class="sprite-face" style="background-image: url('${escapeHtml(url)}')" aria-hidden="true"></span>`;
}

function zoneMobRows(zone) {
  if (!zone.mobs.length) return '<p class="sheet-empty">No mobs are recorded in this zone.</p>';
  return `<div class="table-wrap"><table class="zone-mob-table"><thead><tr><th>Mob</th><th>Level</th><th>HP</th><th>Damage</th><th>Behaviour</th><th>Spots</th></tr></thead><tbody>${zone.mobs.map(mob => {
    const damage = mob.damage ? `${formatValue(mob.damage.min)}–${formatValue(mob.damage.max)}` : "—";
    const behaviour = [mob.attacks === false ? "Doesn’t attack" : mob.aggressive ? "Aggressive" : "Passive", mob.boss_candidate ? "Boss" : "", mob.season ? mob.season : ""].filter(Boolean).join(" · ");
    const spots = mob.map_location_count ?? (mob.areas?.length || null);
    return `<tr data-zone-mob-row="${escapeHtml(mob.slug)}"><th><button type="button" class="zone-mob-link" data-zone-open-mob="${escapeHtml(mob.slug)}">${mob.image_url ? spriteFaceMarkup(mob.image_url) : ""}<span>${escapeHtml(mob.name)}</span></button>${mob.areas?.length ? "" : '<small class="zone-unmapped">not on map</small>'}</th><td>${formatValue(mob.level)}</td><td>${formatValue(mob.health)}</td><td>${damage}</td><td>${escapeHtml(behaviour)}</td><td>${spots == null ? "—" : formatValue(spots)}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function shopPriceText(item) {
  if (item.buy_price == null) return "—";
  const unit = { gold: "gold", gems: "gems", guild: "gold (guild)" }[item.buy_currency] || "special currency";
  return `${formatValue(item.buy_price)} ${unit}`;
}

function npcName(npc) {
  return (npc.name || "").trim() || `NPC ${npc.id}`;
}

function npcSpriteUrl(npc) {
  return npc.sprite ? `${NPC_TEXTURE_URL}${encodeURIComponent(npc.sprite)}.png` : null;
}

function zoneItemLabel(slug, name) {
  return slug ? `<span class="zone-item" data-tooltip-kind="item" data-tooltip-slug="${escapeHtml(slug)}">${escapeHtml(name)}</span>` : escapeHtml(name || "Unknown item");
}

/** Every NPC in the zone as a tile; details open in the shared dialog. */
function zoneNpcCards(zone) {
  if (!zone.npcs.length) return '<p class="sheet-empty">No NPCs are recorded in this zone.</p>';
  const rank = npc => npc.shop ? 0 : npc.crafting ? 1 : npc.quests.length ? 2 : 3;
  const npcs = [...zone.npcs].sort((a, b) => rank(a) - rank(b) || b.quests.length - a.quests.length || npcName(a).localeCompare(npcName(b)));
  return `<div class="zone-npc-grid">${npcs.map(npc => {
    const sprite = npcSpriteUrl(npc);
    const tags = [
      npc.shop ? `<span class="zone-tag level">Shop · ${formatValue(npc.shop.items.length)}</span>` : "",
      npc.quests.length ? `<span class="zone-tag instance">${formatValue(npc.quests.length)} quest${npc.quests.length === 1 ? "" : "s"}</span>` : "",
      npc.crafting ? `<span class="zone-tag craft">Crafts${npc.crafting.recipes.length ? ` · ${formatValue(npc.crafting.recipes.length)}` : ""}</span>` : "",
      npc.x == null || npc.y == null ? '<small class="zone-unmapped">not on map</small>' : ""
    ].join("");
    return `<button type="button" class="zone-npc-card" id="zone-npc-${npc.id}" data-zone-npc-card="${npc.id}">${sprite ? spriteFaceMarkup(sprite) : '<span class="sprite-face"></span>'}<span class="zone-npc-text"><strong>${escapeHtml(npcName(npc))}</strong>${tags ? `<span class="zone-npc-tags">${tags}</span>` : ""}</span></button>`;
  }).join("")}</div>`;
}

/** The NPC dialog: sprite, where it stands, its shop stock, and its quests. */
function npcDetailMarkup(npc, zone) {
  const quests = [...npc.quests].sort((a, b) => (a.level ?? 0) - (b.level ?? 0));
  const facts = [
    ["Zone", zone.name],
    ["Map position", npc.x != null && npc.y != null ? `${formatValue(npc.x)}, ${formatValue(npc.y)}` : "Not on map"],
    ["Shop", npc.shop ? `${formatValue(npc.shop.items.length)} item${npc.shop.items.length === 1 ? "" : "s"}` : "None"],
    ["Quests", quests.length ? formatValue(quests.length) : "None"],
    ...(npc.crafting ? [["Crafting", `${npc.crafting.type || "Crafting station"}${npc.crafting.recipes.length ? ` · ${formatValue(npc.crafting.recipes.length)} recipes` : ""}`]] : [])
  ];
  const sprite = npcSpriteUrl(npc);
  const shop = npc.shop ? `<section class="mob-detail-section">
      <header><h3>${escapeHtml(npc.shop.name || "Shop")}</h3><span class="mob-detail-coins">${formatValue(npc.shop.items.length)} items</span></header>
      ${(() => { const gated = npc.shop.items.find(item => item.faction_requirement); return gated ? `<p class="mob-detail-note">Items need a ${escapeHtml(gated.faction_requirement.faction || "faction")} rank: Friendly 3,000 · Decorated 10,000 · Revered 20,000 · Glorified 35,000 · Exalted 70,000 · Venerated 140,000 points.</p>` : ""; })()}
      ${npc.shop.items.length ? shopTableMarkup(npc.shop.items) : '<p class="mob-detail-note">This shop lists no items.</p>'}
    </section>` : "";
  const questList = quests.length ? `<section class="mob-detail-section">
      <header><h3>Quests</h3><span class="mob-detail-coins">${formatValue(quests.length)}</span></header>
      <ul class="zone-quests">${quests.map(quest => {
        const objective = quest.objective ? `${quest.objective.kind === "kill" ? "Kill" : "Collect"} ${formatValue(quest.objective.count)} × ${quest.objective.slug && quest.objective.kind === "kill" ? `<button type="button" class="zone-inline-link" data-detail-mob="${escapeHtml(quest.objective.slug)}">${escapeHtml(quest.objective.name)}</button>` : zoneItemLabel(quest.objective.kind === "collect" ? quest.objective.slug : null, quest.objective.name || "target")}` : escapeHtml(quest.summary || "");
        const rewards = [quest.xp ? `${formatValue(quest.xp)} XP` : "", quest.gold ? `${formatValue(quest.gold)} gold` : ""].filter(Boolean).join(" · ");
        const items = quest.reward_items.filter(item => item.name).map(item => zoneItemLabel(item.slug, item.name)).join(", ");
        return `<li><div class="zone-quest-head"><strong>${escapeHtml(quest.title || `Quest ${quest.id}`)}</strong><span class="zone-tag level">Lv ${formatValue(quest.level ?? 0)}</span>${quest.repeatable ? '<span class="zone-tag instance">Repeatable</span>' : ""}</div><p>${objective}</p>${rewards || items ? `<small>Rewards: ${rewards}${rewards && items ? " · " : ""}${items}</small>` : ""}</li>`;
      }).join("")}</ul>
    </section>` : "";
  const crafting = npc.crafting ? `<section class="mob-detail-section">
      <header><h3>Crafting${npc.crafting.type ? ` · ${escapeHtml(npc.crafting.type)}` : ""}</h3>${npc.crafting.recipes.length ? `<span class="mob-detail-coins">${formatValue(npc.crafting.recipes.length)} recipes</span>` : ""}</header>
      ${npc.crafting.recipes.length ? `<p class="mob-detail-note">Stackable ingredients are used in full stacks.</p>
      <div class="table-wrap"><table class="mob-drop-table npc-recipe-table"><thead><tr><th>Makes</th><th>Ingredients</th><th>Cost</th><th>Time</th></tr></thead><tbody>${npc.crafting.recipes.map(recipe => {
        const results = recipe.results.map(item => zoneItemLabel(item.item_slug, item.name)).join(" + ");
        const ingredients = recipe.ingredients ? recipe.ingredients.map(item => {
          const amount = item.quantity != null ? `<strong class="npc-amount">${formatValue(item.quantity)} ×</strong> ` : "";
          const stacks = item.stack_size ? ` <small class="npc-stacks">${formatValue(item.instances)} stack${item.instances === 1 ? "" : "s"} of ${formatValue(item.stack_size)}</small>` : "";
          return `<span class="npc-ingredient">${amount}${zoneItemLabel(item.item_slug, item.name)}${stacks}</span>`;
        }).join("") : `<a href="${escapeHtml(recipe.url)}" target="_blank" rel="noreferrer">See recipe</a>`;
        return `<tr><th><span class="npc-recipe-result">${recipe.icon_url ? `<img src="${escapeHtml(recipe.icon_url)}" alt="" loading="lazy" width="24" height="24">` : ""}<span>${results}${recipe.quantity > 1 ? ` <small>×${formatValue(recipe.quantity)}</small>` : ""}</span></span></th><td>${ingredients}</td><td class="npc-recipe-cost">${recipe.cost != null ? `${formatValue(recipe.cost)}` : "—"}</td><td>${escapeHtml(craftTimeText(recipe.minutes))}</td></tr>`;
      }).join("")}</tbody></table></div>` : '<p class="mob-detail-note">The player database lists no reachable recipes for this station right now (it may be seasonal).</p>'}
    </section>` : "";
  return `<div class="mob-detail-hero">
      ${sprite ? `<span class="sprite-face mob-detail-sprite" style="background-image: url('${escapeHtml(sprite)}')" aria-hidden="true"></span>` : ""}
      <div class="detail-facts mob-detail-facts">${facts.map(([label, value]) => `<div class="detail-fact"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>
    </div>
    ${shop}${crafting}${questList}
    ${shop || questList || crafting ? "" : '<section class="mob-detail-section"><p class="mob-detail-note">This NPC has no shop or quests; it offers a service in game.</p></section>'}`;
}

/** Shop stock; faction shops gain a rank column and are ordered by the rank required. */
function shopTableMarkup(items) {
  const faction = items.some(item => item.faction_requirement);
  const rows = faction ? [...items].sort((a, b) => (a.faction_requirement?.points ?? 0) - (b.faction_requirement?.points ?? 0)) : items;
  const rank = item => {
    const requirement = item.faction_requirement;
    if (!requirement) return '<span class="npc-rank none">Anyone</span>';
    const label = requirement.rank || `${formatValue(requirement.points)} points`;
    return `<span class="npc-rank" title="${escapeHtml(`${formatValue(requirement.points)} ${requirement.faction || "faction"} points`)}">${escapeHtml(label)}</span>`;
  };
  return `<div class="table-wrap"><table class="mob-drop-table npc-shop-table"><thead><tr><th>Item</th>${faction ? "<th>Requires</th>" : ""}<th>Price</th></tr></thead><tbody>${rows.map(item => `<tr><th>${zoneItemLabel(item.item_slug, item.name)}</th>${faction ? `<td class="npc-shop-rank">${rank(item)}</td>` : ""}<td class="${item.buy_currency === "gold" ? "" : "special"}">${escapeHtml(shopPriceText(item))}</td></tr>`).join("")}</tbody></table></div>`;
}

function craftTimeText(minutes) {
  if (minutes == null) return "—";
  if (minutes < 60) return `${formatValue(minutes)} min`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? formatValue(hours) : Number(hours.toFixed(1))} hr`;
}

function openNpcDetail(zone, id) {
  const npc = zone?.npcs.find(entry => String(entry.id) === String(id));
  if (!npc) return;
  const dialog = $("#detail-dialog");
  $("#detail-kind").textContent = "NPC";
  $("#detail-title").textContent = npcName(npc);
  $("#detail-content").innerHTML = `${npcDetailMarkup(npc, zone)}
    <details class="raw-result"><summary>Full record JSON</summary><pre>${escapeHtml(pretty(npc))}</pre></details>`;
  if (!dialog.open) dialog.showModal();
  $("#detail-content").scrollTop = 0;
}

function renderZoneDetail(zone) {
  const region = $("#zone-detail");
  const summary = zonesState.list?.find(entry => entry.slug === zone.slug) || {};
  const facts = [
    zone.level_requirement ? `Requires level ${formatValue(zone.level_requirement)}` : "No level requirement",
    zoneLevelText(summary),
    zone.instanced ? "Instanced" : "",
    `${formatValue(zone.npcs.length)} NPCs`
  ].filter(Boolean).map(text => `<span>${escapeHtml(text)}</span>`).join("");
  region.innerHTML = `<section class="card zone-card" aria-labelledby="zone-title">
      <div class="card-heading"><div><h2 id="zone-title">${escapeHtml(zone.name)}</h2><p class="zone-facts">${facts}</p></div></div>
      ${zoneMapMarkup(zone)}
    </section>
    <section class="card zone-card" aria-labelledby="zone-mobs-heading"><div class="card-heading"><div><h2 id="zone-mobs-heading">Mobs</h2><p>Click a mob for its stats and drops.</p></div></div>${zoneMobRows(zone)}</section>
    <section class="card zone-card" aria-labelledby="zone-npcs-heading"><div class="card-heading"><div><h2 id="zone-npcs-heading">NPCs, shops, and quests</h2><p>Click an NPC for its shop, crafting recipes, and quests.</p></div></div>${zoneNpcCards(zone)}</section>`;
  setupZoneMap(zone);
}

function highlightZoneMarker(kind, key) {
  zoneMap.highlight = key ? { kind, key } : null;
  applyZoneHighlight();
}

function applyZoneHighlight() {
  const map = $("#zone-detail .zone-map");
  if (!map) return;
  $$(".zone-highlight", map).forEach(element => element.classList.remove("zone-highlight"));
  const { kind, key } = zoneMap.highlight || {};
  map.classList.toggle("has-highlight", Boolean(key));
  if (!key) return;
  const selector = kind === "mob" ? `[data-zone-mob="${CSS.escape(key)}"]` : `[data-zone-npc="${CSS.escape(key)}"]`;
  $$(selector, map).forEach(element => element.classList.add("zone-highlight"));
  $$("[data-stack-keys]", map).forEach(element => {
    if (element.dataset.stackKeys.split(" ").includes(`${kind}:${key}`)) element.classList.add("zone-highlight");
  });
}

function initZones() {
  $("#zone-list").addEventListener("click", event => {
    const button = event.target.closest("[data-zone]");
    if (button) selectZone(button.dataset.zone);
  });
  const refilter = debounce(renderZoneList, 120);
  $("#zone-search").addEventListener("input", event => { zonesState.search = event.target.value; refilter(); });
  const detail = $("#zone-detail");
  detail.addEventListener("change", event => {
    const toggle = event.target.closest("[data-zone-layer]");
    if (!toggle) return;
    zonesState.layers[toggle.dataset.zoneLayer] = toggle.checked;
    storeZones();
    $("#zone-detail .zone-map")?.classList.toggle(`hide-${toggle.dataset.zoneLayer}`, !toggle.checked);
    zoneMap.lastLayout = null;
    applyZoneView();
  });
  initZoneMapControls(detail);
  // Zone chips in the mob dialog open that zone in the Zones tab.
  $("#detail-dialog").addEventListener("click", event => {
    const mob = event.target.closest("[data-detail-mob]");
    if (mob) { openDetail(mob.dataset.detailMob, "mobs"); return; }
    const link = event.target.closest("[data-detail-open]");
    if (link) { openDetail(link.dataset.detailOpen, link.dataset.detailType); return; }
    const zone = event.target.closest("[data-detail-zone]");
    if (!zone) return;
    $("#detail-dialog").close();
    openZone(zone.dataset.detailZone);
  });
  detail.addEventListener("click", event => {
    // A drag that pans the map ends in a click; it should not open what it ended on.
    if (zoneMap.suppressClick) { zoneMap.suppressClick = false; return; }
    const stack = event.target.closest("[data-zone-stack]");
    if (stack) { zoomToZoneStack(Number(stack.dataset.zoneStack)); return; }
    const mob = event.target.closest("[data-zone-open-mob], [data-zone-mob]");
    if (mob) { openDetail(mob.dataset.zoneOpenMob || mob.dataset.zoneMob, "mobs"); return; }
    const npc = event.target.closest("[data-zone-npc], [data-zone-npc-card]");
    if (npc) openNpcDetail(zonesState.details.get(zonesState.selected), npc.dataset.zoneNpc || npc.dataset.zoneNpcCard);
  });
  detail.addEventListener("mouseover", event => {
    const mob = event.target.closest("[data-zone-mob-row]");
    const npc = event.target.closest("[data-zone-npc-card]");
    if (mob) highlightZoneMarker("mob", mob.dataset.zoneMobRow);
    else if (npc) highlightZoneMarker("npc", npc.dataset.zoneNpcCard);
  });
  detail.addEventListener("mouseout", event => {
    if (event.target.closest("[data-zone-mob-row], [data-zone-npc-card]") && !event.relatedTarget?.closest?.("[data-zone-mob-row], [data-zone-npc-card]")) highlightZoneMarker(null, null);
  });
}

// ---- Achievements ----

const ACHIEVEMENT_CATEGORIES = [
  ["level", "Levels"],
  ["collector", "Collector"],
  ["coins", "Looting coins"],
  ["pets", "Pets"],
  ["factions", "Factions"],
  ["bosses", "Bosses"],
  ["mob_tabs", "Mob tabs"],
  ["fishing", "Fishing"],
  ["fishing_unique", "Unique fish"]
];
const ACHIEVEMENT_CODE_PREFIX = "ach1:";
const MOB_ACHIEVEMENT_CATEGORIES = new Set(["bosses", "mob_tabs"]);

// `recent` holds rows ticked or unticked since the filters last changed: they stay listed so
// a row does not vanish from under the pointer in the To do and Done views.
const achievementsState = { list: null, loading: false, done: new Set(), recent: new Set(), collapsed: new Set(), search: "", status: "todo", category: "" };

function readCollapsedAchievementGroups() {
  try {
    const keys = JSON.parse(readStored("achievements-collapsed", []));
    return new Set(Array.isArray(keys) ? keys.filter(key => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

function setAchievementGroupsCollapsed(keys, collapsed) {
  for (const key of keys) {
    if (collapsed) achievementsState.collapsed.add(key);
    else achievementsState.collapsed.delete(key);
  }
  store("achievements-collapsed", JSON.stringify([...achievementsState.collapsed]));
  renderAchievementList();
}

function achievementCategoryLabel(key) {
  return ACHIEVEMENT_CATEGORIES.find(([category]) => category === key)?.[1] || key;
}

function readAchievementProgress() {
  try {
    const ids = JSON.parse(readStored("achievements-done", []));
    return new Set(Array.isArray(ids) ? ids.filter(Number.isSafeInteger) : []);
  } catch {
    return new Set();
  }
}

function storeAchievementProgress() {
  store("achievements-done", JSON.stringify([...achievementsState.done].sort((a, b) => a - b)));
  const code = $("#achievement-backup-code");
  if (code && document.activeElement !== code) code.value = achievementCode();
}

function achievementCode() {
  return ACHIEVEMENT_CODE_PREFIX + [...achievementsState.done].sort((a, b) => a - b).map(id => id.toString(36)).join(".");
}

async function loadAchievements() {
  if (achievementsState.list || achievementsState.loading) return;
  achievementsState.loading = true;
  const error = $("#achievements-error");
  try {
    const data = await api("/api/achievements");
    const order = new Map(ACHIEVEMENT_CATEGORIES.map(([key], index) => [key, index]));
    // Bosses and mob tabs are grouped by the mob's zone in play order, then by mob level.
    const zoneOrder = item => (MOB_ACHIEVEMENT_CATEGORIES.has(item.category) ? item.mob?.primary_zone?.order ?? Infinity : 0);
    achievementsState.list = [...data.achievements].sort((a, b) =>
      (order.get(a.category) ?? 99) - (order.get(b.category) ?? 99)
      || (a.faction_id ?? 0) - (b.faction_id ?? 0)
      || (a.water_id ?? 0) - (b.water_id ?? 0)
      || (zoneOrder(a) === zoneOrder(b) ? 0 : zoneOrder(a) < zoneOrder(b) ? -1 : 1)
      || (a.mob?.level ?? Infinity) - (b.mob?.level ?? Infinity)
      || (a.target ?? 0) - (b.target ?? 0)
      || a.name.localeCompare(b.name));
    const known = new Set(achievementsState.list.map(item => item.id));
    achievementsState.done = new Set([...readAchievementProgress()].filter(id => known.has(id)));
    achievementsState.collapsed = readCollapsedAchievementGroups();
    $("#achievement-backup-code").value = achievementCode();
    error.hidden = true;
    renderAchievements();
  } catch (failure) {
    error.textContent = `Could not load achievements: ${failure.message || failure}`;
    error.hidden = false;
    $("#achievement-list").innerHTML = "";
  } finally {
    achievementsState.loading = false;
  }
}

function achievementGroupKey(item) {
  if (MOB_ACHIEVEMENT_CATEGORIES.has(item.category)) return `${item.category}|zone:${item.mob?.primary_zone?.slug || ""}`;
  return `${item.category}|${item.faction || item.water || ""}`;
}

function achievementGroupLabel(item) {
  if (MOB_ACHIEVEMENT_CATEGORIES.has(item.category)) return item.mob?.primary_zone?.name || "Zone unknown";
  if (item.faction) return item.faction;
  if (item.water) return `Unique ${item.water} fish`;
  return achievementCategoryLabel(item.category);
}

function achievementMatches(item, term) {
  if (!term) return true;
  const haystack = [item.name, item.description, item.faction, item.water, achievementCategoryLabel(item.category), item.mob?.name, ...(item.mob?.zones || []).map(zone => zone.name)];
  return haystack.some(text => text && text.toLowerCase().includes(term));
}

/** Achievements matching the search and category (not the done/to-do filter), grouped in display order. */
function achievementGroups() {
  const term = achievementsState.search.trim().toLowerCase();
  const groups = new Map();
  for (const item of achievementsState.list) {
    if (achievementsState.category && item.category !== achievementsState.category) continue;
    if (!achievementMatches(item, term)) continue;
    const key = achievementGroupKey(item);
    if (!groups.has(key)) {
      const zone = MOB_ACHIEVEMENT_CATEGORIES.has(item.category) ? item.mob?.primary_zone?.slug || null : null;
      groups.set(key, { key, label: achievementGroupLabel(item), category: item.category, zone, items: [] });
    }
    groups.get(key).items.push(item);
  }
  return [...groups.values()];
}

function renderAchievementProgress() {
  const region = $("#achievement-progress");
  const list = achievementsState.list;
  if (!region || !list) return;
  const done = achievementsState.done;
  const bar = (value, total) => `<span class="achievement-bar" aria-hidden="true"><span style="width:${total ? (100 * value / total).toFixed(1) : 0}%"></span></span>`;
  const doneItems = list.filter(item => done.has(item.id));
  const points = doneItems.reduce((sum, item) => sum + item.points, 0);
  const totalPoints = list.reduce((sum, item) => sum + item.points, 0);
  const row = (key, label, items) => {
    const count = items.filter(item => done.has(item.id)).length;
    const selected = achievementsState.category === key;
    return `<button type="button" class="achievement-category${selected ? " selected" : ""}" data-achievement-category="${escapeHtml(key)}" aria-pressed="${selected}">
      <span class="achievement-category-name">${escapeHtml(label)}</span>
      <span class="achievement-category-count">${formatValue(count)} / ${formatValue(items.length)}</span>
      ${bar(count, items.length)}
    </button>`;
  };
  region.innerHTML = `
    <div class="achievement-total">
      <div><strong>${formatValue(doneItems.length)}</strong><span>of ${formatValue(list.length)} done</span></div>
      <div><strong>${formatValue(points)}</strong><span>of ${formatValue(totalPoints)} points</span></div>
    </div>
    ${bar(doneItems.length, list.length)}
    <div class="achievement-categories">
      ${row("", "All categories", list)}
      ${ACHIEVEMENT_CATEGORIES.map(([key, label]) => row(key, label, list.filter(item => item.category === key))).join("")}
    </div>`;
}

function achievementMobMarkup(item) {
  if (!item.mob) {
    return item.category === "bosses" || item.category === "mob_tabs" ? '<span class="achievement-where muted">Mob not in our data yet</span>' : "";
  }
  // The group heading already names the primary zone; chips list the other zones it is found in.
  const zones = (item.mob.zones || []).filter(zone => zone.slug !== item.mob.primary_zone?.slug);
  const shown = zones.slice(0, 3).map(zone => `<button type="button" class="achievement-zone" data-achievement-zone="${escapeHtml(zone.slug)}" title="Open ${escapeHtml(zone.name)} in Zones">${escapeHtml(zone.name)}</button>`).join("");
  const more = zones.length > 3 ? `<span class="achievement-where muted">+${zones.length - 3} more</span>` : "";
  return `<span class="achievement-where">
    ${item.mob.slug
      ? `<button type="button" class="zone-inline-link" data-achievement-mob="${escapeHtml(item.mob.slug)}">${escapeHtml(item.mob.name)}</button>`
      : `<strong class="achievement-mob-name">${escapeHtml(item.mob.name)}</strong>`}    ${item.mob.level != null ? `<span class="zone-tag level">Lv ${formatValue(item.mob.level)}</span>` : ""}
    ${item.mob.season ? `<span class="zone-tag instance">${escapeHtml(item.mob.season)}</span>` : ""}
    ${shown}${more}
  </span>`;
}

function renderAchievementList() {
  const region = $("#achievement-list");
  if (!region || !achievementsState.list) return;
  const done = achievementsState.done;
  const status = achievementsState.status;
  const groups = achievementGroups();
  const sections = groups.map(group => {
    const doneCount = group.items.filter(item => done.has(item.id)).length;
    const visible = group.items.filter(item => status === "all" || achievementsState.recent.has(item.id) || (status === "done") === done.has(item.id));
    if (!visible.length) return "";
    const rows = visible.map(item => {
      const checked = done.has(item.id);
      return `<li class="achievement-row${checked ? " done" : ""}">
        <label class="achievement-check">
          <input type="checkbox" data-achievement="${item.id}"${checked ? " checked" : ""}>
          ${item.icon_url ? `<img src="${escapeHtml(item.icon_url)}" alt="" loading="lazy" width="32" height="32">` : '<span class="achievement-icon-blank"></span>'}
          <span class="achievement-text"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.description)}</small></span>
        </label>
        <div class="achievement-meta">${achievementMobMarkup(item)}<span class="achievement-points">${formatValue(item.points)} pts</span></div>
      </li>`;
    }).join("");
    const remaining = group.items.length - doneCount;
    const collapsed = achievementsState.collapsed.has(group.key);
    const rowsId = `achievement-rows-${group.key.replace(/[^a-z0-9]+/gi, "-")}`;
    return `<section class="card achievement-group${collapsed ? " collapsed" : ""}" data-achievement-group="${escapeHtml(group.key)}">
      <header class="achievement-group-head">
        <div><h2><button type="button" class="achievement-group-toggle" data-achievement-toggle="${escapeHtml(group.key)}" aria-expanded="${!collapsed}" aria-controls="${rowsId}">${escapeHtml(group.label)}</button></h2><p>${formatValue(doneCount)} / ${formatValue(group.items.length)} done${group.label !== achievementCategoryLabel(group.category) ? ` · ${escapeHtml(achievementCategoryLabel(group.category))}` : ""}</p></div>
        <div class="achievement-group-actions">
          ${group.zone ? `<button type="button" class="text-button" data-achievement-zone="${escapeHtml(group.zone)}">Open map</button>` : ""}
          ${remaining ? `<button type="button" class="text-button" data-achievement-mark="${escapeHtml(group.key)}">Tick all ${formatValue(remaining)}</button>` : ""}
          ${doneCount ? `<button type="button" class="text-button" data-achievement-clear="${escapeHtml(group.key)}">Untick all</button>` : ""}
        </div>
      </header>
      <ul class="achievement-rows" id="${rowsId}"${collapsed ? " hidden" : ""}>${rows}</ul>
    </section>`;
  }).filter(Boolean);
  if (sections.length) {
    region.innerHTML = sections.join("");
    return;
  }
  const anyMatch = groups.length > 0;
  region.innerHTML = `<div class="card achievement-empty"><p>${!anyMatch ? "No achievement matches that search." : status === "todo" ? "Everything here is done. Nice!" : "Nothing ticked here yet."}</p></div>`;
}

function renderAchievements() {
  renderAchievementProgress();
  renderAchievementList();
}

function setAchievements(ids, value) {
  for (const id of ids) {
    if (value) achievementsState.done.add(id);
    else achievementsState.done.delete(id);
  }
  storeAchievementProgress();
  renderAchievements();
}

function openZone(slug) {
  if (zonesState.list) {
    setTab("zones");
    selectZone(slug);
  } else {
    // loadZones() opens the stored selection, so store the zone before switching tabs.
    let stored = {};
    try { stored = JSON.parse(readStored("zones", {})) || {}; } catch { stored = {}; }
    store("zones", JSON.stringify({ ...stored, selected: slug }));
    setTab("zones");
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function initAchievements() {
  const list = $("#achievement-list");
  if (!list) return;
  let pendingClear = null;
  const groupItems = key => achievementGroups().find(group => group.key === key)?.items || [];
  list.addEventListener("change", event => {
    const box = event.target.closest("[data-achievement]");
    if (!box) return;
    const id = Number(box.dataset.achievement);
    achievementsState.recent.add(id);
    setAchievements([id], box.checked);
    $(`[data-achievement="${id}"]`)?.focus({ preventScroll: true });
  });
  list.addEventListener("click", event => {
    const toggle = event.target.closest("[data-achievement-toggle]");
    if (toggle) {
      const key = toggle.dataset.achievementToggle;
      setAchievementGroupsCollapsed([key], !achievementsState.collapsed.has(key));
      $(`[data-achievement-toggle="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const mob = event.target.closest("[data-achievement-mob]");
    if (mob) return openDetail(mob.dataset.achievementMob, "mobs");
    const zone = event.target.closest("[data-achievement-zone]");
    if (zone) return openZone(zone.dataset.achievementZone);
    const mark = event.target.closest("[data-achievement-mark]");
    if (mark) return setAchievements(groupItems(mark.dataset.achievementMark).map(item => item.id), true);
    const clear = event.target.closest("[data-achievement-clear]");
    if (clear) {
      const items = groupItems(clear.dataset.achievementClear).filter(item => achievementsState.done.has(item.id));
      if (!items.length) return;
      pendingClear = items.map(item => item.id);
      $("#achievement-clear-count").textContent = formatValue(items.length);
      $("#achievement-clear-group").textContent = clear.closest(".achievement-group")?.querySelector("h2")?.textContent || "this group";
      $("#achievement-clear-dialog").showModal();
    }
  });
  const dialog = $("#achievement-clear-dialog");
  $$("[data-close-achievement-clear]").forEach(button => button.addEventListener("click", () => dialog.close("cancel")));
  dialog.addEventListener("close", () => {
    if (dialog.returnValue === "clear" && pendingClear) setAchievements(pendingClear, false);
    pendingClear = null;
    dialog.returnValue = "";
  });
  $("#achievement-progress").addEventListener("click", event => {
    const button = event.target.closest("[data-achievement-category]");
    if (!button) return;
    const key = button.dataset.achievementCategory;
    achievementsState.category = achievementsState.category === key ? "" : key;
    achievementsState.recent.clear();
    renderAchievements();
  });
  $("#achievement-search").addEventListener("input", debounce(event => {
    achievementsState.search = event.target.value;
    achievementsState.recent.clear();
    renderAchievementList();
  }, 150));
  $("#achievement-collapse-all").addEventListener("click", () => setAchievementGroupsCollapsed(achievementGroups().map(group => group.key), true));
  $("#achievement-expand-all").addEventListener("click", () => setAchievementGroupsCollapsed([...achievementsState.collapsed], false));
  $$('input[name="achievement-status"]').forEach(radio => radio.addEventListener("change", () => {
    if (!radio.checked) return;
    achievementsState.status = radio.value;
    achievementsState.recent.clear();
    renderAchievementList();
  }));
  const status = $("#achievement-backup-status");
  $("#achievement-backup-copy").addEventListener("click", async () => {
    const code = achievementCode();
    $("#achievement-backup-code").value = code;
    try {
      await navigator.clipboard.writeText(code);
      status.textContent = "Copied to the clipboard.";
    } catch {
      $("#achievement-backup-code").select();
      status.textContent = "Select the code above and copy it.";
    }
  });
  $("#achievement-backup-load").addEventListener("click", () => {
    if (!achievementsState.list) return;
    const text = $("#achievement-backup-code").value.trim();
    if (!text.startsWith(ACHIEVEMENT_CODE_PREFIX)) {
      status.textContent = "That is not an achievement progress code.";
      return;
    }
    const known = new Set(achievementsState.list.map(item => item.id));
    const ids = text.slice(ACHIEVEMENT_CODE_PREFIX.length).split(".").filter(Boolean).map(part => parseInt(part, 36)).filter(id => known.has(id));
    const added = ids.filter(id => !achievementsState.done.has(id)).length;
    // Loading only adds ticks, so pasting an older code never loses progress.
    setAchievements(ids, true);
    $("#achievement-backup-code").value = achievementCode();
    status.textContent = added ? `Ticked ${formatValue(added)} more achievements.` : "Nothing new in that code.";
  });
}

// Suggestion box: posts to Web3Forms, which emails the maintainer without exposing the address.
// The access key only lets someone send mail to that inbox; leave it empty to hide the button.
const SUGGESTION_ACCESS_KEY = "a99520b7-ab67-404d-9665-27029906ec4a";
const SUGGESTION_ENDPOINT = "https://api.web3forms.com/submit";

function initSuggestionBox() {
  if (!SUGGESTION_ACCESS_KEY) return;
  const dialog = $("#suggestion-dialog");
  const form = $("#suggestion-form");
  const error = $("#suggestion-error");
  const submit = $("#suggestion-submit");
  const opener = $("#open-suggestion");
  const showError = message => { error.textContent = message; error.hidden = !message; };
  opener.hidden = false;
  opener.addEventListener("click", () => { showError(""); dialog.showModal(); $("#suggestion-message").focus(); });
  // "Can't find your guild?" on the Guilds tab opens the same form, ready for a guild name.
  $("[data-guild-suggest-wrap]").hidden = false;
  $("[data-suggest-guild]").addEventListener("click", () => {
    opener.click();
    $("#suggestion-category").value = "Data";
    const message = $("#suggestion-message");
    if (!message.value.trim()) message.value = "Please add the guild: ";
    message.setSelectionRange(message.value.length, message.value.length);
  });
  $$("[data-close-suggestion]").forEach(button => button.addEventListener("click", () => dialog.close()));
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  $("#suggestion-message").addEventListener("input", () => showError(""));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const message = $("#suggestion-message").value.trim();
    if (message.length < 5) { showError("Please write a few words first."); return; }
    const category = $("#suggestion-category").value;
    const name = $("#suggestion-name").value.trim();
    const tab = $(".nav-tab[aria-selected='true']")?.textContent.trim() || "unknown";
    submit.disabled = true;
    showError("");
    try {
      // Plain form data keeps this a CORS "simple request", so browsers skip the preflight.
      const body = new FormData();
      body.append("access_key", SUGGESTION_ACCESS_KEY);
      body.append("subject", `[Field Guide] ${category}: ${message.slice(0, 60)}`);
      body.append("from_name", name || "Anonymous visitor");
      body.append("category", category);
      body.append("message", message);
      body.append("name", name || "(not given)");
      body.append("open tab", tab);
      if ($("#suggestion-botcheck").checked) body.append("botcheck", "on");
      const response = await fetch(SUGGESTION_ENDPOINT, { method: "POST", body });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) throw new Error(result.message || `HTTP ${response.status}`);
      form.reset();
      dialog.close();
      toast("Thanks! Your suggestion was sent.");
    } catch (err) {
      showError(`Could not send it right now (${err.message}). Please try again later.`);
    } finally {
      submit.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------------
// Overview: search across every record type, the current build, and its best mobs
// ---------------------------------------------------------------------------

const HOME_SEARCH_KINDS = ["items", "mobs", "quests", "npcs", "zones", "skills", "recipes", "item-sets", "achievements"];
const HOME_SEARCH_PER_KIND = 4;
const HOME_MOB_COUNT = 5;
const home = { searchId: 0, active: -1, records: new Map(), mobsKey: null, mobsRequest: 0 };

/** Lower is better: exact name, name start, word start, anywhere in the name, then other text. */
function searchRank(name, term) {
  const text = String(name || "").toLowerCase();
  if (text === term) return 0;
  if (text.startsWith(term)) return 1;
  if (text.includes(` ${term}`)) return 2;
  return text.includes(term) ? 3 : 4;
}

function homeSearchHint(type, record) {
  if (type === "items") return [record.item_type, record.level_requirement ? `Lv ${record.level_requirement}` : null].filter(Boolean).join(" · ");
  if (type === "mobs") return record.level == null ? "" : `Lv ${record.level}`;
  if (type === "npcs") return record.zone || "";
  if (type === "quests") return record.givers?.[0]?.zone_name || "";
  if (type === "skills") return record.rank ? `Rank ${record.rank}` : "";
  if (type === "zones") return record.typical_mob_level == null ? "" : `Mobs ~Lv ${Math.round(record.typical_mob_level)}`;
  if (type === "achievements") return achievementCategoryLabel(record.category);
  return "";
}

function closeHomeSearch() {
  home.searchId += 1;
  home.active = -1;
  $("#home-search-results").hidden = true;
  const input = $("#home-search-input");
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}

async function runHomeSearch() {
  const input = $("#home-search-input");
  const region = $("#home-search-results");
  const query = input.value.trim();
  const term = query.toLowerCase();
  if (term.length < 2) { closeHomeSearch(); return; }
  const requestId = ++home.searchId;
  const groups = await Promise.all(HOME_SEARCH_KINDS.map(async type => {
    try {
      const page = ["zones", "achievements"].includes(type)
        ? await localExplorerPage(type, query, 0, 100)
        : await api(`/api/${type}?${new URLSearchParams({ search: query, limit: 100, offset: 0 })}`);
      const records = page.records
        .map(record => ({ record, rank: searchRank(record.name, term) }))
        .sort((a, b) => a.rank - b.rank);
      return { type, total: page.total, rank: records[0]?.rank ?? Infinity, records: records.slice(0, HOME_SEARCH_PER_KIND).map(entry => entry.record) };
    } catch { return { type, total: 0, failed: true, records: [] }; }
  }));
  if (requestId !== home.searchId) return;
  const found = groups.filter(group => group.records.length).sort((a, b) => a.rank - b.rank);
  home.records = new Map(found.flatMap(group => group.records.map(record => [`${group.type}:${record.slug}`, record])));
  home.active = -1;
  input.removeAttribute("aria-activedescendant");
  let index = 0;
  const option = (attributes, content) => `<button type="button" role="option" aria-selected="false" tabindex="-1" id="home-option-${index++}" ${attributes}>${content}</button>`;
  region.innerHTML = found.length ? found.map(group => {
    const label = BROWSE_KINDS.find(([type]) => type === group.type)?.[1] || humanize(group.type);
    return `<div class="home-search-group" role="group" aria-label="${label}"><p>${label}</p>
      ${group.records.map(record => option(
        `data-home-result="${escapeHtml(`${group.type}:${record.slug}`)}"`,
        `<span>${escapeHtml(record.name)}</span><small>${escapeHtml(homeSearchHint(group.type, record))}</small>`
      )).join("")}
      ${group.total > group.records.length ? option(`class="home-search-all" data-home-all="${group.type}"`, `See all ${escapeHtml(group.total.toLocaleString())}`) : ""}
    </div>`;
  }).join("") : `<p class="home-note">${groups.every(group => group.failed) ? "Search isn’t available right now." : `Nothing matches “${escapeHtml(query)}”.`}</p>`;
  region.hidden = false;
  region.scrollTop = 0;
  input.setAttribute("aria-expanded", "true");
}

/** Open the Data Explorer on one record type, optionally already searched. */
function browseExplorer(type, search = "") {
  setExplorerType(type, search);
  setTab("explorer");
  window.scrollTo({ top: 0 });
}

function chooseHomeResult(button) {
  const query = $("#home-search-input").value.trim();
  closeHomeSearch();
  if (button.dataset.homeAll) { browseExplorer(button.dataset.homeAll, query); return; }
  const key = button.dataset.homeResult;
  const type = key.slice(0, key.indexOf(":"));
  const record = home.records.get(key);
  if (type === "zones") openZone(record.slug);
  else if (type === "achievements") openAchievement(record);
  else openDetail(record.slug, type);
}

function moveHomeSearch(step) {
  const options = $$('[role="option"]', $("#home-search-results"));
  if (!options.length) return;
  home.active = home.active < 0 ? (step > 0 ? 0 : options.length - 1) : (home.active + step + options.length) % options.length;
  options.forEach((option, index) => option.setAttribute("aria-selected", String(index === home.active)));
  options[home.active].scrollIntoView({ block: "nearest" });
  $("#home-search-input").setAttribute("aria-activedescendant", options[home.active].id);
}

function renderHomeBuild(inspection, build) {
  const region = $("#home-build");
  const equipped = build.equipment.length;
  // Without gear there is nothing to rank, so the set-up prompt gets the whole row.
  $("#home-mobs").hidden = !equipped;
  region.classList.toggle("home-portrait", equipped > 0);
  if (!equipped) {
    region.innerHTML = `<h3>Set up your character</h3>
      <p class="home-note">Enter your level and gear once. The guide then works out your stats, checks for mistakes, and ranks the best mobs for you. It’s saved in this browser.</p>
      <div class="home-actions"><button class="button primary" type="button" data-home-go="build">Set up my build</button><button class="button secondary" type="button" data-home-go="community">Start from a shared build</button></div>`;
    return;
  }
  const weapon = (inspection.equipment || []).find(item => item.slot === "main-hand");
  const errors = buildValidationErrors().length;
  const { active, slots } = state.buildSlots;
  const saved = visibleBuildSlots().filter(slot => slot === active || slots[slot]);
  const switcher = saved.length > 1 ? `<div class="home-slots" role="group" aria-label="Switch build">${saved.map(slot => `<button type="button" data-home-slot="${slot}" aria-pressed="${slot === active}" aria-label="${escapeHtml(slotLabel(slot))}" title="${escapeHtml(slotLabel(slot))}">${slot === SHARED_SLOT ? "Shared" : slot}</button>`).join("")}</div>` : "";
  region.innerHTML = `${switcher}<div class="home-build-top">
      <div class="character-view" role="img" aria-label="Character preview"><div class="character-sprite"></div></div>
      <div>${switcher ? "" : `<h3>${escapeHtml(slotLabel(active))}</h3>`}
        <p class="home-note">Level ${escapeHtml(inspection.level)} ${escapeHtml(humanize(inspection.progression))}<br>${escapeHtml(weapon?.name || "No weapon")}</p>
        ${errors ? `<p class="home-warning">${errors} ${errors === 1 ? "problem" : "problems"} to fix</p>` : ""}
        <button class="text-button" type="button" data-home-go="build">Open Build Lab</button></div>
    </div>`;
  paintCharacterView();
}

async function renderHomeMobs(inspection, build) {
  const region = $("#home-mobs");
  const heading = '<div class="home-card-heading"><h3>Best mobs for gold</h3><button class="text-button" type="button" data-home-go="grinding">Open Grinding</button></div>';
  const armed = build.equipment.some(entry => entry.slot === "main-hand");
  const problem = armed ? buildCombatProblem() : "Equip a weapon in the Build Lab to see which mobs earn you the most gold per hour.";
  if (problem) {
    home.mobsKey = null;
    home.mobsRequest += 1;
    region.innerHTML = `${heading}<p class="home-note">${escapeHtml(problem)}</p>`;
    return;
  }
  const clicks = $("#grind-leaderboard-max-clicks").value.trim();
  const body = JSON.stringify({
    build,
    assumptions: leaderboardAssumptions(),
    ranking_metric: "expected_net_value_per_hour",
    faction: null,
    include_seasonal_mobs: true,
    limit: HOME_MOB_COUNT,
    offset: 0,
    maximum_loot_clicks_per_hour: clicks === "" ? null : Math.max(0, Number(clicks))
  });
  if (body === home.mobsKey) return;
  home.mobsKey = body;
  const requestId = ++home.mobsRequest;
  region.innerHTML = `${heading}<p class="home-note">Ranking mobs for your build…</p>`;
  // The static site ranks on the main thread, so let the page paint first.
  await new Promise(resolve => setTimeout(resolve, 50));
  if (requestId !== home.mobsRequest) return;
  try {
    const data = await api("/api/grind/leaderboard", { method: "POST", body });
    if (requestId !== home.mobsRequest) return;
    const rows = data.leaderboard?.rows || [];
    region.innerHTML = `${heading}${rows.length ? `<ol class="home-mobs">${rows.map((row, index) => `<li><button type="button" data-home-mob="${index}">
        <span><strong>${escapeHtml(row.mob_name)}</strong><small>Lv ${escapeHtml(row.mob_level)}${row.estimate?.zone ? ` · ${escapeHtml(row.estimate.zone)}` : ""}${row.season ? ` · ${escapeHtml(row.season)} event` : ""}</small></span>
        <span class="home-mob-gold">${escapeHtml(Math.round(row.known_gold_per_hour ?? 0).toLocaleString())}</span>
      </button></li>`).join("")}</ol>
      <p class="home-note">Gold per hour, assuming you survive every fight.</p>` : '<p class="home-note">No mobs could be ranked for this build.</p>'}`;
    $$("[data-home-mob]", region).forEach(button => button.addEventListener("click", () => openGrindingBreakdown(rows[Number(button.dataset.homeMob)])));
  } catch (error) {
    if (requestId !== home.mobsRequest) return;
    home.mobsKey = null;
    region.innerHTML = `${heading}<p class="home-note">Could not rank mobs: ${escapeHtml(error.message)}</p>`;
  }
}

async function renderHomeZones(level) {
  const region = $("#home-zones");
  try {
    const { records } = await localExplorerPage("zones", "", 0, Infinity);
    const near = records
      .filter(zone => zone.typical_mob_level != null)
      .sort((a, b) => Math.abs(a.typical_mob_level - level) - Math.abs(b.typical_mob_level - level))
      .slice(0, 3);
    region.innerHTML = near.length ? `<p>Mobs closest to level ${escapeHtml(level)}</p>${near.map(zone => `<button type="button" class="achievement-zone" data-home-zone="${escapeHtml(zone.slug)}">${escapeHtml(zone.name)}</button>`).join("")}` : "";
  } catch { region.innerHTML = ""; }
}

async function renderHomeAchievements() {
  const region = $("#home-achievements");
  try {
    const { records } = await localExplorerPage("achievements", "", 0, Infinity);
    const done = readAchievementProgress();
    const count = records.filter(item => done.has(item.id)).length;
    region.innerHTML = `<p>${formatValue(count)} of ${formatValue(records.length)} done</p><span class="achievement-bar" aria-hidden="true"><span style="width:${records.length ? (100 * count / records.length).toFixed(1) : 0}%"></span></span>`;
  } catch { region.innerHTML = ""; }
}

/** Runs when the tab opens and after each build inspection; does nothing while another tab is showing. */
function renderOverview() {
  const inspection = state.buildInspection;
  if (state.activeTab !== "overview" || !inspection) return;
  const build = state.buildInspectionBuild;
  renderHomeBuild(inspection, build);
  renderHomeMobs(inspection, build);
  renderHomeZones(inspection.level);
  renderHomeAchievements();
}

function initOverview() {
  const input = $("#home-search-input");
  const search = debounce(runHomeSearch, 200);
  input.addEventListener("input", search);
  input.addEventListener("focus", () => { if (input.value.trim()) runHomeSearch(); });
  input.addEventListener("keydown", event => {
    const open = !$("#home-search-results").hidden;
    if (event.key === "Escape" && open) { event.preventDefault(); closeHomeSearch(); }
    if (!open) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); moveHomeSearch(event.key === "ArrowDown" ? 1 : -1); }
    if (event.key === "Enter") {
      const options = $$('[role="option"]', $("#home-search-results"));
      const option = options[Math.max(0, home.active)];
      if (option) { event.preventDefault(); chooseHomeResult(option); }
    }
  });
  document.addEventListener("pointerdown", event => { if (!event.target.closest("#home-search")) closeHomeSearch(); });
  $("#home-search").addEventListener("focusout", event => { if (event.relatedTarget && !event.relatedTarget.closest("#home-search")) closeHomeSearch(); });
  $("#panel-overview").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.matches('[role="option"]')) chooseHomeResult(button);
    else if (button.dataset.browse) browseExplorer(button.dataset.browse);
    else if (button.dataset.homeGo) { setTab(button.dataset.homeGo); window.scrollTo({ top: 0 }); }
    else if (button.dataset.homeSlot) switchBuildSlot(Number(button.dataset.homeSlot));
    else if (button.dataset.homeZone) openZone(button.dataset.homeZone);
  });
}

/* ---- Guilds and Players ----
 * Both tabs read data/rankings.json, a daily snapshot written by scripts/fetch-rankings.py. The site
 * never calls the game API itself. The file stays out of the game-data bundle so the daily refresh
 * does not touch it.
 */
const rankingsState = {
  data: null,
  promise: null,
  guildSearch: "",
  selectedGuild: null,
  rosterSearch: "",
  rosterSort: { key: "rank", dir: "desc" },
  playerSearch: "",
  playerSort: { key: "position", dir: "asc" },
  // Table or grid, shared by the roster and the leaderboard and remembered in this browser.
  view: (() => { try { return localStorage.getItem(storageKey("rankings-view")) === "grid" ? "grid" : "table"; } catch { return "table"; } })()
};

const ROSTER_SORTS = [["rank", "desc", "Guild rank"], ["level", "desc", "Level"], ["top", "asc", "Top 500 position"], ["last_updated", "desc", "Recently active"], ["warfare_xp", "desc", "Warfare XP"], ["name", "asc", "Name"]];
const PLAYER_SORTS = [["position", "asc", "Rank"], ["level", "desc", "Level"], ["achievement_points", "desc", "Achievement points"], ["guild", "asc", "Guild"], ["name", "asc", "Name"]];

function viewSwitchMarkup() {
  const option = (view, label, iconName) => `<button type="button" data-rankings-view="${view}" aria-pressed="${rankingsState.view === view}">${icon(iconName)}<span>${label}</span></button>`;
  return `<div class="view-switch" role="group" aria-label="Layout">${option("table", "Table", "list")}${option("grid", "Grid", "grid")}</div>`;
}

function setRankingsView(view) {
  rankingsState.view = view === "grid" ? "grid" : "table";
  store("rankings-view", rankingsState.view);
  $$("[data-rankings-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.rankingsView === rankingsState.view)));
  renderGuildRoster();
  renderPlayers();
}

/** Grid view has no column headers, so a select takes over sorting; it shares the table's sort state. */
function gridSortMarkup(group, sorts, sort) {
  return `<label class="grid-sort"><span>Sort by</span><select data-sort-select="${group}">${sorts.map(([key, , label]) => `<option value="${key}"${sort.key === key ? " selected" : ""}>${escapeHtml(label)}</option>`).join("")}</select>
    <button type="button" class="text-button" data-sort-reverse="${group}" title="Reverse the order">${sort.dir === "asc" ? "Ascending ▲" : "Descending ▼"}</button></label>`;
}

function loadRankings() {
  if (!rankingsState.promise) {
    rankingsState.promise = fetch(versionedAsset("./data/rankings.json"), { headers: { Accept: "application/json" } })
      .then(response => {
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        return response.json();
      })
      .then(data => {
        const guildOf = new Map();
        for (const guild of data.guilds) for (const member of guild.members) guildOf.set(member.name.toLowerCase(), guild.name);
        const topRank = new Map(data.top_guilds.map((name, index) => [name.toLowerCase(), index + 1]));
        const playerRank = new Map(data.players.map(player => [player.name.toLowerCase(), player.rank]));
        const spriteOf = new Map(data.guilds.flatMap(guild => guild.members.filter(member => member.sprite).map(member => [member.name.toLowerCase(), member.sprite])));
        rankingsState.data = { ...data, guildOf, topRank, playerRank, spriteOf };
        const updated = `Updated ${rankingsDate(data.fetched_at)}`;
        $("#guilds-updated").textContent = updated;
        $("#players-updated").textContent = updated;
        return rankingsState.data;
      })
      .catch(error => { rankingsState.promise = null; throw error; });
  }
  return rankingsState.promise;
}

function rankingsDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const relativeTimeFormat = typeof Intl.RelativeTimeFormat === "function" ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

/**
 * "Today", "yesterday", "3 days ago": measured from the snapshot time rather than now, so an old
 * snapshot still reads correctly. Rosters refresh once a day, so nothing finer than a day is shown.
 */
function lastActiveText(value, reference) {
  const minutes = (new Date(reference).getTime() - new Date(value).getTime()) / 60000;
  if (!Number.isFinite(minutes)) return "—";
  if (minutes < 1440) return "Today";
  const units = [["year", 525600], ["month", 43200], ["day", 1440]];
  const [unit, size] = units.find(([, size]) => minutes >= size);
  const amount = Math.floor(minutes / size);
  const text = relativeTimeFormat ? relativeTimeFormat.format(-amount, unit) : `${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/*
 * Player figures come from the game's art server, which renders a sprite string into a 3x4 sheet
 * (34x50 frames, cached by its CDN for a year). Figures only load once their row scrolls into view,
 * so a 240-member roster does not ask for every render at once.
 */
function playerFigureMarkup(sprite, className = "") {
  const url = sprite ? `${CHARACTER_RENDER_URL}?${new URLSearchParams({ f: sprite })}` : "";
  return `<span class="player-figure ${className}${url ? "" : " empty"}"${url ? ` data-figure="${escapeHtml(url)}"` : ""} aria-hidden="true"></span>`;
}

const figureObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    figureObserver.unobserve(entry.target);
    loadPlayerFigure(entry.target);
  }
}, { rootMargin: "200px 0px" }) : null;

function loadPlayerFigure(figure) {
  const url = figure.dataset.figure;
  if (!url) return;
  const image = new Image();
  image.onload = () => { figure.style.backgroundImage = `url("${url}")`; figure.classList.add("loaded"); };
  image.onerror = () => figure.classList.add("empty");
  image.src = url;
}

function observePlayerFigures(root) {
  root.querySelectorAll(".player-figure[data-figure]").forEach(figure => figureObserver ? figureObserver.observe(figure) : loadPlayerFigure(figure));
}

const GUILD_RANK_NAMES = { 8: "Leader", 4: "Officer", 3: "Veteran", 2: "Member", 1: "Initiate" };

/** Level with its rebirth marker: 100r after one rebirth, 100a after two (ascension). */
function rebirthLevel(level, rebirth) {
  const suffix = rebirth >= 2 ? "a" : rebirth === 1 ? "r" : "";
  return `${formatValue(level ?? 0)}${suffix}`;
}

/** Sorts reborn characters above any level reached without the rebirth. */
const rebirthLevelKey = entry => (entry.rebirth || 0) * 1000 + (entry.level || 0);

function guildRankLabel(rank) {
  return GUILD_RANK_NAMES[rank] || `Rank ${formatValue(rank ?? 0)}`;
}

function sortRows(rows, { key, dir }, value) {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = value(a, key);
    const right = value(b, key);
    if (typeof left === "string" || typeof right === "string") return sign * String(left ?? "").localeCompare(String(right ?? ""), undefined, { sensitivity: "base" });
    return sign * ((left ?? -Infinity) - (right ?? -Infinity));
  });
}

function sortableHeader(label, key, sort, group, numeric = true) {
  const active = sort.key === key;
  const ariaSort = active ? (sort.dir === "asc" ? "ascending" : "descending") : "none";
  const arrow = active ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th scope="col" aria-sort="${ariaSort}"${numeric ? "" : ' class="text-col"'}><button type="button" class="sort-button" data-sort-group="${group}" data-sort-key="${key}">${escapeHtml(label)}${arrow}</button></th>`;
}

function toggleSort(sort, key, defaultDir) {
  if (sort.key === key) sort.dir = sort.dir === "asc" ? "desc" : "asc";
  else { sort.key = key; sort.dir = defaultDir; }
}

/* -- Guilds -- */

async function loadGuilds() {
  const error = $("#guilds-error");
  try {
    const data = await loadRankings();
    error.hidden = true;
    let stored = {};
    try { stored = JSON.parse(readStored("guilds", {})) || {}; } catch { stored = {}; }
    if (!rankingsState.selectedGuild) {
      const remembered = data.guilds.find(guild => guild.name === stored.selected);
      rankingsState.selectedGuild = (remembered || data.guilds[0])?.name ?? null;
    }
    renderGuildList();
    renderGuildDetail();
  } catch (failure) {
    error.textContent = `Could not load guilds: ${failure.message || failure}`;
    error.hidden = false;
    $("#guild-detail").innerHTML = "";
    $("#guild-list-count").textContent = "Unavailable";
  }
}

function renderGuildList() {
  const data = rankingsState.data;
  const region = $("#guild-list");
  if (!data || !region) return;
  const term = rankingsState.guildSearch.trim().toLowerCase();
  const matches = data.guilds.map(guild => {
    if (!term || guild.name.toLowerCase().includes(term)) return { guild, hit: null };
    const member = guild.members.find(entry => entry.name.toLowerCase().includes(term));
    return member ? { guild, hit: `Member: ${member.name}` } : null;
  }).filter(Boolean);
  $("#guild-list-count").textContent = term ? `${matches.length} of ${data.guilds.length} guilds` : `${data.guilds.length} guilds, by level`;
  region.innerHTML = matches.length ? matches.map(({ guild, hit }) => {
    const selected = guild.name === rankingsState.selectedGuild;
    const top = data.topRank.get(guild.name.toLowerCase());
    const control = guildWarfareRole(guild.name);
    const tags = [
      `<span class="zone-tag level">Lv ${formatValue(guild.level)}</span>`,
      top ? `<span class="zone-tag gold">#${top}</span>` : "",
      control ? `<span class="zone-tag instance">${escapeHtml(control.short)}</span>` : ""
    ].join("");
    return `<button type="button" class="zone-entry${selected ? " selected" : ""}" role="option" aria-selected="${selected}" data-guild="${escapeHtml(guild.name)}">
      <strong>${escapeHtml(guild.name)}</strong>
      <span class="zone-entry-tags">${tags}</span>
      <small>${formatValue(guild.member_count)} members · ${formatCompact(guild.total_donations)} donated</small>
      ${hit ? `<em>${escapeHtml(hit)}</em>` : ""}
    </button>`;
  }).join("") : '<p class="sheet-empty">No guild or member matches that search.</p>';
}

function formatCompact(value) {
  if (typeof value !== "number") return "—";
  return value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 });
}

/** The guild's part in Guild Warfare, from the snapshot's warfare state. */
function guildWarfareRole(name) {
  const key = name.toLowerCase();
  for (const zone of rankingsState.data?.warfare || []) {
    const zoneName = humanize(zone.zone || "a zone");
    if ((zone.controlling_guild || "").toLowerCase() === key) return { short: `Holds ${zoneName}`, long: `Controls ${zoneName} in Guild Warfare` };
    if ((zone.top_guilds || []).some(guild => guild.toLowerCase() === key)) return { short: `Contesting ${zoneName}`, long: `Contending for ${zoneName} in Guild Warfare` };
  }
  return null;
}

function selectGuild(name) {
  rankingsState.selectedGuild = name;
  rankingsState.rosterSearch = "";
  store("guilds", JSON.stringify({ selected: name }));
  renderGuildList();
  renderGuildDetail();
}

function openGuild(name) {
  rankingsState.selectedGuild = name;
  rankingsState.rosterSearch = "";
  rankingsState.guildSearch = "";
  $("#guild-search").value = "";
  store("guilds", JSON.stringify({ selected: name }));
  setTab("guilds");
  window.scrollTo({ top: 0 });
}

function renderGuildDetail() {
  const data = rankingsState.data;
  const region = $("#guild-detail");
  if (!data || !region) return;
  const guild = data.guilds.find(entry => entry.name === rankingsState.selectedGuild);
  if (!guild) { region.innerHTML = '<p class="sheet-empty">Pick a guild.</p>'; return; }
  const top = data.topRank.get(guild.name.toLowerCase());
  const role = guildWarfareRole(guild.name);
  const facts = [
    `Level ${formatValue(guild.level)}`,
    top ? `#${top} on the guild leaderboard` : "",
    `${formatValue(guild.member_count)} members`,
    guild.approved ? `Founded ${rankingsDate(guild.approved)}` : "",
    role?.long || ""
  ].filter(Boolean).map(text => `<span>${escapeHtml(text)}</span>`).join("");
  const leader = guild.members.find(member => member.rank === 8);
  const inTop = guild.members.filter(member => data.playerRank.has(member.name.toLowerCase())).length;
  const rebirths = guild.members.filter(member => member.rebirth > 0).length;
  const stats = [
    ["Total donations", formatValue(guild.total_donations)],
    ["Active today", `${formatValue(guild.members.filter(member => lastActiveText(member.last_updated, guild.fetched_at) === "Today").length)} of ${formatValue(guild.members.length)}`],
    ["Reborn members", `${formatValue(rebirths)} of ${formatValue(guild.members.length)}`],
    ["In the top 500", formatValue(inTop)]
  ].map(([label, value]) => `<div class="guild-stat"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`).join("");
  region.innerHTML = `<section class="card zone-card" aria-labelledby="guild-title">
      <div class="card-heading guild-heading"><div><h2 id="guild-title">${escapeHtml(guild.name)}</h2><p class="zone-facts">${facts}</p></div>${leader ? `<button type="button" class="guild-leader" data-player-card="${escapeHtml(leader.name)}">${playerFigureMarkup(leader.sprite, "large")}<span class="guild-leader-name">${escapeHtml(leader.name)}<small>Leader</small></span></button>` : ""}</div>
      <div class="guild-stats">${stats}</div>
    </section>
    <section class="card zone-card" aria-labelledby="guild-roster-heading">
      <div class="card-heading"><div><h2 id="guild-roster-heading">Roster</h2><p id="guild-roster-count"></p></div>
        <div class="roster-tools">${viewSwitchMarkup()}<div class="field roster-search"><label class="sr-only" for="guild-roster-search">Filter members</label><input id="guild-roster-search" type="search" placeholder="Filter members…" autocomplete="off" value="${escapeHtml(rankingsState.rosterSearch)}"></div></div></div>
      <div id="guild-roster"></div>
      <p class="mob-detail-note">Snapshot taken ${escapeHtml(rankingsDate(guild.fetched_at))}. “Last active” is the character’s last save on the game server.</p>
    </section>`;
  observePlayerFigures(region);
  renderGuildRoster();
}

function renderGuildRoster() {
  const data = rankingsState.data;
  const guild = data?.guilds.find(entry => entry.name === rankingsState.selectedGuild);
  const region = $("#guild-roster");
  if (!guild || !region) return;
  const term = rankingsState.rosterSearch.trim().toLowerCase();
  const sort = rankingsState.rosterSort;
  const showWarfare = guild.members.some(member => member.warfare_xp > 0);
  const filtered = guild.members.filter(member => !term || member.name.toLowerCase().includes(term));
  const value = (member, key) => key === "last_updated" ? new Date(member.last_updated).getTime() : key === "top" ? (data.playerRank.get(member.name.toLowerCase()) ?? null) : key === "level" ? rebirthLevelKey(member) : member[key];
  let rows = sortRows(filtered, sort, value);
  // Ties fall back to the guild's own order: rank, rebirth, then level.
  if (sort.key === "top") rows = [...rows.filter(member => value(member, "top") != null), ...rows.filter(member => value(member, "top") == null)];
  $("#guild-roster-count").textContent = term ? `${rows.length} of ${guild.members.length} members` : `${guild.members.length} members${rankingsState.view === "table" ? " · click a column to sort" : ""}`;
  if (rankingsState.view === "grid") {
    const sorts = ROSTER_SORTS.filter(([key]) => key !== "warfare_xp" || showWarfare);
    region.innerHTML = `${gridSortMarkup("roster", sorts, sort)}${rows.length ? `<div class="player-grid">${rows.map(member => {
      const top = data.playerRank.get(member.name.toLowerCase());
      const extra = [top ? `#${top} overall` : "", lastActiveText(member.last_updated, guild.fetched_at), showWarfare && member.warfare_xp ? `${formatValue(member.warfare_xp)} warfare XP` : ""].filter(Boolean).join(" · ");
      return `<button type="button" class="player-tile${member.rank === 8 ? " leader" : ""}" data-player-card="${escapeHtml(member.name)}" title="${escapeHtml(`${member.name} · ${guildRankLabel(member.rank)} · ${extra}`)}">
        ${playerFigureMarkup(member.sprite, "large")}
        <strong>${escapeHtml(member.name)}</strong>
        <span class="tile-line"><span class="tile-level">${rebirthLevel(member.level, member.rebirth)}</span> · ${escapeHtml(guildRankLabel(member.rank))}</span>
        <small class="tile-faint">${escapeHtml(extra)}</small>
      </button>`;
    }).join("")}</div>` : '<p class="sheet-empty">No member matches that filter.</p>'}`;
    observePlayerFigures(region);
    return;
  }
  region.innerHTML = rows.length ? `<div class="table-wrap"><table class="stat-table ranking-table"><thead><tr>
      ${sortableHeader("Member", "name", sort, "roster", false)}
      ${sortableHeader("Guild rank", "rank", sort, "roster")}
      ${sortableHeader("Level", "level", sort, "roster")}
      ${showWarfare ? sortableHeader("Warfare XP", "warfare_xp", sort, "roster") : ""}
      ${sortableHeader("Top 500", "top", sort, "roster")}
      ${sortableHeader("Last active", "last_updated", sort, "roster")}
    </tr></thead><tbody>${rows.map(member => {
      const top = data.playerRank.get(member.name.toLowerCase());
      return `<tr${member.rank === 8 ? ' class="leader-row"' : ""}>
        <th scope="row"><button type="button" class="player-name" data-player-card="${escapeHtml(member.name)}">${playerFigureMarkup(member.sprite)}<span>${escapeHtml(member.name)}</span></button></th>
        <td>${member.rank === 8 ? `<strong>${guildRankLabel(member.rank)}</strong>` : guildRankLabel(member.rank)}</td>
        <td>${rebirthLevel(member.level, member.rebirth)}</td>
        ${showWarfare ? `<td>${formatValue(member.warfare_xp)}</td>` : ""}
        <td>${top ? `<button type="button" class="table-link" data-open-player="${escapeHtml(member.name)}">#${top}</button>` : "—"}</td>
        <td title="${escapeHtml(member.last_updated ? new Date(member.last_updated).toLocaleString() : "")}">${escapeHtml(lastActiveText(member.last_updated, guild.fetched_at))}</td>
      </tr>`;
    }).join("")}</tbody></table></div>` : '<p class="sheet-empty">No member matches that filter.</p>';
  observePlayerFigures(region);
}

function initGuilds() {
  $("#guild-list").addEventListener("click", event => {
    const button = event.target.closest("[data-guild]");
    if (button) selectGuild(button.dataset.guild);
  });
  const refilter = debounce(renderGuildList, 120);
  $("#guild-search").addEventListener("input", event => { rankingsState.guildSearch = event.target.value; refilter(); });
  const detail = $("#guild-detail");
  const refilterRoster = debounce(renderGuildRoster, 120);
  detail.addEventListener("input", event => {
    if (event.target.id !== "guild-roster-search") return;
    rankingsState.rosterSearch = event.target.value;
    refilterRoster();
  });
  detail.addEventListener("click", event => {
    const sortButton = event.target.closest('[data-sort-group="roster"]');
    if (sortButton) {
      const key = sortButton.dataset.sortKey;
      toggleSort(rankingsState.rosterSort, key, ["name", "top"].includes(key) ? "asc" : "desc");
      renderGuildRoster();
      return;
    }
    const player = event.target.closest("[data-open-player]");
    if (player) openPlayer(player.dataset.openPlayer);
  });
}

/* -- Players -- */

async function loadPlayers() {
  const error = $("#players-error");
  try {
    await loadRankings();
    error.hidden = true;
    renderPlayers();
  } catch (failure) {
    error.textContent = `Could not load players: ${failure.message || failure}`;
    error.hidden = false;
    $("#player-table").innerHTML = "";
    $("#players-count").textContent = "Unavailable";
  }
}

function openPlayer(name) {
  rankingsState.playerSearch = name;
  $("#player-search").value = name;
  setTab("leaderboard");
  window.scrollTo({ top: 0 });
}

function renderPlayers() {
  const data = rankingsState.data;
  const region = $("#player-table");
  if (!data || !region) return;
  const term = rankingsState.playerSearch.trim().toLowerCase();
  const sort = rankingsState.playerSort;
  const guildOf = player => data.guildOf.get(player.name.toLowerCase()) ?? null;
  const filtered = data.players.filter(player => !term || player.name.toLowerCase().includes(term) || (guildOf(player) || "").toLowerCase().includes(term));
  const value = (player, key) => key === "position" ? player.rank : key === "guild" ? (guildOf(player) ?? "\uffff") : key === "level" ? rebirthLevelKey(player) : player[key];
  const rows = sortRows(filtered, sort, value);
  const known = data.players.filter(guildOf).length;
  $("#players-count").textContent = `${term ? `${rows.length} of ` : ""}${data.players.length} players · guild shown for the ${formatValue(known)} found in a tracked guild roster`;
  if (rankingsState.view === "grid") {
    region.innerHTML = `${gridSortMarkup("players", PLAYER_SORTS, sort)}${rows.length ? `<div class="player-grid">${rows.map(player => {
      const guild = guildOf(player);
      return `<button type="button" class="player-tile" data-player-card="${escapeHtml(player.name)}" title="${escapeHtml(`#${player.rank} ${player.name} · ${formatValue(player.achievement_points)} achievement points · ${guild || "no tracked guild"}`)}">
        <span class="tile-rank">#${formatValue(player.rank)}</span>
        ${playerFigureMarkup(data.spriteOf.get(player.name.toLowerCase()), "large")}
        <strong>${escapeHtml(player.name)}</strong>
        <span class="tile-line"><span class="tile-level">${rebirthLevel(player.level, player.rebirth)}</span> · ${formatValue(player.achievement_points)} pts</span>
        <small class="tile-faint">${escapeHtml(guild || "No tracked guild")}</small>
      </button>`;
    }).join("")}</div>` : '<p class="sheet-empty">No player or guild matches that search.</p>'}`;
    observePlayerFigures(region);
    return;
  }
  region.innerHTML = rows.length ? `<div class="table-wrap"><table class="stat-table ranking-table"><thead><tr>
      ${sortableHeader("#", "position", sort, "players")}
      ${sortableHeader("Player", "name", sort, "players", false)}
      ${sortableHeader("Level", "level", sort, "players")}
      ${sortableHeader("Achievement pts", "achievement_points", sort, "players")}
      ${sortableHeader("Guild", "guild", sort, "players", false)}
    </tr></thead><tbody>${rows.map(player => {
      const guild = guildOf(player);
      return `<tr>
        <td class="rank-cell">${player.rank <= 3 ? `<strong>${player.rank}</strong>` : formatValue(player.rank)}</td>
        <th scope="row"><button type="button" class="player-name" data-player-card="${escapeHtml(player.name)}">${playerFigureMarkup(data.spriteOf.get(player.name.toLowerCase()))}<span>${escapeHtml(player.name)}</span></button></th>
        <td>${rebirthLevel(player.level, player.rebirth)}</td>
        <td>${formatValue(player.achievement_points)}</td>
        <td class="text-col">${guild ? `<button type="button" class="table-link" data-open-guild="${escapeHtml(guild)}">${escapeHtml(guild)}</button>` : '<span class="faint">—</span>'}</td>
      </tr>`;
    }).join("")}</tbody></table></div>` : '<p class="sheet-empty">No player or guild matches that search.</p>';
  observePlayerFigures(region);
}

function initRankingsView() {
  $$("[data-rankings-view]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.rankingsView === rankingsState.view)));
  document.addEventListener("click", event => {
    const viewButton = event.target.closest("[data-rankings-view]");
    if (viewButton) { setRankingsView(viewButton.dataset.rankingsView); return; }
    const reverse = event.target.closest("[data-sort-reverse]");
    if (!reverse) return;
    const roster = reverse.dataset.sortReverse === "roster";
    const sort = roster ? rankingsState.rosterSort : rankingsState.playerSort;
    sort.dir = sort.dir === "asc" ? "desc" : "asc";
    roster ? renderGuildRoster() : renderPlayers();
  });
  document.addEventListener("change", event => {
    const select = event.target.closest("[data-sort-select]");
    if (!select) return;
    const roster = select.dataset.sortSelect === "roster";
    const sorts = roster ? ROSTER_SORTS : PLAYER_SORTS;
    const [key, dir] = sorts.find(([value]) => value === select.value) || sorts[0];
    if (roster) { rankingsState.rosterSort = { key, dir }; renderGuildRoster(); }
    else { rankingsState.playerSort = { key, dir }; renderPlayers(); }
  });
}

function initPlayers() {
  initRankingsView();
  const refilter = debounce(renderPlayers, 120);
  $("#player-search").addEventListener("input", event => { rankingsState.playerSearch = event.target.value; refilter(); });
  $("#player-table").addEventListener("click", event => {
    const sortButton = event.target.closest('[data-sort-group="players"]');
    if (sortButton) {
      const key = sortButton.dataset.sortKey;
      toggleSort(rankingsState.playerSort, key, ["position", "name", "guild"].includes(key) ? "asc" : "desc");
      renderPlayers();
      return;
    }
    const guild = event.target.closest("[data-open-guild]");
    if (guild) openGuild(guild.dataset.openGuild);
  });
}

/* -- Player dialog and "copy this look" --
 * A member's sprite string is the same layer list the Build Lab sends to the art server: base
 * features (body, eyes, hair, morph) plus one layer per visible piece, named after the item's icon
 * (`/items/<layer>-icon.png`). Outfit pieces map onto the Build Lab's outfit slots; pieces that are
 * regular gear (no outfit over that slot) are listed but not copied, since outfit slots only take
 * outfit items. Body, eyes, and hair are not items, so the Build Lab cannot copy them.
 */
const BASE_SPRITE_LAYER = /^(body|eyes|hair|advanced-hair|morph)-/;
let spriteItemIndexPromise = null;

function spriteItemIndex() {
  if (!spriteItemIndexPromise) {
    spriteItemIndexPromise = api("/api/items?limit=all").then(data => {
      const index = new Map();
      for (const item of data.records || []) {
        const sprite = itemSprite(item.slug, item);
        if (!sprite) continue;
        const outfit = (item.item_type || "").startsWith("Outfit ");
        // Prefer the outfit item when gear and an outfit share an icon.
        if (!index.has(sprite) || (outfit && !(index.get(sprite).item_type || "").startsWith("Outfit "))) index.set(sprite, item);
      }
      return index;
    }).catch(error => { spriteItemIndexPromise = null; throw error; });
  }
  return spriteItemIndexPromise;
}

function outfitSlotForType(itemType) {
  return `outfit-${itemType.slice("Outfit ".length).toLowerCase().replace(/\s+/g, "-")}`;
}

/** Splits a sprite string into base features, outfit pieces (by Build Lab slot), and visible gear. */
function readPlayerLook(sprite, index) {
  const look = { base: [], outfit: {}, gear: [], unknown: [] };
  if (!sprite) return look;
  const layers = [...new Set(sprite.split("_").map(layer => layer.split("!")[0].replace(/-[ua]$/, "")))];
  for (const layer of layers) {
    if (BASE_SPRITE_LAYER.test(layer)) { look.base.push(layer); continue; }
    const item = index.get(layer);
    if (!item) { look.unknown.push(layer); continue; }
    if ((item.item_type || "").startsWith("Outfit ")) look.outfit[slotKey(outfitSlotForType(item.item_type), 0)] = item;
    else look.gear.push(item);
  }
  return look;
}

function playerRecord(name) {
  const data = rankingsState.data;
  const key = name.toLowerCase();
  const guildName = data.guildOf.get(key) || null;
  const guild = guildName ? data.guilds.find(entry => entry.name === guildName) : null;
  const member = guild?.members.find(entry => entry.name.toLowerCase() === key) || null;
  const ranked = data.players.find(entry => entry.name.toLowerCase() === key) || null;
  return { name: member?.name || ranked?.name || name, guild, member, ranked };
}

async function openPlayerDialog(name) {
  if (!rankingsState.data) return;
  const player = playerRecord(name);
  const { guild, member, ranked } = player;
  const dialog = $("#detail-dialog");
  ++detailRequestId;
  const requestId = detailRequestId;
  $("#detail-kind").textContent = "Player";
  $("#detail-title").textContent = player.name;
  const level = member || ranked;
  const facts = [
    ["Level", level ? rebirthLevel(level.level, level.rebirth) : "—"],
    ["Top 500", ranked ? `#${formatValue(ranked.rank)}` : "Not ranked"],
    ["Achievement points", ranked ? formatValue(ranked.achievement_points) : "—"],
    ["Guild", guild ? `<button type="button" class="zone-inline-link" data-player-guild="${escapeHtml(guild.name)}">${escapeHtml(guild.name)}</button>` : "Not in a tracked guild", true],
    ["Guild rank", member ? guildRankLabel(member.rank) : "—"],
    ["Last active", member ? lastActiveText(member.last_updated, guild.fetched_at) : "—"],
    ...(member?.warfare_xp ? [["Guild Warfare XP", formatValue(member.warfare_xp)]] : [])
  ].map(([label, value, html]) => `<div class="detail-fact"><span>${escapeHtml(label)}</span><strong>${html ? value : escapeHtml(value)}</strong></div>`).join("");
  const url = member?.sprite ? `${CHARACTER_RENDER_URL}?${new URLSearchParams({ f: member.sprite })}` : "";
  const facings = url ? ["front", "left", "back", "right"].map(facing => `<span class="player-facing" style="background-image: url('${escapeHtml(url)}'); background-position: 50% ${CHARACTER_FACING_ROWS[facing] * 100 / 3}%" title="${humanize(facing)}"></span>`).join("") : "";
  $("#detail-content").innerHTML = `<div class="player-card">
      ${facings ? `<div class="player-facings" role="img" aria-label="${escapeHtml(player.name)}’s character, from four sides">${facings}</div>` : ""}
      <div class="detail-facts player-facts">${facts}</div>
    </div>
    <section class="player-look" id="player-look" aria-labelledby="player-look-heading">
      <h3 id="player-look-heading">Look</h3>
      ${member?.sprite ? '<div class="result-loading compact"><div><div class="spinner"></div>Reading outfit…</div></div>' : `<p class="mob-detail-note">${ranked && !guild ? "This player is not in a tracked guild roster, so their look is unknown. The top-500 list does not include sprites." : "No look recorded for this player."}</p>`}
    </section>`;
  $("#detail-content").scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  if (!member?.sprite) return;
  try {
    const index = await spriteItemIndex();
    if (requestId !== detailRequestId) return;
    renderPlayerLook(player, readPlayerLook(member.sprite, index));
  } catch (error) {
    if (requestId === detailRequestId) $("#player-look").innerHTML = `<h3 id="player-look-heading">Look</h3>${errorMarkup(error, "Could not read this outfit")}`;
  }
}

function renderPlayerLook(player, look) {
  const region = $("#player-look");
  if (!region) return;
  const outfitRows = OUTFIT_SLOTS.map(([slot, index, label]) => {
    const item = look.outfit[slotKey(slot, index)];
    return item ? `<tr><th scope="row">${escapeHtml(label)}</th><td>${itemLink(item.slug, item.name)}</td></tr>` : "";
  }).join("");
  const pieces = Object.keys(look.outfit).length;
  const morph = look.base.find(layer => layer.startsWith("morph-"));
  const notes = [
    morph ? `Shown morphed (${escapeHtml(humanize(morph.replace(/^morph-/, "")))}), so the outfit underneath may not be visible.` : "",
    look.gear.length ? "Gear shows wherever no outfit covers the slot; it is listed but not copied, since outfit slots only take outfit items." : "",
    "Body colour, eyes, and hair are not items, so the Build Lab keeps its own."
  ].filter(Boolean);
  region.innerHTML = `<h3 id="player-look-heading">Look</h3>
    ${pieces ? `<div class="table-wrap"><table class="mob-drop-table player-look-table"><thead><tr><th>Outfit slot</th><th>Item</th></tr></thead><tbody>${outfitRows}</tbody></table></div>` : '<p class="mob-detail-note">No outfit pieces: this player shows their gear.</p>'}
    ${look.gear.length ? `<p class="player-gear"><span>Visible gear</span>${look.gear.map(item => itemLink(item.slug, item.name)).join('<span aria-hidden="true"> · </span>')}</p>` : ""}
    <p class="mob-detail-note">${notes.join(" ")}</p>
    ${pieces ? `<div class="player-copy" id="player-copy">
      <button type="button" class="button primary" data-copy-look>${icon("layers")} Try this outfit in the Build Lab</button>
      <p class="mob-detail-note">Opens in the shared build with your current gear, so none of your saved builds change. Save it to a build from there if you want to keep it.</p>
    </div>` : ""}`;
  region._look = look;
  region._player = player.name;
}

/**
 * Opens the outfit in the Build Lab's shared slot, the same place share links open, so trying a look
 * never overwrites a saved build. The current build's gear and stats come along, so the preview shows
 * the outfit on your own character; the shared slot's Save and Discard buttons then keep or drop it.
 */
function copyPlayerLook() {
  const region = $("#player-look");
  const look = region?._look;
  if (!look) return;
  const outfit = {};
  for (const [key, item] of Object.entries(look.outfit)) {
    outfit[key] = { slug: item.slug, name: item.name, image_url: item.image_url, item_type: item.item_type };
    state.itemNames.set(item.slug, item.name);
    if (item.image_url) state.itemImages.set(item.slug, item.image_url);
    if (item.item_type) state.itemTypes.set(item.slug, item.item_type);
  }
  openInSharedSlot({ build: buildFromGuided(), outfit });
  renderSlotBoard(buildFromGuided().equipment);
  $("#detail-dialog").close();
  setTab("build");
  setLoadoutTab("outfit");
  window.scrollTo({ top: 0 });
  toast(`Trying on ${region._player}’s outfit in the shared build`);
}

function initPlayerDialog() {
  const dialog = $("#detail-dialog");
  dialog.addEventListener("click", event => {
    if (event.target.closest("[data-copy-look]")) { copyPlayerLook(); return; }
    const guild = event.target.closest("[data-player-guild]");
    if (guild) { dialog.close(); openGuild(guild.dataset.playerGuild); }
  });
  // Rosters and the leaderboard open the dialog from a player's name or figure.
  for (const selector of ["#guild-detail", "#player-table"]) {
    $(selector).addEventListener("click", event => {
      const button = event.target.closest("[data-player-card]");
      if (button) openPlayerDialog(button.dataset.playerCard);
    });
  }
}

// ---------------------------------------------------------------------------
// Housing playground: design a Mirabella Meadows plot. Pieces sit at pixel positions from the plot's
// top-left corner and snap to a fine grid; garden beds sit on the 32 px tile grid.
// ---------------------------------------------------------------------------

const HOUSING_CATEGORIES = ["Houses", "Decorations", "Fences", "Holiday"];
const HOUSING_MARGIN = 2;        // tiles of the neighborhood shown around the plot
const HOUSING_MARGIN_TOP = 5;    // more behind it, where roofs can reach
const HOUSING_BASE_TILES = 2;    // only this much of a tall piece, its floor, has to be on the plot
const HOUSING_DOOR_TILES = 2;    // open ground a door needs in front of it
const HOUSING_MAX_LAYER = 5;
const HOUSING_MAX_PIECES = 400;
const HOUSING_HISTORY = 100;
const HOUSING_SNAPS = [1, 2, 4, 8, 16, 32]; // pixels

const housingState = {
  data: null, loading: false, pieces: new Map(), crops: new Map(),
  plot: 1,
  layouts: {},                    // plot id -> { pieces: [{ id, x, y, z }] in pixels, beds: ["x,y"], crops: { "x,y": id } }
  shared: null,                   // { plot, layout } while a share link is open; never saved by itself
  snap: 8,                        // the game's own step is not published
  tool: "select", crop: null, armed: null, ghost: null, selected: null, drag: null,
  undo: [], redo: [], search: "", category: "All"
};

function emptyHousingLayout() { return { pieces: [], beds: [], crops: {} }; }

function housingPlot() {
  const id = housingState.shared?.plot ?? housingState.plot;
  return housingState.data.plots.find(plot => plot.id === id) || housingState.data.plots[0];
}

function housingLayout() {
  if (housingState.shared) return housingState.shared.layout;
  return housingState.layouts[housingState.plot] ||= emptyHousingLayout();
}

function housingPlotSize(plot) {
  return { width: plot.columns * housingState.data.tile, height: plot.rows * housingState.data.tile };
}

function housingSpriteUrl(piece) { return `${housingState.data.sprite_base}/${piece.sprite}.png`; }

/** How much of a piece stands on the ground, measured up from its bottom edge. */
function housingBase(piece) { return Math.min(piece.height, HOUSING_BASE_TILES * housingState.data.tile); }

/** The nearest snap position that keeps the piece's floor on the plot; what is above may pass the back edge. */
function snapHousing(piece, x, y, plot = housingPlot()) {
  const { width, height } = housingPlotSize(plot), { snap } = housingState;
  const fit = (value, least, most) => Math.max(Math.ceil(least / snap), Math.min(Math.floor(most / snap), Math.round(value / snap))) * snap || 0;
  return { x: fit(x, 0, width - piece.width), y: fit(y, housingBase(piece) - piece.height, height - piece.height) };
}

function fitsHousingPlot(piece, plot = housingPlot()) {
  const { width, height } = housingPlotSize(plot);
  return piece.width <= width && housingBase(piece) <= height;
}

/** Drops anything unknown, malformed, or outside the plot, so stored and shared layouts are safe to draw. */
function cleanHousingLayout(layout, plot) {
  const { width, height } = housingPlotSize(plot), { tile } = housingState.data;
  const inside = (x, y, w, h) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x + w <= width && y + h <= height;
  const pieces = (Array.isArray(layout?.pieces) ? layout.pieces : []).filter(entry => {
    const piece = housingState.pieces.get(entry?.id);
    return Boolean(piece) && inside(entry.x, entry.y + piece.height - housingBase(piece), piece.width, housingBase(piece));
  }).slice(0, HOUSING_MAX_PIECES).map(({ id, x, y, z }) => ({ id, x, y, z: Number.isInteger(z) ? Math.max(-HOUSING_MAX_LAYER, Math.min(HOUSING_MAX_LAYER, z)) : 0 }));
  const beds = [...new Set(Array.isArray(layout?.beds) ? layout.beds : [])].filter(bed => {
    const match = /^(\d+),(\d+)$/.exec(bed);
    return match && inside(Number(match[1]) * tile, Number(match[2]) * tile, tile, tile);
  }).slice(0, housingState.data.max_beds);
  const crops = Object.fromEntries(beds.filter(bed => housingState.crops.has(layout.crops?.[bed])).map(bed => [bed, layout.crops[bed]]));
  return { pieces, beds, crops };
}

/** Layouts first stored whole tiles, with small sprites centred on their tile's bottom edge. */
function housingTilesToPixels(layout) {
  const { tile } = housingState.data;
  const pieces = (Array.isArray(layout?.pieces) ? layout.pieces : []).filter(entry => housingState.pieces.has(entry?.id)).map(entry => {
    const { width, height } = housingState.pieces.get(entry.id);
    return { ...entry, x: entry.x * tile + Math.floor((Math.ceil(width / tile) * tile - width) / 2), y: (entry.y + Math.ceil(height / tile)) * tile - height };
  });
  return { ...layout, pieces };
}

function storeHousing() {
  if (housingState.shared) return;
  const layouts = Object.fromEntries(Object.entries(housingState.layouts).filter(([, layout]) => layout.pieces.length || layout.beds.length));
  store("housing", JSON.stringify({ unit: "px", snap: housingState.snap, plot: housingState.plot, layouts }));
}

// Share code: version.plot.pieces.beds, all base 36. Pieces are id-x-y-layer (layer offset to stay
// positive); beds are x-y, or x-y-crop when planted. Version 1 placed
// pieces by tile and 2 by pixel; 3 gives the top of their floor, which unlike y is never negative.
function housingRoof(id) {
  const piece = housingState.pieces.get(id);
  return piece ? piece.height - housingBase(piece) : 0;
}

function encodeHousingCode(plotId, layout) {
  const base = value => value.toString(36);
  const pieces = layout.pieces.map(entry => [entry.id, entry.x, entry.y + housingRoof(entry.id), entry.z + HOUSING_MAX_LAYER].map(base).join("-")).join("_");
  const beds = layout.beds.map(bed => [...bed.split(",").map(Number), ...(layout.crops[bed] ? [layout.crops[bed]] : [])].map(base).join("-")).join("_");
  return `3.${base(plotId)}.${pieces}.${beds}`;
}

function decodeHousingCode(code) {
  const parts = String(code).split(".");
  if (parts.length !== 4 || !["1", "2", "3"].includes(parts[0])) throw new Error("This plot link is not valid");
  const plot = housingState.data.plots.find(entry => entry.id === parseInt(parts[1], 36));
  if (!plot) throw new Error("This plot link points to an unknown plot");
  const rows = text => (text ? text.split("_").map(row => row.split("-").map(value => parseInt(value, 36))) : []);
  const layout = {
    pieces: rows(parts[2]).map(([id, x, y, z]) => ({ id, x, y: parts[0] === "3" ? y - housingRoof(id) : y, z: z - HOUSING_MAX_LAYER })),
    beds: rows(parts[3]).map(([x, y]) => `${x},${y}`),
    crops: Object.fromEntries(rows(parts[3]).filter(row => row.length > 2).map(([x, y, crop]) => [`${x},${y}`, crop]))
  };
  return { plot: plot.id, layout: cleanHousingLayout(parts[0] === "1" ? housingTilesToPixels(layout) : layout, plot) };
}

function housingShareUrl() {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("plot", encodeHousingCode(housingPlot().id, housingLayout()));
  url.hash = "housing";
  return url.toString();
}

function clearHousingShareParam() {
  const url = new URL(window.location.href);
  url.searchParams.delete("plot");
  history.replaceState(null, "", url);
}

function snapshotHousing() { return JSON.stringify(housingLayout()); }

function setHousingLayout(layout) {
  if (housingState.shared) housingState.shared.layout = layout;
  else housingState.layouts[housingState.plot] = layout;
}

/** Records the layout as it was before a change. */
function pushHousingUndo(before) {
  if (before === snapshotHousing()) return;
  housingState.undo.push(before);
  if (housingState.undo.length > HOUSING_HISTORY) housingState.undo.shift();
  housingState.redo = [];
  storeHousing();
}

function changeHousing(change) {
  const before = snapshotHousing();
  change(housingLayout());
  pushHousingUndo(before);
  renderHousingPlot();
}

function stepHousingHistory(from, to) {
  if (!housingState[from].length) return;
  housingState[to].push(snapshotHousing());
  setHousingLayout(JSON.parse(housingState[from].pop()));
  housingState.selected = null;
  storeHousing();
  renderHousingPlot();
}

function resetHousingEditing() {
  Object.assign(housingState, { undo: [], redo: [], selected: null, armed: null, ghost: null, drag: null, tool: "select" });
}

/** Pieces and crops in paint order: layer first, then whatever stands further down the plot. */
function housingStandingMarkup(layout, plot) {
  const crops = Object.entries(layout.crops).map(([bed, id]) => {
    const [x, y] = bed.split(",").map(Number);
    return { z: 0, bottom: (y + 1) * housingState.data.tile, markup: housingCropMarkup(housingState.crops.get(id), plot, x, y) };
  });
  const pieces = layout.pieces.map((entry, index) => ({
    z: entry.z,
    bottom: entry.y + housingState.pieces.get(entry.id).height,
    markup: housingSpriteMarkup(entry, plot, `class="housing-piece${index === housingState.selected ? " selected" : ""}" data-housing-index="${index}"`)
  }));
  return [...crops, ...pieces].sort((a, b) => a.z - b.z || a.bottom - b.bottom).map(item => item.markup).join("");
}

/** The fully grown stage: the last of the four squares in a crop's strip. */
function housingGrownCrop(crop, attributes) {
  return `<svg ${attributes} viewBox="${crop.size * 3} 0 ${crop.size} ${crop.size}"><image href="${escapeHtml(`${housingState.data.crop_sprite_base}/${crop.sprite}.png`)}" width="${crop.size * 4}" height="${crop.size}"/></svg>`;
}

function housingCropMarkup(crop, plot, x, y) {
  const tile = housingState.data.tile;
  // Rooted near the bottom of the bed and centred on it; the leaves reach over the tile above.
  const left = plot.x + (x + .5) * tile - crop.size / 2, top = plot.y + (y + 1) * tile - 5 - crop.size;
  return housingGrownCrop(crop, `class="housing-crop" data-housing-crop-at="${x},${y}" x="${left}" y="${top}" width="${crop.size}" height="${crop.size}"`);
}

function housingFloor(entry) {
  const piece = housingState.pieces.get(entry.id), height = housingBase(piece);
  return { x: entry.x, y: entry.y + piece.height - height, width: piece.width, height };
}

/** The ground a house's door needs clear, or null for a piece without a door. */
function housingDoorway(entry) {
  const piece = housingState.pieces.get(entry.id), { tile } = housingState.data;
  return piece.door_x == null ? null : { x: entry.x + piece.door_x - tile / 2, y: entry.y + piece.height, width: tile, height: HOUSING_DOOR_TILES * tile };
}

/** How many floors and beds overlap, and which houses have something in front of their door. */
function housingConflicts(layout) {
  const { tile } = housingState.data;
  const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const boxes = [
    ...layout.pieces.map(housingFloor),
    ...layout.beds.map(bed => { const [x, y] = bed.split(",").map(Number); return { x: x * tile, y: y * tile, width: tile, height: tile }; })
  ];
  return {
    overlaps: boxes.filter((a, index) => boxes.some((b, other) => other !== index && meets(a, b))).length,
    blocked: layout.pieces.filter(entry => { const doorway = housingDoorway(entry); return doorway && boxes.some(box => meets(doorway, box)); })
  };
}

function housingSpriteMarkup(entry, plot, attributes = "") {
  const piece = housingState.pieces.get(entry.id);
  const box = `x="${plot.x + entry.x}" y="${plot.y + entry.y}" width="${piece.width}" height="${piece.height}"`;
  return `<g ${attributes}><rect class="housing-hit" ${box}/><image href="${escapeHtml(housingSpriteUrl(piece))}" ${box}/></g>`;
}

function renderHousingPlot() {
  const { data } = housingState;
  if (!data) return;
  const plot = housingPlot(), layout = housingLayout(), tile = data.tile;
  const margin = HOUSING_MARGIN * tile, top = HOUSING_MARGIN_TOP * tile, width = plot.columns * tile, height = plot.rows * tile;
  const svg = $("#housing-plot");
  svg.setAttribute("viewBox", `${plot.x - margin} ${plot.y - top} ${width + margin * 2} ${height + top + margin}`);
  svg.style.aspectRatio = `${width + margin * 2} / ${height + top + margin}`;
  svg.style.setProperty("--plot-ratio", (width + margin * 2) / (height + top + margin));
  svg.classList.toggle("placing", Boolean(housingState.armed) || housingState.tool === "garden");
  if (!$(".housing-ground", svg)) {
    svg.innerHTML = `<defs><pattern id="housing-grid" patternUnits="userSpaceOnUse" width="${tile}" height="${tile}"><path d="M ${tile} 0 H 0 V ${tile}"/></pattern></defs>
      <image class="housing-ground" href="${escapeHtml(data.map_url)}" x="0" y="0" width="4096" height="3072"/>
      <g class="housing-area"></g><g class="housing-beds"></g><g class="housing-pieces"></g><g class="housing-overlay"></g>`;
    $("#housing-grid", svg).setAttribute("x", plot.x % tile);
    $("#housing-grid", svg).setAttribute("y", plot.y % tile);
  }
  const showGrid = $("#housing-grid-toggle").checked;
  $(".housing-area", svg).innerHTML = `<rect class="housing-border" x="${plot.x}" y="${plot.y}" width="${width}" height="${height}"/>${showGrid ? `<rect fill="url(#housing-grid)" x="${plot.x}" y="${plot.y}" width="${width}" height="${height}"/>` : ""}`;
  $(".housing-beds", svg).innerHTML = layout.beds.map(bed => {
    const [x, y] = bed.split(",").map(Number);
    const left = plot.x + x * tile, top = plot.y + y * tile;
    return `<g class="housing-bed"><rect x="${left + 1}" y="${top + 1}" width="${tile - 2}" height="${tile - 2}" rx="5"/><path d="M ${left + 6} ${top + 10} h 20 M ${left + 6} ${top + 17} h 20 M ${left + 6} ${top + 24} h 20"/></g>`;
  }).join("");
  $(".housing-pieces", svg).innerHTML = housingStandingMarkup(layout, plot);
  renderHousingOverlay();
  renderHousingTools();
  renderHousingSummary();
}

/** The selection outline and the piece about to be placed. Redrawn on its own while the pointer moves. */
function renderHousingOverlay() {
  const plot = housingPlot(), layout = housingLayout();
  const box = (area, className) => area ? `<rect class="${className}" x="${plot.x + area.x}" y="${plot.y + area.y}" width="${area.width}" height="${area.height}"/>` : "";
  const entry = layout.pieces[housingState.selected];
  const { blocked } = housingConflicts(layout);
  let markup = blocked.map(house => box(housingDoorway(house), "housing-doorway blocked")).join("");
  if (entry) markup += box(housingFloor(entry), "housing-floor") + (blocked.includes(entry) ? "" : box(housingDoorway(entry), "housing-doorway"));
  if (entry) {
    const { width, height } = housingState.pieces.get(entry.id);
    markup += `<rect class="housing-selection" x="${plot.x + entry.x}" y="${plot.y + entry.y}" width="${width}" height="${height}"/>`;
  }
  if (housingState.armed && housingState.ghost) {
    const ghost = { id: housingState.armed, ...housingState.ghost };
    markup += box(housingFloor(ghost), "housing-floor") + box(housingDoorway(ghost), "housing-doorway");
  }
  if (housingState.armed && housingState.ghost) markup += housingSpriteMarkup({ id: housingState.armed, ...housingState.ghost }, plot, 'class="housing-ghost"');
  $("#housing-plot .housing-overlay").innerHTML = markup;
}

function renderHousingTools() {
  const layout = housingLayout(), entry = layout.pieces[housingState.selected];
  $$("[data-housing-tool]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.housingTool === housingState.tool && !housingState.armed)));
  $$("[data-housing-piece]").forEach(button => button.setAttribute("aria-pressed", String(Number(button.dataset.housingPiece) === housingState.armed)));
  const disabled = {
    undo: !housingState.undo.length, redo: !housingState.redo.length, clear: !layout.pieces.length && !layout.beds.length,
    duplicate: !entry, delete: !entry, forward: !entry || entry.z >= HOUSING_MAX_LAYER, back: !entry || entry.z <= -HOUSING_MAX_LAYER
  };
  for (const [action, off] of Object.entries(disabled)) $(`[data-housing-action="${action}"]`).disabled = off;
  const gardening = housingState.tool === "garden" && !housingState.armed;
  $("#housing-crops").hidden = !gardening;
  $$("[data-housing-crop]").forEach(button => button.setAttribute("aria-pressed", String((Number(button.dataset.housingCrop) || null) === housingState.crop)));
  const crop = housingState.crops.get(housingState.crop);
  $('[data-housing-action="plant-all"]').disabled = !crop || layout.beds.every(bed => layout.crops[bed] === crop.id);
  const armed = housingState.pieces.get(housingState.armed);
  const hint = armed ? `Placing ${armed.name}: click the plot, or use the arrow keys and Enter. Esc to stop.`
    : crop && gardening ? `Click or drag to plant ${crop.name}. Bare ground gets a bed too. Start on one to pull it up. ${layout.beds.length} of ${housingState.data.max_beds} beds used.`
    : gardening ? `Click or drag to add garden beds, or start on a bed to remove. ${layout.beds.length} of ${housingState.data.max_beds} used.`
    : entry ? `${housingState.pieces.get(entry.id).name} selected: drag it or use the arrow keys. Delete removes it.`
    : "Pick a piece, then click the plot to place it.";
  $("#housing-hint").textContent = hint;
}

function renderHousingSummary() {
  const layout = housingLayout();
  const counts = new Map();
  layout.pieces.forEach((entry, index) => {
    const row = counts.get(entry.id) || { count: 0, first: index };
    row.count += 1;
    counts.set(entry.id, row);
  });
  let coins = 0, level = 0;
  const unknown = [];
  const rows = [...counts].map(([id, row]) => ({ piece: housingState.pieces.get(id), ...row })).sort((a, b) => a.piece.name.localeCompare(b.piece.name));
  for (const { piece, count } of rows) {
    if (piece.coins == null) unknown.push(piece.name);
    else { coins += piece.coins * count; level = Math.max(level, piece.gardening_level || 0); }
  }
  const planted = new Map();
  Object.values(layout.crops).forEach(id => planted.set(id, (planted.get(id) || 0) + 1));
  const crops = housingState.data.crops.filter(crop => planted.has(crop.id)).map(crop => ({ crop, count: planted.get(crop.id) }));
  let seeds = 0;
  for (const { crop, count } of crops) { seeds += crop.seed_coins * count; level = Math.max(level, crop.gardening_level); }
  const { overlaps, blocked } = housingConflicts(layout);
  $("#housing-summary").innerHTML = rows.length || layout.beds.length ? `
    <dl class="housing-totals"><div><dt>Pieces</dt><dd>${layout.pieces.length}</dd></div><div><dt>Garden beds</dt><dd>${layout.beds.length}/${housingState.data.max_beds}</dd></div><div><dt>Gardening level</dt><dd>${level || "–"}</dd></div><div><dt>Crafting coins</dt><dd>${formatValue(coins)}</dd></div>${crops.length ? `<div><dt>Seed coins</dt><dd>${formatValue(seeds)}</dd></div>` : ""}</dl>
    ${overlaps ? `<p class="housing-note">${overlaps} pieces or beds overlap. The game may not allow that.</p>` : ""}
    ${blocked.length ? `<p class="housing-note">Something blocks the door of ${escapeHtml([...new Set(blocked.map(entry => housingState.pieces.get(entry.id).name))].join(", "))}. Doors need ${HOUSING_DOOR_TILES} open tiles in front.</p>` : ""}
    ${unknown.length ? `<p class="housing-note">No crafting cost known for ${escapeHtml(unknown.join(", "))}.</p>` : ""}
    <ul class="housing-placed">${rows.map(({ piece, count, first }) => `<li><button type="button" data-housing-select="${first}"><img src="${escapeHtml(housingSpriteUrl(piece))}" alt="" loading="lazy"><span>${escapeHtml(piece.name)}</span><strong>×${count}</strong></button></li>`).join("")}${crops.map(({ crop, count }) => `<li class="housing-planted">${housingGrownCrop(crop, 'aria-hidden="true"')}<span>${escapeHtml(crop.name)}</span><strong>×${count}</strong></li>`).join("")}</ul>`
    : '<p class="sheet-empty">Nothing placed yet.</p>';
}

function renderHousingPalette() {
  const term = housingState.search.trim().toLowerCase();
  const plot = housingPlot();
  const matches = housingState.data.pieces.filter(piece => (housingState.category === "All" || piece.category === housingState.category) && piece.name.toLowerCase().includes(term));
  $("#housing-palette").innerHTML = matches.map(piece => {
    const fits = fitsHousingPlot(piece, plot);
    const facts = [`${piece.width}×${piece.height}`, piece.gardening_level ? `Lv ${piece.gardening_level}` : ""].filter(Boolean).join(" · ");
    return `<button type="button" class="housing-choice" data-housing-piece="${piece.id}" aria-pressed="${piece.id === housingState.armed}"${fits ? "" : ' disabled title="Too big for this plot"'}><span class="housing-thumb"><img src="${escapeHtml(housingSpriteUrl(piece))}" alt="" loading="lazy" draggable="false"></span><strong>${escapeHtml(piece.name)}</strong><small>${facts}</small></button>`;
  }).join("") || '<p class="sheet-empty">No piece matches that search.</p>';
  $$("[data-housing-category]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.housingCategory === housingState.category)));
}

function renderHousing() {
  const { data, shared } = housingState;
  const select = $("#housing-plot-select");
  select.innerHTML = data.plots.map(plot => {
    const layout = housingState.layouts[plot.id];
    const used = layout && (layout.pieces.length || layout.beds.length);
    return `<option value="${plot.id}">Plot ${plot.id} · ${plot.columns}×${plot.rows}${used ? " · saved" : ""}</option>`;
  }).join("");
  select.value = String(housingPlot().id);
  select.disabled = Boolean(shared);
  $("#housing-shared").hidden = !shared;
  const plots = $("#housing-map");
  plots.innerHTML = `<image href="${escapeHtml(data.map_url)}" width="4096" height="3072"/>${data.plots.map(plot => `<g data-housing-plot="${plot.id}" class="${plot.id === housingPlot().id ? "selected" : ""}"><rect x="${plot.x}" y="${plot.y}" width="${plot.columns * data.tile}" height="${plot.rows * data.tile}"/><text x="${plot.x + plot.columns * data.tile / 2}" y="${plot.y + plot.rows * data.tile / 2}">${plot.id}</text></g>`).join("")}`;
  renderHousingPalette();
  renderHousingPlot();
}

function selectHousingPlot(id) {
  if (housingState.shared || id === housingState.plot || !housingState.data.plots.some(plot => plot.id === id)) return;
  housingState.plot = id;
  resetHousingEditing();
  storeHousing();
  renderHousing();
}

function armHousingPiece(id, { keyboard = false } = {}) {
  housingState.armed = housingState.armed === id && !keyboard ? null : id;
  housingState.tool = "select";
  housingState.selected = null;
  housingState.ghost = null;
  if (housingState.armed && keyboard) {
    const piece = housingState.pieces.get(id), { width, height } = housingPlotSize(housingPlot());
    housingState.ghost = snapHousing(piece, (width - piece.width) / 2, (height - piece.height) / 2);
    $("#housing-plot").focus({ preventScroll: true });
  }
  renderHousingPlot();
}

function placeHousingPiece() {
  const { armed, ghost } = housingState;
  if (!armed || !ghost) return;
  if (housingLayout().pieces.length >= HOUSING_MAX_PIECES) { toast(`A layout holds up to ${HOUSING_MAX_PIECES} pieces`); return; }
  // Clicking twice on one spot should not stack two copies of the same piece.
  if (housingLayout().pieces.some(entry => entry.id === armed && entry.x === ghost.x && entry.y === ghost.y)) return;
  changeHousing(layout => layout.pieces.push({ id: armed, x: ghost.x, y: ghost.y, z: 0 }));
}

function housingAction(action) {
  const { selected } = housingState;
  const entry = housingLayout().pieces[selected];
  if (action === "undo") stepHousingHistory("undo", "redo");
  else if (action === "redo") stepHousingHistory("redo", "undo");
  else if (action === "clear") openHousingDialog("clear");
  else if (action === "plant-all") changeHousing(layout => { for (const bed of layout.beds) layout.crops[bed] = housingState.crop; });
  else if (action === "share") {
    const url = housingShareUrl(), field = $("#housing-share-url");
    field.value = url;
    field.hidden = false;
    copyText(url, field).then(() => toast("Plot link copied"), () => toast("Copy the link from the box"));
  } else if (!entry) return;
  else if (action === "delete") {
    housingState.selected = null;
    changeHousing(layout => layout.pieces.splice(selected, 1));
  } else if (action === "duplicate") {
    if (housingLayout().pieces.length >= HOUSING_MAX_PIECES) return;
    const { width, height } = housingState.pieces.get(entry.id), plot = housingPlotSize(housingPlot());
    // Flush beside the original, so fences join up; below it, or on top of it, when there is no room.
    const spot = entry.x + width * 2 <= plot.width ? { x: entry.x + width } : entry.y + height * 2 <= plot.height ? { y: entry.y + height } : {};
    housingState.selected = housingLayout().pieces.length;
    changeHousing(layout => layout.pieces.push({ ...entry, ...spot }));
  } else if (action === "forward" || action === "back") {
    changeHousing(() => { entry.z = Math.max(-HOUSING_MAX_LAYER, Math.min(HOUSING_MAX_LAYER, entry.z + (action === "forward" ? 1 : -1))); });
  }
}

function openHousingDialog(action) {
  const dialog = $("#housing-dialog");
  dialog.returnValue = "";
  dialog.dataset.action = action;
  const plot = housingPlot().id;
  $("#housing-dialog-title").textContent = action === "clear" ? "Clear this plot?" : `Replace your plot ${plot}?`;
  $("#housing-dialog-message").textContent = action === "clear" ? "Every piece and garden bed is removed. You can still undo it." : `You already have a layout saved on plot ${plot}. Saving the shared one replaces it.`;
  $("#housing-dialog-confirm").textContent = action === "clear" ? "Clear plot" : "Replace";
  dialog.showModal();
}

function closeSharedHousing(save) {
  const { plot, layout } = housingState.shared;
  housingState.shared = null;
  if (save) { housingState.plot = plot; housingState.layouts[plot] = layout; }
  resetHousingEditing();
  storeHousing();
  clearHousingShareParam();
  renderHousing();
  if (save) toast(`Saved to plot ${plot}`);
}

/** The pointer in pixels from the plot's corner; it can lie outside the plot. */
function housingPointAt(event) {
  const svg = $("#housing-plot"), matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  const plot = housingPlot();
  return { x: point.x - plot.x, y: point.y - plot.y };
}

function moveHousingGhost(event) {
  const at = housingPointAt(event), piece = housingState.pieces.get(housingState.armed);
  if (!at || !piece) return;
  const next = snapHousing(piece, at.x - piece.width / 2, at.y - piece.height / 2);
  if (housingState.ghost?.x === next.x && housingState.ghost?.y === next.y) return;
  housingState.ghost = next;
  renderHousingOverlay();
}

function paintHousingBed(event) {
  const at = housingPointAt(event), plot = housingPlot(), layout = housingLayout(), { drag } = housingState;
  const x = Math.floor(at.x / housingState.data.tile), y = Math.floor(at.y / housingState.data.tile);
  if (x < 0 || y < 0 || x >= plot.columns || y >= plot.rows) return;
  const key = `${x},${y}`, index = layout.beds.indexOf(key);
  const { crop } = housingState;
  // With a crop chosen, starting on that crop pulls it up; otherwise starting on a bed removes the bed.
  drag.erase ??= crop ? layout.crops[key] === crop : index >= 0;
  if (drag.erase && crop) {
    if (layout.crops[key] !== crop) return;
    delete layout.crops[key];
  } else if (drag.erase && index >= 0) {
    layout.beds.splice(index, 1);
    delete layout.crops[key];
  } else if (!drag.erase && index < 0) {
    if (layout.beds.length >= housingState.data.max_beds) {
      if (!drag.warned) toast(`A plot holds up to ${housingState.data.max_beds} garden beds`);
      drag.warned = true;
      return;
    }
    layout.beds.push(key);
    if (crop) layout.crops[key] = crop;
  } else if (!drag.erase && crop && layout.crops[key] !== crop) layout.crops[key] = crop;
  else return;
  renderHousingPlot();
}

function initHousingPlotControls() {
  const svg = $("#housing-plot");
  svg.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !housingState.data || housingState.drag) return;
    svg.focus({ preventScroll: true });
    if (housingState.armed) { moveHousingGhost(event); placeHousingPiece(); return; }
    const before = snapshotHousing();
    if (housingState.tool === "garden") {
      housingState.drag = { kind: "beds", pointer: event.pointerId, before };
      svg.setPointerCapture(event.pointerId);
      paintHousingBed(event);
      return;
    }
    const target = event.target.closest("[data-housing-index]");
    housingState.selected = target ? Number(target.dataset.housingIndex) : null;
    if (target) {
      const at = housingPointAt(event), entry = housingLayout().pieces[housingState.selected];
      housingState.drag = { kind: "piece", pointer: event.pointerId, before, dx: at.x - entry.x, dy: at.y - entry.y };
      svg.setPointerCapture(event.pointerId);
    }
    renderHousingPlot();
  });
  svg.addEventListener("pointermove", event => {
    if (!housingState.data) return;
    if (housingState.armed) { moveHousingGhost(event); return; }
    const { drag } = housingState;
    if (!drag || drag.pointer !== event.pointerId) return;
    if (drag.kind === "beds") { paintHousingBed(event); return; }
    const entry = housingLayout().pieces[housingState.selected], at = housingPointAt(event);
    const next = snapHousing(housingState.pieces.get(entry.id), at.x - drag.dx, at.y - drag.dy);
    if (next.x === entry.x && next.y === entry.y) return;
    Object.assign(entry, next);
    renderHousingPlot();
  });
  const end = event => {
    const { drag } = housingState;
    if (!drag || drag.pointer !== event.pointerId) return;
    housingState.drag = null;
    pushHousingUndo(drag.before);
    renderHousingTools();
  };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
  svg.addEventListener("pointerleave", () => {
    if (housingState.armed && housingState.ghost) { housingState.ghost = null; renderHousingOverlay(); }
  });
  svg.addEventListener("keydown", event => {
    if (!housingState.data || housingState.drag) return;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const entry = housingLayout().pieces[housingState.selected];
    if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      housingAction(event.key.toLowerCase() === "y" || event.shiftKey ? "redo" : "undo");
    } else if (event.ctrlKey || event.metaKey || event.altKey) return;
    else if (move && housingState.armed) {
      event.preventDefault();
      const ghost = housingState.ghost || { x: 0, y: 0 };
      housingState.ghost = snapHousing(housingState.pieces.get(housingState.armed), ghost.x + move[0] * housingState.snap, ghost.y + move[1] * housingState.snap);
      renderHousingOverlay();
    } else if (move && entry) {
      event.preventDefault();
      changeHousing(() => Object.assign(entry, snapHousing(housingState.pieces.get(entry.id), entry.x + move[0] * housingState.snap, entry.y + move[1] * housingState.snap)));
    } else if (event.key === "Enter" && housingState.armed) {
      event.preventDefault();
      placeHousingPiece();
    } else if ((event.key === "Delete" || event.key === "Backspace") && entry) {
      event.preventDefault();
      housingAction("delete");
    } else if (event.key.toLowerCase() === "d" && entry) housingAction("duplicate");
  });
}

function initHousing() {
  initHousingPlotControls();
  $("#panel-housing").addEventListener("keydown", event => {
    if (event.key !== "Escape" || !housingState.data) return;
    if (event.target.id === "housing-search" && event.target.value) return;
    Object.assign(housingState, { armed: null, ghost: null, selected: null, tool: "select" });
    renderHousingPlot();
  });
  const palette = $("#housing-palette");
  let paletteDrag = null;
  palette.addEventListener("click", event => {
    const button = event.target.closest("[data-housing-piece]");
    if (button) armHousingPiece(Number(button.dataset.housingPiece), { keyboard: event.detail === 0 });
  });
  // With a mouse, a piece can also be dragged straight from the list onto the plot.
  palette.addEventListener("pointerdown", event => {
    const button = event.target.closest("[data-housing-piece]");
    if (button && !button.disabled && event.button === 0 && event.pointerType === "mouse") paletteDrag = { id: Number(button.dataset.housingPiece), x: event.clientX, y: event.clientY, active: false };
  });
  window.addEventListener("pointermove", event => {
    if (!paletteDrag) return;
    if (!paletteDrag.active && Math.hypot(event.clientX - paletteDrag.x, event.clientY - paletteDrag.y) > 6) {
      paletteDrag.active = true;
      if (housingState.armed !== paletteDrag.id) armHousingPiece(paletteDrag.id);
    }
  });
  window.addEventListener("pointerup", event => {
    const drag = paletteDrag;
    paletteDrag = null;
    if (!drag?.active) return;
    if (event.target.closest?.("#housing-plot")) { moveHousingGhost(event); placeHousingPiece(); }
    Object.assign(housingState, { armed: null, ghost: null });
    renderHousingPlot();
    // Releasing on the button it started from still fires a click, which would arm the piece again.
    if (event.target.closest?.("#housing-palette")) window.addEventListener("click", click => click.stopPropagation(), { capture: true, once: true });
  });
  $("#housing-search").addEventListener("input", event => { housingState.search = event.target.value; if (housingState.data) renderHousingPalette(); });
  $("#housing-plot-select").addEventListener("change", event => selectHousingPlot(Number(event.target.value)));
  $("#housing-map").addEventListener("click", event => {
    const plot = event.target.closest("[data-housing-plot]");
    if (plot) selectHousingPlot(Number(plot.dataset.housingPlot));
  });
  $("#housing-grid-toggle").addEventListener("change", renderHousingPlot);
  $("#housing-snap").addEventListener("change", event => { housingState.snap = Number(event.target.value); storeHousing(); });
  $("#panel-housing").addEventListener("click", event => {
    if (!housingState.data) return;
    const category = event.target.closest("[data-housing-category]");
    if (category) { housingState.category = category.dataset.housingCategory; renderHousingPalette(); return; }
    const tool = event.target.closest("[data-housing-tool]");
    if (tool) { Object.assign(housingState, { tool: tool.dataset.housingTool, armed: null, ghost: null, selected: null }); renderHousingPlot(); return; }
    const crop = event.target.closest("[data-housing-crop]");
    if (crop) { housingState.crop = Number(crop.dataset.housingCrop) || null; renderHousingTools(); return; }
    const action = event.target.closest("[data-housing-action]");
    if (action) { housingAction(action.dataset.housingAction); return; }
    const placed = event.target.closest("[data-housing-select]");
    if (placed) {
      Object.assign(housingState, { selected: Number(placed.dataset.housingSelect), armed: null, ghost: null, tool: "select" });
      $("#housing-plot").focus({ preventScroll: true });
      renderHousingPlot();
    }
  });
  $("#housing-shared-save").addEventListener("click", () => {
    const existing = housingState.layouts[housingState.shared.plot];
    if (existing && (existing.pieces.length || existing.beds.length)) openHousingDialog("replace");
    else closeSharedHousing(true);
  });
  $("#housing-shared-close").addEventListener("click", () => closeSharedHousing(false));
  const dialog = $("#housing-dialog");
  $$("[data-close-housing-dialog]").forEach(button => button.addEventListener("click", () => dialog.close("cancel")));
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "confirm") return;
    if (dialog.dataset.action === "replace") { closeSharedHousing(true); return; }
    housingState.selected = null;
    changeHousing(layout => { Object.assign(layout, emptyHousingLayout()); });
  });
}

async function loadHousing() {
  if (housingState.data || housingState.loading) return;
  housingState.loading = true;
  const failure = $("#housing-error");
  failure.hidden = true;
  try {
    const data = await api("/api/housing");
    housingState.data = data;
    housingState.pieces = new Map(data.pieces.map(piece => [piece.id, piece]));
    housingState.crops = new Map(data.crops.map(crop => [crop.id, crop]));
    let saved = null;
    try { saved = JSON.parse(readStored("housing", null)); } catch { /* Start fresh when the saved layouts are unreadable. */ }
    for (const plot of data.plots) {
      if (saved?.layouts?.[plot.id]) housingState.layouts[plot.id] = cleanHousingLayout(saved.unit === "px" ? saved.layouts[plot.id] : housingTilesToPixels(saved.layouts[plot.id]), plot);
    }
    if (HOUSING_SNAPS.includes(saved?.snap)) housingState.snap = saved.snap;
    $("#housing-snap").innerHTML = HOUSING_SNAPS.map(step => `<option value="${step}">${step} px${step === data.tile ? " (garden grid)" : ""}</option>`).join("");
    $("#housing-snap").value = String(housingState.snap);
    if (data.plots.some(plot => plot.id === saved?.plot)) housingState.plot = saved.plot;
    const code = new URL(window.location.href).searchParams.get("plot");
    if (code) {
      try { housingState.shared = decodeHousingCode(code); }
      catch (error) { toast(error.message); clearHousingShareParam(); }
    }
    $("#housing-categories").innerHTML = ["All", ...HOUSING_CATEGORIES].map(name => `<button type="button" data-housing-category="${name}" aria-pressed="${name === "All"}">${name}</button>`).join("");
    $("#housing-crop-choices").innerHTML = `<button type="button" data-housing-crop="" aria-pressed="true">Empty bed</button>` + data.crops.map(crop => `<button type="button" data-housing-crop="${crop.id}" aria-pressed="false" title="Gardening ${crop.gardening_level} · ${formatValue(crop.seed_coins)} coins per seed">${housingGrownCrop(crop, 'aria-hidden="true"')}${escapeHtml(crop.name)}</button>`).join("");
    renderHousing();
    $("#housing-workspace").hidden = false;
  } catch (error) {
    failure.textContent = `Could not load housing: ${error.message}`;
    failure.hidden = false;
  } finally {
    housingState.loading = false;
  }
}

async function init() {
  initThemeSwitcher();
  initDisplayMenu();
  initFishing();
  initZones();
  initAchievements();
  initHousing();
  initGuilds();
  initPlayers();
  initPlayerDialog();
  initYokouMode();
  initTabs();
  initExplorer();
  initBuildComparison();
  await initEditors();
  initGrindingMode();
  initDialog();
  initGameTooltips();
  initSuggestionBox();
  initSharedBuilds();
  initOverview();
  loadSummary();
}

document.addEventListener("DOMContentLoaded", init);
