//! Achievements (`data/achievements.json`, built by `scripts/import-achievements.py`
//! from the official data API).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::mobs::Mob;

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
    /// For a mob missing from our mob data (historical mobs the player database no
    /// longer publishes): what the official API knows about it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mob_fallback: Option<FallbackMob>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FallbackMob {
    pub name: String,
    #[serde(default)]
    pub level: Option<u64>,
    /// The official zone id (`Zone::id`).
    #[serde(default)]
    pub zone_id: Option<u32>,
    #[serde(default)]
    pub image_url: Option<String>,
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

/// Check ids are unique, categories known, and mob links resolve.
pub fn validate(data: &AchievementData, mobs: &[Mob]) -> Result<(), String> {
    let mob_slugs: BTreeSet<&str> = mobs.iter().map(|mob| mob.slug.as_str()).collect();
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
    }
    Ok(())
}
