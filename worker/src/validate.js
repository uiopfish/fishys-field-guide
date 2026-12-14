// Validation for shared builds. Everything a visitor sends is untrusted: this module accepts only
// the site's own version 2 build codes, re-encodes them canonically, and checks every item and
// skill ID against the game data the site was built from. Free text is limited to a short,
// allow-listed character set so nothing stored can carry markup, links, or invisible characters.
// It has no Worker-specific dependencies, so the Node test suite exercises the exact same code.

export const BUILD_CODE_VERSION = 2;
export const MAX_BUILD_CODE_LENGTH = 4_096;
// The game's level caps, matching MAX_LEVEL in web/app.js. Uncapped "fun" builds are not shareable.
export const MAX_LEVEL = { spawn: 60, rebirth: 100, ascension: 120 };
export const NAME_MAX_LENGTH = 40;
export const AUTHOR_MAX_LENGTH = 24;

// Index order must match BUILD_CODE_* and DATABASE_OUTFIT_SLOTS in web/app.js.
export const PROGRESSIONS = ["spawn", "rebirth", "ascension"];
const EQUIPMENT_SLOT_COUNT = 22;
const ACTIVE_ROLE_COUNT = 3;
const OUTFIT_SLOT_COUNT = 10;
const MAX_EQUIPMENT_ENTRIES = 64;
const MAX_SKILLS = 32;
const MAX_ACTIVE_EFFECTS = 32;
const MAX_U32 = 4_294_967_295;

// Letters and numbers from any script, spaces, and a little punctuation. No angle brackets,
// slashes, colons (so no URLs), quotes, control, zero-width or bidirectional-override characters.
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} '\-_.,!?&()+#%]*$/u;
const AUTHOR_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} \-_.]*$/u;

export class ValidationError extends Error {}

function fail(message) { throw new ValidationError(message); }

function integer(value, label, minimum = 0, maximum = MAX_U32) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    fail(`${label} is out of range`);
  }
  return value;
}

function array(value, label, maximumLength) {
  if (!Array.isArray(value) || value.length > maximumLength) fail(`${label} is invalid`);
  return value;
}

function allocationBudget(level, progression) {
  const base = level * 2;
  if (progression === "spawn") return base;
  const rebirth = base + Math.floor(level / 4);
  return progression === "ascension" ? rebirth + Math.max(0, level - 100) * 20 : rebirth;
}

function decodeBase64Url(value) {
  if (typeof value !== "string" || !value || value.length > MAX_BUILD_CODE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    fail("Build code is not valid");
  }
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
  } catch {
    fail("Build code is not valid");
  }
}

export function encodeBase64Url(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

// Returns { code, level, progression, itemCount } with the code rebuilt from validated numbers only.
export function validateBuildCode(code, known) {
  let payload;
  try { payload = JSON.parse(decodeBase64Url(code)); }
  catch (error) { if (error instanceof ValidationError) throw error; fail("Build code is not valid"); }
  if (!Array.isArray(payload) || payload[0] !== BUILD_CODE_VERSION || payload.length < 10 || payload.length > 12) {
    fail("Only builds made in the Build Lab can be shared");
  }
  const progressionCode = integer(payload[2], "Progression", 0, PROGRESSIONS.length - 1);
  const progression = PROGRESSIONS[progressionCode];
  const level = integer(payload[1], "Level", 1, MAX_U32);
  if (level > MAX_LEVEL[progression]) fail(`Level ${level} is above the ${progression} cap of ${MAX_LEVEL[progression]}, so it can't be shared`);
  const allocated = [3, 4, 5, 6].map(index => integer(payload[index], "Attribute points", 0, MAX_U32));
  if (allocated.reduce((sum, value) => sum + value, 0) > allocationBudget(level, progression)) {
    fail("Build spends more attribute points than its level allows");
  }

  const equipment = array(payload[7], "Equipment", MAX_EQUIPMENT_ENTRIES * 3);
  if (equipment.length % 3 !== 0) fail("Equipment is invalid");
  const seenSlots = new Set();
  const canonicalEquipment = [];
  for (let index = 0; index < equipment.length; index += 3) {
    const slot = integer(equipment[index], "Equipment slot", 0, EQUIPMENT_SLOT_COUNT - 1);
    const slotIndex = integer(equipment[index + 1], "Equipment slot index", 0, 7);
    const itemId = integer(equipment[index + 2], "Item ID");
    if (!known.items.has(itemId)) fail(`Item ${itemId} does not exist`);
    const key = `${slot}:${slotIndex}`;
    if (seenSlots.has(key)) fail("An equipment slot is used twice");
    seenSlots.add(key);
    canonicalEquipment.push(slot, slotIndex, itemId);
  }

  const skills = array(payload[8], "Skills", MAX_SKILLS).map(value => {
    const id = integer(value, "Skill ID");
    if (!known.skills.has(id)) fail(`Skill ${id} does not exist`);
    return id;
  });

  const effects = array(payload[9], "Active skills", MAX_ACTIVE_EFFECTS * 2);
  if (effects.length % 2 !== 0) fail("Active skills are invalid");
  const canonicalEffects = [];
  for (let index = 0; index < effects.length; index += 2) {
    const role = integer(effects[index], "Active skill role", 0, ACTIVE_ROLE_COUNT - 1);
    const id = integer(effects[index + 1], "Skill ID");
    if (!known.skills.has(id)) fail(`Skill ${id} does not exist`);
    canonicalEffects.push(role, id);
  }

  const canonical = [BUILD_CODE_VERSION, level, progressionCode, ...allocated, canonicalEquipment, skills, canonicalEffects];
  const notoriety = payload.length > 10 && payload[10] != null ? integer(payload[10], "Faction notoriety") : null;
  const guild = payload.length > 11 && payload[11] != null ? integer(payload[11], "Guild level") : null;
  if (notoriety != null || guild != null) canonical.push(notoriety);
  if (guild != null) canonical.push(guild);

  return { code: encodeBase64Url(JSON.stringify(canonical)), level, progression, itemCount: canonicalEquipment.length / 3 };
}

// Outfit pieces as [outfitSlotCode, itemId] pairs, returned sorted and de-duplicated by slot.
export function validateOutfit(value, known) {
  if (value == null) return [];
  const pairs = array(value, "Outfit", OUTFIT_SLOT_COUNT);
  const seen = new Set();
  return pairs.map(pair => {
    if (!Array.isArray(pair) || pair.length !== 2) fail("Outfit is invalid");
    const slot = integer(pair[0], "Outfit slot", 0, OUTFIT_SLOT_COUNT - 1);
    const itemId = integer(pair[1], "Outfit item ID");
    if (!known.items.has(itemId)) fail(`Outfit item ${itemId} does not exist`);
    if (seen.has(slot)) fail("An outfit slot is used twice");
    seen.add(slot);
    return [slot, itemId];
  }).sort((left, right) => left[0] - right[0]);
}

// Optional text: returns null for blank input, otherwise the tidied value, or throws.
export function cleanText(value, { label, maximum, pattern, blocked = [] }) {
  if (value == null) return null;
  if (typeof value !== "string") fail(`${label} is invalid`);
  const text = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (!text) return null;
  if ([...text].length > maximum) fail(`${label} must be ${maximum} characters or fewer`);
  if (!pattern.test(text)) fail(`${label} can only use letters, numbers, spaces, and simple punctuation`);
  const folded = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  if (blocked.some(word => word && folded.includes(word))) fail(`${label} is not allowed`);
  return text;
}

export function cleanName(value, blocked) {
  return cleanText(value, { label: "Build name", maximum: NAME_MAX_LENGTH, pattern: NAME_PATTERN, blocked });
}

export function cleanAuthor(value, blocked) {
  return cleanText(value, { label: "Username", maximum: AUTHOR_MAX_LENGTH, pattern: AUTHOR_PATTERN, blocked });
}

export function parseBlockedWords(setting) {
  return String(setting || "").split(",").map(word => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
}

export function knownIds(source) {
  return { items: new Set(source.items), skills: new Set(source.skills) };
}
