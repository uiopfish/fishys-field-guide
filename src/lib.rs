pub mod character;
pub mod db;
pub mod effects;
pub mod encounter;
pub mod fishing;
pub mod grinding;
pub mod housing;
pub mod mechanics;
pub mod mobs;
pub mod rotation;
pub mod web;

#[cfg(not(target_arch = "wasm32"))]
pub mod pages;
#[cfg(not(target_arch = "wasm32"))]
pub mod scraper;
#[cfg(not(target_arch = "wasm32"))]
pub mod storage;
#[cfg(not(target_arch = "wasm32"))]
pub mod validation;

pub mod achievements;
#[cfg(target_arch = "wasm32")]
mod wasm;
pub mod zones;
