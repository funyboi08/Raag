use base64::{Engine, engine::general_purpose::STANDARD};

/// Which pieces of a song are here. Written down the way Java's BitSet does it, so notes from before Raag had Rust still count.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Bits(Vec<u8>);

impl Bits {
    pub fn has(&self, i: u64) -> bool { self.0.get((i / 8) as usize).is_some_and(|b| b >> (i % 8) & 1 == 1) }
    pub fn set(&mut self, i: u64) {
        let at = (i / 8) as usize;
        if self.0.len() <= at { self.0.resize(at + 1, 0) }
        self.0[at] |= 1 << (i % 8);
    }
    pub fn clear(&mut self) { self.0.clear() }
    pub fn count(&self) -> u64 { self.0.iter().map(|b| u64::from(b.count_ones())).sum() }
    pub fn is_empty(&self) -> bool { self.count() == 0 }
    /// One more than the last piece that is here.
    pub fn end(&self) -> u64 { self.0.iter().rposition(|b| *b != 0).map_or(0, |at| at as u64 * 8 + 8 - u64::from(self.0[at].leading_zeros())) }
    /// The first piece from here on that is missing.
    pub fn gap(&self, from: u64) -> u64 { (from..).find(|i| !self.has(*i)).unwrap_or(u64::MAX) }
    pub fn write(&self) -> String { STANDARD.encode(&self.0[..self.end().div_ceil(8) as usize]) }
    pub fn read(text: &str) -> Option<Bits> { STANDARD.decode(text).ok().map(Bits) }
}
