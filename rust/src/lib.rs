//! What Raag does behind the screen on Android: it fetches free music from the web, keeps ahead of the player, and looks
//! after the songs and covers that stay on this phone. The Kotlin app draws, plays and talks to Android.
#![deny(unsafe_code)]

mod android;
mod bits;
pub mod kept;
pub mod source;
pub mod web;

pub use bits::Bits;

use std::sync::{Mutex, MutexGuard, PoisonError};

/// A problem in one thread must not stop all the others that need the same lock.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(PoisonError::into_inner) }
