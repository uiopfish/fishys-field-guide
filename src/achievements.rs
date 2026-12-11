//! Achievements (`data/achievements.json`, built by `scripts/import-achievements.py`
//! from the official data API).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::db::Item;
use crate::mobs::{Mob, MobRange};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AchievementData {
    pub source: String,
    pub achievements: Vec<Achievement>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Achievement {
    pub id: u32,
    /// level, collector, coins, pets, factions, bosses, mob_tabs, fishing, fishing_unique.
    pub category: String,
    pub name: String,
    pub description: String,
    pub points: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_url: Option<String>,
    /// Numeric goal: level, item/pet/fish count, coins, or faction points.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub faction: Option<String>,
    /// The game's faction id; ids follow the order players meet the factions in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub faction_id: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub water: Option<String>,
    /// The game's fishing-water flag (1 Freshwater, 2 Ocean, 4 Deep Sea, ...).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub water_id: Option<u32>,
    /// Boss and mob-tab achievements: the mob to defeat, when our mob data has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mob_slug: Option<String>,
    /// For a mob missing from our mob data (the player database lists some live mobs,
    /// like the Ascension's Forge ones, as "historical" without details): what the
    /// official API knows about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mob_fallback: Option<FallbackMob>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FallbackMob {
    pub name: String,
    /// The player database's slug for the mob (`<name>-<id>`).
    pub slug: String,
    #[serde(default)]
    pub level: Option<u64>,
    #[serde(default)]
    pub health: Option<u64>,
    #[serde(default)]
    pub damage: Option<MobRange>,
    #[serde(default)]
    pub attack_speed_ms: Option<u64>,
    /// Coin range as the API gives it (its maximum may be exclusive).
    #[serde(default)]
    pub coins: Option<MobRange>,
    /// Spawn drops only; the API has no zone or global drops.
    #[serde(default)]
    pub drops: Vec<FallbackDrop>,
    /// The official zone id (`Zone::id`).
    #[serde(default)]
    pub zone_id: Option<u32>,
    #[serde(default)]
    pub image_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FallbackDrop {
    pub item: String,
    #[serde(default)]
    pub item_slug: Option<String>,
    pub chance_percent: f64,
}

pub const CATEGORIES: [&str; 9] = [
    "level",
    "collector",
    "coins",
    "pets",
    "factions",
    "bosses",
    "mob_tabs",
    "fishing",
    "fishing_unique",
];

/// Check ids are unique, categories known, and mob and drop links resolve.
pub fn validate(data: &AchievementData, mobs: &[Mob], items: &[Item]) -> Result<(), String> {
    let mob_slugs: BTreeSet<&str> = mobs.iter().map(|mob| mob.slug.as_str()).collect();
    let item_slugs: BTreeSet<&str> = items.iter().map(|item| item.slug.as_str()).collect();
    let mut ids = BTreeSet::new();
    for achievement in &data.achievements {
        if !ids.insert(achievement.id) {
            return Err(format!("duplicate achievement id {}", achievement.id));
        }
        if !CATEGORIES.contains(&achievement.category.as_str()) {
            return Err(format!(
                "achievement {} has unknown category {}",
                achievement.id, achievement.category
            ));
        }
        if let Some(slug) = &achievement.mob_slug
            && !mob_slugs.contains(slug.as_str())
        {
            return Err(format!(
                "achievement {} links unknown mob {slug}",
                achievement.id
            ));
        }
        if let Some(fallback) = &achievement.mob_fallback {
            if mob_slugs.contains(fallback.slug.as_str()) {
                return Err(format!(
                    "achievement {} has a fallback for {}, which is in the mob data",
                    achievement.id, fallback.slug
                ));
            }
            if let Some(slug) = fallback
                .drops
                .iter()
                .filter_map(|drop| drop.item_slug.as_deref())
                .find(|slug| !item_slugs.contains(slug))
            {
                return Err(format!(
                    "achievement {} fallback drop links unknown item {slug}",
                    achievement.id
                ));
            }
        }
    }
    Ok(())
}
