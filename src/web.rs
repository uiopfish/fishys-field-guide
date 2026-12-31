//! Dependency-free local web server for the read-only data explorer and calculators.

use std::collections::{BTreeMap, BTreeSet, HashMap};
#[cfg(not(target_arch = "wasm32"))]
use std::io::{Read, Write};
#[cfg(not(target_arch = "wasm32"))]
use std::net::{TcpListener, TcpStream};
#[cfg(not(target_arch = "wasm32"))]
use std::sync::Arc;
#[cfg(not(target_arch = "wasm32"))]
use std::thread;

#[cfg(not(target_arch = "wasm32"))]
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::character::{
    ActiveSkillRole, CharacterBuild, EquipmentSlot, PriceSource, ShopPrices, inspect_build,
    price_item, skill_supports_role,
};
#[cfg(not(target_arch = "wasm32"))]
use crate::db::load_skills;
use crate::db::{Item, ItemSet, Skill};

use crate::achievements::{self, AchievementData, FallbackMob};
use crate::fishing::{self, FishingData, FishingLoadout, GearSlot};
use crate::grinding::{
    GrindingAssumptions, GrindingComparison, GrindingRankingMetric, PriceModel,
    apply_build_to_grinding, compare_grinding, estimate_grinding, grinding_leaderboard_for_faction,
    known_gold_per_hour,
};
use crate::housing::{self, HousingData};
use crate::mobs::Mob;
use crate::zones::{self, ZoneData};

pub const FISHING_DATA_PATH: &str = "data/fishing.json";
pub const ZONES_DATA_PATH: &str = "data/zones.json";
pub const ACHIEVEMENTS_DATA_PATH: &str = "data/achievements.json";
pub const HOUSING_DATA_PATH: &str = "data/housing.json";
pub const RANKINGS_DATA_PATH: &str = "data/rankings.json";

#[cfg(not(target_arch = "wasm32"))]
const MAX_REQUEST_BYTES: usize = 2 * 1024 * 1024;
pub const WEB_BUILD_ID: &str = "2026-12-31-negative-crit-v1";
const DEFAULT_PAGE_SIZE: usize = 30;
const MAX_PAGE_SIZE: usize = 100;
const MAX_BUILD_ITEM_IDS: usize = 64;
const MAX_BUILD_SKILL_IDS: usize = 32;

const INDEX_HTML: &str = include_str!("../web/index.html");
const STYLES_CSS: &str = include_str!("../web/styles.css");
const APP_JS: &str = include_str!("../web/app.js");
const FAVICON_PNG: &[u8] = include_bytes!("../web/favicon.png");

pub struct WebData {
    items: Vec<Item>,
    item_sets: Vec<ItemSet>,
    skills: Vec<Skill>,
    mobs: Vec<Mob>,
    item_types: Vec<String>,
    fishing: Option<FishingData>,
    zones: Option<ZoneData>,
    achievements: Option<AchievementData>,
    housing: Option<HousingData>,
    /// Item slug -> lowest NPC shop price, from the zone data.
    shop_prices: ShopPrices,
}

pub const WEB_BUNDLE_SCHEMA_VERSION: u32 = 6;

#[derive(Debug, serde::Deserialize, serde::Serialize)]
pub struct WebBundle {
    pub schema_version: u32,
    pub web_build_id: String,
    pub items: Vec<Item>,
    pub item_sets: Vec<ItemSet>,
    pub skills: Vec<Skill>,
    pub mobs: Vec<Mob>,
    pub fishing: FishingData,
    pub zones: ZoneData,
    pub achievements: AchievementData,
    pub housing: HousingData,
}

impl WebData {
    pub fn new(
        items: Vec<Item>,
        item_sets: Vec<ItemSet>,
        skills: Vec<Skill>,
        mobs: Vec<Mob>,
    ) -> Self {
        let item_types = items
            .iter()
            .map(|item| item.item_type.clone())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
        Self {
            items,
            item_sets,
            skills,
            mobs,
            item_types,
            fishing: None,
            zones: None,
            achievements: None,
            housing: None,
            shop_prices: BTreeMap::new(),
        }
    }

    /// Attach the community fishing dataset after checking it against the items.
    pub fn with_fishing(mut self, fishing: FishingData) -> std::result::Result<Self, String> {
        fishing::validate(&fishing, &self.items)?;
        self.fishing = Some(fishing);
        Ok(self)
    }

    /// Attach the zone dataset after checking its mob and item links.
    pub fn with_zones(mut self, zones: ZoneData) -> std::result::Result<Self, String> {
        zones::validate(&zones, &self.items, &self.mobs)?;
        self.shop_prices = shop_prices(&zones);
        self.zones = Some(zones);
        Ok(self)
    }

    /// Attach the achievement list after checking its mob links.
    pub fn with_achievements(
        mut self,
        achievements: AchievementData,
    ) -> std::result::Result<Self, String> {
        achievements::validate(&achievements, &self.mobs, &self.items)?;
        self.achievements = Some(achievements);
        Ok(self)
    }

    /// Attach the housing plots and pieces after checking their item links.
    pub fn with_housing(mut self, housing: HousingData) -> std::result::Result<Self, String> {
        housing::validate(&housing, &self.items)?;
        self.housing = Some(housing);
        Ok(self)
    }

    pub fn from_bundle(bundle: WebBundle) -> std::result::Result<Self, String> {
        if bundle.schema_version != WEB_BUNDLE_SCHEMA_VERSION {
            return Err(format!(
                "unsupported web bundle schema version: {}",
                bundle.schema_version
            ));
        }
        if bundle.web_build_id != WEB_BUILD_ID {
            return Err(format!(
                "web bundle build mismatch: expected {WEB_BUILD_ID}, received {}",
                bundle.web_build_id
            ));
        }
        Self::new(bundle.items, bundle.item_sets, bundle.skills, bundle.mobs)
            .with_fishing(bundle.fishing)?
            .with_zones(bundle.zones)?
            .with_achievements(bundle.achievements)?
            .with_housing(bundle.housing)
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub fn load() -> Result<Self> {
        let items: Vec<Item> = load_json("data/items.json")?;
        let item_sets = load_json("data/item-sets.json")?;
        let skills = load_skills()?;
        let mobs = crate::mobs::load_mobs_with_seasonal_data()?;
        let fishing = load_json(FISHING_DATA_PATH)?;
        let zones = load_json(ZONES_DATA_PATH)?;
        let achievements = load_json(ACHIEVEMENTS_DATA_PATH)?;
        let housing = load_json(HOUSING_DATA_PATH)?;
        Self::new(items, item_sets, skills, mobs)
            .with_fishing(fishing)
            .map_err(|error| anyhow::anyhow!("{FISHING_DATA_PATH}: {error}"))?
            .with_zones(zones)
            .map_err(|error| anyhow::anyhow!("{ZONES_DATA_PATH}: {error}"))?
            .with_achievements(achievements)
            .map_err(|error| anyhow::anyhow!("{ACHIEVEMENTS_DATA_PATH}: {error}"))?
            .with_housing(housing)
            .map_err(|error| anyhow::anyhow!("{HOUSING_DATA_PATH}: {error}"))
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn load_json<T: serde::de::DeserializeOwned>(path: &str) -> Result<T> {
    serde_json::from_slice(&std::fs::read(path)?).with_context(|| format!("Could not load {path}"))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn serve(address: &str) -> Result<()> {
    let listener = TcpListener::bind(address)
        .with_context(|| format!("Could not bind web server to http://{address}"))?;
    let data = Arc::new(WebData::load()?);
    println!("FO2 Calculator web app: http://{address}");
    println!("Web build: {WEB_BUILD_ID}");
    println!("Press Ctrl+C to stop. Requests are logged below.");
    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                let data = Arc::clone(&data);
                thread::spawn(move || {
                    if let Err(error) = serve_connection(stream, &data) {
                        eprintln!("Web request failed: {error:#}");
                    }
                });
            }
            Err(error) => eprintln!("Could not accept web connection: {error}"),
        }
    }
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn serve_connection(mut stream: TcpStream, data: &WebData) -> Result<()> {
    let started = std::time::Instant::now();
    let peer = stream
        .peer_addr()
        .map(|address| address.to_string())
        .unwrap_or_else(|_| "unknown".into());
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(10)))
        .context("Could not set web request timeout")?;
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 8192];
    let header_end;
    loop {
        let read = stream.read(&mut buffer)?;
        if read == 0 {
            bail!("Connection closed before request headers completed");
        }
        bytes.extend_from_slice(&buffer[..read]);
        if bytes.len() > MAX_REQUEST_BYTES {
            write_response(
                &mut stream,
                Response::json_error(413, "request is too large"),
            )?;
            return Ok(());
        }
        if let Some(index) = find_bytes(&bytes, b"\r\n\r\n") {
            header_end = index + 4;
            break;
        }
    }
    let header_text = std::str::from_utf8(&bytes[..header_end])?.to_owned();
    let content_length = header_text
        .lines()
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.eq_ignore_ascii_case("content-length")
                .then(|| value.trim().parse::<usize>().ok())
                .flatten()
        })
        .unwrap_or(0);
    if header_end + content_length > MAX_REQUEST_BYTES {
        write_response(
            &mut stream,
            Response::json_error(413, "request is too large"),
        )?;
        return Ok(());
    }
    while bytes.len() < header_end + content_length {
        let read = stream.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        bytes.extend_from_slice(&buffer[..read]);
    }
    if bytes.len() < header_end + content_length {
        write_response(
            &mut stream,
            Response::json_error(400, "incomplete request body"),
        )?;
        return Ok(());
    }
    let request_line = header_text.lines().next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or_default();
    let body = &bytes[header_end..header_end + content_length];
    let response = route(data, method, target, body);
    eprintln!(
        "[web {WEB_BUILD_ID}] {peer} {method} {target} -> {} ({} bytes, {} ms)",
        response.status,
        response.body.len(),
        started.elapsed().as_millis()
    );
    write_response(&mut stream, response)?;
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

struct Response {
    status: u16,
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    content_type: &'static str,
    body: Vec<u8>,
}

impl Response {
    fn text(status: u16, content_type: &'static str, body: &str) -> Self {
        Self {
            status,
            content_type,
            body: body.as_bytes().to_vec(),
        }
    }

    fn json(status: u16, value: Value) -> Self {
        match serde_json::to_vec(&value) {
            Ok(body) => Self {
                status,
                content_type: "application/json; charset=utf-8",
                body,
            },
            Err(error) => Self::json_error(500, &format!("response serialization failed: {error}")),
        }
    }

    fn json_error(status: u16, message: &str) -> Self {
        Self::json(status, json!({ "error": message }))
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn write_response(stream: &mut TcpStream, response: Response) -> Result<()> {
    let reason = match response.status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Payload Too Large",
        422 => "Unprocessable Entity",
        _ => "Internal Server Error",
    };
    write!(
        stream,
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-FO2-Build: {WEB_BUILD_ID}\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n",
        response.status,
        reason,
        response.content_type,
        response.body.len()
    )?;
    stream.write_all(&response.body)?;
    Ok(())
}

pub fn dispatch_json(
    data: &WebData,
    method: &str,
    target: &str,
    body: &[u8],
) -> std::result::Result<String, String> {
    let response = route(data, method, target, body);
    let body = String::from_utf8(response.body)
        .map_err(|error| format!("response was not valid UTF-8: {error}"))?;
    if response.status == 200 {
        Ok(body)
    } else {
        let message = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|value| value.get("error")?.as_str().map(str::to_owned))
            .unwrap_or(body);
        Err(message)
    }
}

fn route(data: &WebData, method: &str, target: &str, body: &[u8]) -> Response {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if method == "GET" {
        return match path {
            "/" | "/index.html" => Response::text(200, "text/html; charset=utf-8", INDEX_HTML),
            "/styles.css" => Response::text(200, "text/css; charset=utf-8", STYLES_CSS),
            "/app.js" => Response::text(200, "text/javascript; charset=utf-8", APP_JS),
            "/favicon.png" | "/favicon.ico" => Response {
                status: 200,
                content_type: "image/png",
                body: FAVICON_PNG.to_vec(),
            },
            "/data/rankings.json" => rankings_file(),
            "/api/summary" => summary(data),
            "/api/items" => list_items(data, query),
            "/api/mobs" => list_mobs(data, query),
            "/api/skills" => list_skills(data, query),
            "/api/item-sets" => list_item_sets(data, query),
            "/api/npcs" => list_npcs(data, query),
            "/api/quests" => list_quests(data, query),
            "/api/recipes" => list_recipes(data, query),
            "/api/fishing" => fishing_overview(data),
            "/api/zones" => zones_overview(data),
            "/api/achievements" => achievements_list(data),
            "/api/housing" => housing_overview(data),
            _ if path.starts_with("/api/zones/") => zone_detail(data, &path[11..]),
            _ if path.starts_with("/api/items/") => item_detail(data, &path[11..]),
            _ if path.starts_with("/api/mobs/") => mob_detail(data, &path[10..]),
            _ if path.starts_with("/api/skills/") => skill_detail(data, &path[12..]),
            _ if path.starts_with("/api/item-sets/") => item_set_detail(data, &path[15..]),
            _ if path.starts_with("/api/npcs/") => npc_detail(data, &path[10..]),
            _ if path.starts_with("/api/quests/") => quest_detail(data, &path[12..]),
            _ if path.starts_with("/api/recipes/") => recipe_detail(data, &path[13..]),
            _ => Response::json_error(404, "route not found"),
        };
    }
    if method == "POST" {
        return match path {
            "/api/build/inspect" => inspect_build_api(data, body),
            "/api/build/resolve-ids" => resolve_build_ids_api(data, body),
            "/api/items/prices" => item_prices_api(data, body),
            "/api/grind/compare" => grind_compare_api(data, body),
            "/api/grind/leaderboard" => grind_leaderboard_api(data, body),
            "/api/fishing/evaluate" => fishing_evaluate_api(data, body),

            _ if path.starts_with("/api/grind/") => grind_api(data, &path[11..], body),
            _ => Response::json_error(404, "route not found"),
        };
    }
    Response::json_error(405, "method not allowed")
}

/// Guild and player rankings live outside the game-data bundle (they refresh daily), so the
/// local server reads the file on each request; the static site serves the same file.
fn rankings_file() -> Response {
    #[cfg(not(target_arch = "wasm32"))]
    if let Ok(body) = std::fs::read(RANKINGS_DATA_PATH) {
        return Response {
            status: 200,
            content_type: "application/json; charset=utf-8",
            body,
        };
    }
    Response::json_error(
        404,
        "rankings data is missing; run scripts/fetch-rankings.py --write",
    )
}

fn summary(data: &WebData) -> Response {
    let factions = data
        .mobs
        .iter()
        .filter(|mob| mob.faction_xp.is_some())
        .filter_map(|mob| mob.faction.as_ref().map(|faction| faction.text.clone()))
        .collect::<BTreeSet<_>>();
    let locations = data
        .mobs
        .iter()
        .flat_map(|mob| &mob.locations)
        .map(|location| location.zone.href.as_str())
        .collect::<BTreeSet<_>>()
        .len();
    Response::json(
        200,
        json!({
            "items": data.items.len(),
            "skills": data.skills.len(),
            "item_sets": data.item_sets.len(),
            "mobs": data.mobs.len(),
            "zones": locations,
            "item_types": data.item_types,
            "factions": factions,
            "web_build_id": WEB_BUILD_ID,
            "capabilities": ["builds", "grinding", "comparisons", "fishing", "zones", "achievements", "housing"]
        }),
    )
}

fn query_params(query: &str) -> BTreeMap<String, String> {
    query
        .split('&')
        .filter(|part| !part.is_empty())
        .filter_map(|part| {
            let (key, value) = part.split_once('=').unwrap_or((part, ""));
            Some((percent_decode(key)?, percent_decode(value)?))
        })
        .collect()
}

fn percent_decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut output = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => output.push(b' '),
            b'%' if index + 2 < bytes.len() => {
                let digits = std::str::from_utf8(&bytes[index + 1..index + 3]).ok()?;
                output.push(u8::from_str_radix(digits, 16).ok()?);
                index += 2;
            }
            byte => output.push(byte),
        }
        index += 1;
    }
    String::from_utf8(output).ok()
}

fn paging(params: &BTreeMap<String, String>) -> (usize, usize) {
    let offset = params
        .get("offset")
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    // The Data Explorer loads a whole list once and filters it in the browser.
    if params.get("limit").is_some_and(|limit| limit == "all") {
        return (offset, u32::MAX as usize);
    }
    let limit = params
        .get("limit")
        .and_then(|value| value.parse().ok())
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    (offset, limit)
}

fn matches_search(name: &str, slug: &str, search: &str) -> bool {
    search.is_empty()
        || name.to_ascii_lowercase().contains(search)
        || slug.to_ascii_lowercase().contains(search)
}

fn matches_skill_search(skill: &Skill, search: &str) -> bool {
    if matches_search(&skill.name, &skill.slug, search) {
        return true;
    }
    let aliases: &[&str] = match skill.slug.as_str() {
        "firoc-power-297" => &["firoctopus"],
        _ => &[],
    };
    if aliases.iter().any(|alias| alias.contains(search)) {
        return true;
    }
    let Some(rank) = skill.rank else {
        return false;
    };
    let name = skill.name.to_ascii_lowercase();
    format!("{name} {rank}").contains(search)
        || format!("{name} rank {rank}").contains(search)
        || format!("{} {rank}", skill.slug.to_ascii_lowercase()).contains(search)
        || aliases.iter().any(|alias| {
            format!("{alias} {rank}").contains(search)
                || format!("{alias} rank {rank}").contains(search)
        })
}

/// A skill's image comes from the item that teaches it. A rank no item teaches (often rank 1)
/// borrows the image of the closest rank that has one.
fn skill_image_url<'a>(data: &'a WebData, skill: &Skill) -> Option<&'a str> {
    let rank = skill.rank?;
    let teaching_prefix = format!("teaches {} rank ", skill.name.to_ascii_lowercase());
    data.items
        .iter()
        .filter_map(|item| {
            let image = item.image_url.as_deref()?;
            let description = item.description.as_deref()?.to_ascii_lowercase();
            let (taught, _) = description
                .strip_prefix(&teaching_prefix)?
                .split_once('.')?;
            Some((taught.parse::<u32>().ok()?.abs_diff(u32::from(rank)), image))
        })
        .min_by_key(|(distance, _)| *distance)
        .map(|(_, image)| image)
}

/// A set is pictured by its two-handed weapon (a bow for the archer sets), or else its first piece.
fn item_set_image_url<'a>(data: &'a WebData, set: &ItemSet) -> Option<&'a str> {
    set.pieces
        .iter()
        .filter(|piece| {
            data.items.iter().any(|item| {
                item.slug == piece.slug
                    && (item.item_type.starts_with("Two-Hand") || item.item_type == "Bow")
            })
        })
        .chain(&set.pieces)
        .find_map(|piece| item_image_url(data, &piece.slug))
}

fn item_image_url<'a>(data: &'a WebData, slug: &str) -> Option<&'a str> {
    data.items
        .iter()
        .find(|item| item.slug == slug)
        .and_then(|item| item.image_url.as_deref())
}

fn page_response(records: Vec<Value>, total: usize, offset: usize, limit: usize) -> Response {
    Response::json(
        200,
        json!({ "records": records, "total": total, "offset": offset, "limit": limit }),
    )
}

fn list_items(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = params
        .get("search")
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let item_type = params.get("type").map(String::as_str).unwrap_or("");
    let slot = params.get("slot").map(String::as_str).unwrap_or("");
    let (offset, limit) = paging(&params);
    let mut filtered: Vec<_> = data
        .items
        .iter()
        .filter(|item| matches_search(&item.name, &item.slug, &search))
        .filter(|item| item_type.is_empty() || item.item_type == item_type)
        .filter(|item| slot.is_empty() || item_accepts_web_slot(item, slot))
        .collect();
    if params
        .get("sort")
        .is_some_and(|sort| sort == "required-level-name")
    {
        filtered.sort_by(|left, right| {
            left.requirements
                .level
                .unwrap_or(0)
                .cmp(&right.requirements.level.unwrap_or(0))
                .then_with(|| {
                    left.name
                        .to_ascii_lowercase()
                        .cmp(&right.name.to_ascii_lowercase())
                })
                .then_with(|| left.slug.cmp(&right.slug))
        });
    }
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|item| {
            json!({
                "slug": item.slug,
                "name": item.name,
                "item_type": item.item_type,
                "description": &item.description,
                "image_url": &item.image_url,
                "implant_slot": item.implant_slot,
                "damage_min": item.damage_min,
                "damage_max": item.damage_max,
                "attack_speed": item.attack_speed,
                "level_requirement": item.requirements.level,
                "requirements": &item.requirements,
                "stats": &item.stats,
                "market_price": item.market_price,
                "shop_price": item.shop_price,
                "rebirth": item.rebirth,
                "ascension": item.ascension
            })
        })
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn item_accepts_web_slot(item: &Item, slot: &str) -> bool {
    let equipment_slot = match slot {
        "head" => Some(EquipmentSlot::Head),
        "face" => Some(EquipmentSlot::Face),
        "shoulders" => Some(EquipmentSlot::Shoulders),
        "back" => Some(EquipmentSlot::Back),
        "chest" => Some(EquipmentSlot::Chest),
        "legs" => Some(EquipmentSlot::Legs),
        "main-hand" => Some(EquipmentSlot::MainHand),
        "off-hand" => Some(EquipmentSlot::OffHand),
        "ring" => Some(EquipmentSlot::Ring),
        "trinket" => Some(EquipmentSlot::Trinket),
        "implant-brain" => Some(EquipmentSlot::ImplantBrain),
        "implant-heart" => Some(EquipmentSlot::ImplantHeart),
        "implant-left-arm" => Some(EquipmentSlot::ImplantLeftArm),
        "implant-right-arm" => Some(EquipmentSlot::ImplantRightArm),
        "implant-left-leg" => Some(EquipmentSlot::ImplantLeftLeg),
        "implant-right-leg" => Some(EquipmentSlot::ImplantRightLeg),
        "relic" => Some(EquipmentSlot::Relic),
        "mount" => Some(EquipmentSlot::Mount),
        "guild" => Some(EquipmentSlot::Guild),
        "faction" => Some(EquipmentSlot::Faction),
        "bag" => Some(EquipmentSlot::Bag),
        "fishing-gear" => Some(EquipmentSlot::FishingGear),
        _ => None,
    };
    if let Some(slot) = equipment_slot {
        return slot.accepts_item(item);
    }
    match slot {
        "outfit-head" => item.item_type == "Outfit Head",
        "outfit-face" => item.item_type == "Outfit Face",
        "outfit-shoulders" => item.item_type == "Outfit Shoulders",
        "outfit-back" => item.item_type == "Outfit Back",
        "outfit-chest" => item.item_type == "Outfit Chest",
        "outfit-legs" => item.item_type == "Outfit Legs",
        "outfit-main-hand" => item.item_type == "Outfit Main Hand",
        "outfit-off-hand" => item.item_type == "Outfit Off-Hand",
        "outfit-mount" => item.item_type == "Outfit Mount",
        "outfit-fight-line" => item.item_type == "Outfit Fight Line",
        _ => false,
    }
}

/// Mob sprites by mob slug, taken from the zone spawn data.
fn mob_sprites(data: &WebData) -> HashMap<&str, &str> {
    let mut sprites = HashMap::new();
    for spawn in data
        .zones
        .iter()
        .flat_map(|zones| &zones.zones)
        .flat_map(|zone| &zone.mob_spawns)
    {
        if let Some(url) = spawn.image_url.as_deref() {
            sprites.entry(spawn.mob_slug.as_str()).or_insert(url);
        }
    }
    sprites
}

fn list_mobs(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = params
        .get("search")
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let (offset, limit) = paging(&params);
    let filtered: Vec<_> = data
        .mobs
        .iter()
        .filter(|mob| matches_search(&mob.name, &mob.slug, &search))
        .collect();
    let sprites = mob_sprites(data);
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|mob| json!({
            "slug": mob.slug, "name": mob.name, "level": mob.level, "health": mob.health,
            "damage": mob.damage, "attack_speed_ms": mob.attack_speed_ms, "attacks": mob.attacks,
            "locations": mob.locations.len(), "drop_profiles": mob.drop_profiles.len(),
            "image_url": sprites.get(mob.slug.as_str()),
            "faction": mob.faction.as_ref().map(|faction| &faction.text),
            "faction_xp": mob.faction_xp, "aggressive": mob.aggressive,
            "boss_candidate": mob.boss_candidate, "season": mob.season,
            "zones": mob.locations.iter().map(|location| &location.zone.text).collect::<Vec<_>>()
        }))
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn list_skills(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = params
        .get("search")
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let role = params.get("role").and_then(|role| match role.as_str() {
        "buff" => Some(ActiveSkillRole::Buff),
        "pet" => Some(ActiveSkillRole::Pet),
        "morph" => Some(ActiveSkillRole::Morph),
        _ => None,
    });
    let (offset, limit) = paging(&params);
    let mut filtered: Vec<_> = data
        .skills
        .iter()
        .filter(|skill| matches_skill_search(skill, &search))
        .filter(|skill| role.is_none_or(|role| skill_supports_role(skill, role)))
        .collect();
    filtered.sort_by(|left, right| {
        let level_order = params
            .get("sort")
            .is_some_and(|sort| sort == "required-level-name")
            .then(|| {
                left.level_requirement
                    .unwrap_or(0)
                    .cmp(&right.level_requirement.unwrap_or(0))
            })
            .unwrap_or(std::cmp::Ordering::Equal);
        level_order
            .then_with(|| {
                left.name
                    .to_ascii_lowercase()
                    .cmp(&right.name.to_ascii_lowercase())
            })
            .then_with(|| {
                if params
                    .get("sort")
                    .is_some_and(|sort| sort == "required-level-name")
                {
                    left.rank.cmp(&right.rank)
                } else {
                    right.rank.cmp(&left.rank)
                }
            })
            .then_with(|| left.slug.cmp(&right.slug))
    });
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|skill| json!({
            "slug": skill.slug, "name": skill.name, "rank": skill.rank,
            "level_requirement": skill.level_requirement, "cast_time": skill.cast_time,
            "duration": skill.duration, "cooldown": skill.cooldown, "energy_cost": skill.energy_cost,
            "image_url": skill_image_url(data, skill),
            "effect_types": skill.effects.iter().map(|effect| &effect.effect_type).collect::<Vec<_>>()
        }))
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn list_item_sets(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = params
        .get("search")
        .map(|value| value.to_ascii_lowercase())
        .unwrap_or_default();
    let (offset, limit) = paging(&params);
    let filtered: Vec<_> = data
        .item_sets
        .iter()
        .filter(|set| matches_search(&set.name, &set.slug, &search))
        .collect();
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|set| json!({
            "slug": set.slug, "name": set.name, "pieces": set.pieces.len(), "tiers": set.bonuses.len(),
            "image_url": item_set_image_url(data, set),
            "level_min": set.pieces.iter().filter_map(|piece| piece.level_requirement).min(),
            "level_max": set.pieces.iter().filter_map(|piece| piece.level_requirement).max()
        }))
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn fishing_item_summary(item: &Item) -> Value {
    json!({
        "slug": item.slug,
        "name": item.name,
        "description": item.description,
        "image_url": item.image_url,
        "shop_price": item.shop_price,
        "market_price": item.market_price,
        "fishing": item.fishing,
    })
}

/// Mobs in a zone: those with marked spawn areas plus those the mob data places there.
fn zone_mobs<'a>(
    data: &'a WebData,
    zone: &'a zones::Zone,
) -> Vec<(&'a Mob, Option<&'a zones::MobSpawn>)> {
    let href = format!("/zones/{}", zone.slug);
    data.mobs
        .iter()
        .filter_map(|mob| {
            let spawn = zone
                .mob_spawns
                .iter()
                .find(|spawn| spawn.mob_slug == mob.slug);
            let listed = mob
                .locations
                .iter()
                .any(|location| location.zone.href == href);
            (spawn.is_some() || listed).then_some((mob, spawn))
        })
        .collect()
}

/// Mobs only the official API describes (kept on their achievements, e.g. the
/// Ascension's Forge mobs) whose API zone id is this zone.
fn zone_fallback_mobs<'a>(data: &'a WebData, zone: &zones::Zone) -> Vec<&'a FallbackMob> {
    let mut mobs: Vec<&FallbackMob> = Vec::new();
    for fallback in data
        .achievements
        .iter()
        .flat_map(|achievements| &achievements.achievements)
        .filter_map(|achievement| achievement.mob_fallback.as_ref())
    {
        if fallback.zone_id == Some(zone.id) && !mobs.iter().any(|mob| mob.slug == fallback.slug) {
            mobs.push(fallback);
        }
    }
    mobs
}

/// Levels of every mob in a zone, API-only mobs included.
fn zone_mob_levels(data: &WebData, zone: &zones::Zone) -> Vec<u64> {
    zone_mobs(data, zone)
        .iter()
        .filter_map(|(mob, _)| mob.level)
        .chain(
            zone_fallback_mobs(data, zone)
                .iter()
                .filter_map(|mob| mob.level),
        )
        .collect()
}

fn zones_overview(data: &WebData) -> Response {
    let Some(zone_data) = &data.zones else {
        return Response::json_error(404, "zone data is not loaded");
    };
    let order = zone_play_order(data);
    let sprites = mob_sprites(data);
    let zones: Vec<Value> = zone_data
        .zones
        .iter()
        .map(|zone| {
            let mobs = zone_mobs(data, zone);
            let api_only = zone_fallback_mobs(data, zone);
            let levels = zone_mob_levels(data, zone);
            json!({
                "id": zone.id,
                "slug": zone.slug,
                "name": zone.name,
                "level_requirement": zone.level_requirement,
                "instanced": zone.instanced,
                "map_url": zone.map_url,
                // Pictured by its highest-ID boss. Only bosses with a kill achievement are
                // marked, so a zone without one uses its mob with the most health.
                "image_url": mobs
                    .iter()
                    .filter_map(|(mob, _)| {
                        let url = *sprites.get(mob.slug.as_str())?;
                        let id = mob.slug.rsplit('-').next()?.parse::<u32>().ok()?;
                        let health = if mob.boss_candidate { None } else { mob.health };
                        Some(((mob.boss_candidate, health, id), url))
                    })
                    .max()
                    .map(|(_, url)| url),
                "play_order": order.get(zone.slug.as_str()),
                // Median mob level; instances list every difficulty's mobs, so none.
                "typical_mob_level": (!zone.instanced)
                    .then(|| zone_play_level(data, zone))
                    .flatten()
                    .map(|tenths| tenths as f64 / 10.0),
                "mob_count": mobs.len() + api_only.len(),
                "mob_level_min": levels.iter().min(),
                "mob_level_max": levels.iter().max(),
                "npc_count": zone.npcs.len(),
                "shop_count": zone.npcs.iter().filter(|npc| npc.shop.is_some()).count(),
                "quest_count": zone.npcs.iter().map(|npc| npc.quests.len()).sum::<usize>(),
                // Lets the zone list search by mob or NPC name without loading every zone.
                "mob_names": mobs
                    .iter()
                    .map(|(mob, _)| mob.name.as_str())
                    .chain(api_only.iter().map(|mob| mob.name.as_str()))
                    .collect::<Vec<_>>(),
                "npc_names": zone.npcs.iter().map(|npc| npc.name.as_str()).collect::<Vec<_>>(),
            })
        })
        .collect();
    Response::json(200, json!({ "source": zone_data.source, "zones": zones }))
}

/// A zone's place in play order, in tenths of a level: the median level of its mobs,
/// which tracks when players get there better than the level requirement (several
/// late zones have none) or the lowest mob level (stray level-1 entries are common).
/// Instances list the same mobs at every difficulty, so they use their requirement.
/// `None` for zones without mobs (event areas and hubs).
fn zone_play_level(data: &WebData, zone: &zones::Zone) -> Option<u64> {
    if zone.instanced {
        return Some(u64::from(zone.level_requirement) * 10);
    }
    let mut levels = zone_mob_levels(data, zone);
    if levels.is_empty() {
        return None;
    }
    levels.sort_unstable();
    let middle = levels.len() / 2;
    Some(if levels.len() % 2 == 0 {
        (levels[middle - 1] + levels[middle]) * 5
    } else {
        levels[middle] * 10
    })
}

/// Each zone's position in play order (see `zone_play_level`), ties broken by level
/// requirement and then id. Side zones with fewer than `MAIN_ZONE_MIN_MOBS` mobs (shops,
/// towns) follow the main zones, and zones without mobs come last. The Zones tab and the
/// achievement zone groups both use it.
fn zone_play_order(data: &WebData) -> HashMap<&str, usize> {
    let Some(zone_data) = &data.zones else {
        return HashMap::new();
    };
    const MAIN_ZONE_MIN_MOBS: usize = 3;
    let mut keyed: Vec<(u8, u64, u32, u32, &str)> = zone_data
        .zones
        .iter()
        .map(|zone| {
            let level = zone_play_level(data, zone);
            let tier = match level {
                None => 2,
                Some(_)
                    if !zone.instanced
                        && zone_mob_levels(data, zone).len() < MAIN_ZONE_MIN_MOBS =>
                {
                    1
                }
                Some(_) => 0,
            };
            (
                tier,
                level.unwrap_or(u64::MAX),
                zone.level_requirement,
                zone.id,
                zone.slug.as_str(),
            )
        })
        .collect();
    keyed.sort();
    keyed
        .into_iter()
        .enumerate()
        .map(|(index, (_, _, _, _, slug))| (slug, index))
        .collect()
}

fn housing_overview(data: &WebData) -> Response {
    match &data.housing {
        Some(housing) => Response::json(200, json!(housing)),
        None => Response::json_error(404, "housing data is not loaded"),
    }
}

/// Every achievement, with boss and mob-tab entries carrying the mob's level, the zones
/// it is found in (in play order), and its primary zone: the zone with the most marked
/// spawn areas for it (earliest on a tie), else the earliest zone that lists it.
fn achievements_list(data: &WebData) -> Response {
    let Some(achievement_data) = &data.achievements else {
        return Response::json_error(404, "achievement data is not loaded");
    };
    let zone_list: &[zones::Zone] = data.zones.as_ref().map_or(&[], |z| z.zones.as_slice());
    let order = zone_play_order(data);
    let achievements: Vec<Value> = achievement_data
        .achievements
        .iter()
        .map(|achievement| {
            let mut value = serde_json::to_value(achievement).unwrap_or(Value::Null);
            let mob = achievement
                .mob_slug
                .as_deref()
                .and_then(|slug| data.mobs.iter().find(|mob| mob.slug == slug));
            if let (Some(mob), Value::Object(map)) = (mob, &mut value) {
                // (zone, number of marked spawn areas for this mob)
                let mut found_in: Vec<(&zones::Zone, usize)> = zone_list
                    .iter()
                    .filter_map(|zone| {
                        let href = format!("/zones/{}", zone.slug);
                        let spawns = zone
                            .mob_spawns
                            .iter()
                            .filter(|spawn| spawn.mob_slug == mob.slug)
                            .map(|spawn| spawn.areas.len().max(1))
                            .sum::<usize>();
                        let listed = mob
                            .locations
                            .iter()
                            .any(|location| location.zone.href == href);
                        (spawns > 0 || listed).then_some((zone, spawns))
                    })
                    .collect();
                let position = |zone: &zones::Zone| {
                    order.get(zone.slug.as_str()).copied().unwrap_or(usize::MAX)
                };
                found_in.sort_by_key(|(zone, _)| position(zone));
                // Where it is farmed: the most spawn areas, earliest zone on a tie.
                let primary = found_in
                    .iter()
                    .filter(|(_, spawns)| *spawns > 0)
                    .max_by_key(|(zone, spawns)| (*spawns, std::cmp::Reverse(position(zone))))
                    .or_else(|| found_in.first())
                    .map(|(zone, _)| {
                        json!({ "slug": zone.slug, "name": zone.name, "order": position(zone) })
                    });
                let zones: Vec<Value> = found_in
                    .iter()
                    .map(|(zone, _)| json!({ "slug": zone.slug, "name": zone.name }))
                    .collect();
                map.insert(
                    "mob".into(),
                    json!({
                        "slug": mob.slug,
                        "name": mob.name,
                        "level": mob.level,
                        "season": mob.season,
                        "zones": zones,
                        "primary_zone": primary,
                    }),
                );
            } else if let (Some(fallback), Value::Object(map)) =
                (&achievement.mob_fallback, &mut value)
            {
                // A mob only the official API describes: it still names the zone.
                let zone = fallback
                    .zone_id
                    .and_then(|id| zone_list.iter().find(|zone| zone.id == id));
                map.insert(
                    "mob".into(),
                    json!({
                        "slug": fallback.slug,
                        "name": fallback.name,
                        "level": fallback.level,
                        "season": null,
                        "image_url": fallback.image_url,
                        "zones": zone.map(|zone| vec![json!({ "slug": zone.slug, "name": zone.name })]).unwrap_or_default(),
                        "primary_zone": zone.map(|zone| json!({
                            "slug": zone.slug,
                            "name": zone.name,
                            "order": order.get(zone.slug.as_str()).copied().unwrap_or(usize::MAX),
                        })),
                    }),
                );
            }
            value
        })
        .collect();
    Response::json(
        200,
        json!({ "source": achievement_data.source, "achievements": achievements }),
    )
}

fn zone_detail(data: &WebData, slug: &str) -> Response {
    let Some(zone_data) = &data.zones else {
        return Response::json_error(404, "zone data is not loaded");
    };
    let Some(zone) = zone_data.zones.iter().find(|zone| zone.slug == slug) else {
        return Response::json_error(404, "zone not found");
    };
    let href = format!("/zones/{}", zone.slug);
    let mut mobs: Vec<Value> = zone_mobs(data, zone)
        .into_iter()
        .map(|(mob, spawn)| {
            let map_locations = mob
                .locations
                .iter()
                .find(|location| location.zone.href == href)
                .and_then(|location| location.map_location_count);
            json!({
                "slug": mob.slug,
                "name": mob.name,
                "level": mob.level,
                "health": mob.health,
                "damage": mob.damage,
                "aggressive": mob.aggressive,
                "attacks": mob.attacks,
                "boss_candidate": mob.boss_candidate,
                "season": mob.season,
                "map_location_count": map_locations,
                "image_url": spawn.and_then(|spawn| spawn.image_url.as_deref()),
                "areas": spawn.map(|spawn| spawn.areas.as_slice()).unwrap_or_default(),
            })
        })
        .collect();
    // API-only mobs: no spawn areas or map counts; their dialog comes from the API record.
    mobs.extend(zone_fallback_mobs(data, zone).into_iter().map(|mob| {
        json!({
            "slug": mob.slug,
            "name": mob.name,
            "level": mob.level,
            "health": mob.health,
            "damage": mob.damage,
            "aggressive": false,
            "attacks": true,
            "boss_candidate": false,
            "season": null,
            "map_location_count": null,
            "image_url": mob.image_url,
            "areas": [],
        })
    }));
    mobs.sort_by_key(|mob| {
        (
            mob["level"].as_u64().unwrap_or(0),
            mob["name"].as_str().unwrap_or("").to_owned(),
        )
    });
    let mut value = serde_json::to_value(zone).unwrap();
    value["mobs"] = json!(mobs);
    if let Some(object) = value.as_object_mut() {
        object.remove("mob_spawns");
    }
    Response::json(200, value)
}

fn fishing_overview(data: &WebData) -> Response {
    let Some(fishing) = &data.fishing else {
        return Response::json_error(404, "fishing data is not loaded");
    };
    let items: BTreeMap<&str, &Item> = data
        .items
        .iter()
        .map(|item| (item.slug.as_str(), item))
        .collect();
    let fish: Vec<Value> = fishing
        .fish
        .iter()
        .map(|fish| {
            let mut value = serde_json::to_value(fish).unwrap();
            let item = items[fish.item_slug.as_str()];
            value["image_url"] = json!(item.image_url);
            value["description"] = json!(item.description);
            value["shop_price"] = json!(item.shop_price);
            value["market_price"] = json!(item.market_price);
            value
        })
        .collect();
    let mut gear: BTreeMap<&str, Vec<Value>> = GearSlot::ALL
        .iter()
        .map(|slot| (slot_key(*slot), Vec::new()))
        .collect();
    let mut sorted: Vec<(&Item, GearSlot)> = data
        .items
        .iter()
        .filter_map(|item| fishing::gear_slot(item).map(|slot| (item, slot)))
        .collect();
    sorted.sort_by_key(|(item, _)| {
        let stats = item.fishing.as_ref();
        (
            stats.and_then(|f| f.level).unwrap_or(0),
            stats.and_then(|f| f.power).unwrap_or(0),
            item.name.clone(),
        )
    });
    for (item, slot) in sorted {
        gear.get_mut(slot_key(slot))
            .expect("every slot has a list")
            .push(fishing_item_summary(item));
    }
    Response::json(
        200,
        json!({
            "source": fishing.source,
            "regions": fishing.regions,
            "fish": fish,
            "areas": fishing.areas,
            "gear": gear,
            "assumptions": fishing::ASSUMPTIONS,
        }),
    )
}

fn slot_key(slot: GearSlot) -> &'static str {
    match slot {
        GearSlot::Rod => "rod",
        GearSlot::Line => "line",
        GearSlot::Hook => "hook",
        GearSlot::Tackle => "tackle",
        GearSlot::Bait => "bait",
    }
}

fn fishing_evaluate_api(data: &WebData, body: &[u8]) -> Response {
    let Some(fishing) = &data.fishing else {
        return Response::json_error(404, "fishing data is not loaded");
    };
    let loadout: FishingLoadout = match serde_json::from_slice(body) {
        Ok(loadout) => loadout,
        Err(error) => {
            return Response::json_error(400, &format!("invalid fishing loadout: {error}"));
        }
    };
    match fishing::evaluate(fishing, &data.items, &loadout) {
        Ok(result) => Response::json(200, json!(result)),
        Err(error) => Response::json_error(422, &error),
    }
}

fn item_detail(data: &WebData, slug: &str) -> Response {
    data.items
        .iter()
        .find(|item| item.slug == slug)
        .map(|item| {
            let mut value = serde_json::to_value(item).unwrap();
            value["item_sets"] = json!(
                data.item_sets
                    .iter()
                    .filter(|set| set.pieces.iter().any(|piece| piece.slug == item.slug))
                    .collect::<Vec<_>>()
            );
            value["sources"] = item_sources(data, &item.slug);
            Response::json(200, value)
        })
        .unwrap_or_else(|| Response::json_error(404, "item not found"))
}

fn skill_detail(data: &WebData, slug: &str) -> Response {
    data.skills
        .iter()
        .find(|skill| skill.slug == slug)
        .map(|skill| {
            let mut value = serde_json::to_value(skill).unwrap();
            value["image_url"] = json!(skill_image_url(data, skill));
            Response::json(200, value)
        })
        .unwrap_or_else(|| Response::json_error(404, "skill not found"))
}

fn item_set_detail(data: &WebData, slug: &str) -> Response {
    data.item_sets
        .iter()
        .find(|set| set.slug == slug)
        .map(|set| {
            let mut value = serde_json::to_value(set).unwrap();
            for piece in value["pieces"].as_array_mut().into_iter().flatten() {
                let image = piece["slug"]
                    .as_str()
                    .and_then(|slug| item_image_url(data, slug));
                piece["image_url"] = json!(image);
            }
            Response::json(200, value)
        })
        .unwrap_or_else(|| Response::json_error(404, "item set not found"))
}

/// A mob dialog record, in `compact_mob`'s shape, for a mob only the official API
/// describes (kept on its achievements as `mob_fallback`).
fn fallback_mob_detail(data: &WebData, slug: &str) -> Option<Value> {
    let fallback = data
        .achievements
        .as_ref()?
        .achievements
        .iter()
        .filter_map(|achievement| achievement.mob_fallback.as_ref())
        .find(|fallback| fallback.slug == slug)?;
    let zone = fallback.zone_id.and_then(|id| {
        data.zones
            .as_ref()
            .and_then(|zones| zones.zones.iter().find(|zone| zone.id == id))
    });
    Some(json!({
        "slug": fallback.slug,
        "name": fallback.name,
        "source_url": format!("https://db.fantasyonline2.com/mobs/{}", fallback.slug),
        "level": fallback.level,
        "health": fallback.health,
        "damage": fallback.damage,
        "attack_speed_ms": fallback.attack_speed_ms,
        "attacks": true,
        "image_url": fallback.image_url,
        "season": null,
        "boss_candidate": false,
        "debuffs": [],
        "locations": zone.map(|zone| vec![json!({
            "zone": zone.name, "zone_href": null, "zone_slug": zone.slug, "map_location_count": null
        })]).unwrap_or_default(),
        "drop_profiles": [{
            "index": 0,
            "summary": "Spawn drops",
            "zone": zone.map(|zone| zone.name.as_str()),
            "map_location_count": null,
            "solo_coins": fallback.coins,
            "notice": "From the official game API: spawn drops only (no zone or global drops), and the coin maximum may be one higher than what actually drops.",
            "drops": fallback.drops.iter().map(|drop| json!({
                "item": drop.item,
                "item_slug": drop.item_slug,
                "rolls": [{ "source": "Spawn", "chance_percent": drop.chance_percent }],
                "solo_chance_at_least_one_percent": drop.chance_percent,
                "maximum_quantity": 1,
            })).collect::<Vec<_>>(),
        }],
    }))
}

fn mob_detail(data: &WebData, slug: &str) -> Response {
    let Some(mob) = data.mobs.iter().find(|mob| mob.slug == slug) else {
        return fallback_mob_detail(data, slug)
            .map(|value| Response::json(200, value))
            .unwrap_or_else(|| Response::json_error(404, "mob not found"));
    };
    let mut value = compact_mob(mob);
    let zone_list: &[zones::Zone] = data.zones.as_ref().map_or(&[], |z| z.zones.as_slice());
    // The sprite sheet comes from the zone maps' spawn markers.
    let image_url = zone_list
        .iter()
        .flat_map(|zone| &zone.mob_spawns)
        .find(|spawn| spawn.mob_slug == mob.slug)
        .and_then(|spawn| spawn.image_url.clone());
    value["image_url"] = json!(image_url);
    value["season"] = json!(mob.season);
    value["boss_candidate"] = json!(mob.boss_candidate);
    for location in value["locations"].as_array_mut().into_iter().flatten() {
        let slug = location["zone_href"]
            .as_str()
            .and_then(|href| href.strip_prefix("/zones/"))
            .filter(|slug| zone_list.iter().any(|zone| zone.slug == *slug))
            .map(str::to_owned);
        location["zone_slug"] = json!(slug);
    }
    // Item slugs (from the drop's /items/<slug> link) give drops their item tooltips.
    for (profile, source) in value["drop_profiles"]
        .as_array_mut()
        .into_iter()
        .flatten()
        .zip(&mob.drop_profiles)
    {
        profile["notice"] = json!(source.notice);
        for (drop, source) in profile["drops"]
            .as_array_mut()
            .into_iter()
            .flatten()
            .zip(&source.drops)
        {
            let slug = source
                .item
                .links
                .iter()
                .filter_map(|link| link.href.strip_prefix("/items/"))
                .find(|slug| data.items.iter().any(|item| item.slug == *slug));
            drop["item_slug"] = json!(slug);
        }
    }
    Response::json(200, value)
}

fn compact_mob(mob: &Mob) -> Value {
    json!({
        "slug": mob.slug, "name": mob.name, "source_url": mob.source_url, "level": mob.level,
        "health": mob.health, "damage": mob.damage, "attack_speed_ms": mob.attack_speed_ms,
        "attacks": mob.attacks, "faction": mob.faction.as_ref().map(|value| &value.text),
        "faction_xp": mob.faction_xp, "required_weapon": mob.required_weapon.as_ref().map(|value| &value.text),
        "aggressive": mob.aggressive,
        "debuffs": mob.debuffs.iter().map(|value| &value.text).collect::<Vec<_>>(),
        "locations": mob.locations.iter().map(|location| json!({
            "zone": location.zone.text, "zone_href": location.zone.href,
            "map_location_count": location.map_location_count
        })).collect::<Vec<_>>(),
        "drop_profiles": mob.drop_profiles.iter().enumerate().map(|(index, profile)| json!({
            "index": index, "summary": profile.summary.text,
            "zone": profile.zone.as_ref().map(|zone| &zone.text),
            "map_location_count": profile.map_location_count, "solo_coins": profile.solo_coins,
            "drops": profile.drops.iter().map(|drop| json!({
                "item": drop.item.text, "rolls": drop.rolls,
                "solo_chance_at_least_one_percent": drop.solo_chance_at_least_one_percent,
                "maximum_quantity": drop.maximum_quantity
            })).collect::<Vec<_>>()
        })).collect::<Vec<_>>()
    })
}

#[derive(Deserialize)]
struct BuildRequest {
    build: CharacterBuild,
}

#[derive(Deserialize)]
struct ResolveBuildIdsRequest {
    item_ids: Vec<u32>,
    skill_ids: Vec<u32>,
}

#[derive(Deserialize)]
struct GrindRequest {
    build: CharacterBuild,
    assumptions: GrindingAssumptions,
}

#[derive(Deserialize)]
struct ComparisonRequest {
    build: CharacterBuild,
    comparison: GrindingComparison,
}

#[derive(Deserialize)]
struct LeaderboardRequest {
    build: CharacterBuild,
    assumptions: GrindingAssumptions,
    ranking_metric: GrindingRankingMetric,
    limit: usize,
    #[serde(default)]
    offset: usize,
    #[serde(default)]
    maximum_loot_clicks_per_hour: Option<f64>,
    #[serde(default)]
    faction: Option<String>,
    #[serde(default = "default_true")]
    include_seasonal_mobs: bool,
}

fn default_true() -> bool {
    true
}

fn parse_body<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, Response> {
    serde_json::from_slice(body)
        .map_err(|error| Response::json_error(400, &format!("invalid JSON request: {error}")))
}

/// The lowest price each item sells for in an NPC shop, preferring gold shops
/// over the Guild Shop; gem prices are not coins and are left out.
fn shop_prices(zones: &ZoneData) -> ShopPrices {
    let mut prices = ShopPrices::new();
    let stock = zones
        .zones
        .iter()
        .flat_map(|zone| &zone.npcs)
        .filter_map(|npc| npc.shop.as_ref())
        .flat_map(|shop| &shop.items);
    for item in stock {
        let (Some(slug), Some(price)) = (item.item_slug.as_ref(), item.buy_price) else {
            continue;
        };
        let source = match item.buy_currency.as_str() {
            "gold" => PriceSource::Shop,
            "guild" => PriceSource::GuildShop,
            _ => continue,
        };
        let rank = |source: PriceSource| u8::from(source == PriceSource::GuildShop);
        prices
            .entry(slug.clone())
            .and_modify(|current| {
                if (rank(source), price) < (rank(current.1), current.0) {
                    *current = (price, source);
                }
            })
            .or_insert((price, source));
    }
    prices
}

fn inspect_build_api(data: &WebData, body: &[u8]) -> Response {
    let build = match serde_json::from_slice::<CharacterBuild>(body) {
        Ok(build) => build,
        Err(_) => match parse_body::<BuildRequest>(body) {
            Ok(request) => request.build,
            Err(response) => return response,
        },
    };
    let mut inspection = inspect_build(&build, &data.items, &data.item_sets, &data.skills);
    inspection.apply_shop_prices(&data.shop_prices);
    Response::json(200, json!({ "build": inspection }))
}

fn trailing_slug_id(slug: &str) -> Option<u32> {
    let (prefix, digits) = slug.rsplit_once('-')?;
    if prefix.is_empty() || digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

fn resolve_requested_ids<'a>(
    requested_ids: &BTreeSet<u32>,
    slugs: impl IntoIterator<Item = &'a str>,
    namespace: &str,
) -> std::result::Result<BTreeMap<u32, &'a str>, Response> {
    let mut resolved = BTreeMap::new();
    let mut ambiguous = BTreeSet::new();
    for slug in slugs {
        let Some(id) = trailing_slug_id(slug) else {
            continue;
        };
        if !requested_ids.contains(&id) {
            continue;
        }
        if resolved.contains_key(&id) {
            ambiguous.insert(id);
        } else {
            resolved.insert(id, slug);
        }
    }

    if let Some(id) = ambiguous.first() {
        return Err(Response::json_error(
            422,
            &format!("ambiguous {namespace} ID: {id}"),
        ));
    }
    if let Some(id) = requested_ids.iter().find(|id| !resolved.contains_key(id)) {
        return Err(Response::json_error(
            422,
            &format!("unknown {namespace} ID: {id}"),
        ));
    }
    Ok(resolved)
}

#[derive(Deserialize)]
struct ItemPricesRequest {
    slugs: Vec<String>,
}

/// Estimated prices for a list of items (the Build Lab uses it for outfits),
/// priced like equipped items: market, else a cheaper gold shop, else the Guild Shop.
fn item_prices_api(data: &WebData, body: &[u8]) -> Response {
    let request: ItemPricesRequest = match parse_body(body) {
        Ok(request) => request,
        Err(response) => return response,
    };
    if request.slugs.len() > MAX_BUILD_ITEM_IDS {
        return Response::json_error(
            422,
            &format!("at most {MAX_BUILD_ITEM_IDS} items may be priced at once"),
        );
    }
    let items: Vec<Value> = request
        .slugs
        .iter()
        .map(|slug| match data.items.iter().find(|item| &item.slug == slug) {
            Some(item) => {
                let (price, source) = price_item(item, &data.shop_prices);
                json!({ "slug": slug, "name": item.name, "price": price, "price_source": source })
            }
            None => json!({ "slug": slug, "name": slug, "price": null, "price_source": null }),
        })
        .collect();
    Response::json(200, json!({ "items": items }))
}

fn resolve_build_ids_api(data: &WebData, body: &[u8]) -> Response {
    let request: ResolveBuildIdsRequest = match parse_body(body) {
        Ok(request) => request,
        Err(response) => return response,
    };
    if request.item_ids.len() > MAX_BUILD_ITEM_IDS {
        return Response::json_error(
            422,
            &format!("at most {MAX_BUILD_ITEM_IDS} item IDs may be requested"),
        );
    }
    if request.skill_ids.len() > MAX_BUILD_SKILL_IDS {
        return Response::json_error(
            422,
            &format!("at most {MAX_BUILD_SKILL_IDS} skill IDs may be requested"),
        );
    }

    let item_ids = request.item_ids.into_iter().collect::<BTreeSet<_>>();
    let skill_ids = request.skill_ids.into_iter().collect::<BTreeSet<_>>();
    let items = match resolve_requested_ids(
        &item_ids,
        data.items.iter().map(|item| item.slug.as_str()),
        "item",
    ) {
        Ok(items) => items,
        Err(response) => return response,
    };
    let skills = match resolve_requested_ids(
        &skill_ids,
        data.skills.iter().map(|skill| skill.slug.as_str()),
        "skill",
    ) {
        Ok(skills) => skills,
        Err(response) => return response,
    };

    Response::json(200, json!({ "items": items, "skills": skills }))
}

fn grind_api(data: &WebData, mob_slug: &str, body: &[u8]) -> Response {
    let mut request: GrindRequest = match parse_body(body) {
        Ok(request) => request,
        Err(response) => return response,
    };
    let Some(mob) = data.mobs.iter().find(|mob| mob.slug == mob_slug) else {
        return Response::json_error(404, "mob not found");
    };
    let inspection = inspect_build(&request.build, &data.items, &data.item_sets, &data.skills);
    if !inspection.is_valid() {
        return Response::json(
            422,
            json!({ "error": "build validation failed", "build": inspection }),
        );
    }
    apply_build_to_grinding(&mut request.assumptions, &inspection);
    match estimate_grinding(mob, &data.items, request.assumptions) {
        Ok(estimate) => Response::json(
            200,
            json!({
                "build": inspection,
                "known_gold_per_hour": known_gold_per_hour(&estimate),
                "grinding": estimate
            }),
        ),
        Err(error) => Response::json_error(422, &error),
    }
}

fn grind_leaderboard_api(data: &WebData, body: &[u8]) -> Response {
    let mut request: LeaderboardRequest = match parse_body(body) {
        Ok(request) => request,
        Err(response) => return response,
    };
    let inspection = inspect_build(&request.build, &data.items, &data.item_sets, &data.skills);
    if !inspection.is_valid() {
        return Response::json(
            422,
            json!({ "error": "build validation failed", "build": inspection }),
        );
    }
    apply_build_to_grinding(&mut request.assumptions, &inspection);
    let limit = request.limit.min(50);
    let requested_faction = request
        .faction
        .as_deref()
        .map(str::trim)
        .filter(|faction| !faction.is_empty());
    let faction = requested_faction.and_then(|requested| {
        data.mobs
            .iter()
            .filter_map(|mob| mob.faction.as_ref())
            .find(|faction| faction.text.eq_ignore_ascii_case(requested))
            .map(|faction| faction.text.as_str())
    });
    if requested_faction.is_some() && faction.is_none() {
        return Response::json_error(422, "unknown faction filter");
    }
    if request.ranking_metric == GrindingRankingMetric::FactionXpPerHour && faction.is_none() {
        return Response::json_error(422, "faction XP ranking requires a faction filter");
    }
    request.assumptions.price_model = PriceModel::Shop;
    match grinding_leaderboard_for_faction(
        &data.mobs,
        &data.items,
        request.assumptions,
        request.ranking_metric,
        request.offset,
        limit,
        request.maximum_loot_clicks_per_hour,
        faction,
        request.include_seasonal_mobs,
    ) {
        Ok(leaderboard) => Response::json(
            200,
            json!({ "build": inspection, "leaderboard": leaderboard }),
        ),
        Err(error) => Response::json_error(422, &error),
    }
}

fn grind_compare_api(data: &WebData, body: &[u8]) -> Response {
    let mut request: ComparisonRequest = match parse_body(body) {
        Ok(request) => request,
        Err(response) => return response,
    };
    let inspection = inspect_build(&request.build, &data.items, &data.item_sets, &data.skills);
    if !inspection.is_valid() {
        return Response::json(
            422,
            json!({ "error": "build validation failed", "build": inspection }),
        );
    }
    for target in &mut request.comparison.targets {
        apply_build_to_grinding(&mut target.assumptions, &inspection);
    }
    match compare_grinding(&data.mobs, &data.items, request.comparison) {
        Ok(comparison) => Response::json(
            200,
            json!({ "build": inspection, "comparison": comparison }),
        ),
        Err(error) => Response::json_error(422, &error),
    }
}

// ---------------------------------------------------------------------------
// Data Explorer records drawn from the zone data: NPCs, quests, and crafting
// recipes. Each gets a stable slug: `<name>-<id>` for NPCs and quests, and the
// player database's recipe slug (the last segment of its URL) for recipes.

fn slug_text(value: &str) -> String {
    let mut slug = String::new();
    for character in value.chars().flat_map(char::to_lowercase) {
        if character.is_ascii_alphanumeric() {
            slug.push(character);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.trim_end_matches('-').to_owned()
}

fn npc_slug(npc: &zones::Npc) -> String {
    let name = slug_text(&npc.name);
    if name.is_empty() {
        format!("npc-{}", npc.id)
    } else {
        format!("{name}-{}", npc.id)
    }
}

fn quest_slug(quest: &zones::Quest) -> String {
    let title = quest.title.as_deref().map(slug_text).unwrap_or_default();
    if title.is_empty() {
        format!("quest-{}", quest.id)
    } else {
        format!("{title}-{}", quest.id)
    }
}

fn recipe_slug(recipe: &zones::Recipe) -> String {
    recipe
        .url
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|slug| !slug.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| slug_text(&recipe.name))
}

fn zone_npcs(data: &WebData) -> impl Iterator<Item = (&zones::Zone, &zones::Npc)> {
    data.zones
        .iter()
        .flat_map(|zones| &zones.zones)
        .flat_map(|zone| zone.npcs.iter().map(move |npc| (zone, npc)))
}

fn npc_reference(zone: &zones::Zone, npc: &zones::Npc) -> Value {
    json!({ "npc_slug": npc_slug(npc), "npc_name": npc.name, "npc_sprite": npc.sprite, "zone_slug": zone.slug, "zone_name": zone.name })
}

/// Quests with every NPC that gives them (a few quests have more than one giver).
fn quest_entries(data: &WebData) -> Vec<(&zones::Quest, Vec<(&zones::Zone, &zones::Npc)>)> {
    let mut entries: Vec<(&zones::Quest, Vec<(&zones::Zone, &zones::Npc)>)> = Vec::new();
    let mut index: HashMap<u32, usize> = HashMap::new();
    for (zone, npc) in zone_npcs(data) {
        for quest in &npc.quests {
            match index.get(&quest.id) {
                Some(&position) => entries[position].1.push((zone, npc)),
                None => {
                    index.insert(quest.id, entries.len());
                    entries.push((quest, vec![(zone, npc)]));
                }
            }
        }
    }
    entries
}

/// Recipes with every crafting station that makes them.
fn recipe_entries(data: &WebData) -> Vec<(&zones::Recipe, Vec<(&zones::Zone, &zones::Npc)>)> {
    let mut entries: Vec<(&zones::Recipe, Vec<(&zones::Zone, &zones::Npc)>)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (zone, npc) in zone_npcs(data) {
        for recipe in npc.crafting.iter().flat_map(|crafting| &crafting.recipes) {
            let slug = recipe_slug(recipe);
            match index.get(&slug) {
                Some(&position) => entries[position].1.push((zone, npc)),
                None => {
                    index.insert(slug, entries.len());
                    entries.push((recipe, vec![(zone, npc)]));
                }
            }
        }
    }
    entries
}

fn search_param(params: &BTreeMap<String, String>) -> String {
    params
        .get("search")
        .map(|value| value.trim().to_ascii_lowercase())
        .unwrap_or_default()
}

fn contains_search(search: &str, values: &[&str]) -> bool {
    search.is_empty()
        || values
            .iter()
            .any(|value| value.to_ascii_lowercase().contains(search))
}

fn list_npcs(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = search_param(&params);
    let (offset, limit) = paging(&params);
    let filtered: Vec<_> = zone_npcs(data)
        .filter(|(zone, npc)| contains_search(&search, &[&npc.name, &zone.name, &npc_slug(npc)]))
        .collect();
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|(zone, npc)| {
            json!({
                "slug": npc_slug(npc), "name": npc.name, "zone": zone.name, "zone_slug": zone.slug,
                "sprite": npc.sprite, "shop_items": npc.shop.as_ref().map(|shop| shop.items.len()),
                "quests": npc.quests.len(),
                "recipes": npc.crafting.as_ref().map(|crafting| crafting.recipes.len()),
            })
        })
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn npc_detail(data: &WebData, slug: &str) -> Response {
    zone_npcs(data)
        .find(|(_, npc)| npc_slug(npc) == slug)
        .map(|(zone, npc)| {
            let mut value = serde_json::to_value(npc).unwrap_or(Value::Null);
            value["slug"] = json!(slug);
            Response::json(
                200,
                json!({ "npc": value, "zone": { "slug": zone.slug, "name": zone.name } }),
            )
        })
        .unwrap_or_else(|| Response::json_error(404, "NPC not found"))
}

fn quest_record(quest: &zones::Quest, givers: &[(&zones::Zone, &zones::Npc)]) -> Value {
    let mut value = serde_json::to_value(quest).unwrap_or(Value::Null);
    value["slug"] = json!(quest_slug(quest));
    value["name"] = json!(quest.title);
    value["givers"] = givers
        .iter()
        .map(|(zone, npc)| npc_reference(zone, npc))
        .collect();
    value
}

fn list_quests(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = search_param(&params);
    let (offset, limit) = paging(&params);
    let mut filtered: Vec<_> = quest_entries(data)
        .into_iter()
        .filter(|(quest, givers)| {
            let mut fields = vec![
                quest.title.as_deref().unwrap_or(""),
                quest.summary.as_deref().unwrap_or(""),
                quest
                    .objective
                    .as_ref()
                    .and_then(|objective| objective.name.as_deref())
                    .unwrap_or(""),
            ];
            fields.extend(
                givers
                    .iter()
                    .flat_map(|(zone, npc)| [npc.name.as_str(), zone.name.as_str()]),
            );
            fields.extend(
                quest
                    .reward_items
                    .iter()
                    .filter_map(|item| item.name.as_deref()),
            );
            contains_search(&search, &fields)
        })
        .collect();
    filtered.sort_by_key(|(quest, _)| (quest.level.unwrap_or(0), quest.id));
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|(quest, givers)| quest_record(quest, givers))
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn quest_detail(data: &WebData, slug: &str) -> Response {
    quest_entries(data)
        .into_iter()
        .find(|(quest, _)| quest_slug(quest) == slug)
        .map(|(quest, givers)| Response::json(200, quest_record(quest, &givers)))
        .unwrap_or_else(|| Response::json_error(404, "quest not found"))
}

fn recipe_record(recipe: &zones::Recipe, stations: &[(&zones::Zone, &zones::Npc)]) -> Value {
    let mut value = serde_json::to_value(recipe).unwrap_or(Value::Null);
    value["slug"] = json!(recipe_slug(recipe));
    value["stations"] = stations
        .iter()
        .map(|(zone, npc)| {
            let mut reference = npc_reference(zone, npc);
            reference["craft_type"] = json!(
                npc.crafting
                    .as_ref()
                    .and_then(|crafting| crafting.craft_type.as_deref())
            );
            reference
        })
        .collect();
    value
}

fn list_recipes(data: &WebData, query: &str) -> Response {
    let params = query_params(query);
    let search = search_param(&params);
    let (offset, limit) = paging(&params);
    let mut filtered: Vec<_> = recipe_entries(data)
        .into_iter()
        .filter(|(recipe, stations)| {
            let mut fields = vec![recipe.name.as_str()];
            fields.extend(recipe.results.iter().map(|item| item.name.as_str()));
            fields.extend(
                recipe
                    .ingredients
                    .iter()
                    .flatten()
                    .map(|item| item.name.as_str()),
            );
            fields.extend(stations.iter().map(|(_, npc)| npc.name.as_str()));
            contains_search(&search, &fields)
        })
        .collect();
    filtered.sort_by(|left, right| {
        left.0
            .name
            .to_ascii_lowercase()
            .cmp(&right.0.name.to_ascii_lowercase())
    });
    let records = filtered
        .iter()
        .skip(offset)
        .take(limit)
        .map(|(recipe, stations)| recipe_record(recipe, stations))
        .collect();
    page_response(records, filtered.len(), offset, limit)
}

fn recipe_detail(data: &WebData, slug: &str) -> Response {
    recipe_entries(data)
        .into_iter()
        .find(|(recipe, _)| recipe_slug(recipe) == slug)
        .map(|(recipe, stations)| Response::json(200, recipe_record(recipe, &stations)))
        .unwrap_or_else(|| Response::json_error(404, "recipe not found"))
}

/// Where an item comes from and where it is used: shops, quest rewards and
/// objectives, recipes that make or consume it, and mobs that drop it.
fn item_sources(data: &WebData, slug: &str) -> Value {
    let sold_by: Vec<Value> = zone_npcs(data)
        .flat_map(|(zone, npc)| {
            npc.shop
                .iter()
                .flat_map(|shop| &shop.items)
                .filter(|item| item.item_slug.as_deref() == Some(slug))
                .map(move |item| {
                    let mut reference = npc_reference(zone, npc);
                    reference["buy_price"] = json!(item.buy_price);
                    reference["buy_currency"] = json!(item.buy_currency);
                    reference["faction_requirement"] = json!(item.faction_requirement);
                    reference
                })
        })
        .collect();
    let quests = quest_entries(data);
    let quest_reward: Vec<Value> = quests
        .iter()
        .filter(|(quest, _)| {
            quest
                .reward_items
                .iter()
                .any(|item| item.slug.as_deref() == Some(slug))
        })
        .map(|(quest, givers)| quest_record(quest, givers))
        .collect();
    let quest_objective: Vec<Value> = quests
        .iter()
        .filter(|(quest, _)| {
            quest.objective.as_ref().is_some_and(|objective| {
                objective.kind == "collect" && objective.slug.as_deref() == Some(slug)
            })
        })
        .map(|(quest, givers)| quest_record(quest, givers))
        .collect();
    let recipes = recipe_entries(data);
    let recipe_summary = |recipe: &zones::Recipe, stations: &[(&zones::Zone, &zones::Npc)]| {
        json!({
            "slug": recipe_slug(recipe), "name": recipe.name, "quantity": recipe.quantity,
            "stations": stations.iter().map(|(zone, npc)| npc_reference(zone, npc)).collect::<Vec<_>>(),
        })
    };
    let crafted_by: Vec<Value> = recipes
        .iter()
        .filter(|(recipe, _)| {
            recipe
                .results
                .iter()
                .any(|item| item.item_slug.as_deref() == Some(slug))
        })
        .map(|(recipe, stations)| recipe_summary(recipe, stations))
        .collect();
    let ingredient_in: Vec<Value> = recipes
        .iter()
        .filter_map(|(recipe, stations)| {
            let ingredient = recipe
                .ingredients
                .iter()
                .flatten()
                .find(|item| item.item_slug.as_deref() == Some(slug))?;
            let mut summary = recipe_summary(recipe, stations);
            summary["ingredient_quantity"] =
                json!(ingredient.quantity.unwrap_or(ingredient.instances));
            Some(summary)
        })
        .collect();
    let href = format!("/items/{slug}");
    let mut dropped_by: Vec<Value> = data
        .mobs
        .iter()
        .filter_map(|mob| {
            let chances: Vec<f64> = mob
                .drop_profiles
                .iter()
                .flat_map(|profile| &profile.drops)
                .filter(|drop| drop.item.links.iter().any(|link| link.href == href))
                .map(|drop| drop.solo_chance_at_least_one_percent.unwrap_or(0.0))
                .collect();
            (!chances.is_empty()).then(|| {
                json!({
                    "mob_slug": mob.slug, "mob_name": mob.name, "level": mob.level,
                    "best_chance_percent": chances.iter().copied().fold(0.0, f64::max),
                })
            })
        })
        .collect();
    dropped_by.sort_by(|left, right| {
        right["best_chance_percent"]
            .as_f64()
            .unwrap_or(0.0)
            .total_cmp(&left["best_chance_percent"].as_f64().unwrap_or(0.0))
    });
    json!({
        "sold_by": sold_by, "quest_reward": quest_reward, "quest_objective": quest_objective,
        "crafted_by": crafted_by, "ingredient_in": ingredient_in, "dropped_by": dropped_by,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{SkillEffect, SkillEffectComponent};

    fn data() -> WebData {
        WebData {
            items: vec![Item {
                name: "Toy Sword".into(),
                slug: "toy-sword-26".into(),
                item_type: "One-Hand Sword".into(),
                description: None,
                image_url: None,
                implant_slot: None,
                damage_min: Some(4),
                damage_max: Some(8),
                attack_speed: Some(1.6),
                stats: Default::default(),
                requirements: Default::default(),
                market_price: Some(100),
                recently_sold_price: None,
                shop_price: Some(25),
                sellable_to_shops: true,
                rebirth: false,
                ascension: false,
                fishing: None,
                unparsed_tooltip_lines: Vec::new(),
            }],
            item_sets: Vec::new(),
            skills: Vec::new(),
            mobs: Vec::new(),
            item_types: vec!["One-Hand Sword".into()],
            fishing: None,
            zones: None,
            achievements: None,
            housing: None,
            shop_prices: BTreeMap::new(),
        }
    }

    #[test]
    fn frontend_expects_the_current_web_build_id() {
        // The page refuses a server whose build id differs, so a bump must touch both sides.
        assert!(
            APP_JS.contains(&format!(
                "const EXPECTED_WEB_BUILD_ID = \"{WEB_BUILD_ID}\";"
            )),
            "web/app.js EXPECTED_WEB_BUILD_ID must equal WEB_BUILD_ID ({WEB_BUILD_ID})"
        );
    }

    #[test]
    fn housing_route_serves_every_plot_and_placeable_piece() {
        let data = WebData::load().unwrap();
        let body: Value =
            serde_json::from_str(&dispatch_json(&data, "GET", "/api/housing", &[]).unwrap())
                .unwrap();
        assert_eq!(body["plots"].as_array().unwrap().len(), 29);
        assert_eq!(body["crops"].as_array().unwrap().len(), 8);
        let pieces = body["pieces"].as_array().unwrap();
        assert!(pieces.len() >= 71, "only {} pieces", pieces.len());
        let forge = pieces
            .iter()
            .find(|piece| piece["name"] == "Medium Forge House")
            .unwrap();
        assert_eq!(
            (&forge["width"], &forge["height"]),
            (&json!(192), &json!(224))
        );
        assert_eq!(forge["gardening_level"], 10);
        assert!(
            pieces
                .iter()
                .filter(|piece| piece["category"] == "Houses")
                .all(|piece| piece["door_x"].is_u64()),
            "every house has a door"
        );
    }

    #[test]
    fn achievement_route_serves_every_achievement_with_mob_zones() {
        let data = WebData::load().unwrap();
        let body: Value =
            serde_json::from_str(&dispatch_json(&data, "GET", "/api/achievements", &[]).unwrap())
                .unwrap();
        let list = body["achievements"].as_array().unwrap();
        assert_eq!(list.len(), 561);
        let points: u64 = list.iter().map(|a| a["points"].as_u64().unwrap()).sum();
        assert_eq!(points, 5610);
        let crab_tab = list
            .iter()
            .find(|a| a["mob_slug"] == "soft-shelled-crab-1")
            .unwrap();
        assert_eq!(crab_tab["category"], "mob_tabs");
        assert_eq!(crab_tab["mob"]["name"], "Soft Shelled Crab");
        assert!(
            crab_tab["mob"]["zones"]
                .as_array()
                .unwrap()
                .iter()
                .any(|zone| zone["slug"] == "noob-island-1")
        );
        assert_eq!(crab_tab["mob"]["primary_zone"]["slug"], "noob-island-1");
        assert_eq!(crab_tab["mob"]["primary_zone"]["order"], 0);
        // Historical Ascension's Forge mobs are placed by the API's zone id.
        let forge = list
            .iter()
            .find(|a| a["name"] == "Kill McForgeGuy")
            .unwrap();
        assert_eq!(forge["mob"]["primary_zone"]["name"], "Ascension's Forge");
        assert_eq!(forge["mob"]["slug"], "mcforgeguy-415");
        let mcforgeguy: Value = serde_json::from_str(
            &dispatch_json(&data, "GET", "/api/mobs/mcforgeguy-415", &[]).unwrap(),
        )
        .unwrap();
        assert_eq!(mcforgeguy["health"], 3_500_000);
        assert_eq!(mcforgeguy["locations"][0]["zone_slug"], "zone-26");
        assert_eq!(
            mcforgeguy["drop_profiles"][0]["drops"]
                .as_array()
                .unwrap()
                .len(),
            6
        );
        let forge_zone: Value =
            serde_json::from_str(&dispatch_json(&data, "GET", "/api/zones/zone-26", &[]).unwrap())
                .unwrap();
        let forge_mobs: Vec<&str> = forge_zone["mobs"]
            .as_array()
            .unwrap()
            .iter()
            .map(|mob| mob["slug"].as_str().unwrap())
            .collect();
        assert_eq!(forge_mobs, ["angry-molten-slime-416", "mcforgeguy-415"]);
        assert!(
            list.iter()
                .filter(|a| a["category"] == "bosses" || a["category"] == "mob_tabs")
                .all(|a| a["mob"]["primary_zone"].is_object()),
            "every boss and mob-tab achievement has a zone"
        );
        let factions: Vec<_> = list
            .iter()
            .filter(|a| a["category"] == "factions")
            .collect();
        assert_eq!(factions.len(), 150);
        assert!(factions.iter().all(|a| a["faction"].is_string()));
    }

    #[test]
    fn build_cost_uses_shop_prices_from_the_zone_data() {
        let data = WebData::load().unwrap();
        // No player-market price; the Guild Shop sells it for 50m.
        let body = br#"{"level": 104, "progression": "spawn", "guild_level": 800,
            "equipment": [{"slot": "guild", "slot_index": 0, "item_slug": "crown-of-ruin-3189"}]}"#;
        let response: Value =
            serde_json::from_slice(&route(&data, "POST", "/api/build/inspect", body).body).unwrap();
        let build = &response["build"];
        assert_eq!(build["equipment"][0]["price"], 50_000_000);
        assert_eq!(build["equipment"][0]["price_source"], "guild_shop");
        assert_eq!(build["build_cost"]["total"], 50_000_000);
        assert_eq!(build["build_cost"]["unpriced_items"], json!([]));

        // Outfits are priced the same way through /api/items/prices.
        let body =
            br#"{"slugs": ["acorn-warrior-armor-523", "crown-of-ruin-3189", "no-such-item-0"]}"#;
        let response: Value =
            serde_json::from_slice(&route(&data, "POST", "/api/items/prices", body).body).unwrap();
        let items = response["items"].as_array().unwrap();
        assert_eq!(items[0]["price"], 100_000);
        assert_eq!(items[0]["price_source"], "market_median");
        assert_eq!(items[1]["price"], 50_000_000);
        assert_eq!(items[1]["price_source"], "guild_shop");
        assert_eq!(items[2]["price"], Value::Null);
    }

    #[test]
    fn explorer_serves_npcs_quests_recipes_and_item_sources() {
        let data = WebData::load().unwrap();
        let get = |path: &str| -> Value {
            serde_json::from_str(&dispatch_json(&data, "GET", path, &[]).unwrap()).unwrap()
        };

        let npcs = get("/api/npcs?search=shopkeep+sal");
        assert_eq!(npcs["records"][0]["slug"], "shopkeep-sal-1");
        let npc = get("/api/npcs/shopkeep-sal-1");
        assert_eq!(npc["zone"]["slug"], "noob-island-1");
        assert!(
            npc["npc"]["shop"]["items"]
                .as_array()
                .is_some_and(|items| !items.is_empty())
        );

        let quests = get("/api/quests?search=welcome+to+fantasy");
        assert_eq!(quests["total"], 1);
        let quest = get("/api/quests/welcome-to-fantasy-online-2-2");
        assert_eq!(quest["objective"]["slug"], "scarecrow-36");
        assert_eq!(quest["givers"][0]["zone_slug"], "noob-island-1");

        // The same recipe at several stations is one record listing every station.
        let recipe = get("/api/recipes/iron-slab-2");
        assert_eq!(recipe["stations"].as_array().unwrap().len(), 2);
        let all = get("/api/recipes?limit=1");
        assert!(all["total"].as_u64().unwrap() < 811);

        let potion = get("/api/items/small-health-potion-18");
        assert!(!potion["sources"]["sold_by"].as_array().unwrap().is_empty());
        assert!(
            !potion["sources"]["dropped_by"]
                .as_array()
                .unwrap()
                .is_empty()
        );
        let fanny = get("/api/items/fanny-pack-1");
        assert!(
            fanny["sources"]["ingredient_in"]
                .as_array()
                .unwrap()
                .iter()
                .any(|recipe| recipe["slug"] == "satchel-8")
        );

        assert!(dispatch_json(&data, "GET", "/api/npcs/nobody-0", &[]).is_err());
        assert!(dispatch_json(&data, "GET", "/api/quests/nothing-0", &[]).is_err());
        assert!(dispatch_json(&data, "GET", "/api/recipes/nothing-0", &[]).is_err());
    }

    #[test]
    fn zone_routes_serve_the_shipped_zone_data() {
        let data = WebData::load().unwrap();
        let overview: Value =
            serde_json::from_str(&dispatch_json(&data, "GET", "/api/zones", &[]).unwrap()).unwrap();
        let zones = overview["zones"].as_array().unwrap();
        assert_eq!(zones.len(), 40);
        let noob = zones
            .iter()
            .find(|zone| zone["slug"] == "noob-island-1")
            .unwrap();
        assert!(noob["mob_count"].as_u64().unwrap() >= 16);
        assert_eq!(noob["mob_level_min"], 1);
        let sprites = mob_sprites(&data);
        for (zone, mob) in [
            ("crab-coast-2", "king-crab-35"),
            ("kings-keep-36", "the-false-king-507"),
        ] {
            let zone = zones.iter().find(|entry| entry["slug"] == zone).unwrap();
            assert_eq!(zone["image_url"].as_str(), sprites.get(mob).copied());
        }

        let detail: Value = serde_json::from_str(
            &dispatch_json(&data, "GET", "/api/zones/noob-island-1", &[]).unwrap(),
        )
        .unwrap();
        let (width, height) = (
            detail["width"].as_i64().unwrap(),
            detail["height"].as_i64().unwrap(),
        );
        let scarecrow = detail["mobs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|mob| mob["slug"] == "scarecrow-36")
            .unwrap();
        assert_eq!(scarecrow["level"], 1);
        assert!(scarecrow["areas"].as_array().unwrap().len() >= 2);
        let sal = detail["npcs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|npc| npc["name"] == "Shopkeep Sal")
            .unwrap();
        assert!(!sal["shop"]["items"].as_array().unwrap().is_empty());
        for npc in detail["npcs"].as_array().unwrap() {
            let (x, y) = (npc["x"].as_i64().unwrap(), npc["y"].as_i64().unwrap());
            assert!(
                (0..=width).contains(&x) && (0..=height).contains(&y),
                "{} off the map",
                npc["name"]
            );
        }
        assert!(dispatch_json(&data, "GET", "/api/zones/no-such-zone-0", &[]).is_err());

        // Crafter NPCs carry their recipes, ingredients included.
        let marsh: Value = serde_json::from_str(
            &dispatch_json(&data, "GET", "/api/zones/dark-marsh-20", &[]).unwrap(),
        )
        .unwrap();
        let enhancer = marsh["npcs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|npc| npc["name"].as_str().unwrap().trim() == "Metamorph Enhancer")
            .unwrap();
        assert_eq!(enhancer["crafting"]["type"], "Enhanced Metamorph");
        let recipes = enhancer["crafting"]["recipes"].as_array().unwrap();
        assert_eq!(recipes.len(), 4);
        let fire = recipes
            .iter()
            .find(|recipe| recipe["name"] == "Fire Metamorph 2nd Edition")
            .unwrap();
        assert_eq!(fire["cost"], 1_000_000);
        assert_eq!(
            fire["results"][0]["item_slug"],
            "fire-metamorph-2nd-edition-1750"
        );
        let ingredients: Vec<&str> = fire["ingredients"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["name"].as_str().unwrap())
            .collect();
        assert_eq!(
            ingredients,
            ["Fire Metamorph 1st Edition", "Core Crystal", "Fire Crystal"]
        );
        // Stackable ingredients are consumed in full stacks: 1 stack of 30.
        assert_eq!(fire["ingredients"][2]["instances"], 1);
        assert_eq!(fire["ingredients"][2]["stack_size"], 30);
        assert_eq!(fire["ingredients"][2]["quantity"], 30);
        assert_eq!(fire["ingredients"][0]["quantity"], 1);

        // Conversion recipes make one of each result, not two.
        let tailor = marsh["npcs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|npc| npc["name"] == "Wooden Tailor")
            .unwrap();
        let legs = tailor["crafting"]["recipes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|recipe| recipe["name"] == "Wooden Legs Outfit and Wooden Legs")
            .unwrap();
        assert_eq!(legs["results"].as_array().unwrap().len(), 2);
        assert_eq!(legs["quantity"], 1);
        assert_eq!(legs["cost"], 400_000);

        // Faction shop stock names the faction rank each item needs.
        let lumber = marsh["npcs"]
            .as_array()
            .unwrap()
            .iter()
            .find(|npc| npc["name"] == "Lumber Lords Shop")
            .unwrap();
        let medallion = lumber["shop"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["name"] == "Lumber Lords Medallion")
            .unwrap();
        assert_eq!(medallion["faction_requirement"]["faction"], "Lumber Lords");
        assert_eq!(medallion["faction_requirement"]["rank"], "Friendly");
        assert_eq!(medallion["faction_requirement"]["points"], 3000);
    }

    fn empty_skill(slug: &str) -> Skill {
        Skill {
            name: slug.into(),
            slug: slug.into(),
            rank: None,
            quick_facts: Vec::new(),
            level_requirement: None,
            attribute_requirements: Vec::new(),
            cast_time: None,
            duration: None,
            cooldown: None,
            energy_cost: None,
            effects: Vec::new(),
        }
    }

    #[test]
    fn resolve_ids_route_is_available() {
        let response = route(
            &data(),
            "POST",
            "/api/build/resolve-ids",
            br#"{"item_ids":[],"skill_ids":[]}"#,
        );
        assert_eq!(response.status, 200);
        assert_eq!(
            serde_json::from_slice::<Value>(&response.body).unwrap(),
            json!({ "items": {}, "skills": {} })
        );
    }

    #[test]
    fn resolve_ids_keeps_item_and_skill_namespaces_separate() {
        let mut data = data();
        data.skills.push(empty_skill("toy-skill-26"));
        let response = route(
            &data,
            "POST",
            "/api/build/resolve-ids",
            br#"{"item_ids":[26,26],"skill_ids":[26,26]}"#,
        );
        assert_eq!(response.status, 200);
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["items"], json!({ "26": "toy-sword-26" }));
        assert_eq!(value["skills"], json!({ "26": "toy-skill-26" }));
    }

    #[test]
    fn resolve_ids_rejects_unknown_and_ambiguous_ids() {
        let mut data = data();
        data.skills.push(empty_skill("skill-only-27"));
        let unknown = route(
            &data,
            "POST",
            "/api/build/resolve-ids",
            br#"{"item_ids":[27],"skill_ids":[]}"#,
        );
        assert_eq!(unknown.status, 422);

        let mut duplicate =
            serde_json::from_slice::<Item>(&serde_json::to_vec(&data.items[0]).unwrap()).unwrap();
        duplicate.slug = "different-sword-26".into();
        data.items.push(duplicate);
        let ambiguous = route(
            &data,
            "POST",
            "/api/build/resolve-ids",
            br#"{"item_ids":[26],"skill_ids":[]}"#,
        );
        assert_eq!(ambiguous.status, 422);
    }

    #[test]
    fn malformed_slug_suffixes_do_not_resolve() {
        assert_eq!(trailing_slug_id("valid-prefix-12"), Some(12));
        for slug in [
            "12",
            "-12",
            "missing-number",
            "number-12-suffix",
            "overflow-4294967296",
        ] {
            assert_eq!(trailing_slug_id(slug), None, "slug {slug}");
        }

        let mut data = data();
        data.items[0].slug = "-26".into();
        let response = route(
            &data,
            "POST",
            "/api/build/resolve-ids",
            br#"{"item_ids":[26],"skill_ids":[]}"#,
        );
        assert_eq!(response.status, 422);
    }

    #[test]
    fn resolve_ids_enforces_small_request_limits() {
        let item_ids = (0..=MAX_BUILD_ITEM_IDS as u32).collect::<Vec<_>>();
        let body = serde_json::to_vec(&json!({ "item_ids": item_ids, "skill_ids": [] })).unwrap();
        assert_eq!(
            route(&data(), "POST", "/api/build/resolve-ids", &body).status,
            422
        );

        let skill_ids = (0..=MAX_BUILD_SKILL_IDS as u32).collect::<Vec<_>>();
        let body = serde_json::to_vec(&json!({ "item_ids": [], "skill_ids": skill_ids })).unwrap();
        assert_eq!(
            route(&data(), "POST", "/api/build/resolve-ids", &body).status,
            422
        );
    }

    #[test]
    fn static_routes_and_summary_are_available() {
        let data = data();
        assert_eq!(route(&data, "GET", "/", &[]).status, 200);
        let response = route(&data, "GET", "/api/summary", &[]);
        assert_eq!(response.status, 200);
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["items"], 1);
        assert!(
            !value["capabilities"]
                .as_array()
                .unwrap()
                .contains(&json!("encounters"))
        );
        assert_eq!(
            route(&data, "POST", "/api/encounter/angry-skele-8", b"{}").status,
            404
        );
    }

    #[test]
    fn item_search_filters_and_paginates() {
        let initial_data = data();
        let response = route(
            &initial_data,
            "GET",
            "/api/items?search=toy&type=One-Hand+Sword&slot=main-hand&limit=10",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 1);
        assert_eq!(value["records"][0]["slug"], "toy-sword-26");

        let mut data = data();
        let item_bytes = serde_json::to_vec(&data.items[0]).unwrap();
        let copy_item = || serde_json::from_slice::<Item>(&item_bytes).unwrap();
        let mut high_level = copy_item();
        high_level.name = "Alpha Sword".into();
        high_level.slug = "alpha-sword".into();
        high_level.requirements.level = Some(20);
        let mut low_level_zeta = copy_item();
        low_level_zeta.name = "Zeta Sword".into();
        low_level_zeta.slug = "zeta-sword".into();
        low_level_zeta.requirements.level = Some(5);
        let mut low_level_alpha = copy_item();
        low_level_alpha.name = "Beta Sword".into();
        low_level_alpha.slug = "beta-sword".into();
        low_level_alpha.requirements.level = Some(5);
        data.items = vec![high_level, low_level_zeta, low_level_alpha];
        let response = route(
            &data,
            "GET",
            "/api/items?slot=main-hand&sort=required-level-name&limit=2",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 3);
        assert_eq!(value["records"][0]["slug"], "beta-sword");
        assert_eq!(value["records"][1]["slug"], "zeta-sword");
    }

    #[test]
    fn skill_search_filters_active_roles_and_returns_rank() {
        fn skill(slug: &str, rank: u32, component: SkillEffectComponent) -> Skill {
            Skill {
                name: slug.into(),
                slug: slug.into(),
                rank: Some(rank),
                quick_facts: Vec::new(),
                level_requirement: None,
                attribute_requirements: Vec::new(),
                cast_time: None,
                duration: None,
                cooldown: None,
                energy_cost: None,
                effects: vec![SkillEffect {
                    effect_type: "Test".into(),
                    details: String::new(),
                    components: vec![component],
                }],
            }
        }

        let mut firoc_power = skill("firoc-power-297", 1, SkillEffectComponent::Morph);
        firoc_power.effects[0]
            .components
            .push(SkillEffectComponent::TimedStatModifier {
                stat: "Attack power".into(),
                value: 700,
            });
        let mut ruse = skill("ruse-352", 3, SkillEffectComponent::Morph);
        ruse.effects[0]
            .components
            .push(SkillEffectComponent::TimedStatModifier {
                stat: "Crit".into(),
                value: 20,
            });
        let mut data = data();
        data.items[0].description = Some("Teaches buff-rank-2 Rank 2.".into());
        data.items[0].image_url = Some("https://example.test/buff-rank-2.png".into());
        data.skills = vec![
            skill(
                "buff-rank-2",
                2,
                SkillEffectComponent::TimedStatModifier {
                    stat: "Crit".into(),
                    value: 5,
                },
            ),
            skill("pet-rank-1", 1, SkillEffectComponent::Pet),
            firoc_power,
            ruse,
        ];
        data.skills[0].level_requirement = Some(40);
        data.skills[2].level_requirement = Some(10);
        data.skills[3].level_requirement = Some(10);
        let response = route(
            &data,
            "GET",
            "/api/skills?role=buff&search=buff-rank-2+2&limit=100",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 1);
        assert_eq!(value["records"][0]["slug"], "buff-rank-2");
        assert_eq!(value["records"][0]["rank"], 2);
        assert_eq!(
            value["records"][0]["image_url"],
            "https://example.test/buff-rank-2.png"
        );
        let detail = route(&data, "GET", "/api/skills/buff-rank-2", &[]);
        let detail: Value = serde_json::from_slice(&detail.body).unwrap();
        assert_eq!(detail["image_url"], "https://example.test/buff-rank-2.png");
        let lower_rank = skill("buff-rank-2", 1, SkillEffectComponent::Morph);
        assert_eq!(
            skill_image_url(&data, &lower_rank),
            Some("https://example.test/buff-rank-2.png"),
            "a rank without its own teaching item borrows another rank's image"
        );

        let response = route(
            &data,
            "GET",
            "/api/skills?role=buff&search=firoctopus&limit=100",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 1);
        assert_eq!(value["records"][0]["slug"], "firoc-power-297");

        let response = route(
            &data,
            "GET",
            "/api/skills?role=buff&search=ruse&limit=100",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 1);
        assert_eq!(value["records"][0]["slug"], "ruse-352");

        assert_eq!(
            route(&data, "GET", "/api/skills/buff-rank-2", &[]).status,
            200
        );

        let response = route(
            &data,
            "GET",
            "/api/skills?role=buff&sort=required-level-name&limit=2",
            &[],
        );
        let value: Value = serde_json::from_slice(&response.body).unwrap();
        assert_eq!(value["total"], 3);
        assert_eq!(value["records"][0]["slug"], "firoc-power-297");
        assert_eq!(value["records"][1]["slug"], "ruse-352");
    }

    #[test]
    fn detail_routes_use_slug_without_a_leading_slash() {
        let mut data = data();
        data.item_sets.push(ItemSet {
            name: "Set".into(),
            slug: "set-1".into(),
            bonus_rule: String::new(),
            resource_tool_rule: String::new(),
            pieces: Vec::new(),
            bonuses: Vec::new(),
        });
        assert_eq!(
            route(&data, "GET", "/api/items/toy-sword-26", &[]).status,
            200
        );
        assert_eq!(route(&data, "GET", "/api/item-sets/set-1", &[]).status, 200);
    }

    #[test]
    fn invalid_json_and_unknown_routes_are_structured_errors() {
        let data = data();
        assert_eq!(route(&data, "POST", "/api/build/inspect", b"{").status, 400);
        assert_eq!(route(&data, "GET", "/api/nope", &[]).status, 404);
        assert_eq!(route(&data, "DELETE", "/api/items", &[]).status, 405);
    }

    #[test]
    fn favicon_routes_serve_the_embedded_png() {
        let data = data();
        for path in ["/favicon.png", "/favicon.ico"] {
            let response = route(&data, "GET", path, &[]);
            assert_eq!(response.status, 200);
            assert_eq!(response.content_type, "image/png");
            assert!(response.body.starts_with(b"\x89PNG\r\n\x1a\n"), "{path}");
        }
    }
}
