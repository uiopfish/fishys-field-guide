//! Zones, their maps, mob spawn areas, NPCs, shops, quests, and crafting recipes (`data/zones.json`,
//! built by `scripts/import-zones.py`). Every coordinate is in map-image pixels
//! with the origin at the top left.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::db::Item;
use crate::mobs::Mob;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ZoneData {
    pub source: String,
    pub coordinates: String,
    pub zones: Vec<Zone>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Zone {
    pub id: u32,
    /// Matches the player-database zone links stored on mobs (`/zones/<slug>`).
    pub slug: String,
    pub name: String,
    pub level_requirement: u32,
    pub instanced: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub spawn: Point,
    pub map_url: Option<String>,
    pub mob_spawns: Vec<MobSpawn>,
    pub npcs: Vec<Npc>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Point {
    pub x: Option<i64>,
    pub y: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct MobSpawn {
    pub mob_slug: String,
    pub image_url: Option<String>,
    /// Spawn/wander areas; a single spawn point is a tiny box.
    pub areas: Vec<Area>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Area {
    pub x: i64,
    pub y: i64,
    pub width: i64,
    pub height: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Npc {
    pub id: u32,
    pub name: String,
    pub sprite: Option<String>,
    pub x: Option<i64>,
    pub y: Option<i64>,
    pub shop: Option<Shop>,
    pub quests: Vec<Quest>,
    /// Set for NPCs with a crafting table; `recipes` is empty for stations the
    /// player database lists no reachable recipes for (seasonal ones).
    #[serde(default)]
    pub crafting: Option<Crafting>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Crafting {
    #[serde(rename = "type")]
    pub craft_type: Option<String>,
    pub recipes: Vec<Recipe>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Recipe {
    pub name: String,
    pub results: Vec<RecipeItem>,
    pub icon_url: Option<String>,
    /// How many of each result one craft makes.
    pub quantity: u32,
    pub cost: Option<u64>,
    pub minutes: Option<u64>,
    pub finish_gems: Option<u64>,
    /// `None` when the import could not read them.
    pub ingredients: Option<Vec<Ingredient>>,
    pub url: String,
}

/// A recipe ingredient: `instances` items, each a full stack of `stack_size`
/// for stackable items, so `quantity` units in all.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Ingredient {
    pub name: String,
    pub item_slug: Option<String>,
    pub instances: u32,
    pub stack_size: Option<u32>,
    pub quantity: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RecipeItem {
    pub name: String,
    pub item_slug: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Shop {
    pub name: Option<String>,
    pub items: Vec<ShopItem>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ShopItem {
    pub item_id: u32,
    pub item_slug: Option<String>,
    pub name: String,
    /// What the shop charges.
    pub buy_price: Option<u64>,
    /// "gold", or "special" for a non-gold currency.
    /// "gold", "gems", or "guild" (the Guild Shop\'s currency).
    pub buy_currency: String,
    /// What the shop pays for the item, when it buys it for gold.
    pub sell_price: Option<u64>,
    /// Faction standing needed to buy the item, for faction shops.
    #[serde(default)]
    pub faction_requirement: Option<FactionRequirement>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FactionRequirement {
    pub faction: Option<String>,
    /// The rank reached at `points`, e.g. "Friendly" at 3,000.
    pub rank: Option<String>,
    pub points: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Quest {
    pub id: u32,
    pub title: Option<String>,
    pub summary: Option<String>,
    pub level: Option<u32>,
    pub repeatable: bool,
    pub xp: Option<u64>,
    pub gold: Option<u64>,
    pub objective: Option<QuestObjective>,
    pub reward_items: Vec<QuestReward>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct QuestObjective {
    /// "kill" or "collect".
    pub kind: String,
    pub slug: Option<String>,
    pub name: Option<String>,
    pub count: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct QuestReward {
    pub slug: Option<String>,
    pub name: Option<String>,
}

/// Checks that zone slugs are unique and that every linked mob and item exists.
pub fn validate(data: &ZoneData, items: &[Item], mobs: &[Mob]) -> Result<(), String> {
    let item_slugs: BTreeSet<&str> = items.iter().map(|item| item.slug.as_str()).collect();
    let mob_slugs: BTreeSet<&str> = mobs.iter().map(|mob| mob.slug.as_str()).collect();
    let mut zone_slugs = BTreeSet::new();
    for zone in &data.zones {
        if !zone_slugs.insert(zone.slug.as_str()) {
            return Err(format!("duplicate zone slug {}", zone.slug));
        }
        for spawn in &zone.mob_spawns {
            if !mob_slugs.contains(spawn.mob_slug.as_str()) {
                return Err(format!("{}: unknown mob {}", zone.slug, spawn.mob_slug));
            }
        }
        for npc in &zone.npcs {
            let shop_slugs = npc
                .shop
                .iter()
                .flat_map(|shop| &shop.items)
                .filter_map(|item| item.item_slug.as_deref());
            let reward_slugs = npc
                .quests
                .iter()
                .flat_map(|quest| &quest.reward_items)
                .filter_map(|reward| reward.slug.as_deref());
            let recipe_slugs = npc
                .crafting
                .iter()
                .flat_map(|crafting| &crafting.recipes)
                .flat_map(|recipe| {
                    recipe
                        .results
                        .iter()
                        .filter_map(|item| item.item_slug.as_deref())
                        .chain(
                            recipe
                                .ingredients
                                .iter()
                                .flatten()
                                .filter_map(|item| item.item_slug.as_deref()),
                        )
                });
            for slug in shop_slugs.chain(reward_slugs).chain(recipe_slugs) {
                if !item_slugs.contains(slug) {
                    return Err(format!(
                        "{}: NPC {} links unknown item {slug}",
                        zone.slug, npc.name
                    ));
                }
            }
            for objective in npc
                .quests
                .iter()
                .filter_map(|quest| quest.objective.as_ref())
            {
                let known = match (objective.kind.as_str(), objective.slug.as_deref()) {
                    (_, None) => true,
                    ("kill", Some(slug)) => mob_slugs.contains(slug),
                    (_, Some(slug)) => item_slugs.contains(slug),
                };
                if !known {
                    return Err(format!(
                        "{}: quest objective links unknown {}",
                        zone.slug,
                        objective.slug.as_deref().unwrap_or("")
                    ));
                }
            }
        }
    }
    Ok(())
}
