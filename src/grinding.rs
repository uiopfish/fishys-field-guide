//! Location-specific grinding and economy estimates.
//!
//! Encounter time comes from the expected-event model. Travel, recovery,
//! respawn, quantity, coin, and valuation policies are explicit scenario inputs.

use std::collections::BTreeMap;

use crate::character::BuildInspection;
use crate::db::Item;
use crate::encounter::{
    EncounterAssumptions, EncounterEstimate, EncounterOutcome, estimate_encounter,
};
use crate::mechanics::OUT_OF_COMBAT_REGEN_TICK_SECONDS;
use crate::mobs::{Mob, MobDrop, MobDropProfile};
use crate::rotation::{MAX_ROTATION_SKILLS, RotationCandidate, solve_rotation};

/// Error returned when the player is expected to die before the mob does.
pub const PLAYER_DEFEATED_ERROR: &str =
    "grinding requires an encounter scenario where the mob is defeated";

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CoinExpectationModel {
    MidpointOfPublishedRange,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DropQuantityModel {
    OnePerSuccessfulRoll,
    UniformInclusiveOneToPublishedMaximum,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PriceModel {
    None,
    Shop,
    MarketObservation,
    RecentlySoldObservation,
    ShopOrRecentlySold,
}

const REGULAR_MOB_RESPAWN_SECONDS: f64 = 30.0;

fn default_recently_sold_threshold_multiplier() -> f64 {
    3.0
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct GrindingAssumptions {
    pub encounter: EncounterAssumptions,
    pub drop_profile_index: usize,
    pub travel_seconds_per_kill: f64,
    pub recovery_seconds_per_kill: f64,
    /// Explicit route wait after travel/recovery assumptions.
    pub respawn_wait_seconds_per_kill: f64,
    /// Opt-in inference: each published map location is one independent 30-second spawn.
    #[serde(default)]
    pub apply_inferred_spawn_cap: bool,
    pub coin_expectation_model: CoinExpectationModel,
    /// Retained for saved-JSON compatibility; calculations always normalize this
    /// to one item per successful independent roll.
    pub drop_quantity_model: Option<DropQuantityModel>,
    pub price_model: PriceModel,
    #[serde(default = "default_recently_sold_threshold_multiplier")]
    pub recently_sold_threshold_multiplier: f64,
    #[serde(default)]
    pub consumables: Vec<ConsumableAssumption>,
    /// Attack skills the player casts while grinding, by skill name. Application
    /// entry points resolve them against the build's castable skills into
    /// `rotation_skills`.
    #[serde(default)]
    pub attack_skill_names: Vec<String>,
    /// Resolved castable skills used for the expected rotation. Filled from
    /// Build Lab when `attack_skill_names` is set.
    #[serde(default)]
    pub rotation_skills: Vec<RotationSkill>,
    /// Requested names that are not castable by this build, cost Health, or
    /// exceed the rotation size limit. Filled by application entry points.
    #[serde(default)]
    pub unavailable_attack_skills: Vec<String>,
    /// Adds the wait needed for out-of-combat regeneration to replace the
    /// Health lost per kill, beyond the time already spent travelling, waiting
    /// for respawns, and in explicit recovery.
    #[serde(default)]
    pub derive_recovery_from_regen: bool,
    /// Build-derived regeneration rates. Filled from Build Lab.
    #[serde(default)]
    pub resources: Option<PlayerResourceRates>,
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct RotationSkill {
    pub skill_name: String,
    pub skill_slug: String,
    /// Expected damage per cast including the build's Crit expectation.
    pub expected_damage_per_cast: f64,
    /// max(cast time, cooldown, 1-second cast-request interval).
    pub minimum_repeat_seconds: f64,
    /// Seconds of the shared cast channel each cast occupies: max(cast time, 1).
    pub channel_seconds: f64,
    pub energy_cost: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct PlayerResourceRates {
    pub maximum_energy: f64,
    /// Active buff, morph, and pet Energy ticks. They continue in and out of combat.
    pub active_energy_per_second: f64,
    /// Out-of-combat base Energy regeneration candidate per second.
    pub out_of_combat_energy_per_second: f64,
    /// Out-of-combat base Health regeneration candidate per second.
    pub out_of_combat_health_per_second: f64,
    /// Active buff, morph, and pet Health ticks. They continue in and out of combat.
    #[serde(default)]
    pub active_health_per_second: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct RotationSkillUsage {
    pub skill_name: String,
    pub skill_slug: String,
    pub casts_per_second: f64,
    pub casts_per_kill: f64,
    pub expected_dps: f64,
    pub energy_per_second: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct SkillRotationEstimate {
    /// Energy available per second of combat: active ticks over the whole
    /// cycle plus out-of-combat regeneration between kills (capped at a full
    /// pool), divided by combat time.
    pub energy_budget_per_combat_second: f64,
    pub energy_spent_per_combat_second: f64,
    pub cast_channel_utilization: f64,
    pub expected_skill_dps: f64,
    pub energy_limited: bool,
    pub skills: Vec<RotationSkillUsage>,
}

/// Fills build-derived grinding inputs: Armor/level for mob mitigation,
/// regeneration rates, and the selected attack skills.
pub fn apply_build_to_grinding(
    assumptions: &mut GrindingAssumptions,
    inspection: &BuildInspection,
) {
    let derived = &inspection.confirmed_derived_stats;
    assumptions
        .encounter
        .apply_build_defense(inspection.level, derived.armor);
    let tick_seconds = f64::from(OUT_OF_COMBAT_REGEN_TICK_SECONDS);
    assumptions.resources = Some(PlayerResourceRates {
        maximum_energy: derived.maximum_energy as f64,
        active_energy_per_second: inspection.active_energy_regen.expected_per_second,
        active_health_per_second: inspection.active_health_regen.expected_per_second,
        out_of_combat_energy_per_second: derived.out_of_combat_energy_regen_per_tick_candidate
            / tick_seconds,
        out_of_combat_health_per_second: derived.out_of_combat_health_regen_per_tick_candidate
            / tick_seconds,
    });
    if assumptions.attack_skill_names.is_empty() {
        return;
    }
    let castable = &inspection.recommended_attack_skills.castable;
    let mut rotation: Vec<RotationSkill> = Vec::new();
    let mut unavailable = Vec::new();
    for name in &assumptions.attack_skill_names {
        let name = name.trim();
        if name.is_empty()
            || rotation
                .iter()
                .any(|skill| skill.skill_name.eq_ignore_ascii_case(name))
        {
            continue;
        }
        let skill = castable
            .iter()
            .find(|skill| skill.skill_name.eq_ignore_ascii_case(name) && !skill.costs_health);
        match skill {
            Some(skill) if rotation.len() < MAX_ROTATION_SKILLS => rotation.push(RotationSkill {
                skill_name: skill.skill_name.clone(),
                skill_slug: skill.skill_slug.clone(),
                expected_damage_per_cast: skill.expected_damage_per_cast,
                minimum_repeat_seconds: skill.effective_repeat_seconds,
                channel_seconds: skill.cast_time_seconds.max(1.0),
                energy_cost: f64::from(skill.energy_cost),
            }),
            _ => unavailable.push(name.to_owned()),
        }
    }
    assumptions.rotation_skills = rotation;
    assumptions.unavailable_attack_skills = unavailable;
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct ConsumableAssumption {
    pub label: String,
    pub expected_quantity_per_kill: f64,
    pub unit_cost: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct ConsumableEstimate {
    pub label: String,
    pub expected_quantity_per_kill: f64,
    pub unit_cost: f64,
    pub expected_cost_per_kill: f64,
    pub expected_cost_per_hour: f64,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct CoinEstimate {
    pub published_min_per_kill: u64,
    pub published_max_per_kill: u64,
    pub expected_per_kill: f64,
    pub expected_per_hour: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DropValuationSource {
    Shop,
    MarketObservation,
    RecentlySoldObservation,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct DropEstimate {
    pub item_label: String,
    pub item_slug: Option<String>,
    pub independent_rolls: usize,
    pub expected_successful_rolls_per_kill: Option<f64>,
    pub published_chance_at_least_one_percent: Option<f64>,
    pub published_maximum_quantity: Option<u64>,
    pub expected_quantity_per_kill: Option<f64>,
    pub expected_quantity_per_hour: Option<f64>,
    pub selected_unit_price: Option<u64>,
    pub valuation_source: Option<DropValuationSource>,
    pub expected_value_per_kill: Option<f64>,
    pub expected_value_per_hour: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct GrindingEstimate {
    pub mob_slug: String,
    pub mob_faction_label: Option<String>,
    pub faction_xp_per_kill: Option<i64>,
    pub expected_faction_xp_per_hour: Option<f64>,
    pub drop_profile_index: usize,
    pub profile_summary: String,
    pub zone: Option<String>,
    pub published_map_location_count: Option<u64>,
    pub encounter: EncounterEstimate,
    pub travel_seconds_per_kill: f64,
    /// Explicit recovery plus any regeneration-derived wait.
    pub recovery_seconds_per_kill: f64,
    /// The regeneration-derived part of `recovery_seconds_per_kill`.
    pub derived_recovery_seconds_per_kill: f64,
    pub expected_health_lost_per_kill: f64,
    pub respawn_wait_seconds_per_kill: f64,
    pub cycle_seconds: f64,
    pub skill_rotation: Option<SkillRotationEstimate>,
    /// Mob debuffs present in the data but not included in the combat model.
    pub unmodeled_mob_debuffs: Vec<String>,
    pub uncapped_kills_per_hour: f64,
    pub inferred_spawn_cap_kills_per_hour: Option<f64>,
    pub spawn_cap_applied: bool,
    pub kills_per_hour: f64,
    pub expected_loot_clicks_per_kill: Option<f64>,
    pub expected_loot_clicks_per_hour: Option<f64>,
    pub coins: Option<CoinEstimate>,
    pub drops: Vec<DropEstimate>,
    pub expected_item_value_per_kill: Option<f64>,
    pub expected_item_value_per_hour: Option<f64>,
    pub expected_total_coins_and_items_per_hour: Option<f64>,
    pub consumables: Vec<ConsumableEstimate>,
    pub expected_consumable_cost_per_kill: f64,
    pub expected_consumable_cost_per_hour: f64,
    pub expected_net_value_per_kill: Option<f64>,
    pub expected_net_value_per_hour: Option<f64>,
    pub assumptions: GrindingAssumptions,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GrindingRankingMetric {
    KillsPerHour,
    FactionXpPerHour,
    ExpectedCoinsPerHour,
    ExpectedItemValuePerHour,
    ExpectedGrossValuePerHour,
    ExpectedNetValuePerHour,
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct GrindingTarget {
    pub mob_slug: String,
    pub assumptions: GrindingAssumptions,
}

#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
pub struct GrindingComparison {
    pub ranking_metric: GrindingRankingMetric,
    pub targets: Vec<GrindingTarget>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct GrindingComparisonEntry {
    pub rank: Option<usize>,
    pub mob_slug: String,
    pub ranking_value: Option<f64>,
    pub estimate: Option<GrindingEstimate>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct GrindingComparisonResult {
    pub ranking_metric: GrindingRankingMetric,
    pub entries: Vec<GrindingComparisonEntry>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct GrindingLeaderboardRow {
    pub rank: usize,
    pub mob_slug: String,
    pub mob_name: String,
    pub mob_level: Option<u64>,
    /// Season name for event mobs; `None` for regular mobs.
    pub season: Option<String>,
    pub ranking_value: f64,
    pub known_gold_per_hour: Option<f64>,
    pub estimate: GrindingEstimate,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct GrindingLeaderboardResult {
    pub ranking_metric: GrindingRankingMetric,
    /// Ranked rows skipped before `rows` starts (zero-based).
    pub offset: usize,
    pub limit: usize,
    pub faction_filter: Option<String>,
    pub total_mob_count: usize,
    pub evaluated_mob_count: usize,
    pub faction_filtered_mob_count: usize,
    pub ranked_mob_count: usize,
    pub skipped_mob_count: usize,
    pub excluded_resource_mob_count: usize,
    pub excluded_boss_candidate_count: usize,
    pub excluded_daily_dungeon_mob_count: usize,
    /// Seasonal mobs left out because seasonal mobs were not requested.
    pub excluded_seasonal_mob_count: usize,
    /// Seasonal mobs left out because no vetted in-season stats exist; their
    /// scraped stats may be the inflated out-of-season values.
    pub excluded_unverified_seasonal_mob_count: usize,
    pub evaluated_route_count: usize,
    pub failed_route_count: usize,
    pub unrankable_route_count: usize,
    pub click_filtered_route_count: usize,
    pub unsurvivable_mob_count: usize,
    pub rows: Vec<GrindingLeaderboardRow>,
    pub notes: Vec<String>,
}

pub fn compare_grinding(
    mobs: &[Mob],
    items: &[Item],
    comparison: GrindingComparison,
) -> Result<GrindingComparisonResult, String> {
    if comparison.targets.is_empty() {
        return Err("grinding comparison requires at least one target".into());
    }
    let mob_by_slug: BTreeMap<_, _> = mobs.iter().map(|mob| (mob.slug.as_str(), mob)).collect();
    let mut entries: Vec<_> = comparison
        .targets
        .into_iter()
        .map(|target| {
            let result = mob_by_slug
                .get(target.mob_slug.as_str())
                .ok_or_else(|| "mob slug is absent from the mob snapshot".to_string())
                .and_then(|mob| estimate_grinding(mob, items, target.assumptions));
            match result {
                Ok(estimate) => GrindingComparisonEntry {
                    rank: None,
                    mob_slug: target.mob_slug,
                    ranking_value: ranking_value(&estimate, comparison.ranking_metric),
                    estimate: Some(estimate),
                    error: None,
                },
                Err(error) => GrindingComparisonEntry {
                    rank: None,
                    mob_slug: target.mob_slug,
                    ranking_value: None,
                    estimate: None,
                    error: Some(error),
                },
            }
        })
        .collect();
    let mut ranked: Vec<_> = entries
        .iter()
        .enumerate()
        .filter_map(|(index, entry)| entry.ranking_value.map(|value| (index, value)))
        .collect();
    ranked.sort_by(|left, right| right.1.total_cmp(&left.1));
    for (position, (index, _)) in ranked.into_iter().enumerate() {
        entries[index].rank = Some(position + 1);
    }
    entries.sort_by_key(|entry| entry.rank.unwrap_or(usize::MAX));

    Ok(GrindingComparisonResult {
        ranking_metric: comparison.ranking_metric,
        entries,
        notes: vec![
            "Only entries with a known selected metric are ranked; unknown values and failed scenarios remain unranked rather than becoming zero.".into(),
            "Each target retains its own encounter, location, downtime, quantity, price, and consumable assumptions.".into(),
        ],
    })
}

fn ranking_value(estimate: &GrindingEstimate, metric: GrindingRankingMetric) -> Option<f64> {
    match metric {
        GrindingRankingMetric::KillsPerHour => Some(estimate.kills_per_hour),
        GrindingRankingMetric::FactionXpPerHour => estimate.expected_faction_xp_per_hour,
        GrindingRankingMetric::ExpectedCoinsPerHour => {
            estimate.coins.as_ref().map(|coins| coins.expected_per_hour)
        }
        GrindingRankingMetric::ExpectedItemValuePerHour => estimate.expected_item_value_per_hour,
        GrindingRankingMetric::ExpectedGrossValuePerHour => {
            estimate.expected_total_coins_and_items_per_hour
        }
        GrindingRankingMetric::ExpectedNetValuePerHour => estimate.expected_net_value_per_hour,
    }
}

fn is_resource_target(mob: &Mob) -> bool {
    matches!(
        mob.required_weapon
            .as_ref()
            .map(|weapon| weapon.text.as_str()),
        Some("Mining tool" | "Unlocking tool" | "Wood-cutting tool")
    )
}

fn is_boss_candidate(mob: &Mob) -> bool {
    mob.boss_candidate
}

fn is_daily_dungeon_target(mob: &Mob) -> bool {
    mob.locations.iter().any(|location| {
        location.zone.href.starts_with("/zones/crablands---")
            || location.zone.href.starts_with("/zones/pirate-shores---")
    })
}

pub fn known_gold_per_hour(estimate: &GrindingEstimate) -> Option<f64> {
    let known_coin_value = estimate.coins.as_ref().map(|coins| coins.expected_per_hour);
    let known_drop_values: Vec<_> = estimate
        .drops
        .iter()
        .filter_map(|drop| drop.expected_value_per_hour)
        .collect();
    if known_coin_value.is_none() && known_drop_values.is_empty() {
        return None;
    }

    Some(
        known_coin_value.unwrap_or(0.0) + known_drop_values.into_iter().sum::<f64>()
            - estimate.expected_consumable_cost_per_hour,
    )
}

#[cfg(test)]
pub fn grinding_leaderboard(
    mobs: &[Mob],
    items: &[Item],
    base_assumptions: GrindingAssumptions,
    ranking_metric: GrindingRankingMetric,
    limit: usize,
    maximum_loot_clicks_per_hour: Option<f64>,
) -> Result<GrindingLeaderboardResult, String> {
    grinding_leaderboard_for_faction(
        mobs,
        items,
        base_assumptions,
        ranking_metric,
        0,
        limit,
        maximum_loot_clicks_per_hour,
        None,
        true,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn grinding_leaderboard_for_faction(
    mobs: &[Mob],
    items: &[Item],
    base_assumptions: GrindingAssumptions,
    ranking_metric: GrindingRankingMetric,
    offset: usize,
    limit: usize,
    maximum_loot_clicks_per_hour: Option<f64>,
    faction_filter: Option<&str>,
    include_seasonal_mobs: bool,
) -> Result<GrindingLeaderboardResult, String> {
    if limit == 0 {
        return Err("grinding leaderboard limit must be greater than zero".into());
    }
    if let Some(maximum) = maximum_loot_clicks_per_hour {
        nonnegative_finite(maximum, "maximum_loot_clicks_per_hour")?;
    }

    let faction_filter = faction_filter
        .map(str::trim)
        .filter(|faction| !faction.is_empty());
    let faction_matches = |mob: &Mob| {
        faction_filter.is_none_or(|selected| {
            mob.faction
                .as_ref()
                .is_some_and(|faction| faction.text.eq_ignore_ascii_case(selected))
        })
    };
    let total_mob_count = mobs.len();
    let evaluated_mob_count = mobs.iter().filter(|mob| faction_matches(mob)).count();
    let faction_filtered_mob_count = total_mob_count - evaluated_mob_count;
    let mut rows = Vec::new();
    let mut notes = Vec::new();
    let mut evaluated_route_count = 0usize;
    let mut failed_route_count = 0usize;
    let mut unrankable_route_count = 0usize;
    let mut excluded_resource_mob_count = 0usize;
    let mut excluded_boss_candidate_count = 0usize;
    let mut excluded_daily_dungeon_mob_count = 0usize;
    let mut click_filtered_route_count = 0usize;
    let mut unsurvivable_mob_count = 0usize;
    let mut excluded_seasonal_mob_count = 0usize;
    let mut excluded_unverified_seasonal_mob_count = 0usize;

    for mob in mobs {
        if !faction_matches(mob) {
            continue;
        }
        if is_resource_target(mob) {
            excluded_resource_mob_count += 1;
            continue;
        }
        if is_boss_candidate(mob) {
            excluded_boss_candidate_count += 1;
            continue;
        }
        if is_daily_dungeon_target(mob) {
            excluded_daily_dungeon_mob_count += 1;
            continue;
        }
        if mob.season.is_some() {
            if !include_seasonal_mobs {
                excluded_seasonal_mob_count += 1;
                continue;
            }
            if !mob.seasonal_stats_verified {
                excluded_unverified_seasonal_mob_count += 1;
                continue;
            }
        }

        let mut best: Option<(f64, GrindingEstimate)> = None;
        let mut unsurvivable = false;

        for drop_profile_index in 0..mob.drop_profiles.len() {
            evaluated_route_count += 1;
            let mut assumptions = base_assumptions.clone();
            assumptions.drop_profile_index = drop_profile_index;
            match estimate_grinding(mob, items, assumptions) {
                Ok(estimate) => {
                    if maximum_loot_clicks_per_hour.is_some_and(|maximum| {
                        estimate
                            .expected_loot_clicks_per_hour
                            .is_none_or(|clicks| clicks > maximum)
                    }) {
                        click_filtered_route_count += 1;
                        continue;
                    }
                    match if ranking_metric == GrindingRankingMetric::ExpectedNetValuePerHour {
                        known_gold_per_hour(&estimate)
                    } else {
                        ranking_value(&estimate, ranking_metric)
                    } {
                        Some(value) if value.is_finite() => {
                            if best
                                .as_ref()
                                .is_none_or(|(best_value, _)| value > *best_value)
                            {
                                best = Some((value, estimate));
                            }
                        }
                        _ => {
                            unrankable_route_count += 1;
                        }
                    }
                }
                Err(error) if error == PLAYER_DEFEATED_ERROR => {
                    unsurvivable = true;
                }
                Err(_) => {
                    failed_route_count += 1;
                }
            }
        }
        if unsurvivable && best.is_none() {
            unsurvivable_mob_count += 1;
        }

        if let Some((value, estimate)) = best {
            rows.push(GrindingLeaderboardRow {
                rank: 0,
                mob_slug: mob.slug.clone(),
                mob_name: mob.name.clone(),
                mob_level: mob.level,
                season: mob.season.clone(),
                ranking_value: value,
                known_gold_per_hour: known_gold_per_hour(&estimate),
                estimate,
            });
        }
    }

    rows.sort_by(|left, right| {
        right
            .ranking_value
            .total_cmp(&left.ranking_value)
            .then_with(|| left.mob_slug.cmp(&right.mob_slug))
    });
    let ranked_mob_count = rows.len();
    let skipped_mob_count = evaluated_mob_count.saturating_sub(ranked_mob_count);
    for (index, row) in rows.iter_mut().enumerate() {
        row.rank = index + 1;
    }
    let rows: Vec<_> = rows.into_iter().skip(offset).take(limit).collect();
    notes.insert(
        0,
        match faction_filter {
            Some(faction) => format!(
                "Restricted the leaderboard to {evaluated_mob_count} {faction} mobs; {faction_filtered_mob_count} mobs from other or unknown factions were excluded before route evaluation."
            ),
            None => format!("No faction filter was applied; all {total_mob_count} mobs were considered."),
        },
    );
    notes.insert(
        1,
        format!(
            "Evaluated {evaluated_route_count} drop-profile routes: {failed_route_count} failed estimation and {unrankable_route_count} had an unknown or non-finite selected metric."
        ),
    );
    notes.insert(
        2,
        format!(
            "Excluded {excluded_resource_mob_count} mining, unlocking, or wood-cutting targets, {excluded_boss_candidate_count} boss candidates, and {excluded_daily_dungeon_mob_count} Crablands/Pirate Shores daily-dungeon mobs. Daily-instance mobs are not sustainable farming targets; boss candidates remain excluded because their 30-minute respawn is outside the sustained-grinding ranking."
        ),
    );
    notes.insert(
        3,
        "Each mob is represented by its successful drop-profile route with the highest selected metric; ties use the earliest profile, and leaderboard ties are ordered by mob slug.".into(),
    );
    notes.insert(
        4,
        "known_gold_per_hour is an MVP subtotal of known expected coin and drop value per hour minus consumable cost per hour; unknown drop values contribute zero. ExpectedNetValuePerHour leaderboard ranking uses this subtotal without changing the detailed estimate's strict null propagation.".into(),
    );
    if excluded_seasonal_mob_count > 0 {
        notes.push(format!(
            "Excluded {excluded_seasonal_mob_count} seasonal event mobs because seasonal mobs were not requested."
        ));
    }
    if excluded_unverified_seasonal_mob_count > 0 {
        notes.push(format!(
            "Excluded {excluded_unverified_seasonal_mob_count} seasonal event mobs without vetted in-season stats; out of season the game inflates them to be unkillable."
        ));
    }
    if unsurvivable_mob_count > 0 {
        notes.push(format!(
            "Excluded {unsurvivable_mob_count} mobs this build is expected to lose to from full Health."
        ));
    }
    if let Some(maximum) = maximum_loot_clicks_per_hour {
        notes.push(format!(
            "Filtered {click_filtered_route_count} routes whose expected loot clicks were unknown or exceeded the {maximum} clicks/hour limit."
        ));
    }
    if ranked_mob_count > rows.len() {
        notes.push(match rows.first() {
            Some(first) => format!(
                "Returned ranks {}–{} of {ranked_mob_count} ranked mobs.",
                first.rank,
                first.rank + rows.len() - 1
            ),
            None => format!("No ranked mobs at offset {offset} of {ranked_mob_count}."),
        });
    }

    Ok(GrindingLeaderboardResult {
        ranking_metric,
        offset,
        limit,
        faction_filter: faction_filter.map(str::to_owned),
        total_mob_count,
        evaluated_mob_count,
        faction_filtered_mob_count,
        ranked_mob_count,
        skipped_mob_count,
        excluded_resource_mob_count,
        excluded_boss_candidate_count,
        excluded_daily_dungeon_mob_count,
        excluded_seasonal_mob_count,
        excluded_unverified_seasonal_mob_count,
        evaluated_route_count,
        failed_route_count,
        unrankable_route_count,
        click_filtered_route_count,
        unsurvivable_mob_count,
        rows,
        notes,
    })
}

pub fn estimate_grinding(
    mob: &Mob,
    items: &[Item],
    mut assumptions: GrindingAssumptions,
) -> Result<GrindingEstimate, String> {
    nonnegative_finite(
        assumptions.travel_seconds_per_kill,
        "travel_seconds_per_kill",
    )?;
    nonnegative_finite(
        assumptions.recovery_seconds_per_kill,
        "recovery_seconds_per_kill",
    )?;
    nonnegative_finite(
        assumptions.respawn_wait_seconds_per_kill,
        "respawn_wait_seconds_per_kill",
    )?;
    if !assumptions.recently_sold_threshold_multiplier.is_finite()
        || assumptions.recently_sold_threshold_multiplier < 1.0
    {
        return Err("recently_sold_threshold_multiplier must be finite and at least 1".into());
    }
    assumptions.drop_quantity_model = Some(DropQuantityModel::OnePerSuccessfulRoll);
    for consumable in &assumptions.consumables {
        nonnegative_finite(
            consumable.expected_quantity_per_kill,
            "consumable expected_quantity_per_kill",
        )?;
        nonnegative_finite(consumable.unit_cost, "consumable unit_cost")?;
    }
    let (encounter, derived_recovery_seconds, health_lost_per_kill, skill_rotation) =
        resolve_combat_cycle(mob, &assumptions)?;
    if encounter.expected_event_timeline.outcome != EncounterOutcome::MobDefeated {
        return Err(PLAYER_DEFEATED_ERROR.into());
    }
    let recovery_seconds_per_kill =
        assumptions.recovery_seconds_per_kill + derived_recovery_seconds;
    let derives_recovery = assumptions.derive_recovery_from_regen;
    let profile = mob
        .drop_profiles
        .get(assumptions.drop_profile_index)
        .ok_or_else(|| {
            format!(
                "drop_profile_index {} is out of range for {} profiles",
                assumptions.drop_profile_index,
                mob.drop_profiles.len()
            )
        })?;
    let combat_cycle_seconds = encounter.expected_event_timeline.elapsed_seconds;
    let cycle_seconds = combat_cycle_seconds
        + assumptions.travel_seconds_per_kill
        + recovery_seconds_per_kill
        + assumptions.respawn_wait_seconds_per_kill;
    let skill_rotation = skill_rotation.map(|mut rotation| {
        for usage in &mut rotation.skills {
            usage.casts_per_kill = usage.casts_per_second * combat_cycle_seconds;
        }
        rotation
    });
    let inferred_spawn_cap_kills_per_hour = profile
        .map_location_count
        .filter(|count| *count > 0)
        .map(|count| count as f64 * 3600.0 / REGULAR_MOB_RESPAWN_SECONDS);
    let zero_cycle_uses_spawn_capacity = cycle_seconds == 0.0;
    let uncapped_kills_per_hour = if zero_cycle_uses_spawn_capacity {
        inferred_spawn_cap_kills_per_hour.ok_or_else(|| {
            "zero-second grinding cycle requires a positive published spawn count".to_string()
        })?
    } else {
        3600.0 / cycle_seconds
    };
    let spawn_cap_enabled = assumptions.apply_inferred_spawn_cap || zero_cycle_uses_spawn_capacity;
    let kills_per_hour = if spawn_cap_enabled {
        inferred_spawn_cap_kills_per_hour
            .map(|cap| uncapped_kills_per_hour.min(cap))
            .unwrap_or(uncapped_kills_per_hour)
    } else {
        uncapped_kills_per_hour
    };
    let spawn_cap_applied =
        zero_cycle_uses_spawn_capacity || kills_per_hour < uncapped_kills_per_hour;
    let coins = coin_estimate(profile, kills_per_hour, assumptions.coin_expectation_model);
    let item_by_slug: BTreeMap<_, _> = items
        .iter()
        .map(|item| (item.slug.as_str(), item))
        .collect();
    let drops: Vec<_> = profile
        .drops
        .iter()
        .map(|drop| {
            drop_estimate(
                drop,
                &item_by_slug,
                kills_per_hour,
                assumptions.price_model,
                assumptions.recently_sold_threshold_multiplier,
            )
        })
        .collect();

    let expected_loot_clicks_per_kill = drops.iter().try_fold(0.0, |sum, drop| {
        Some(sum + drop.expected_successful_rolls_per_kill?)
    });
    let expected_loot_clicks_per_hour =
        expected_loot_clicks_per_kill.map(|clicks| clicks * kills_per_hour);

    let all_values_known = drops
        .iter()
        .all(|drop| drop.expected_value_per_kill.is_some());
    let item_value_per_kill = all_values_known.then(|| {
        drops
            .iter()
            .filter_map(|drop| drop.expected_value_per_kill)
            .sum::<f64>()
    });
    let item_value_per_hour = item_value_per_kill.map(|value| value * kills_per_hour);
    let total_per_kill = match (coins.as_ref(), item_value_per_kill) {
        (Some(coins), Some(items)) => Some(coins.expected_per_kill + items),
        _ => None,
    };
    let total_per_hour = total_per_kill.map(|value| value * kills_per_hour);
    let consumables: Vec<_> = assumptions
        .consumables
        .iter()
        .map(|consumable| {
            let per_kill = consumable.expected_quantity_per_kill * consumable.unit_cost;
            ConsumableEstimate {
                label: consumable.label.clone(),
                expected_quantity_per_kill: consumable.expected_quantity_per_kill,
                unit_cost: consumable.unit_cost,
                expected_cost_per_kill: per_kill,
                expected_cost_per_hour: per_kill * kills_per_hour,
            }
        })
        .collect();
    let consumable_cost_per_kill = consumables
        .iter()
        .map(|consumable| consumable.expected_cost_per_kill)
        .sum::<f64>();
    let consumable_cost_per_hour = consumable_cost_per_kill * kills_per_hour;
    let net_per_kill = total_per_kill.map(|value| value - consumable_cost_per_kill);
    let net_per_hour = net_per_kill.map(|value| value * kills_per_hour);

    Ok(GrindingEstimate {
        mob_slug: mob.slug.clone(),
        mob_faction_label: mob.faction.as_ref().map(|faction| faction.text.clone()),
        faction_xp_per_kill: mob.faction_xp,
        expected_faction_xp_per_hour: mob
            .faction_xp
            .map(|faction_xp| faction_xp as f64 * kills_per_hour),
        drop_profile_index: assumptions.drop_profile_index,
        profile_summary: profile.summary.text.clone(),
        zone: profile.zone.as_ref().map(|zone| zone.text.clone()),
        published_map_location_count: profile.map_location_count,
        encounter,
        travel_seconds_per_kill: assumptions.travel_seconds_per_kill,
        recovery_seconds_per_kill,
        derived_recovery_seconds_per_kill: derived_recovery_seconds,
        expected_health_lost_per_kill: health_lost_per_kill,
        respawn_wait_seconds_per_kill: assumptions.respawn_wait_seconds_per_kill,
        cycle_seconds,
        skill_rotation,
        unmodeled_mob_debuffs: mob.debuffs.iter().map(|debuff| debuff.text.clone()).collect(),
        uncapped_kills_per_hour,
        inferred_spawn_cap_kills_per_hour,
        spawn_cap_applied,
        kills_per_hour,
        expected_loot_clicks_per_kill,
        expected_loot_clicks_per_hour,
        coins,
        drops,
        expected_item_value_per_kill: item_value_per_kill,
        expected_item_value_per_hour: item_value_per_hour,
        expected_total_coins_and_items_per_hour: total_per_hour,
        consumables,
        expected_consumable_cost_per_kill: consumable_cost_per_kill,
        expected_consumable_cost_per_hour: consumable_cost_per_hour,
        expected_net_value_per_kill: net_per_kill,
        expected_net_value_per_hour: net_per_hour,
        assumptions,
        notes: vec![
            if zero_cycle_uses_spawn_capacity {
                "An opening one-shot has zero combat-cycle time because the attack interval resets on kill; with no route overhead, kills per hour equal published spawn count × 120.".into()
            } else {
                "Combat time uses the encounter timeline directly; travel, recovery, and explicit route wait are added per kill.".into()
            },
            if zero_cycle_uses_spawn_capacity {
                "Spawn capacity is the automatic finite bound for this zero-second cycle, even though the optional cap setting is disabled.".into()
            } else if spawn_cap_enabled {
                "Spawn cap enabled: each published map spawn has a 30-second respawn, giving spawn count × 120 kills/hour.".into()
            } else {
                "Spawn cap disabled for this positive-duration route.".into()
            },
            "Every published independent drop roll remains separate; each successful roll produces one item and one expected loot click.".into(),
            "Market and recently-sold prices are observations, not guaranteed proceeds; shop prices are fixed source values but availability and transaction costs are not modeled.".into(),
            "Consumable costs are explicit expected quantities and unit costs; implicit durability, repair, and opportunity costs are not inferred.".into(),
            "Grinding estimates omit competition, downtime variance, inventory limits, death recovery, taxes, and price liquidity.".into(),
            if derives_recovery {
                "Recovery waits until Health regeneration (out-of-combat regen plus active buff, morph, and pet Health ticks) replaces the Health lost per kill; active Health ticks during combat reduce that loss, and regeneration during travel, respawn waits, explicit recovery, and the tick that fires when combat ends counts toward it.".into()
            } else {
                "Recovery uses only the explicit seconds per kill.".into()
            },
        ],
    })
}

type CombatCycle = (EncounterEstimate, f64, f64, Option<SkillRotationEstimate>);

/// Iterates combat time, regeneration downtime, and the Energy-limited skill
/// rotation to a consistent cycle: faster kills leave less downtime Energy per
/// combat second, and less Health lost shortens recovery.
fn resolve_combat_cycle(
    mob: &Mob,
    assumptions: &GrindingAssumptions,
) -> Result<CombatCycle, String> {
    let needs_resources =
        assumptions.derive_recovery_from_regen || !assumptions.rotation_skills.is_empty();
    let resources = match (&assumptions.resources, needs_resources) {
        (Some(resources), _) => Some(resources),
        (None, true) => {
            return Err(
                "skill rotations and regeneration-derived recovery require build resource rates"
                    .into(),
            );
        }
        (None, false) => None,
    };
    if let Some(resources) = resources {
        for (value, name) in [
            (resources.maximum_energy, "maximum_energy"),
            (
                resources.active_energy_per_second,
                "active_energy_per_second",
            ),
            (
                resources.out_of_combat_energy_per_second,
                "out_of_combat_energy_per_second",
            ),
            (
                resources.out_of_combat_health_per_second,
                "out_of_combat_health_per_second",
            ),
            (
                resources.active_health_per_second,
                "active_health_per_second",
            ),
        ] {
            nonnegative_finite(value, name)?;
        }
    }
    let rotation_skills =
        &assumptions.rotation_skills[..assumptions.rotation_skills.len().min(MAX_ROTATION_SKILLS)];
    let candidates: Vec<RotationCandidate> = rotation_skills
        .iter()
        .map(|skill| {
            nonnegative_finite(
                skill.expected_damage_per_cast,
                "rotation expected_damage_per_cast",
            )?;
            nonnegative_finite(skill.energy_cost, "rotation energy_cost")?;
            nonnegative_finite(skill.channel_seconds, "rotation channel_seconds")?;
            if !(skill.minimum_repeat_seconds.is_finite() && skill.minimum_repeat_seconds > 0.0) {
                return Err("rotation minimum_repeat_seconds must be finite and positive".into());
            }
            Ok(RotationCandidate {
                expected_damage_per_cast: skill.expected_damage_per_cast,
                max_casts_per_second: 1.0 / skill.minimum_repeat_seconds,
                channel_seconds: skill.channel_seconds,
                energy_cost: skill.energy_cost,
            })
        })
        .collect::<Result<_, String>>()?;

    let fixed_downtime = assumptions.travel_seconds_per_kill
        + assumptions.respawn_wait_seconds_per_kill
        + assumptions.recovery_seconds_per_kill;
    let mut encounter_assumptions = assumptions.encounter.clone();
    if !candidates.is_empty() {
        encounter_assumptions.expected_skill_dps = 0.0;
    }
    let mut encounter = estimate_encounter(mob, encounter_assumptions.clone())?;
    let mut rotation = None;
    let energy_at_full_speed: f64 = candidates
        .iter()
        .map(|candidate| candidate.max_casts_per_second * candidate.energy_cost)
        .sum();

    for _ in 0..40 {
        let (derived_recovery, health_lost) =
            regeneration_recovery(&encounter, assumptions, resources, fixed_downtime)?;
        let Some(resources) = resources.filter(|_| !candidates.is_empty()) else {
            return Ok((encounter, derived_recovery, health_lost, rotation));
        };
        let combat_seconds = encounter.expected_event_timeline.elapsed_seconds;
        if encounter.expected_event_timeline.outcome == EncounterOutcome::MobDefeated
            && combat_seconds <= 0.0
        {
            // The opening hit kills; skills never get cast.
            return Ok((encounter, derived_recovery, health_lost, rotation));
        }
        let downtime = fixed_downtime + derived_recovery;
        let downtime_energy = (resources.active_energy_per_second * downtime
            + resources.out_of_combat_energy_per_second
                * (downtime + combat_end_catch_up_seconds(combat_seconds)))
        .min(resources.maximum_energy);
        let budget = if combat_seconds > 0.0 {
            (resources.active_energy_per_second * combat_seconds + downtime_energy) / combat_seconds
        } else {
            resources.active_energy_per_second
        };
        let solution = solve_rotation(&candidates, budget);
        rotation = Some(SkillRotationEstimate {
            energy_budget_per_combat_second: budget,
            energy_spent_per_combat_second: solution.energy_per_second,
            cast_channel_utilization: solution.channel_utilization,
            expected_skill_dps: solution.expected_dps,
            energy_limited: budget < energy_at_full_speed
                && solution.energy_per_second + 1e-6 >= budget,
            skills: rotation_skills
                .iter()
                .zip(&candidates)
                .zip(&solution.casts_per_second)
                .map(|((skill, candidate), rate)| RotationSkillUsage {
                    skill_name: skill.skill_name.clone(),
                    skill_slug: skill.skill_slug.clone(),
                    casts_per_second: *rate,
                    casts_per_kill: 0.0,
                    expected_dps: rate * candidate.expected_damage_per_cast,
                    energy_per_second: rate * candidate.energy_cost,
                })
                .collect(),
        });
        let previous = encounter_assumptions.expected_skill_dps;
        if (solution.expected_dps - previous).abs() <= 1e-6 * solution.expected_dps.max(1.0) {
            return Ok((encounter, derived_recovery, health_lost, rotation));
        }
        encounter_assumptions.expected_skill_dps = solution.expected_dps;
        encounter = estimate_encounter(mob, encounter_assumptions.clone())?;
    }
    let (derived_recovery, health_lost) =
        regeneration_recovery(&encounter, assumptions, resources, fixed_downtime)?;
    Ok((encounter, derived_recovery, health_lost, rotation))
}

/// Out-of-combat regeneration keeps its two-second timer running in combat;
/// a tick that comes due during combat fires as soon as combat ends. With a
/// uniformly random timer phase, the expected catch-up is worth
/// min(combat seconds, tick interval) seconds of out-of-combat regeneration.
fn combat_end_catch_up_seconds(combat_seconds: f64) -> f64 {
    combat_seconds.clamp(0.0, f64::from(OUT_OF_COMBAT_REGEN_TICK_SECONDS))
}

/// Returns (regeneration-derived extra recovery seconds, Health lost per kill).
fn regeneration_recovery(
    encounter: &EncounterEstimate,
    assumptions: &GrindingAssumptions,
    resources: Option<&PlayerResourceRates>,
    fixed_downtime: f64,
) -> Result<(f64, f64), String> {
    // Active Health ticks heal during the fight, offsetting the damage taken.
    let active_health = resources.map_or(0.0, |resources| resources.active_health_per_second);
    let health_lost = (assumptions.encounter.player_max_health
        - encounter
            .expected_event_timeline
            .expected_player_health_remaining
        - active_health * encounter.expected_event_timeline.elapsed_seconds)
        .max(0.0);
    if !assumptions.derive_recovery_from_regen
        || health_lost <= 0.0
        || encounter.expected_event_timeline.outcome != EncounterOutcome::MobDefeated
    {
        return Ok((0.0, health_lost));
    }
    let out_of_combat =
        resources.map_or(0.0, |resources| resources.out_of_combat_health_per_second);
    let rate = out_of_combat + active_health;
    if rate <= 0.0 {
        return Err("regeneration-derived recovery requires positive Health regeneration".into());
    }
    // The combat-end catch-up tick only applies to out-of-combat regeneration.
    let catch_up = combat_end_catch_up_seconds(encounter.expected_event_timeline.elapsed_seconds)
        * out_of_combat;
    Ok((
        ((health_lost - catch_up) / rate - fixed_downtime).max(0.0),
        health_lost,
    ))
}

fn coin_estimate(
    profile: &MobDropProfile,
    kills_per_hour: f64,
    model: CoinExpectationModel,
) -> Option<CoinEstimate> {
    let range = profile.solo_coins.as_ref()?;
    let expected = match model {
        CoinExpectationModel::MidpointOfPublishedRange => {
            (range.min as f64 + range.max as f64) / 2.0
        }
    };
    Some(CoinEstimate {
        published_min_per_kill: range.min,
        published_max_per_kill: range.max,
        expected_per_kill: expected,
        expected_per_hour: expected * kills_per_hour,
    })
}

fn drop_estimate(
    drop: &MobDrop,
    item_by_slug: &BTreeMap<&str, &Item>,
    kills_per_hour: f64,
    price_model: PriceModel,
    recently_sold_threshold_multiplier: f64,
) -> DropEstimate {
    let item_slug = drop.item.links.iter().find_map(|link| {
        link.href
            .split('?')
            .next()
            .and_then(|path| path.strip_prefix("/items/"))
            .filter(|slug| !slug.is_empty())
            .map(str::to_string)
    });
    let expected_rolls = drop
        .rolls
        .iter()
        .try_fold(0.0, |sum, roll| Some(sum + roll.chance_percent? / 100.0));
    let expected_quantity = expected_rolls;
    let selected_valuation = item_slug
        .as_deref()
        .and_then(|slug| item_by_slug.get(slug).copied())
        .and_then(|item| match price_model {
            PriceModel::None => None,
            PriceModel::Shop => item
                .shop_price
                .map(|price| (price, DropValuationSource::Shop)),
            PriceModel::MarketObservation => item
                .market_price
                .map(|price| (price, DropValuationSource::MarketObservation)),
            PriceModel::RecentlySoldObservation => item
                .recently_sold_price
                .map(|price| (price, DropValuationSource::RecentlySoldObservation)),
            PriceModel::ShopOrRecentlySold => match (item.shop_price, item.recently_sold_price) {
                (Some(shop), Some(recent))
                    if recent as f64 >= shop as f64 * recently_sold_threshold_multiplier =>
                {
                    Some((recent, DropValuationSource::RecentlySoldObservation))
                }
                (Some(shop), _) => Some((shop, DropValuationSource::Shop)),
                (None, Some(recent)) => {
                    Some((recent, DropValuationSource::RecentlySoldObservation))
                }
                (None, None) => None,
            },
        });
    let selected_price = selected_valuation.map(|(price, _)| price);
    let value_per_kill = expected_quantity
        .zip(selected_price)
        .map(|(quantity, price)| quantity * price as f64);

    DropEstimate {
        item_label: drop.item.text.clone(),
        item_slug,
        independent_rolls: drop.rolls.len(),
        expected_successful_rolls_per_kill: expected_rolls,
        published_chance_at_least_one_percent: drop.solo_chance_at_least_one_percent,
        published_maximum_quantity: drop.maximum_quantity,
        expected_quantity_per_kill: expected_quantity,
        expected_quantity_per_hour: expected_quantity.map(|quantity| quantity * kills_per_hour),
        selected_unit_price: selected_price,
        valuation_source: selected_valuation.map(|(_, source)| source),
        expected_value_per_kill: value_per_kill,
        expected_value_per_hour: value_per_kill.map(|value| value * kills_per_hour),
    }
}

fn nonnegative_finite(value: f64, name: &str) -> Result<(), String> {
    if value.is_finite() && value >= 0.0 {
        Ok(())
    } else {
        Err(format!("{name} must be finite and nonnegative"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{ItemRequirements, ItemStats};
    use crate::encounter::{EnergyAssumptions, SimultaneousEventOrder};
    use crate::mobs::{MobDropRoll, MobLink, MobLocation, MobRange, MobValue};

    fn value(text: &str, href: Option<&str>) -> MobValue {
        MobValue {
            text: text.into(),
            links: href
                .map(|href| {
                    vec![MobLink {
                        href: href.into(),
                        text: text.into(),
                        aria_label: None,
                    }]
                })
                .unwrap_or_default(),
        }
    }

    fn fixture() -> (Mob, Vec<Item>) {
        let drop = MobDrop {
            item: value("Loot", Some("/items/loot-1")),
            rolls: vec![
                MobDropRoll {
                    source: Some("Spawn".into()),
                    chance_percent: Some(50.0),
                },
                MobDropRoll {
                    source: Some("Global".into()),
                    chance_percent: Some(25.0),
                },
            ],
            solo_chance_at_least_one_percent: Some(62.5),
            maximum_quantity: Some(3),
        };
        let mob = Mob {
            slug: "mob".into(),
            name: "Mob".into(),
            source_url: String::new(),
            level: Some(1),
            health: Some(100),
            damage: Some(MobRange { min: 1, max: 1 }),
            attack_speed_ms: Some(2_000),
            attacks: Some(true),
            faction: None,
            faction_xp: None,
            required_weapon: None,
            aggressive: None,
            debuff_skill_count: None,
            debuffs: Vec::new(),
            locations: Vec::new(),
            drop_profiles: vec![MobDropProfile {
                summary: value("Zone profile", None),
                zone: Some(value("Zone", None)),
                map_location_count: Some(4),
                solo_coins: Some(MobRange { min: 10, max: 20 }),
                drops: vec![drop],
                notice: None,
            }],
            boss_candidate: false,
            season: None,
            seasonal_stats_verified: false,
        };
        let item = Item {
            name: "Loot".into(),
            slug: "loot-1".into(),
            item_type: "Junk".into(),
            description: None,
            image_url: None,
            implant_slot: None,
            damage_min: None,
            damage_max: None,
            attack_speed: None,
            stats: ItemStats::default(),
            requirements: ItemRequirements::default(),
            market_price: Some(100),
            recently_sold_price: Some(80),
            shop_price: Some(10),
            sellable_to_shops: true,
            rebirth: false,
            ascension: false,
            fishing: None,
            unparsed_tooltip_lines: Vec::new(),
        };
        (mob, vec![item])
    }

    fn assumptions() -> GrindingAssumptions {
        GrindingAssumptions {
            encounter: EncounterAssumptions {
                assume_player_survives: false,
                player_level: Some(1),
                player_armor: Some(0),
                simultaneous_event_order: SimultaneousEventOrder::PlayerFirst,
                expected_noncritical_player_hit: 10.0,
                player_crit_percent: 0.0,
                player_attack_interval_seconds: 1.0,
                player_max_health: 100.0,
                player_dodge_percent: 0.0,
                expected_post_mitigation_mob_hit: Some(1.0),
                energy: Some(EnergyAssumptions {
                    initial_energy: 100.0,
                    net_cost_per_second: 0.0,
                }),
                expected_skill_dps: 0.0,
            },
            drop_profile_index: 0,
            travel_seconds_per_kill: 1.0,
            recovery_seconds_per_kill: 2.0,
            respawn_wait_seconds_per_kill: 3.0,
            apply_inferred_spawn_cap: false,
            coin_expectation_model: CoinExpectationModel::MidpointOfPublishedRange,
            drop_quantity_model: Some(DropQuantityModel::OnePerSuccessfulRoll),
            price_model: PriceModel::Shop,
            recently_sold_threshold_multiplier: 3.0,
            consumables: Vec::new(),
            attack_skill_names: Vec::new(),
            rotation_skills: Vec::new(),
            unavailable_attack_skills: Vec::new(),
            derive_recovery_from_regen: false,
            resources: None,
        }
    }

    #[test]
    fn cycle_rolls_coins_and_shop_value_remain_separate() {
        let (mob, items) = fixture();
        let estimate = estimate_grinding(&mob, &items, assumptions()).unwrap();
        assert_eq!(
            estimate.encounter.expected_event_timeline.elapsed_seconds,
            9.0
        );
        assert_eq!(estimate.cycle_seconds, 15.0);
        assert_eq!(estimate.kills_per_hour, 240.0);
        assert_eq!(estimate.coins.as_ref().unwrap().expected_per_kill, 15.0);
        assert_eq!(
            estimate.drops[0].expected_successful_rolls_per_kill,
            Some(0.75)
        );
        assert_eq!(estimate.drops[0].expected_quantity_per_kill, Some(0.75));
        assert_eq!(estimate.expected_loot_clicks_per_kill, Some(0.75));
        assert_eq!(estimate.expected_loot_clicks_per_hour, Some(180.0));
        assert_eq!(estimate.expected_item_value_per_kill, Some(7.5));
        assert_eq!(
            estimate.expected_total_coins_and_items_per_hour,
            Some(5_400.0)
        );
        assert_eq!(estimate.expected_net_value_per_hour, Some(5_400.0));
    }

    #[test]
    fn faction_xp_per_hour_preserves_metadata_and_nullability() {
        let (mut mob, items) = fixture();
        mob.faction = Some(value("Rangers", None));
        mob.faction_xp = Some(10);
        let estimate = estimate_grinding(&mob, &items, assumptions()).unwrap();
        assert_eq!(estimate.mob_faction_label.as_deref(), Some("Rangers"));
        assert_eq!(estimate.faction_xp_per_kill, Some(10));
        assert_eq!(estimate.expected_faction_xp_per_hour, Some(2_400.0));
        assert_eq!(
            ranking_value(&estimate, GrindingRankingMetric::FactionXpPerHour),
            Some(2_400.0)
        );

        mob.faction_xp = None;
        let estimate = estimate_grinding(&mob, &items, assumptions()).unwrap();
        assert_eq!(estimate.expected_faction_xp_per_hour, None);
    }

    #[test]
    fn consumables_are_subtracted_from_gross_value() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.consumables.push(ConsumableAssumption {
            label: "Potion".into(),
            expected_quantity_per_kill: 0.5,
            unit_cost: 10.0,
        });
        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        assert_eq!(estimate.expected_consumable_cost_per_kill, 5.0);
        assert_eq!(estimate.expected_net_value_per_kill, Some(17.5));
        assert_eq!(estimate.expected_net_value_per_hour, Some(4_200.0));
    }

    #[test]
    fn legacy_quantity_policies_are_normalized_to_one_per_successful_roll() {
        let (mob, items) = fixture();
        for legacy_model in [
            None,
            Some(DropQuantityModel::UniformInclusiveOneToPublishedMaximum),
        ] {
            let mut scenario = assumptions();
            scenario.drop_quantity_model = legacy_model;
            let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
            assert_eq!(estimate.drops[0].expected_quantity_per_kill, Some(0.75));
            assert_eq!(estimate.expected_item_value_per_hour, Some(1_800.0));
            assert_eq!(
                estimate.assumptions.drop_quantity_model,
                Some(DropQuantityModel::OnePerSuccessfulRoll)
            );
        }
    }

    #[test]
    fn leaderboard_selects_each_mobs_best_profile_then_sorts_and_limits() {
        let (mut best_mob, items) = fixture();
        best_mob.slug = "best".into();
        best_mob.name = "Best".into();
        let mut better_profile = best_mob.drop_profiles[0].clone();
        better_profile.summary = value("Better profile", None);
        better_profile.solo_coins = Some(MobRange { min: 30, max: 30 });
        best_mob.drop_profiles.push(better_profile);

        let mut second_mob = best_mob.clone();
        second_mob.slug = "second".into();
        second_mob.name = "Second".into();
        second_mob.drop_profiles.truncate(1);
        second_mob.drop_profiles[0].solo_coins = Some(MobRange { min: 20, max: 20 });

        let result = grinding_leaderboard(
            &[second_mob, best_mob],
            &items,
            assumptions(),
            GrindingRankingMetric::ExpectedCoinsPerHour,
            1,
            None,
        )
        .unwrap();

        assert_eq!(result.evaluated_mob_count, 2);
        assert_eq!(result.ranked_mob_count, 2);
        assert_eq!(result.skipped_mob_count, 0);
        assert_eq!(result.rows.len(), 1);
        assert_eq!(result.rows[0].rank, 1);
        assert_eq!(result.rows[0].mob_slug, "best");
        assert_eq!(result.rows[0].estimate.drop_profile_index, 1);
        assert_eq!(result.rows[0].ranking_value, 7_200.0);
        assert_eq!(result.rows[0].known_gold_per_hour, Some(9_000.0));
        assert!(
            grinding_leaderboard(
                &[],
                &items,
                assumptions(),
                GrindingRankingMetric::KillsPerHour,
                0,
                None,
            )
            .is_err()
        );
    }

    #[test]
    fn leaderboard_offset_pages_through_global_ranks() {
        let (first, items) = fixture();
        let mut mobs = Vec::new();
        for (index, coins) in [10u64, 30, 20].into_iter().enumerate() {
            let mut mob = first.clone();
            mob.slug = format!("mob-{index}");
            mob.drop_profiles.truncate(1);
            mob.drop_profiles[0].solo_coins = Some(MobRange {
                min: coins,
                max: coins,
            });
            mobs.push(mob);
        }
        let page = grinding_leaderboard_for_faction(
            &mobs,
            &items,
            assumptions(),
            GrindingRankingMetric::ExpectedCoinsPerHour,
            1,
            1,
            None,
            None,
            true,
        )
        .unwrap();

        assert_eq!(page.ranked_mob_count, 3);
        assert_eq!(page.offset, 1);
        assert_eq!(page.rows.len(), 1);
        assert_eq!(page.rows[0].rank, 2);
        assert_eq!(page.rows[0].mob_slug, "mob-2");
    }

    #[test]
    fn leaderboard_can_rank_only_mobs_from_the_selected_faction() {
        let (mut rangers, items) = fixture();
        rangers.slug = "rangers-mob".into();
        rangers.name = "Rangers Mob".into();
        rangers.faction = Some(value("Rangers", None));
        rangers.faction_xp = Some(10);

        let mut pirates = rangers.clone();
        pirates.slug = "pirates-mob".into();
        pirates.name = "Pirates Mob".into();
        pirates.faction = Some(value("Pirates", None));
        pirates.faction_xp = Some(20);

        let result = grinding_leaderboard_for_faction(
            &[pirates, rangers],
            &items,
            assumptions(),
            GrindingRankingMetric::FactionXpPerHour,
            0,
            50,
            None,
            Some("rangers"),
            true,
        )
        .unwrap();

        assert_eq!(result.faction_filter.as_deref(), Some("rangers"));
        assert_eq!(result.total_mob_count, 2);
        assert_eq!(result.evaluated_mob_count, 1);
        assert_eq!(result.faction_filtered_mob_count, 1);
        assert_eq!(result.rows.len(), 1);
        assert_eq!(result.rows[0].mob_slug, "rangers-mob");
    }

    #[test]
    fn net_value_leaderboard_ranks_by_known_gold_when_a_drop_value_is_unknown() {
        let (mut mob, items) = fixture();
        let mut unknown_drop = mob.drop_profiles[0].drops[0].clone();
        unknown_drop.item = value("Unknown loot", Some("/items/unknown-loot"));
        mob.drop_profiles[0].drops.push(unknown_drop.clone());

        let mut scenario = assumptions();
        scenario.consumables.push(ConsumableAssumption {
            label: "Potion".into(),
            expected_quantity_per_kill: 0.5,
            unit_cost: 10.0,
        });
        let result = grinding_leaderboard(
            std::slice::from_ref(&mob),
            &items,
            scenario.clone(),
            GrindingRankingMetric::ExpectedNetValuePerHour,
            10,
            None,
        )
        .unwrap();

        assert_eq!(result.ranked_mob_count, 1);
        assert_eq!(result.rows[0].ranking_value, 4_200.0);
        assert_eq!(result.rows[0].known_gold_per_hour, Some(4_200.0));
        assert_eq!(result.rows[0].estimate.expected_net_value_per_hour, None);
        assert!(
            result
                .notes
                .iter()
                .any(|note| note.contains("unknown drop values contribute zero"))
        );

        mob.drop_profiles[0].solo_coins = None;
        mob.drop_profiles[0].drops = vec![unknown_drop];
        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        assert_eq!(known_gold_per_hour(&estimate), None);
    }

    #[test]
    fn hybrid_pricing_uses_recently_sold_only_at_the_configured_premium() {
        let (mob, mut items) = fixture();
        let mut scenario = assumptions();
        scenario.price_model = PriceModel::ShopOrRecentlySold;

        items[0].recently_sold_price = Some(29);
        let drop = &estimate_grinding(&mob, &items, scenario.clone())
            .unwrap()
            .drops[0];
        assert_eq!(drop.selected_unit_price, Some(10));
        assert_eq!(drop.valuation_source, Some(DropValuationSource::Shop));

        items[0].recently_sold_price = Some(30);
        let drop = &estimate_grinding(&mob, &items, scenario.clone())
            .unwrap()
            .drops[0];
        assert_eq!(drop.selected_unit_price, Some(30));
        assert_eq!(
            drop.valuation_source,
            Some(DropValuationSource::RecentlySoldObservation)
        );
        items[0].recently_sold_price = Some(31);
        assert_eq!(
            estimate_grinding(&mob, &items, scenario.clone())
                .unwrap()
                .drops[0]
                .selected_unit_price,
            Some(31)
        );

        items[0].shop_price = None;
        assert_eq!(
            estimate_grinding(&mob, &items, scenario.clone())
                .unwrap()
                .drops[0]
                .selected_unit_price,
            Some(31)
        );
        items[0].recently_sold_price = None;
        let drop = &estimate_grinding(&mob, &items, scenario).unwrap().drops[0];
        assert_eq!(drop.selected_unit_price, None);
        assert_eq!(drop.valuation_source, None);
    }

    #[test]
    fn unknown_roll_probability_propagates_to_loot_clicks() {
        let (mut mob, items) = fixture();
        mob.drop_profiles[0].drops[0].rolls[1].chance_percent = None;
        let estimate = estimate_grinding(&mob, &items, assumptions()).unwrap();
        assert_eq!(estimate.expected_loot_clicks_per_kill, None);
        assert_eq!(estimate.expected_loot_clicks_per_hour, None);
    }

    #[test]
    fn leaderboard_excludes_resources_boss_candidates_and_click_heavy_routes() {
        let (normal, items) = fixture();
        let mut resource = normal.clone();
        resource.slug = "resource".into();
        resource.required_weapon = Some(value("Mining tool", None));
        let mut boss = normal.clone();
        boss.slug = "boss".into();
        boss.boss_candidate = true;
        let mut daily_dungeon = normal.clone();
        daily_dungeon.slug = "daily-dungeon".into();
        daily_dungeon.locations.push(MobLocation {
            zone: MobLink {
                href: "/zones/crablands---easy-29".into(),
                text: "Crablands - Easy".into(),
                aria_label: None,
            },
            map_location_count: Some(1),
        });
        let mut pirate_dungeon = normal.clone();
        pirate_dungeon.slug = "pirate-dungeon".into();
        pirate_dungeon.locations.push(MobLocation {
            zone: MobLink {
                href: "/zones/pirate-shores---hard-19".into(),
                text: "Pirate Shores - Hard".into(),
                aria_label: None,
            },
            map_location_count: Some(1),
        });

        let included = grinding_leaderboard(
            &[
                normal.clone(),
                resource.clone(),
                boss.clone(),
                daily_dungeon.clone(),
                pirate_dungeon.clone(),
            ],
            &items,
            assumptions(),
            GrindingRankingMetric::KillsPerHour,
            10,
            Some(180.0),
        )
        .unwrap();
        assert_eq!(included.rows.len(), 1);
        assert_eq!(included.rows[0].mob_slug, "mob");
        assert_eq!(included.excluded_resource_mob_count, 1);
        assert_eq!(included.excluded_boss_candidate_count, 1);
        assert_eq!(included.excluded_daily_dungeon_mob_count, 2);
        assert_eq!(included.click_filtered_route_count, 0);

        let filtered = grinding_leaderboard(
            &[normal, resource, boss, daily_dungeon, pirate_dungeon],
            &items,
            assumptions(),
            GrindingRankingMetric::KillsPerHour,
            10,
            Some(179.0),
        )
        .unwrap();
        assert!(filtered.rows.is_empty());
        assert_eq!(filtered.click_filtered_route_count, 1);
    }

    #[test]
    fn click_limit_excludes_routes_with_unknown_click_expectation() {
        let (mut mob, items) = fixture();
        mob.drop_profiles[0].drops[0].rolls[0].chance_percent = None;
        let result = grinding_leaderboard(
            &[mob],
            &items,
            assumptions(),
            GrindingRankingMetric::KillsPerHour,
            10,
            Some(1_000.0),
        )
        .unwrap();
        assert!(result.rows.is_empty());
        assert_eq!(result.click_filtered_route_count, 1);
    }

    #[test]
    fn pricing_threshold_must_be_finite_and_at_least_one() {
        let (mob, items) = fixture();
        for threshold in [0.99, f64::NAN, f64::INFINITY] {
            let mut scenario = assumptions();
            scenario.recently_sold_threshold_multiplier = threshold;
            assert!(estimate_grinding(&mob, &items, scenario).is_err());
        }
    }

    #[test]
    fn comparisons_rank_known_values_and_preserve_failures() {
        let (mob, items) = fixture();
        let mut slower_assumptions = assumptions();
        slower_assumptions.travel_seconds_per_kill = 16.0;
        let result = compare_grinding(
            &[mob],
            &items,
            GrindingComparison {
                ranking_metric: GrindingRankingMetric::ExpectedNetValuePerHour,
                targets: vec![
                    GrindingTarget {
                        mob_slug: "mob".into(),
                        assumptions: assumptions(),
                    },
                    GrindingTarget {
                        mob_slug: "slower".into(),
                        assumptions: slower_assumptions,
                    },
                ],
            },
        )
        .unwrap();
        assert_eq!(result.entries[0].rank, Some(1));
        assert_eq!(result.entries[0].mob_slug, "mob");
        assert_eq!(result.entries[1].rank, None);
        assert!(result.entries[1].error.is_some());
    }

    #[test]
    fn opening_one_shots_reset_attack_interval_and_use_spawn_throughput() {
        let (mut mob, items) = fixture();
        mob.health = Some(5);
        let mut scenario = assumptions();
        scenario.travel_seconds_per_kill = 0.0;
        scenario.recovery_seconds_per_kill = 0.0;
        scenario.respawn_wait_seconds_per_kill = 0.0;

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        assert_eq!(
            estimate.encounter.expected_event_timeline.elapsed_seconds,
            0.0
        );
        assert_eq!(estimate.cycle_seconds, 0.0);
        assert_eq!(estimate.published_map_location_count, Some(4));
        assert_eq!(estimate.inferred_spawn_cap_kills_per_hour, Some(480.0));
        assert_eq!(estimate.uncapped_kills_per_hour, 480.0);
        assert!(estimate.spawn_cap_applied);
        assert_eq!(estimate.kills_per_hour, 480.0);
    }

    #[test]
    fn inferred_spawn_cap_is_opt_in_for_positive_duration_routes() {
        let (mut mob, items) = fixture();
        mob.health = Some(50);
        let mut scenario = assumptions();
        scenario.travel_seconds_per_kill = 0.0;
        scenario.recovery_seconds_per_kill = 0.0;
        scenario.respawn_wait_seconds_per_kill = 0.0;
        scenario.apply_inferred_spawn_cap = true;

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        assert_eq!(estimate.published_map_location_count, Some(4));
        assert_eq!(estimate.cycle_seconds, 4.0);
        assert_eq!(estimate.uncapped_kills_per_hour, 900.0);
        assert_eq!(estimate.inferred_spawn_cap_kills_per_hour, Some(480.0));
        assert!(estimate.spawn_cap_applied);
        assert_eq!(estimate.kills_per_hour, 480.0);
    }

    #[test]
    fn zero_second_cycle_requires_a_published_spawn_count() {
        let (mut mob, items) = fixture();
        mob.health = Some(5);
        mob.drop_profiles[0].map_location_count = None;
        let mut scenario = assumptions();
        scenario.travel_seconds_per_kill = 0.0;
        scenario.recovery_seconds_per_kill = 0.0;
        scenario.respawn_wait_seconds_per_kill = 0.0;

        let error = estimate_grinding(&mob, &items, scenario).unwrap_err();
        assert!(error.contains("positive published spawn count"));
    }

    fn resources(out_of_combat_energy: f64, out_of_combat_health: f64) -> PlayerResourceRates {
        PlayerResourceRates {
            maximum_energy: 1_000.0,
            active_energy_per_second: 0.0,
            out_of_combat_energy_per_second: out_of_combat_energy,
            out_of_combat_health_per_second: out_of_combat_health,
            active_health_per_second: 0.0,
        }
    }

    fn rotation_skill(energy_cost: f64) -> RotationSkill {
        RotationSkill {
            skill_name: "Bolt".into(),
            skill_slug: "bolt-1".into(),
            expected_damage_per_cast: 20.0,
            minimum_repeat_seconds: 2.0,
            channel_seconds: 1.0,
            energy_cost,
        }
    }

    #[test]
    fn free_skill_rotation_adds_to_basic_attacks() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.resources = Some(resources(0.0, 1.0));
        scenario.rotation_skills = vec![rotation_skill(0.0)];

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        let rotation = estimate.skill_rotation.unwrap();
        // 10 skill DPS on top of 10 basic: 10 at t=0, then 20 per second.
        assert_eq!(rotation.expected_skill_dps, 10.0);
        assert!(!rotation.energy_limited);
        assert_eq!(estimate.encounter.expected_outgoing_dps, 20.0);
        assert_eq!(
            estimate.encounter.expected_event_timeline.elapsed_seconds,
            5.0
        );
        assert_eq!(rotation.skills[0].casts_per_kill, 2.5);
        assert_eq!(estimate.cycle_seconds, 11.0);
    }

    #[test]
    fn energy_limited_rotation_spends_only_regenerated_energy() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        // 6 seconds of downtime plus the 2-second combat-end catch-up tick at
        // 5 Energy/s fund 40 Energy per kill; full speed would need 10 Energy
        // per second of combat.
        scenario.resources = Some(resources(5.0, 1.0));
        scenario.rotation_skills = vec![rotation_skill(20.0)];

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        let rotation = estimate.skill_rotation.unwrap();
        let combat = estimate.encounter.expected_event_timeline.elapsed_seconds;
        assert!(rotation.energy_limited);
        assert_eq!(combat, 6.0);
        assert!((rotation.energy_spent_per_combat_second * combat - 40.0).abs() < 1e-6);
    }

    #[test]
    fn active_health_ticks_offset_combat_damage_and_speed_recovery() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.derive_recovery_from_regen = true;
        let mut rates = resources(0.0, 0.0);
        rates.active_health_per_second = 0.25;
        scenario.resources = Some(rates);

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        // 4 Health taken over a 9-second fight, 2.25 healed back by active
        // ticks during it: 1.75 lost needs 7 seconds at 0.25/s, 6 of which
        // travel, recovery, and respawn already cover.
        assert!((estimate.expected_health_lost_per_kill - 1.75).abs() < 1e-9);
        assert!((estimate.derived_recovery_seconds_per_kill - 1.0).abs() < 1e-9);
    }

    #[test]
    fn regeneration_recovery_covers_health_lost_beyond_existing_downtime() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.derive_recovery_from_regen = true;
        scenario.resources = Some(resources(0.0, 0.25));

        let estimate = estimate_grinding(&mob, &items, scenario).unwrap();
        // Mob hits for 1 at t=2,4,6,8 before dying at t=9: 4 Health lost needs
        // 16 seconds at 0.25/s. The combat-end catch-up tick is worth 2 of them
        // and 6 seconds of travel, recovery, and respawn already elapse, so 8
        // more are added.
        assert_eq!(estimate.expected_health_lost_per_kill, 4.0);
        assert_eq!(estimate.derived_recovery_seconds_per_kill, 8.0);
        assert_eq!(estimate.recovery_seconds_per_kill, 10.0);
        assert_eq!(estimate.cycle_seconds, 23.0);
    }

    #[test]
    fn rotation_and_regeneration_need_build_resources() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.derive_recovery_from_regen = true;
        assert!(estimate_grinding(&mob, &items, scenario).is_err());
    }

    #[test]
    fn leaderboard_counts_unsurvivable_mobs_separately() {
        let (mob, items) = fixture();
        let mut scenario = assumptions();
        scenario.encounter.player_max_health = 1.0;
        let result = grinding_leaderboard(
            &[mob],
            &items,
            scenario,
            GrindingRankingMetric::ExpectedCoinsPerHour,
            10,
            None,
        )
        .unwrap();
        assert!(result.rows.is_empty());
        assert_eq!(result.unsurvivable_mob_count, 1);
        assert_eq!(result.failed_route_count, 0);
    }

    #[test]
    fn seasonal_mobs_follow_the_toggle_and_need_verified_stats() {
        let (regular, items) = fixture();
        let mut verified = regular.clone();
        verified.slug = "verified".into();
        verified.season = Some("Christmas".into());
        verified.seasonal_stats_verified = true;
        let mut unverified = verified.clone();
        unverified.slug = "unverified".into();
        unverified.seasonal_stats_verified = false;
        let mobs = [regular, verified, unverified];
        let run = |include| {
            grinding_leaderboard_for_faction(
                &mobs,
                &items,
                assumptions(),
                GrindingRankingMetric::ExpectedCoinsPerHour,
                0,
                10,
                None,
                None,
                include,
            )
            .unwrap()
        };

        let included = run(true);
        let slugs: Vec<_> = included
            .rows
            .iter()
            .map(|row| row.mob_slug.as_str())
            .collect();
        assert_eq!(slugs.len(), 2);
        assert!(slugs.contains(&"verified") && slugs.contains(&"mob"));
        assert_eq!(included.excluded_unverified_seasonal_mob_count, 1);
        assert_eq!(included.excluded_seasonal_mob_count, 0);
        let seasonal_row = included
            .rows
            .iter()
            .find(|row| row.mob_slug == "verified")
            .unwrap();
        assert_eq!(seasonal_row.season.as_deref(), Some("Christmas"));

        let excluded = run(false);
        assert_eq!(excluded.rows.len(), 1);
        assert_eq!(excluded.excluded_seasonal_mob_count, 2);
    }

    #[test]
    fn mob_debuffs_are_flagged_as_unmodeled() {
        let (mut mob, items) = fixture();
        mob.debuffs = vec![value("Pinched", Some("/skills/pinched-304"))];
        let estimate = estimate_grinding(&mob, &items, assumptions()).unwrap();
        assert_eq!(estimate.unmodeled_mob_debuffs, vec!["Pinched".to_string()]);
    }

    #[test]
    fn losing_encounters_and_bad_profile_indices_are_rejected() {
        let (mob, items) = fixture();
        let mut losing = assumptions();
        losing.encounter.player_max_health = 1.0;
        assert!(estimate_grinding(&mob, &items, losing).is_err());
        let mut missing = assumptions();
        missing.drop_profile_index = 1;
        assert!(estimate_grinding(&mob, &items, missing).is_err());
    }
}
