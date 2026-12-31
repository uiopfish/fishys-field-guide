use std::fs;

use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};

use crate::achievements::AchievementData;
use crate::db::{Item, ItemSet, Skill, load_skills};
use crate::fishing::FishingData;
use crate::housing::HousingData;
use crate::mobs::Mob;
use crate::web::{
    ACHIEVEMENTS_DATA_PATH, FISHING_DATA_PATH, HOUSING_DATA_PATH, RANKINGS_DATA_PATH, WEB_BUILD_ID,
    WEB_BUNDLE_SCHEMA_VERSION, WebBundle, WebData, ZONES_DATA_PATH, dispatch_json,
};
use crate::zones::ZoneData;

const DIST_DIR: &str = "dist";
const SOURCE_BUNDLE_PATH: &str = "web/data/app-data.v1.json";
const DIST_BUNDLE_PATH: &str = "dist/data/app-data.v1.json";

pub fn build_web_bundle() -> Result<()> {
    let items: Vec<Item> = load_json("data/items.json")?;
    let item_sets: Vec<ItemSet> = load_json("data/item-sets.json")?;
    let skills: Vec<Skill> = load_skills()?;
    let mobs: Vec<Mob> = crate::mobs::load_mobs_with_seasonal_data()?;
    let fishing: FishingData = load_json(FISHING_DATA_PATH)?;
    let zones: ZoneData = load_json(ZONES_DATA_PATH)?;
    let achievements: AchievementData = load_json(ACHIEVEMENTS_DATA_PATH)?;
    let housing: HousingData = load_json(HOUSING_DATA_PATH)?;

    let bundle = WebBundle {
        schema_version: WEB_BUNDLE_SCHEMA_VERSION,
        web_build_id: WEB_BUILD_ID.to_owned(),
        items,
        item_sets,
        skills,
        mobs,
        fishing,
        zones,
        achievements,
        housing,
    };
    verify_bundle(&bundle)?;

    fs::create_dir_all("web/data")?;
    fs::write(SOURCE_BUNDLE_PATH, serde_json::to_vec(&bundle)?)?;

    let bytes = fs::metadata(SOURCE_BUNDLE_PATH)?.len();
    println!(
        "Built compact browser data at {SOURCE_BUNDLE_PATH} ({} items, {} sets, {} skills, {} mobs; {:.2} MiB)",
        bundle.items.len(),
        bundle.item_sets.len(),
        bundle.skills.len(),
        bundle.mobs.len(),
        bytes as f64 / 1_048_576.0
    );
    println!(
        "Commit the compact bundle, then run scripts/build-pages.sh to assemble the static site."
    );
    Ok(())
}

/// Assembles `dist/` around the WebAssembly bindings already generated in `dist/pkg/`.
///
/// GitHub Pages lets browsers cache every file for ten minutes under a fixed name, so a visitor could
/// get a fresh `index.html` with a stale `app.js` or `styles.css`. Every asset URL therefore carries a
/// hash of its contents, and any change to a file changes the URL the page asks for.
pub fn assemble_pages() -> Result<()> {
    let bundle: WebBundle = load_json(SOURCE_BUNDLE_PATH)?;
    verify_bundle(&bundle)?;

    let bundle_bytes = fs::read(SOURCE_BUNDLE_PATH)?;
    let wasm_js = fs::read(WASM_JS_PATH).with_context(|| {
        format!(
            "{WASM_JS_PATH} is missing; generate the WebAssembly bindings before assembling pages"
        )
    })?;
    let wasm_binary = fs::read(WASM_BINARY_PATH)
        .with_context(|| format!("{WASM_BINARY_PATH} is missing; generate the WebAssembly bindings before assembling pages"))?;
    let styles = fs::read("web/styles.css")?;
    let rankings = fs::read(RANKINGS_DATA_PATH).with_context(|| {
        format!("{RANKINGS_DATA_PATH} is missing; run scripts/fetch-rankings.py --write")
    })?;

    let app_js = stamp_static_asset_versions(
        &fs::read_to_string("web/app.js")?,
        &[
            ("./pkg/fo2_dps.js", content_version(&wasm_js)),
            ("./pkg/fo2_dps_bg.wasm", content_version(&wasm_binary)),
            ("./data/app-data.v1.json", content_version(&bundle_bytes)),
            ("./data/rankings.json", content_version(&rankings)),
        ],
    )?;
    let index = stamp_index_asset_versions(
        &fs::read_to_string("web/index.html")?,
        &content_version(&styles),
        &content_version(app_js.as_bytes()),
    )?;

    fs::create_dir_all(format!("{DIST_DIR}/data"))?;
    fs::write(DIST_BUNDLE_PATH, &bundle_bytes)?;
    fs::write(format!("{DIST_DIR}/data/rankings.json"), &rankings)?;
    fs::write(format!("{DIST_DIR}/styles.css"), &styles)?;
    fs::write(format!("{DIST_DIR}/app.js"), app_js)?;
    fs::write(format!("{DIST_DIR}/.nojekyll"), [])?;
    let favicon = fs::read("web/favicon.png")?;
    fs::write(format!("{DIST_DIR}/favicon.png"), &favicon)?;
    fs::write(format!("{DIST_DIR}/favicon.ico"), &favicon)?;
    fs::write(format!("{DIST_DIR}/index.html"), index)?;
    println!("Assembled static site in {DIST_DIR}/ with content-versioned asset URLs.");
    Ok(())
}

const WASM_JS_PATH: &str = "dist/pkg/fo2_dps.js";
const WASM_BINARY_PATH: &str = "dist/pkg/fo2_dps_bg.wasm";
const ASSET_VERSIONS_PLACEHOLDER: &str = "const STATIC_ASSET_VERSIONS = {};";

/// A short, stable hash of a file's contents, used as its `?v=` cache-busting query.
fn content_version(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .take(6)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Fills `app.js`'s empty version table, which `versionedAsset()` uses for the runtime it loads itself.
fn stamp_static_asset_versions(app_js: &str, versions: &[(&str, String)]) -> Result<String> {
    ensure!(
        app_js.matches(ASSET_VERSIONS_PLACEHOLDER).count() == 1,
        "web/app.js must contain exactly one `{ASSET_VERSIONS_PLACEHOLDER}`"
    );
    let table = serde_json::to_string(
        &versions
            .iter()
            .map(|(path, version)| (path.to_string(), version.clone()))
            .collect::<std::collections::BTreeMap<_, _>>(),
    )?;
    Ok(app_js.replace(
        ASSET_VERSIONS_PLACEHOLDER,
        &format!("const STATIC_ASSET_VERSIONS = {table};"),
    ))
}

/// Switches the page to the static runtime and versions its stylesheet and script references.
fn stamp_index_asset_versions(
    index: &str,
    styles_version: &str,
    app_version: &str,
) -> Result<String> {
    let mut index = index.to_owned();
    for (from, to) in [
        (
            "data-runtime=\"server\"".to_owned(),
            "data-runtime=\"static\"".to_owned(),
        ),
        (
            "href=\"./styles.css\"".to_owned(),
            format!("href=\"./styles.css?v={styles_version}\""),
        ),
        (
            "src=\"./app.js\"".to_owned(),
            format!("src=\"./app.js?v={app_version}\""),
        ),
    ] {
        ensure!(
            index.matches(from.as_str()).count() == 1,
            "web/index.html must contain exactly one `{from}`"
        );
        index = index.replace(&from, &to);
    }
    Ok(index)
}

fn load_json<T: serde::de::DeserializeOwned>(path: &str) -> Result<T> {
    serde_json::from_slice(&fs::read(path)?).with_context(|| format!("Could not load {path}"))
}

fn verify_bundle(bundle: &WebBundle) -> Result<()> {
    ensure!(!bundle.items.is_empty(), "refusing an empty item bundle");
    ensure!(
        !bundle.item_sets.is_empty(),
        "refusing an empty item-set bundle"
    );
    ensure!(!bundle.skills.is_empty(), "refusing an empty skill bundle");
    ensure!(!bundle.mobs.is_empty(), "refusing an empty mob bundle");

    let serialized = serde_json::to_vec(bundle)?;
    let parsed: WebBundle = serde_json::from_slice(&serialized)?;
    let data = WebData::from_bundle(parsed).map_err(anyhow::Error::msg)?;
    let summary = dispatch_json(&data, "GET", "/api/summary", &[]).map_err(anyhow::Error::msg)?;
    let summary: serde_json::Value = serde_json::from_str(&summary)?;
    ensure!(
        summary["items"] == bundle.items.len(),
        "bundle item count mismatch"
    );
    ensure!(
        summary["mobs"] == bundle.mobs.len(),
        "bundle mob count mismatch"
    );
    let fishing = dispatch_json(&data, "GET", "/api/fishing", &[]).map_err(anyhow::Error::msg)?;
    let fishing: serde_json::Value = serde_json::from_str(&fishing)?;
    ensure!(
        fishing["fish"].as_array().map(Vec::len) == Some(bundle.fishing.fish.len()),
        "bundle fishing count mismatch"
    );
    let zones = dispatch_json(&data, "GET", "/api/zones", &[]).map_err(anyhow::Error::msg)?;
    let zones: serde_json::Value = serde_json::from_str(&zones)?;
    ensure!(
        zones["zones"].as_array().map(Vec::len) == Some(bundle.zones.zones.len()),
        "bundle zone count mismatch"
    );
    let achievements =
        dispatch_json(&data, "GET", "/api/achievements", &[]).map_err(anyhow::Error::msg)?;
    let achievements: serde_json::Value = serde_json::from_str(&achievements)?;
    ensure!(
        achievements["achievements"].as_array().map(Vec::len)
            == Some(bundle.achievements.achievements.len()),
        "bundle achievement count mismatch"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_versions_change_with_content() {
        assert_eq!(content_version(b"a"), content_version(b"a"));
        assert_ne!(content_version(b"a"), content_version(b"b"));
        assert_eq!(content_version(b"a").len(), 12);
    }

    #[test]
    fn index_references_are_versioned() {
        let index = r#"<html data-runtime="server"><link rel="stylesheet" href="./styles.css"><script src="./app.js" defer></script>"#;
        let stamped = stamp_index_asset_versions(index, "aaa", "bbb").unwrap();
        assert!(stamped.contains(r#"data-runtime="static""#));
        assert!(stamped.contains(r#"href="./styles.css?v=aaa""#));
        assert!(stamped.contains(r#"src="./app.js?v=bbb""#));
        assert!(stamp_index_asset_versions("<html></html>", "a", "b").is_err());
    }

    #[test]
    fn app_version_table_is_filled() {
        let app = "const STATIC_ASSET_VERSIONS = {};\nload();";
        let stamped =
            stamp_static_asset_versions(app, &[("./pkg/fo2_dps.js", "abc".to_owned())]).unwrap();
        assert!(
            stamped.starts_with(r#"const STATIC_ASSET_VERSIONS = {"./pkg/fo2_dps.js":"abc"};"#)
        );
        assert!(stamp_static_asset_versions("load();", &[]).is_err());
    }

    #[test]
    fn shipped_web_files_have_stampable_references() {
        let app = fs::read_to_string("web/app.js").unwrap();
        stamp_static_asset_versions(&app, &[]).unwrap();
        let index = fs::read_to_string("web/index.html").unwrap();
        stamp_index_asset_versions(&index, "a", "b").unwrap();
    }
}
