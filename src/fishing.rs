//! Fishing spots, catch tables, and loadout evaluation.
//!
//! The public database archives fishing items but no fishing spots or catch
//! tables. `data/fishing.json` is imported from a fo2-tracker export of the game
//! server's fishing data by `scripts/import-fishing-tracker.py` (the older
//! community-sheet importer is `scripts/import-fishing-sheet.py`); every fish
//! and bait slug must resolve to a `Fishing Gear` item. Catch weights, bite timing, and the role of Line
//! Strength are not published, so evaluation only answers which fish a loadout
//! can catch where, never how often.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::db::{FISHING_REGIONS, Item};

pub const FISHING_GEAR_TYPE: &str = "Fishing Gear";

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishingData {
    pub schema_version: u32,
    pub source: FishingSource,
    pub regions: Vec<String>,
    pub fish: Vec<FishRecord>,
    pub areas: Vec<FishingArea>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishingSource {
    pub title: String,
    pub url: String,
    pub retrieved: String,
    pub notes: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishRecord {
    pub item_slug: String,
    pub name: String,
    pub region: String,
    /// Minimum total Fishing Power reported by the source sheet.
    pub min_power: i32,
    pub bait_slugs: Vec<String>,
    pub donation_value: u32,
    pub fishing_xp: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishingArea {
    pub id: String,
    pub zone_code: String,
    pub zone_name: String,
    pub zone_slug: String,
    pub region: String,
    /// Event whose water this is (Harvest, Christmas); only fishable while it runs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub season: Option<String>,
    pub map: FishingMap,
    pub spots: Vec<FishingSpot>,
}

/// A public-database zone map; spot positions are pixels on this image.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishingMap {
    pub image_url: String,
    pub width: u32,
    pub height: u32,
}

pub const ZONE_MAP_URL_PREFIX: &str = "https://db.fantasyonline2.com/game/maps/content/";

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FishingSpot {
    pub number: u32,
    pub fish_slugs: Vec<String>,
    /// Spot centre on the zone map, or `None` when it has not been located.
    #[serde(default)]
    pub position: Option<SpotPosition>,
    /// False when the source has not recorded this spot's catch table yet.
    pub recorded: bool,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct SpotPosition {
    pub x: u32,
    pub y: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum GearSlot {
    Rod,
    Line,
    Hook,
    Tackle,
    Bait,
}

impl GearSlot {
    pub const ALL: [Self; 5] = [Self::Rod, Self::Line, Self::Hook, Self::Tackle, Self::Bait];

    pub const fn label(self) -> &'static str {
        match self {
            Self::Rod => "Rod",
            Self::Line => "Line",
            Self::Hook => "Hook",
            Self::Tackle => "Tackle",
            Self::Bait => "Bait",
        }
    }
}

/// Classify a fishing item into its equipment slot.
///
/// Rods carry a `Fishing Region` list and baits a `[REGION BAIT]` description
/// tag. Lines, hooks, and tackle have no typed marker, so they are separated by
/// the published artwork path (`fishing-line-`, `fishing-hook-`, `fishing-tackle-`).
pub fn gear_slot(item: &Item) -> Option<GearSlot> {
    if item.item_type != FISHING_GEAR_TYPE {
        return None;
    }
    let fishing = item.fishing.as_ref()?;
    if !fishing.regions.is_empty() {
        return Some(GearSlot::Rod);
    }
    if fishing.bait_region.is_some() {
        return Some(GearSlot::Bait);
    }
    let icon = item.image_url.as_deref()?.rsplit('/').next()?;
    if icon.starts_with("fishing-line-") {
        Some(GearSlot::Line)
    } else if icon.starts_with("fishing-hook-") {
        Some(GearSlot::Hook)
    } else if icon.starts_with("fishing-tackle-") {
        Some(GearSlot::Tackle)
    } else {
        None
    }
}

/// Check every dataset reference against the item catalog.
pub fn validate(data: &FishingData, items: &[Item]) -> Result<(), String> {
    if data.schema_version != 1 {
        return Err(format!(
            "unsupported fishing schema version {}",
            data.schema_version
        ));
    }
    let items: BTreeMap<&str, &Item> = items
        .iter()
        .map(|item| (item.slug.as_str(), item))
        .collect();
    let mut fish_regions = BTreeMap::new();
    for fish in &data.fish {
        let item = items
            .get(fish.item_slug.as_str())
            .ok_or_else(|| format!("fish {} is not an archived item", fish.item_slug))?;
        if item.item_type != FISHING_GEAR_TYPE {
            return Err(format!("fish {} is not Fishing Gear", fish.item_slug));
        }
        if !FISHING_REGIONS.contains(&fish.region.as_str()) {
            return Err(format!(
                "fish {} has unknown region {}",
                fish.item_slug, fish.region
            ));
        }
        if fish_regions
            .insert(fish.item_slug.as_str(), fish.region.as_str())
            .is_some()
        {
            return Err(format!("duplicate fish {}", fish.item_slug));
        }
        if fish.bait_slugs.is_empty() {
            return Err(format!("fish {} lists no bait", fish.item_slug));
        }
        for bait in &fish.bait_slugs {
            let bait_item = items.get(bait.as_str()).ok_or_else(|| {
                format!("bait {bait} for {} is not an archived item", fish.item_slug)
            })?;
            if gear_slot(bait_item) != Some(GearSlot::Bait) {
                return Err(format!(
                    "{bait} listed as bait for {} is not bait",
                    fish.item_slug
                ));
            }
            let bait_region = bait_item
                .fishing
                .as_ref()
                .and_then(|f| f.bait_region.as_deref());
            if bait_region != Some(fish.region.as_str()) {
                return Err(format!(
                    "bait {bait} ({bait_region:?}) does not match {} region {}",
                    fish.item_slug, fish.region
                ));
            }
        }
    }
    let mut area_ids = BTreeSet::new();
    for area in &data.areas {
        if !area_ids.insert(area.id.as_str()) {
            return Err(format!("duplicate fishing area {}", area.id));
        }
        if !area.map.image_url.starts_with(ZONE_MAP_URL_PREFIX)
            || area.map.width == 0
            || area.map.height == 0
        {
            return Err(format!(
                "fishing area {} has an unexpected zone map",
                area.id
            ));
        }
        for spot in &area.spots {
            if let Some(position) = spot.position
                && (position.x >= area.map.width || position.y >= area.map.height)
            {
                return Err(format!(
                    "{} spot {} is outside its zone map",
                    area.id, spot.number
                ));
            }
            if spot.recorded == spot.fish_slugs.is_empty() {
                return Err(format!(
                    "{} spot {} recorded flag disagrees with its catch list",
                    area.id, spot.number
                ));
            }
            for slug in &spot.fish_slugs {
                match fish_regions.get(slug.as_str()) {
                    None => {
                        return Err(format!(
                            "{} spot {} lists unknown fish {slug}",
                            area.id, spot.number
                        ));
                    }
                    Some(region) if *region != area.region => {
                        return Err(format!(
                            "{slug} in {} is not a {} fish",
                            area.id, area.region
                        ));
                    }
                    Some(_) => {}
                }
            }
        }
    }
    Ok(())
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FishingLoadout {
    #[serde(default)]
    pub rod: Option<String>,
    #[serde(default)]
    pub line: Option<String>,
    #[serde(default)]
    pub hook: Option<String>,
    #[serde(default)]
    pub tackle: Option<String>,
    #[serde(default)]
    pub bait: Option<String>,
    /// The player's fishing skill level, used only to flag gear requirements.
    #[serde(default)]
    pub fishing_level: Option<u32>,
}

#[derive(Debug, Serialize)]
pub struct LoadoutPiece {
    pub slot: GearSlot,
    pub slug: String,
    pub name: String,
    pub power: i32,
    pub line_strength: i32,
    pub level: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FishStatus {
    /// Region, bait, and minimum power are all satisfied by the loadout.
    Catchable,
    /// The rod cannot fish this fish's region.
    RodRegion,
    /// The selected bait belongs to another region.
    BaitRegion,
    /// The selected bait is not one this fish takes.
    BaitNotTaken,
    /// Total Fishing Power is below the reported minimum.
    NeedsPower,
}

#[derive(Debug, Serialize)]
pub struct FishEvaluation {
    pub slug: String,
    pub status: FishStatus,
    /// Additional Fishing Power needed; zero when power is sufficient.
    pub power_shortfall: i32,
}

#[derive(Debug, Serialize)]
pub struct SpotEvaluation {
    pub number: u32,
    pub recorded: bool,
    pub catchable: usize,
    pub total: usize,
}

#[derive(Debug, Serialize)]
pub struct AreaEvaluation {
    pub id: String,
    pub rod_fits: Option<bool>,
    pub bait_fits: Option<bool>,
    pub catchable: usize,
    pub spots: Vec<SpotEvaluation>,
}

#[derive(Debug, Serialize)]
pub struct FishingEvaluation {
    pub pieces: Vec<LoadoutPiece>,
    pub total_power: i32,
    pub total_line_strength: i32,
    pub required_level: Option<u32>,
    pub rod_regions: Vec<String>,
    pub bait_region: Option<String>,
    pub warnings: Vec<String>,
    pub fish: Vec<FishEvaluation>,
    pub areas: Vec<AreaEvaluation>,
    pub assumptions: Vec<&'static str>,
}

pub const ASSUMPTIONS: [&str; 4] = [
    "Total Fishing Power is the sum of the rod, line, hook, tackle, and bait; a fish is reachable when it meets its published minimum power.",
    "Without a rod or bait selected, region and bait restrictions are not applied.",
    "Line Strength is shown but not used: its effect is not published.",
    "Catch odds and bite timing are unknown, so no catches/hour or gold/hour is estimated.",
];

pub fn evaluate(
    data: &FishingData,
    items: &[Item],
    loadout: &FishingLoadout,
) -> Result<FishingEvaluation, String> {
    let catalog: BTreeMap<&str, &Item> = items
        .iter()
        .map(|item| (item.slug.as_str(), item))
        .collect();
    let mut pieces = Vec::new();
    for (slot, slug) in [
        (GearSlot::Rod, &loadout.rod),
        (GearSlot::Line, &loadout.line),
        (GearSlot::Hook, &loadout.hook),
        (GearSlot::Tackle, &loadout.tackle),
        (GearSlot::Bait, &loadout.bait),
    ] {
        let Some(slug) = slug.as_deref().filter(|slug| !slug.is_empty()) else {
            continue;
        };
        let item = catalog
            .get(slug)
            .ok_or_else(|| format!("{} {slug} is not an archived item", slot.label()))?;
        if gear_slot(item) != Some(slot) {
            return Err(format!(
                "{} is not a fishing {}",
                item.name,
                slot.label().to_lowercase()
            ));
        }
        let stats = item
            .fishing
            .as_ref()
            .expect("classified gear has fishing stats");
        pieces.push(LoadoutPiece {
            slot,
            slug: item.slug.clone(),
            name: item.name.clone(),
            power: stats.power.unwrap_or(0),
            line_strength: stats.line_strength.unwrap_or(0),
            level: stats.level,
        });
    }

    let total_power: i32 = pieces.iter().map(|piece| piece.power).sum();
    let total_line_strength: i32 = pieces.iter().map(|piece| piece.line_strength).sum();
    let required_level = pieces.iter().filter_map(|piece| piece.level).max();
    let rod_regions = loadout
        .rod
        .as_deref()
        .and_then(|slug| catalog.get(slug))
        .and_then(|item| item.fishing.as_ref())
        .map(|fishing| fishing.regions.clone())
        .unwrap_or_default();
    let bait_region = loadout
        .bait
        .as_deref()
        .and_then(|slug| catalog.get(slug))
        .and_then(|item| item.fishing.as_ref())
        .and_then(|fishing| fishing.bait_region.clone());

    let mut warnings = Vec::new();
    if let Some(level) = loadout.fishing_level {
        for piece in &pieces {
            if piece.level.is_some_and(|required| required > level) {
                warnings.push(format!(
                    "{} needs Fishing Level {}.",
                    piece.name,
                    piece.level.unwrap_or_default()
                ));
            }
        }
    }
    if let Some(bait_region) = &bait_region
        && !rod_regions.is_empty()
        && !rod_regions.contains(bait_region)
    {
        warnings.push(format!(
            "The rod cannot fish {bait_region} water, so this bait has nowhere to be used."
        ));
    }

    let has_rod = !rod_regions.is_empty();
    let fish: Vec<FishEvaluation> = data
        .fish
        .iter()
        .map(|fish| {
            let power_shortfall = (fish.min_power - total_power).max(0);
            let status = if has_rod && !rod_regions.contains(&fish.region) {
                FishStatus::RodRegion
            } else if bait_region
                .as_ref()
                .is_some_and(|region| *region != fish.region)
            {
                FishStatus::BaitRegion
            } else if loadout
                .bait
                .as_ref()
                .is_some_and(|bait| !fish.bait_slugs.contains(bait))
            {
                FishStatus::BaitNotTaken
            } else if power_shortfall > 0 {
                FishStatus::NeedsPower
            } else {
                FishStatus::Catchable
            };
            FishEvaluation {
                slug: fish.item_slug.clone(),
                status,
                power_shortfall,
            }
        })
        .collect();
    let catchable: BTreeSet<&str> = fish
        .iter()
        .filter(|fish| fish.status == FishStatus::Catchable)
        .map(|fish| fish.slug.as_str())
        .collect();

    let areas = data
        .areas
        .iter()
        .map(|area| {
            let spots: Vec<SpotEvaluation> = area
                .spots
                .iter()
                .map(|spot| SpotEvaluation {
                    number: spot.number,
                    recorded: spot.recorded,
                    catchable: spot
                        .fish_slugs
                        .iter()
                        .filter(|slug| catchable.contains(slug.as_str()))
                        .count(),
                    total: spot.fish_slugs.len(),
                })
                .collect();
            let area_fish: BTreeSet<&str> = area
                .spots
                .iter()
                .flat_map(|spot| spot.fish_slugs.iter().map(String::as_str))
                .filter(|slug| catchable.contains(slug))
                .collect();
            AreaEvaluation {
                id: area.id.clone(),
                rod_fits: has_rod.then(|| rod_regions.contains(&area.region)),
                bait_fits: bait_region.as_ref().map(|region| *region == area.region),
                catchable: area_fish.len(),
                spots,
            }
        })
        .collect();

    Ok(FishingEvaluation {
        pieces,
        total_power,
        total_line_strength,
        required_level,
        rod_regions,
        bait_region,
        warnings,
        fish,
        areas,
        assumptions: ASSUMPTIONS.to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::FishingStats;

    fn gear(slug: &str, icon: &str, fishing: FishingStats) -> Item {
        serde_json::from_value::<Item>(serde_json::json!({
            "name": slug, "slug": slug, "item_type": FISHING_GEAR_TYPE,
            "image_url": format!("https://art.example/{icon}"),
            "damage_min": null, "damage_max": null, "attack_speed": null,
            "stats": {}, "requirements": {},
            "market_price": null, "recently_sold_price": null, "shop_price": 10,
            "sellable_to_shops": true, "rebirth": false, "unparsed_tooltip_lines": []
        }))
        .map(|mut item| {
            item.fishing = (fishing != FishingStats::default()).then_some(fishing);
            item
        })
        .unwrap()
    }

    fn map() -> FishingMap {
        FishingMap {
            image_url: format!("{ZONE_MAP_URL_PREFIX}lake-0123.webp"),
            width: 100,
            height: 80,
        }
    }

    fn fixture() -> (FishingData, Vec<Item>) {
        let stats = |power, regions: &[&str], bait: Option<&str>| FishingStats {
            power: Some(power),
            line_strength: Some(2),
            level: Some(3),
            regions: regions.iter().map(|r| (*r).to_owned()).collect(),
            bait_region: bait.map(str::to_owned),
        };
        let items = vec![
            gear(
                "rod",
                "weapon-fishing-1-icon.png",
                stats(10, &["Freshwater", "Harvest"], None),
            ),
            gear("hook", "fishing-hook-a-icon.png", stats(5, &[], None)),
            gear(
                "worm",
                "bait-worm-icon.png",
                stats(3, &[], Some("Freshwater")),
            ),
            gear("flea", "sand-flea-icon.png", stats(3, &[], Some("Ocean"))),
            gear("minnow", "fish-minnow-icon.png", FishingStats::default()),
            gear("pike", "fish-pike-icon.png", FishingStats::default()),
            gear("eel", "fish-eel-icon.png", FishingStats::default()),
        ];
        let fish = |slug: &str, region: &str, min_power, bait: &str| FishRecord {
            item_slug: slug.into(),
            name: slug.into(),
            region: region.into(),
            min_power,
            bait_slugs: vec![bait.into()],
            donation_value: 1,
            fishing_xp: 10,
        };
        let data = FishingData {
            schema_version: 1,
            source: FishingSource {
                title: "t".into(),
                url: "u".into(),
                retrieved: "2026-12-03".into(),
                notes: "n".into(),
            },
            regions: FISHING_REGIONS.iter().map(|r| (*r).to_owned()).collect(),
            fish: vec![
                fish("minnow", "Freshwater", 15, "worm"),
                fish("pike", "Freshwater", 30, "worm"),
                fish("eel", "Ocean", 1, "flea"),
            ],
            areas: vec![
                FishingArea {
                    id: "lake".into(),
                    zone_code: "L".into(),
                    zone_name: "Lake".into(),
                    zone_slug: "lake-1".into(),
                    region: "Freshwater".into(),
                    season: None,
                    map: map(),
                    spots: vec![
                        FishingSpot {
                            number: 1,
                            fish_slugs: vec!["minnow".into(), "pike".into()],
                            position: Some(SpotPosition { x: 10, y: 20 }),
                            recorded: true,
                        },
                        FishingSpot {
                            number: 2,
                            fish_slugs: vec![],
                            position: None,
                            recorded: false,
                        },
                    ],
                },
                FishingArea {
                    id: "sea".into(),
                    zone_code: "S".into(),
                    zone_name: "Sea".into(),
                    zone_slug: "sea-1".into(),
                    region: "Ocean".into(),
                    season: None,
                    map: map(),
                    spots: vec![FishingSpot {
                        number: 1,
                        fish_slugs: vec!["eel".into()],
                        position: None,
                        recorded: true,
                    }],
                },
            ],
        };
        (data, items)
    }

    #[test]
    fn gear_is_classified_by_regions_bait_tag_and_artwork() {
        let (_, items) = fixture();
        let slots: Vec<_> = items.iter().map(gear_slot).collect();
        assert_eq!(
            slots,
            [
                Some(GearSlot::Rod),
                Some(GearSlot::Hook),
                Some(GearSlot::Bait),
                Some(GearSlot::Bait),
                None,
                None,
                None
            ]
        );
    }

    #[test]
    fn fixture_validates_and_bad_references_are_rejected() {
        let (mut data, items) = fixture();
        validate(&data, &items).unwrap();
        data.areas[0].spots[0].position = Some(SpotPosition { x: 100, y: 1 });
        assert!(
            validate(&data, &items)
                .unwrap_err()
                .contains("outside its zone map")
        );
        let (mut data, items) = fixture();
        data.areas[0].map.image_url = "https://example.com/map.webp".into();
        assert!(
            validate(&data, &items)
                .unwrap_err()
                .contains("unexpected zone map")
        );
        let (mut data, items) = fixture();
        data.areas[1].spots[0].fish_slugs.push("minnow".into());
        assert!(
            validate(&data, &items)
                .unwrap_err()
                .contains("not a Ocean fish")
        );
        let (mut data, items) = fixture();
        data.fish[0].bait_slugs = vec!["flea".into()];
        assert!(
            validate(&data, &items)
                .unwrap_err()
                .contains("does not match")
        );
    }

    #[test]
    fn evaluation_sums_power_and_applies_region_bait_and_power_rules() {
        let (data, items) = fixture();
        let loadout = FishingLoadout {
            rod: Some("rod".into()),
            hook: Some("hook".into()),
            bait: Some("worm".into()),
            fishing_level: Some(2),
            ..Default::default()
        };
        let result = evaluate(&data, &items, &loadout).unwrap();
        assert_eq!(result.total_power, 18);
        assert_eq!(result.total_line_strength, 6);
        assert_eq!(result.required_level, Some(3));
        assert_eq!(result.warnings.len(), 3, "{:?}", result.warnings);
        let status: BTreeMap<_, _> = result
            .fish
            .iter()
            .map(|f| (f.slug.as_str(), (f.status, f.power_shortfall)))
            .collect();
        assert_eq!(status["minnow"], (FishStatus::Catchable, 0));
        assert_eq!(status["pike"], (FishStatus::NeedsPower, 12));
        assert_eq!(status["eel"].0, FishStatus::RodRegion);
        assert_eq!(result.areas[0].rod_fits, Some(true));
        assert_eq!(result.areas[0].catchable, 1);
        assert!(!result.areas[0].spots[1].recorded);
        assert_eq!(result.areas[1].rod_fits, Some(false));
    }

    #[test]
    fn empty_loadout_ignores_region_and_bait_and_wrong_slots_fail() {
        let (data, items) = fixture();
        let result = evaluate(&data, &items, &FishingLoadout::default()).unwrap();
        assert_eq!(result.total_power, 0);
        assert!(
            result
                .fish
                .iter()
                .all(|f| f.status != FishStatus::RodRegion)
        );
        assert_eq!(result.areas[0].rod_fits, None);
        let wrong = FishingLoadout {
            rod: Some("hook".into()),
            ..Default::default()
        };
        assert!(
            evaluate(&data, &items, &wrong)
                .unwrap_err()
                .contains("not a fishing rod")
        );
        let ocean_bait = FishingLoadout {
            bait: Some("flea".into()),
            ..Default::default()
        };
        let result = evaluate(&data, &items, &ocean_bait).unwrap();
        assert_eq!(result.fish[0].status, FishStatus::BaitRegion);
        assert_eq!(result.fish[2].status, FishStatus::Catchable);
    }
}
