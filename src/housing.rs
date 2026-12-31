//! Housing plots and placeable pieces (`data/housing.json`, built by
//! `scripts/import-housing.py`).

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use crate::db::Item;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct HousingData {
    pub source: String,
    /// Sprites live at `<sprite_base>/<piece.sprite>.png`.
    pub sprite_base: String,
    /// Crop strips live at `<crop_sprite_base>/<crop.sprite>.png`.
    pub crop_sprite_base: String,
    pub map_url: String,
    /// Grid size in map pixels.
    pub tile: u32,
    /// Most garden beds one plot can hold.
    pub max_beds: u32,
    pub plots: Vec<Plot>,
    pub pieces: Vec<Piece>,
    pub crops: Vec<Crop>,
}

/// A garden crop. Its sprite is four square growth stages side by side, fully grown last.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Crop {
    /// The produce's item id; share links store it.
    pub id: u32,
    pub name: String,
    pub sprite: String,
    /// Width and height of one growth stage in map pixels.
    pub size: u32,
    pub gardening_level: u32,
    pub seed_coins: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Plot {
    pub id: u32,
    /// Top-left corner in map pixels.
    pub x: u32,
    pub y: u32,
    pub columns: u32,
    pub rows: u32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Piece {
    /// The game's item id; share links store it.
    pub id: u32,
    pub slug: String,
    pub name: String,
    pub category: String,
    pub sprite: String,
    /// Sprite size in map pixels.
    pub width: u32,
    pub height: u32,
    /// Houses: the centre of the door, in pixels from the sprite's left edge.
    pub door_x: Option<u32>,
    pub gardening_level: Option<u32>,
    pub coins: Option<u64>,
}

/// Check ids are unique, sizes are usable, and every piece is a known item.
pub fn validate(data: &HousingData, items: &[Item]) -> Result<(), String> {
    if data.tile == 0 {
        return Err("housing tile size is zero".into());
    }
    let mut plots = BTreeSet::new();
    for plot in &data.plots {
        if !plots.insert(plot.id) || plot.columns == 0 || plot.rows == 0 {
            return Err(format!("housing plot {} is duplicated or empty", plot.id));
        }
    }
    let slugs: BTreeSet<&str> = items.iter().map(|item| item.slug.as_str()).collect();
    let mut pieces = BTreeSet::new();
    for piece in &data.pieces {
        if !pieces.insert(piece.id) {
            return Err(format!("duplicate housing piece id {}", piece.id));
        }
        if piece.width == 0 || piece.height == 0 {
            return Err(format!("housing piece {} has no size", piece.slug));
        }
        if piece.door_x.is_some_and(|x| x >= piece.width) {
            return Err(format!(
                "housing piece {} has its door off the sprite",
                piece.slug
            ));
        }
        if !slugs.contains(piece.slug.as_str()) {
            return Err(format!("housing piece links unknown item {}", piece.slug));
        }
    }
    let mut crops = BTreeSet::new();
    for crop in &data.crops {
        if !crops.insert(crop.id) || crop.size == 0 {
            return Err(format!("housing crop {} is duplicated or empty", crop.id));
        }
    }
    Ok(())
}
