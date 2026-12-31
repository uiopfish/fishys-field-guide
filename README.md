# Fantasy Online 2 DPS & Grinding Calculator

A data-backed character-build, combat, and farming calculator for [Fantasy Online 2](https://fantasyonline2.com/). The application combines a Rust calculation engine, a responsive browser interface, WebAssembly support for static hosting, and a resumable collection pipeline for data from the [Fantasy Online 2 Player Database](https://db.fantasyonline2.com/).

**Web app:** https://uiopfish.github.io/fishys-field-guide/

The calculator can inspect and share character builds, derive confirmed combat stats, compare grinding routes, and explore the underlying item, skill, set, mob, drop, and economy data. Unknown mechanics remain explicit instead of being replaced with guessed formulas.

## Table of contents

- [Features](#features)
- [Web application](#web-application)
- [Commands](#commands)
- [Static GitHub Pages deployment](#static-github-pages-deployment)
- [Suggestion box](#suggestion-box)
- [Character build inspection](#character-build-inspection)
- [Combat-cycle assumptions](#combat-cycle-assumptions)
- [Grinding estimates](#grinding-estimates)
- [Data sources and refresh](#data-sources-and-refresh)
- [Mob snapshots](#mob-snapshots)
- [Bulk collection](#bulk-collection)
- [Coverage and limitations](#coverage-and-limitations)
- [Zones](#zones)
- [Achievements](#achievements)
- [Fishing](#fishing)
- [Dataset validation](#dataset-validation)
- [SQLite query database](#sqlite-query-database)
- [Validation](#validation)

## Features

- Browser-based Build Lab with equipment, implant, buff, morph, pet, and skill selection
- Live build validation and inspectable derived-stat breakdowns
- Expected-event combat-cycle estimates used by Grinding
- Grinding leaderboards and route comparisons for gold, pure coin drops, and faction XP per hour
- Fishing tab: rod/line/hook/tackle/bait loadouts, total Fishing Power, zone maps with numbered spots, per-spot catch lists, best-bait hints, and a searchable fish index (community-sourced spot data)
- Searchable explorer for items, mobs, skills, item sets, NPCs, quests, crafting recipes, zones, and achievements
- Portable build import/export, compact numeric-ID build codes/share URLs, Fantasy Online 2 Database v4 interoperability, legacy-code compatibility, and browser-local workspace persistence
- Serverless WebAssembly deployment with no hosted API or database
- Native Rust CLI, local HTTP application, data validation, scraping, and SQLite export tools

## Web application

Use the hosted calculator at https://uiopfish.github.io/fishys-field-guide/ or start the native local application with:

```sh
cargo run -- serve
```

Then open http://127.0.0.1:8787. A custom bind address can be supplied with `cargo run -- serve 127.0.0.1:9000`. Keep the default loopback binding unless you intentionally want other machines to reach the unauthenticated local API.

The same dependency-free frontend runs through WebAssembly on GitHub Pages or is embedded into the native Rust server. It provides:

- Archive dashboard with live dataset counts
- Searchable, paginated explorer for items, mobs, skills, item sets, NPCs, quests, crafting recipes, zones, and achievements. NPC, quest, and recipe dialogs link to each other, to mobs, and to items; item dialogs list where the item is sold, dropped, crafted, given as a quest reward, used as an ingredient, or collected for a quest. Zones and achievements open their own tabs
- Mob details backed by the tracked normalized dataset; raw source evidence remains outside the web application
- Shared, browser-persisted character build workspace
- Build inspection and validation
- Build-vs-build and equipment-swap comparisons with signed, colour-coded deltas

- Single-target grinding estimates
- Multi-route grinding comparisons
- Responsive layouts, persistent desktop-only Yokou Mode, keyboard-accessible navigation, loading/error states, and reduced-motion support

Guided forms are the default workflow: progression and attribute inputs, visual equipment and active-effect slot boards, required-level-sorted item/skill pickers, Grinding-owned combat assumptions, route policies, and consumable-cost rows. Fresh builds start at level 1 with 20 base points in every attribute and zero allocated points. Available, assigned, and unassigned allocation points update immediately from the Spawn/Rebirth/Ascension budget formulas. Guided allocation inputs cannot fall below zero or exceed the remaining budget; lowering level or progression trims excess allocations, while negative equipment modifiers may still reduce an inspected final attribute below its base value of 20. Displayed attribute totals start at base 20 plus allocations, then refresh with item/set totals from automatic server inspection. Clicking an equipment, outfit, or implant slot opens a searchable picker restricted to compatible item categories, with requirements and detail links. The six-slot Implants tab appears only for Ascension builds and uses the game's designated Brain, Heart, Left Arm, Right Arm, Left Leg, and Right Leg positions. Implant pickers and build validation enforce the body-part category from each item's typed `implant_slot`, derived from its published description; an implant cannot be equipped into another body-part slot. Build validation is live and debounced: level, progression, allocations, equipment, skills, active roles, imported JSON, and slot changes automatically refresh validation and stat breakdowns without an Inspect button. `sacred-gauntlet-implant-1492` is classified as Left Arm from its published “Implant for your Left Arm.” description, not from its slug. All 68 current implants have exactly one description-backed designated slot. Outfit choices are cosmetic, persist locally, and do not enter combat calculations. Advanced JSON panels remain available for exact schema editing and troubleshooting. Character builds can be downloaded or imported as portable JSON files, encoded into compact versioned build codes, or shared through `?build=...#build` URLs. Native version 2 codes store level/progression, allocated attributes, slot/index/item-ID triples, selected skill IDs, active role/skill-ID pairs, and optional faction/guild values. The same field also accepts canonical Fantasy Online 2 Database `v4.` codes and complete `/build/{identifier}` links; database-compatible exports transfer progression, attributes, equipment, implants, and cosmetic outfits, while native codes remain the lossless format for calculator-only skills, active effects, and faction/guild progression values. Numeric IDs resolve against the shipped catalog in either native or WebAssembly mode, while existing verbose version 1 codes remain loadable. All workspaces and the desktop-only Yokou Mode density preference persist locally in the browser.

The build result is a dedicated character sheet rather than a generic metric sample. It shows confirmed maximum Health and Energy from total post-equipment attributes, raw Armor, Attack Power when final-attribute leadership is unambiguous, basic-attack panel damage, attack interval, bounded two-second out-of-combat Health/Energy Regen candidates, a base/allocated/gear/set/total attribute table, direct modifiers, active set tiers, selected skills, validation errors, and unresolved mechanics. Basic-attack damage per hit uses total Attack Power, the weapon's unbuffed base attack interval, weapon damage, and equipped implant Damage; attack-speed buffs affect attack frequency and DPS without reducing damage per hit. Skill/buff/pet periodic regeneration remains separately effect-defined and always active for the effect duration. The all-source Crit soft cap and piecewise Dodge rule are active; the conflicting level-103 Crit screenshot reading and equipment-regeneration interaction remain documented rather than hidden.

The Build Lab estimates what the equipped build costs: each item is priced at its player-market median (or its last recorded sale when no median exists), or at an NPC shop's gold price when that is cheaper or the market has none. Guild Shop items such as the Crown of Ruin (50,000,000) use the Guild Shop price when nothing else prices them; gem prices are not counted as coins. The card shows the gear (stat items) cost and the outfit cost separately, and their total, so a player copying the whole look and one who only wants the stat items both get a number; outfit items are priced the same way through `POST /api/items/prices`. A per-item breakdown (with each price's source) appears under the active set, and items with no price at all (drops, quest rewards, untradeable gear) are listed but not counted. Build comparisons show the gear cost difference as a delta chip.

The Build Lab can compare builds and equipment directly on the character sheet. A comparison has a Build A (baseline) and a Build B (shown on the sheet). **Pin as baseline** snapshots the current build as Build A, so later edits to the live Build B appear as small inline delta chips beside every changed sheet value: derived-stat tiles, points, allocated/gear/set/buff/total attribute cells, direct modifiers, top attack skills, and validation counts. Chips are green when better and red when worse (attack interval and validation errors count lower as better), uncoloured for neutral values such as level and allocations, and absent when a value is unchanged; unresolved or non-numeric changes show “—” rather than an invented zero. Each chip shows Build A's value on hover or focus and in screen-reader text. A slim status bar names both builds, counts better and worse values, and offers **Swap A/B**, **Change…**, and **Clear**. **Compare builds…** (or **Compare with code…** in the advanced panel) opens a dialog where Build A can be the pinned snapshot, the current build, or a pasted build code, and Build B the live current build or a code; native v1/v2 codes, share URLs, and Fantasy Online 2 Database `v4.` codes or `/build/` links are accepted, invalid codes are reported inline, and code builds never replace the workspace unless **Load B into workspace** is chosen (**View current build** returns to the workspace sheet). Comparison state persists locally. In equipment and implant pickers, **Compare** previews swapping a candidate into the slot: it inspects the build with the candidate substituted and shows key-stat tiles with the same chips, other changed values, any new validation errors, and compact equipped → candidate item stat differences (absent stat bonuses count as no bonus), with a one-click equip. Hovering or focusing a candidate in those pickers also turns its item tooltip into a quick comparison: a “vs equipped” header, a signed chip on each stat, requirement, and price line (bonuses the candidate lacks appear as dimmed 0 lines with a red chip; absent damage or requirements stay “—”), and a lazily loaded Build impact row for DPS, Attack Power, Armor, Health, and Crit computed by the same cached swap inspection. Empty slots show bonuses as gains, and tooltips elsewhere are unchanged. All comparisons reuse `/api/build/inspect` and work in native and WebAssembly mode.

The Build Lab keeps five loadouts (builds 1–5, like the game) plus a **Shared** slot. Opening a share link, or pressing **Load build code**, always opens the build in the Shared slot, so your five loadouts are never replaced. **Save to loadout…** copies the shared build, its outfit, and its grinding skill picks into a build you choose (replacing a used one only after a warning) and clears the Shared slot; the same dialog can discard it. The Shared slot is hidden while empty.

Read-only/list APIs include `/api/summary`, `/api/items`, `/api/mobs`, `/api/skills`, `/api/item-sets`, `/api/npcs`, `/api/quests`, and `/api/recipes`, with `search`, `offset`, and `limit` query parameters. Calculator APIs are `/api/build/inspect`, `/api/grind/{mob-slug}`, `/api/grind/compare`, and `/api/grind/leaderboard`. Requests are limited to 2 MiB. Native startup reads the tracked normalized snapshots, including `data/mobs.json`; it does not load the separate raw mob archive.

## Commands

```sh
cargo run -- item crystal-dragon-legs-1355
cargo run -- skill vampiric-blade-77
cargo run -- item-set crystal-dragon-14
cargo run -- item-sets
cargo run -- items-audit
cargo run -- items
cargo run -- skills
cargo run -- mobs
cargo run -- normalize-data
cargo run -- validate-data
cargo run -- build-db
cargo run -- build-web-bundle
cargo run -- assemble-pages
cargo run -- inspect-build path/to/build.json

cargo run -- grind path/to/build.json <mob-slug> path/to/grinding-assumptions.json
cargo run -- grind-compare path/to/build.json path/to/comparison.json
cargo run -- serve
```

`item-sets` writes `data/item-sets.json`. `items-audit` reads that dataset and fetches its distinct item slugs into `data/item-audit.json`, without replacing the full item dataset.

## Static GitHub Pages deployment

The same API contracts and Rust calculations can run entirely in the browser through WebAssembly. `build-web-bundle` combines the already-normalized authoritative snapshots into `web/data/app-data.v1.json` without destructively compacting mob records. The generated file currently uses bundle schema version 2 and is about 4.56 MiB for all 3,612 items, 21 sets, 371 skills, and 470 mobs. `scripts/build-pages.sh` compiles the browser-safe Rust library, generates the JavaScript WebAssembly bindings, and then runs `assemble-pages` to build `dist/`. Because GitHub Pages lets browsers cache files for ten minutes under fixed names, `assemble-pages` adds a content hash (`?v=…`) to every asset URL (stylesheet, script, WebAssembly bindings and binary, and data bundle), so a visitor can never pair a new page with a stale cached file; it therefore expects `dist/pkg/` to exist. Pages never includes or downloads `data/mobs.raw.jsonl.gz`; the resulting site makes no requests to its own `/api` and needs no server, billing account, database, or paid service. Item icons and the character preview load from the Fantasy Online 2 art server.

After a data import (see [Data sources and refresh](#data-sources-and-refresh)), refresh and validate the deployment data with:

```sh
cargo run -- normalize-data
cargo run -- validate-data
cargo run -- build-web-bundle
./scripts/build-pages.sh
```

The workflow in `.github/workflows/pages.yml` deploys `dist/` through GitHub Pages. See `docs/deployment.md` for one-time repository setup, local testing, update procedures, and the no-billing guarantees and limitations.

## Suggestion box

The header's **Suggest** button opens a form (topic, message, optional name) that visitors can use without any account. Submissions go through [Web3Forms](https://web3forms.com), a free form-to-email service, to a dedicated inbox; the address never appears in the site. Each email also records which tab the visitor had open, and a hidden honeypot field filters simple bots.

The button stays hidden until an access key is set. To turn it on, request a key at web3forms.com with the dedicated inbox address, then paste it into `SUGGESTION_ACCESS_KEY` near the bottom of `web/app.js`. The key is public by design: it can only send mail to that one inbox. If the free tier's monthly limit is reached, or the key is rotated, the form shows an error and keeps the visitor's draft.

## Character build inspection

`inspect-build` validates a JSON character build against the item, set, and skill snapshots and prints an inspectable breakdown. Builds contain level, progression, allocated attributes, typed equipment slots, selected skill slugs, and optional active skill roles:

```json
{
  "level": 60,
  "progression": "spawn",
  "allocated": {
    "stamina": 0,
    "strength": 0,
    "agility": 100,
    "intellect": 0
  },
  "equipment": [],
  "skills": ["alienated-92"],
  "active_skill_effects": [
    { "skill_slug": "alienated-92", "role": "morph" }
  ],
  "faction_notoriety": null,
  "guild_level": null
}
```

Valid active roles are `buff`, `pet`, and `morph`. The guided Build Lab uses five equipment-style buff slots and one pet slot; picker results show each skill's rank. At most five buffs and one pet may be active, and pets require Rebirth or Ascension progression. A role must reference a selected skill with a matching typed effect component. Active buffs, morphs, and pets may be externally supplied (another player, or another loadout of the same character that summons the pet and switches back), so their attribute requirements are not imposed on the receiving build; their level requirements still apply. Attack skills still require the build's current attributes, where the stats of active morphs and the active pet count toward those self-cast requirements. Typed attribute, Armor, Attack Power, Crit, Max Health, Max Energy, and strongest attack-speed modifiers from active effects are included in derived stats. Active Crit shares the same all-source 80% soft cap as gear and set Crit. Periodic regeneration remains effect-defined, while movement speed and damage absorption are not folded into combat estimates.

The output separates `item_stats`, `set_bonus_stats`, `requirement_attributes`, `self_cast_attributes`, and post-set `final_attributes`. Item attribute requirements are informational because Fantasy Online 2 permits overequipping with temporary stats; level, progression, faction, and guild restrictions remain validated. Locally cast attack-skill attribute requirements use `self_cast_attributes`: `requirement_attributes` plus the attribute modifiers of active morphs and the active pet; whether active set bonuses may satisfy them is not confirmed. Indexed slots preserve repeated equipment without inventing maximum ring/implant counts. Exact repeated-slot limits, two-handed/off-hand exclusion, and skill-slot limits are therefore not yet enforced.

## Combat-cycle assumptions

Grinding uses the tested encounter engine internally to resolve combat-cycle duration, survival, and expected damage. The standalone Encounter tab/API/CLI is intentionally not exposed; mechanics that are not confirmed remain explicit Grinding inputs rather than being inferred:

```json
{
  "assume_player_survives": false,
  "simultaneous_event_order": "player_first",
  "expected_noncritical_player_hit": 8.0,
  "player_crit_percent": 6.43,
  "player_attack_interval_seconds": 1.6,
  "player_max_health": 684.0,
  "player_dodge_percent": 5.0,
  "expected_post_mitigation_mob_hit": null,
  "energy": {
    "initial_energy": 760.0,
    "net_cost_per_second": 0.0
  }
}
```

Basic-attack integers are uniformly distributed across the inclusive panel range and mobs do not reduce outgoing player damage, so Build Lab supplies `expected_noncritical_player_hit` as the range midpoint. For incoming attacks, the model uses the midpoint of the published mob-damage range and applies `damage × (200 + level × 50) / ((200 + level × 50) + Armor)`. Dodge then determines the landed probability. `expected_post_mitigation_mob_hit` remains an optional advanced override. Setting `assume_player_survives` to `true` explicitly skips all incoming damage; it is a fallback rather than the default. Energy is optional and uses a scenario-supplied net cost per second.

The web Grinding tab automatically reuses safely derived values from the current Build Lab inspection, including midpoint basic damage, maximum Health, attack interval, Crit, Dodge, level, and Armor. The server and CLI overwrite any client-supplied defense context with the inspected build values. There are no manual combat inputs: every web grinding estimate (leaderboard, single route, comparison, and the mob dialog's expected gold) takes its combat stats from the current build and always assumes the player survives, so incoming damage, regen recovery, and extra recovery/respawn waits are not added. The spawn cap always applies and seasonal mobs are always included. The model applies the confirmed chained Crit expectation, attack intervals, incoming Dodge probability, and immediate opening player hit. `simultaneous_event_order` must be `player_first` or `mob_first` and explicitly controls equal attack timestamps. It reports expected damage per attack, analytical outgoing/incoming DPS and time to kill, plus an expected-damage event timeline with attack counts, elapsed time, defeat outcome, remaining health, and optional energy sustainability. The timeline resolves expected damage rather than random individual rolls; mob debuffs, skill rotations, healing, regeneration ticks, absorption, movement, latency, and recovery are not modeled.

## Grinding estimates

The web Grinding tab ranks every eligible mob, 50 per page (the leaderboard API accepts `offset` and `limit`, capped at 50). It evaluates every published drop profile for every eligible mob, keeps each mob's best route, and can rank by known gold per hour, pure published coin drops per hour, or faction XP per hour. Mining, unlocking, and wood-cutting targets are excluded using typed required-weapon metadata. Mobs located in the once-daily Crablands and Pirate Shores instances are also excluded from leaderboards because they cannot support repeatable farming, while remaining available in the archive and explicit single-route calculations. The explicit normalized `boss_candidate` boolean is derived solely from the archived source's `achievement-boss-` marker and is used to exclude likely bosses; this classification remains heuristic. The leaderboard assumes the player survives, uses the current build's output plus selected attack skills, and only adds a configurable travel time per kill. Leaderboard gold/hour is a known-value subtotal: published coin income plus drops with a known probability and selected price; unknown drop values contribute zero. Detailed single-route estimates retain strict null propagation. Clicking the Gold/h, Pure coins/h, or Faction XP/h table heading reruns the leaderboard using that ordering.

`grind` extends an encounter scenario with one location-specific drop profile and explicit cycle/economy policies:

```json
{
  "encounter": {
    "assume_player_survives": false,
    "simultaneous_event_order": "player_first",
    "expected_noncritical_player_hit": 8.0,
    "player_crit_percent": 6.43,
    "player_attack_interval_seconds": 1.6,
    "player_max_health": 684.0,
    "player_dodge_percent": 5.0,
    "expected_post_mitigation_mob_hit": null,
    "energy": null
  },
  "drop_profile_index": 0,
  "travel_seconds_per_kill": 1.0,
  "recovery_seconds_per_kill": 2.0,
  "respawn_wait_seconds_per_kill": 5.0,
  "coin_expectation_model": "midpoint_of_published_range",
  "drop_quantity_model": "one_per_successful_roll",
  "price_model": "shop",
  "recently_sold_threshold_multiplier": 3.0,
  "consumables": [
    {
      "label": "Potion",
      "expected_quantity_per_kill": 0.25,
      "unit_cost": 100.0
    }
  ]
}
```

Each successful independent drop roll always contributes one item and one loot click; legacy quantity-model values remain accepted in saved JSON but are normalized to `one_per_successful_roll`. The guided UI exposes `shop` and `shop_or_recently_sold`. Hybrid valuation uses the recently-sold observation only when it is at least `recently_sold_threshold_multiplier × shop_price` (default `3`); otherwise it uses shop value. If no shop price exists, hybrid mode uses a recently-sold observation when available. Legacy price models remain deserializable for compatibility. Missing roll probabilities, item links, or selected prices propagate to `null` detailed totals rather than zero. Repeated drop rolls remain separate. Expected loot clicks/hour is the sum of successful-roll expectations per kill times kills/hour; an active maximum-click filter excludes routes with unknown clicks as well as routes above the limit.

Kills/hour uses encounter time plus the explicit travel, recovery, and respawn-wait inputs. An opening one-shot has zero combat-cycle time because attack timing resets on kill. When the full cycle is zero, the selected profile's published map-spawn count automatically supplies the finite `spawn count × 120 kills/hour` rate; positive-duration routes retain the optional cap. Market and recently-sold values remain observations rather than guaranteed proceeds. Consumables use explicit expected quantities and unit costs and are subtracted from gross coins-plus-items to produce net value per kill/hour.

Boss detection is currently a bounded heuristic, not typed boss metadata. Actual boss/miniboss spawn timers, including the reported 10+ minute Gamer's Right Hand respawn, still need authoritative data before those targets can be ranked reliably.

`grind-compare` accepts one build and multiple complete grinding targets:

```json
{
  "ranking_metric": "expected_net_value_per_hour",
  "targets": [
    {
      "mob_slug": "angry-skele-8",
      "assumptions": {
        "encounter": {
          "assume_player_survives": false,
          "simultaneous_event_order": "player_first",
          "expected_noncritical_player_hit": 8.0,
          "player_crit_percent": 6.43,
          "player_attack_interval_seconds": 1.6,
          "player_max_health": 684.0,
          "player_dodge_percent": 5.0,
          "expected_post_mitigation_mob_hit": null,
          "energy": null
        },
        "drop_profile_index": 0,
        "travel_seconds_per_kill": 1.0,
        "recovery_seconds_per_kill": 2.0,
        "respawn_wait_seconds_per_kill": 5.0,
        "coin_expectation_model": "midpoint_of_published_range",
        "drop_quantity_model": "one_per_successful_roll",
        "price_model": "shop",
        "consumables": []
      }
    }
  ]
}
```

Ranking metrics are `kills_per_hour`, `expected_coins_per_hour`, `expected_item_value_per_hour`, `expected_gross_value_per_hour`, and `expected_net_value_per_hour`. Each target has independent combat, location, downtime, valuation, and consumable assumptions; drop quantity is fixed at one item per successful roll. Targets with unknown selected metrics or invalid scenarios remain unranked with their null/error details preserved; they are never assigned a zero value.

## Data sources and refresh

Items, item sets, and skills come from the official Fantasy Online 2 data API (`https://data.fantasyonline2.com/api`). `scripts/import-official-api.py` discovers records by asking for id ranges in batches of 100, one request every 1.5 seconds, until several batches in a row come back empty (about 50 requests in all). It caches the raw responses in `data/official-api/` (gitignored) and converts them into the same normalized `data/items.json`, `data/item-sets.json`, and `data/skills.json` the app already reads. Slugs follow the player database's rule (lowercase English name, punctuation dropped, spaces to dashes, then `-<id>`), so build codes, share links, and saved builds keep working. A short exclusion list drops internal records such as developer test gear. Run it with `--offline` to convert the cached responses without any request, and `--write` to replace the files.

The API has no mob map-spawn counts, zone or global drops, debuffs, or second locations, which Grinding needs. Mobs therefore still come from the player database (`cargo run -- mobs`); the importer only refreshes the combat stats (level, Health, damage, attack speed, faction XP) of mobs already in the snapshot, leaves mobs in seasonal zones to `scripts/refresh-seasonal-mobs.py`, and reports API-only mobs instead of adding them without location data.

Some skills were once rebuilt from teaching-item text (`data/skills-supplemental.json`) because the player database had no record for them. The API publishes most of them as canonical skills, so `scripts/rebuild-supplemental-skills.py` retires those entries; the web app rewrites the retired slugs and build-code ids to the canonical skills when a build is loaded.

The **Refresh game data** workflow (`.github/workflows/data-refresh.yml`) runs the whole refresh by hand from the Actions tab: API import, supplemental skills, seasonal mobs, `validate-data`, `build-web-bundle`, and `cargo test`, then a pull request with the changes. Its "Re-collect mob locations and drops" option scrapes mobs from the player database first. Opening the pull request needs "Allow GitHub Actions to create and approve pull requests" under Settings → Actions → General.

## Mob snapshots

`cargo run -- mob <slug>` fetches and prints one normalized mob. `cargo run -- mobs` discovers all mob index pages and, after a complete pass, publishes four outputs using the same resumable runner as items and skills: normalized `data/mobs.json`, raw `data/mobs.raw.jsonl.gz`, tracked `data/mobs.provenance.json`, and `data/mobs.scrape-report.json`.

The standalone model in `src/mobs.rs` stores combat stats, attack intervals in milliseconds, explicit non-attacking status, faction XP, aggression, weapon restrictions, debuffs, zone links, location-specific drop profiles, and an explicit `boss_candidate` boolean. Drop profiles retain solo coin ranges, displayed drop percentages, maximum quantities, published map-spawn counts, and ordered independent rolls. Repeated rolls must not be deduplicated. `boss_candidate` is derived solely from the raw archive's `achievement-boss-` marker; it is a bounded heuristic, not an authoritative boss classification.

The tracked `data/mobs.json` is the normalized 470-record application dataset, about 2.5 MiB. It contains no source HTML, raw tables, or raw cells. Lossless source evidence is written separately as gzip-compressed JSON Lines in `data/mobs.raw.jsonl.gz`, currently about 5.8 MiB. That archive is gitignored: collection creates it locally, but the repository and GitHub Pages do not publish it, and this project does not claim it is uploaded as a release asset. Retain or back it up separately when future reparsing or source inspection matters.

The tracked `data/mobs.provenance.json` records the record count, paths, archive format, and SHA-256 checksums of both the normalized snapshot and the exact raw archive produced by the same collection. It lets a locally retained archive be verified, but it is not a substitute for the archive itself. The derived SQLite database provides indexed relational tables for mobs, locations, drop profiles, rolls, items, skills, and price observations. Native startup, SQLite import, and the web-bundle build all read normalized `data/mobs.json`; the raw archive is evidence for later parsing rather than an application input.

## Bulk collection

`items`, `skills`, `mobs`, and `items-audit` checkpoint successful records to their corresponding `*.partial.jsonl` files. Rerun the same command to resume an incomplete run; already checkpointed slugs are skipped. Do not run concurrent copies of the same command.

Final application datasets are replaced only when all discovered records succeed. A completed checkpoint is removed; running again after completion starts a new collection. Failed runs return a nonzero exit status and leave the old final dataset intact. Reports are written to `*.scrape-report.json` at the end of a pass. Interrupted passes retain successful checkpoint records but may not have an updated report. On a successful `mobs` pass, the collector publishes the normalized snapshot, gzip JSONL raw archive, provenance manifest, and report together as the collection outputs.

Item and skill discovery follows pagination links rather than fixed page counts. Requests are sequential, with delays between detail/index requests, bounded HTTP timeouts, and exponential retries for transient failures.

Checkpoint schemas must match the current code. Archive incompatible checkpoints before restarting after a schema change; do not silently fill absent data with invented defaults. `data/skills.legacy.partial.jsonl` preserves the initial partial scrape, and `data/items.legacy.json` preserves the earlier item snapshot.

## Coverage and limitations

Successful fetching does not imply every game mechanic is typed or verified. Items retain unfamiliar tooltip lines in `unparsed_tooltip_lines`, with occurrence counts in the scrape report. Skill effects retain their effect type and raw details; requirements retain their raw values alongside optional numeric amounts. Skill quick facts are also preserved. Durations and cooldown values are normalized to seconds, including milliseconds and instant casts.

`normalize-data` upgrades the saved item, optional item-audit, and skill snapshots offline using the current parsers. Each output is atomically replaced (the group is not a multi-file transaction). Run it without concurrent collection commands. Recognized item lines move into typed fields; skill descriptions remain intact alongside derived `components`. Repeated normalization does not duplicate components. It writes current coverage to `data/normalization-report.json`; existing scrape reports remain historical reports of the original fetch.

The current 3,612-item snapshot includes the published item description and artwork URL for every item. Typed item data includes designated implant slots, flat damage bonuses (separate from weapon damage ranges), cast-time reduction, health/energy regeneration and maxima, Ascension, and guild requirements. Skill components cover direct amounts/ranges, periodic resource changes, timed stat modifiers, threat multipliers, teleport, and pet/morph markers. Range endpoints retain the source values without assuming an inclusive maximum. Modifier values retain DB units; normalization does not establish scaling, stacking, or target semantics.

The current normalized snapshots retain one energy-transfer skill description as untyped data. Fishing is a separate activity with its own equipment: its 244 `Fishing Gear` items (115 fish, 31 baits, 31 rods, 7 lines, 30 hooks, 30 tackle) carry a typed `fishing` object (Fishing Power, Line Strength, Fishing Level, rod regions, and the `[REGION BAIT]` description tag). They never enter combat build calculations; the separate Fishing tab uses them instead (see [Fishing](#fishing)). Cosmetic rod/pole outfits remain ordinary Main hand outfits. Unknown effect fragments become explicit `Unknown` components rather than being silently discarded. Review `data/normalization-report.json` before using these records in damage calculations.

The item parser uses the tooltip container and item-type line, the semantic description class prefix, and Open Graph artwork metadata. A clean unknown-line report is not proof that the site exposes all game mechanics. Skill/debuff effect semantics and game-wide damage rules still need calculator implementation.

## Zones

The Zones tab shows every zone's map with a marker for each mob spawn area and NPC, plus the zone entry point. The map zooms (scroll, double-click, the +/− buttons, or pinch) and pans by dragging; zoomed out, markers are coloured dots, and zoomed in they become the mob's or NPC's front-facing sprite (the standing frame of its 3×4 sprite sheet). Markers that would overlap on screen are spread side by side around their shared position, and sprites are only downloaded once someone zooms in far enough to see them. Below the map come the zone's mobs (level, HP, damage, behaviour; click one for its stats and drops) and every NPC in the zone, tagged with its shop, crafting, and quest counts. Clicking an NPC (in the list or on the map) opens its sprite, shop stock and prices (faction shops show the faction rank each item needs, ordered by rank), crafting recipes (result, ingredients, coin cost, craft time), and quests. Zones are listed in the order players reach them: by the median level of their mobs (level requirements are missing on several late zones, and most zones list a stray level-1 mob), instances by their level requirement, then side zones with fewer than three mobs, then zones without mobs. Clicking a mob opens its sprite, combat stats, zones, coin range, and item drops with chances. Hovering a mob or NPC highlights it on the map, the zone list can be searched by zone, mob, or NPC name, and the selected zone and map layers are remembered in the browser.

`data/zones.json` is built by a stdlib-only script:

```sh
python3 -I scripts/import-zones.py            # build from cached responses (no requests when cached)
python3 -I scripts/import-zones.py --refresh  # re-download everything
```

- Zones and NPCs come from the official data API (`/zones` and `/npcs`, one batched request each). Shop prices use the API's buy (`vsp`) and sell (`vbp`) values; the sell value matches `shop_price` in `data/items.json`. The API's currency flag (`vsc`) is 0 for gold, 1 for gems (lockpicks, battle passes), and 2 for the Guild Shop's currency; prices show as gold, gems, or "gold (guild)". Quests carry their level, XP, gold, objective (a kill or collect target linked to our mob or item data), and reward items.
- Faction shop items carry their requirement in the API's `sr` field as a faction id and points (`fid`, `fxp`); the rank name (Friendly 3,000, Decorated 10,000, Revered 20,000, Glorified 35,000, Exalted 70,000, Venerated 140,000) comes from the faction achievements, which use the same thresholds for every faction.
- Crafting recipes come from the player database's recipe browser index (one JSON file, found through `/recipes`, listing all 735 reachable recipes). An NPC is a crafter when its API record has a crafting table (`ct`); its recipes are the ones that name it as a station in its zone. Ingredient names are read from each recipe's search text, which names an ingredient once per item instance the recipe consumes, and matched to our item data. Stackable ingredients are consumed in full stacks, so the amount shown is instances × stack size (Iron Ore Chunk: 2 stacks of 5 Iron Ore = 10); stack sizes come from the official API (`/items?ids=`, one batched request, field `ss`). Where two items share an ingredient's name (Ice Crystal, Shadow Essence), the recipe's own page is fetched (31 pages, cached) to see which item it links. Conversion recipes titled "<item> and <item> Outfit" list both results. Seasonal stations (Holiday Isle) and the Isle of Coal crafter have no reachable recipes listed.
- Map images and mob spawn areas come from the player database: its `/zones` index, each zone's `/map` page, and that page's marker SVG. The SVG's mob regions (rectangles linked to `/mobs/<slug>`) are the spawn/wander areas, and its NPC markers (linked to `/npcs/<slug>-<id>`) place each API NPC in its zone, since API NPC records carry no zone id.
- Coordinates are stored in map-image pixels with the origin at the top left. The API counts NPC and entry-point y upwards, so the importer flips it (`height - y`).
- Requests are spaced at least 3 seconds apart, retried at most three times, and every response is cached under `data/official-api/` (git-ignored), so rebuilding makes no requests. A full refresh is about 70 requests, almost all to the player database.
- The Housing tab lays out any of the 29 Mirabella Meadows plots with the game's own sprites (`data/housing.json`, built by `scripts/import-housing.py`). Plot sizes were measured from the zone map. Garden beds sit on the 32 px grid; pieces snap to a finer one (8 px by default, adjustable, because the game's own step is not published); only the bottom two tiles of a tall piece have to be on the plot, and a house door needs two open tiles in front (`door_x` was read off the sprites). The game's exact footprints, overlap rules, garden bed size, and where a crop stands on its bed are not published, so overlaps are flagged rather than blocked. The Cottage has no known sprite and is left out. Layouts stay in the browser; share links carry the whole layout.
- Five zones have no player-database page (Dino Playground, Ascension's Peak, Ascension's Forge, Guild Warfare Hub, Mirabella Meadows), so they have no map, spawn areas, or placed NPCs; 72 API NPCs are not on any zone map. Map images and portraits load from the game's art and database servers, not from this site.

## Achievements

The Achievements tab is a checklist of all 561 achievements (5,610 points), grouped by category, with factions and unique-fish waters in their own groups. Tick what you have earned; progress is saved in this browser only, and a short progress code (under "Back up or move your progress") copies it to another browser. Loading a code only adds ticks, so an old code never removes progress. Every group can be collapsed (remembered in the browser). Factions and fishing waters are in game-id order, which is the order players meet them. Boss and mob-tab achievements are grouped by the mob's zone (the zone with the most spawn areas for it, else the first zone that lists it), zones in the same order as the Zones tab, and sorted by mob level within each zone. Each zone group links to its map, and each mob links to its stats and drops and to any other zones it is found in.

`data/achievements.json` comes from one request to the official data API's `/achievements`, cached under `data/official-api/`:

```sh
python3 -I scripts/import-achievements.py            # build from the cached response
python3 -I scripts/import-achievements.py --refresh  # re-download it
```

Three mob achievements (McForgeGuy's boss kill and mob tab, and Angry Molten Slime's mob tab) target Ascension's Forge mobs that are live in game but that the player database lists as "historical" without locations or drops, so they are not in `data/mobs.json`. The importer fetches their official API records (one more cached request) and keeps their slug, level, Health, damage, attack speed, coins, sprite, zone id, and spawn drops (the API's `d` field is [item id, chance percent] pairs). They are grouped under Ascension's Forge, listed in that zone's mobs on the Zones tab (searchable, counted in its levels), and their mob dialog is built from that record; it notes that the API has no zone or global drops.

## Fishing

The public database archives fishing items but not fishing spots, catch tables, or bait preferences. `data/fishing.json` is imported from a fo2-tracker export of what the game server sends (kept in `data/community/`), using a stdlib-only script:

```sh
python3 -I scripts/import-fishing-tracker.py data/community/fo2-fishing-2026-12-05.json          # dry run
python3 -I scripts/import-fishing-tracker.py data/community/fo2-fishing-2026-12-05.json --write  # write
```

The export gives each fish's water type, minimum Fishing Power, baits, XP, and donation value (exported under the mislabelled `rarityTier` field), and each spot's exact map position and bait options. Every bait option identifies exactly one fish, so spot catch tables are complete: a spot holds 7 of its water type's fish, determined by its spot type. Harvest and Fishmas waters are tagged as event-only. Fish missing from `data/items.json` (the Fishmas fish as of 2026-12-05) are skipped and listed until the next database rescan; zones without a stored database map (Holiday Isle) are skipped too.

The earlier source, a player-maintained [community fishing spreadsheet](https://docs.google.com/spreadsheets/d/1uzrGhNeOy2khCoT2j-Y0-hiya7ESe_MhE3UDr0RE9iY), can still be imported (it overwrites the tracker data):

```sh
curl -sSL -o /tmp/fishing.xlsx 'https://docs.google.com/spreadsheets/d/1uzrGhNeOy2khCoT2j-Y0-hiya7ESe_MhE3UDr0RE9iY/export?format=xlsx'
python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx          # dry run
python3 -I scripts/import-fishing-sheet.py /tmp/fishing.xlsx --write  # update data and maps
cargo run --release -- build-web-bundle
```

The `Import community fishing sheet` workflow (`.github/workflows/fishing-sheet.yml`) runs this import when started by hand from the Actions tab; its daily schedule is paused while the tracker export is the source. An unchanged sheet changes nothing; a changed sheet that passes validation is committed to `main` with a rebuilt bundle and triggers the Pages deploy; a sheet edit that fails validation fails the run (GitHub emails the failure) and the site keeps the last good data. Spots without a map position appear as run annotations.

Every fish and bait must resolve to an archived `Fishing Gear` item (known sheet typos live in the script's `NAME_ALIASES`), and the server/bundle re-validate regions and bait tags on load. Spot columns with no ticked fish are stored as `recorded: false` and shown as not recorded, never as empty spots. Sheet zone codes map to database zones as DW → Driftwood, CC → Crab Coast, MC → Mirabella Cove, CoD → Cave of Despair, FN → Frozen North, CL → Crablantis, IU → Infested Undercity; each sheet screenshot aligns with that zone's database map, which confirms the mapping.

The Fishing tab draws the public database's zone maps (hot-linked from `db.fantasyonline2.com/game/maps/content/`) with numbered SVG markers. Spot positions live in `data/fishing-spot-positions.json` as database-map pixels and are merged by the importer. They were produced by `scripts/locate-fishing-spots.py`, which aligns each sheet screenshot onto the database map (feature matching with a scale + offset fit, or open-water mask matching for crowded screenshots), snaps each hint in `data/fishing-spot-hints.json` to the sheet's drawn marker, and converts it. That script is developer tooling and needs `numpy` and `opencv-python-headless`; see its docstring for the extract → locate → import steps. If the database renames a map image (the URL carries a content hash), update its URL in the positions file.

`src/fishing.rs` evaluates a loadout (`POST /api/fishing/evaluate`): total Fishing Power is the sum of rod, line, hook, tackle, and bait, and a fish is catchable when the rod covers its region, the bait is one it takes, and the total meets its published minimum power. Line Strength is displayed but unused, and catch odds and bite timing are unknown, so no catches/hour or gold/hour is estimated.

## Dataset validation

`cargo run -- validate-data` reads the current item, skill, set, and mob snapshots without modifying them, then atomically writes `data/validation-report.json`. Confirmed structural or relationship errors produce a nonzero exit status after the report is written; coverage warnings do not fail the command.

Checks include duplicate/malformed identities, drop-to-item, set-piece-to-item and debuff-to-skill links, zone consistency, numeric bounds and timing, explicit missing/null/zero/no-timing states, retained unknown fields, and a conservative legacy-item comparison. Repeated independent drop rolls are valid and are not summed or deduplicated.

The current snapshot has zero confirmed validation errors. Warnings remain for explicitly unlisted mob debuffs, set thresholds above the number of distinct listed pieces, ambiguous duplicate names in the slugless legacy snapshot, fishing tooltip data, and one untyped energy-transfer effect.

The project roadmap is recorded in `docs/roadmap.md`. Confirmed rules, unresolved formulas, sources, and the measurement plan are maintained in `docs/mechanics.md`; calculator code must not silently replace those unknowns with guesses.

## SQLite query database

`cargo run -- build-db` rebuilds `data/fo2.sqlite` from the four authoritative normalized JSON snapshots. SQLite is derived output and is gitignored; deleting it does not affect those tracked snapshots. The separate gitignored mob raw archive is not required for rebuilding SQLite and must be retained independently if its source evidence is needed.

The importer uses schema version 4, one transaction, source-dataset provenance, foreign keys, checked numeric conversion, count verification, `foreign_key_check`, and `integrity_check`. It builds and verifies a unique sibling temporary database before atomically replacing the previous database, so failed rebuilds preserve the last good copy.

The normalized schema covers item descriptions, artwork URLs, typed implant slots, separate price observations, item sets, skill facts/requirements/effects/components, mob combat and debuffs, zones and locations, location-specific drop profiles, drops, ordered independent rolls, and the explicit mob boss-candidate field. It imports normalized `data/mobs.json` and excludes the separate raw archive. Useful views include `item_prices`, `mob_item_drops`, and `mob_combat`.

Price kinds are `market`, `recently_sold`, and `shop`; none imply a guaranteed future sale. Published map-spawn counts remain separate from the derived 30-second throughput cap, and repeated drop rolls remain separate records.

Example:

```sh
sqlite3 -readonly data/fo2.sqlite \
  "SELECT mob_name, item_label, solo_chance_at_least_one_percent FROM mob_item_drops LIMIT 10;"
```

## Validation

```sh
cargo fmt --check
cargo check --offline
cargo test --offline
```

Offline tests cover parser formats, pagination, retry classification, checkpoint recovery/resume, and atomic publication. They do not replace live coverage review.
