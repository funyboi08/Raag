use crate::source::{Half, Listener, PIECE, Source};
use crate::web::Web;
use crate::{Bits, lock};
use regex_lite::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// How much of songs that were left early stays here: this many of them, and this many bytes in all.
const HALVES: usize = 40;
const HALVES_BYTES: u64 = 150_000_000;

/// Covers and free songs that stay on this phone until they are cleared in Settings. Android may empty its cache folder, so
/// they live outside it.
pub struct Kept {
    covers: PathBuf,
    songs: PathBuf,
    pub(crate) web: Arc<dyn Web>,
    /// Raag stops saving before the phone gets full.
    floor: u64,
    /// How long to wait before asking a site again. The second time it is twice as long, and so on.
    pub(crate) pause: Duration,
    /// Parts of songs that were left early, the latest one last, so going back to such a song does not fetch the same again. A
    /// note next to each says what is in it, for the next time Raag opens.
    halves: Mutex<Vec<(String, Half)>>,
    notes: Mutex<Sender<(String, Half)>>,
    /// Held while a part or its note gets another name, so a late note never stays behind on its own.
    names: Arc<Mutex<()>>,
    coming: Mutex<HashMap<String, Arc<Coming>>>,
    turn: AtomicU64,
}

/// A cover that is on its way. Everyone who wants the same one waits for it together.
#[derive(Default)]
struct Coming { data: Mutex<Option<Option<Vec<u8>>>>, here: Condvar }

fn hash(s: &str) -> String { ring::digest::digest(&ring::digest::SHA256, s.as_bytes()).as_ref()[..12].iter().map(|b| format!("{b:02x}")).collect() }
fn beside(file: &Path, end: &str) -> PathBuf { let mut name = file.as_os_str().to_owned(); name.push(end); name.into() }
fn note(part: &Path) -> PathBuf { beside(part, ".note") }
fn ends(file: &Path, end: &str) -> bool { file.to_string_lossy().ends_with(end) }
fn files(folder: &Path) -> Vec<PathBuf> { fs::read_dir(folder).into_iter().flatten().flatten().map(|f| f.path()).filter(|p| p.is_file()).collect() }

fn size(folder: &Path) -> u64 {
    fs::read_dir(folder).into_iter().flatten().flatten().map(|f| match f.metadata() { Ok(m) if m.is_dir() => size(&f.path()), Ok(m) => m.len(), _ => 0 }).sum()
}

/// First under another name, so nobody ever reads half a file.
fn save(file: &Path, data: &[u8]) -> io::Result<()> {
    if let Some(folder) = file.parent() { fs::create_dir_all(folder)? }
    let fresh = beside(file, ".new");
    fs::write(&fresh, data).and_then(|()| fs::rename(&fresh, file)).inspect_err(|_| { let _ = fs::remove_file(&fresh); })
}

/// Writes down what is here of a song.
fn jot(names: &Mutex<()>, id: &str, half: &Half) -> io::Result<()> {
    if half.got.is_empty() { let _held = lock(names); return fs::remove_file(note(&half.file)) }
    // First the sound, then the note about it, so the note never speaks of something that did not reach the disk.
    File::options().write(true).open(&half.file)?.sync_all()?;
    let text = json!({ "id": id, "length": half.length, "got": half.got.write() }).to_string();
    let _held = lock(names);
    // The song may have been finished or dropped in the meantime.
    if half.file.is_file() { save(&note(&half.file), text.as_bytes()) } else { Ok(()) }
}

fn read_note(path: &Path) -> Option<(String, Half)> {
    let o: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    let half = Half { file: path.with_extension(""), got: Bits::read(o["got"].as_str()?)?, length: o["length"].as_u64()?, place: None };
    // The last piece that should be here has to be inside the file.
    let size = fs::metadata(&half.file).ok().filter(|m| m.is_file())?.len();
    (!half.got.is_empty() && size >= half.length.min(half.got.end().saturating_mul(PIECE))).then(|| (o["id"].as_str().map(str::to_owned), half)).and_then(|(id, half)| Some((id?, half)))
}

impl Kept {
    pub fn new(home: &Path, web: Arc<dyn Web>) -> Arc<Kept> { Kept::with(home, web, 1_000_000_000, Duration::from_millis(500)) }

    pub fn with(home: &Path, web: Arc<dyn Web>, floor: u64, pause: Duration) -> Arc<Kept> {
        let (covers, songs) = (home.join("covers"), home.join("songs"));
        let _ = fs::create_dir_all(&songs);
        let names = Arc::new(Mutex::new(()));
        let (notes, line) = mpsc::channel::<(String, Half)>();
        let held = names.clone();
        // One after the other, so the latest note about a song is the one that stays. When the disk is slow, only that one is written.
        let _ = std::thread::Builder::new().name("raag-notes".into()).spawn(move || while let Ok(first) = line.recv() {
            let mut all = vec![first];
            for (id, half) in line.try_iter() { all.retain(|(_, h)| h.file != half.file); all.push((id, half)) }
            for (id, half) in all { let _ = jot(&held, &id, &half); }
        });
        let kept = Kept { covers, songs, web, floor, pause, halves: Mutex::default(), notes: Mutex::new(notes), names, coming: Mutex::default(), turn: AtomicU64::new(0) };
        kept.recall();
        Arc::new(kept)
    }

    /// What was left of the songs the last time.
    fn recall(&self) {
        let all = files(&self.songs);
        let mut notes: Vec<_> = all.iter().filter(|f| ends(f, ".note")).map(|f| (fs::metadata(f).and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH), f)).collect();
        notes.sort();
        let mut halves = lock(&self.halves);
        for (id, half) in notes.iter().filter_map(|(_, f)| read_note(f)) {
            if let Some(at) = halves.iter().position(|(i, _)| *i == id) { self.lose(&halves.remove(at).1.file) }
            if self.song(&id).is_none() { halves.push((id, half)) }
        }
        // What nobody knows the contents of is of no use.
        for f in all.iter().filter(|f| !ends(f, ".mp3")) {
            if !halves.iter().any(|(_, h)| h.file == **f || note(&h.file) == **f) { let _ = fs::remove_file(f); }
        }
    }

    fn room(&self) -> bool { rustix::fs::statvfs(&self.songs).is_ok_and(|s| s.f_bavail.saturating_mul(s.f_frsize) > self.floor) }

    // Songs

    fn place(&self, id: &str) -> PathBuf { self.songs.join(hash(id) + ".mp3") }
    pub fn song(&self, id: &str) -> Option<PathBuf> { Some(self.place(id)).filter(|f| f.is_file()) }
    pub fn drop_song(&self, id: &str) { let _ = fs::remove_file(self.place(id)); }

    /// A song from the web. What is here of it already, from the last time it played, is not fetched again.
    pub fn open(self: &Arc<Self>, id: &str, address: &str, listener: Arc<dyn Listener>) -> Arc<Source> {
        let half = self.half(id);
        // Radio has no end, so it is never saved.
        let part = match &half { Some(h) => Some(h.file.clone()), None if id.starts_with("radio:") || !self.room() => None, None => Some(self.fresh(id)) };
        Source::new(id, address, part, half, self.clone(), listener)
    }

    /// Where a song is collected while it plays.
    fn fresh(&self, id: &str) -> PathBuf {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        self.songs.join(format!("{}.{now}{}.part", hash(id), self.turn.fetch_add(1, Ordering::Relaxed)))
    }

    /// The song is complete. Only now does it get the name that Raag plays from.
    pub(crate) fn finish(&self, id: &str, part: &Path) -> bool {
        let _held = lock(&self.names);
        let _ = fs::remove_file(note(part));
        let file = self.place(id);
        if file.is_file() { let _ = fs::remove_file(part); return true }
        fs::rename(part, file).is_ok()
    }

    pub(crate) fn lose(&self, part: &Path) {
        let _held = lock(&self.names);
        let _ = fs::remove_file(part);
        let _ = fs::remove_file(note(part));
    }

    fn half(&self, id: &str) -> Option<Half> {
        let mut halves = lock(&self.halves);
        let at = halves.iter().position(|(i, _)| i == id)?;
        Some(halves.remove(at).1).filter(|h| h.file.is_file())
    }

    pub(crate) fn leave(&self, id: &str, half: Half) {
        // It came whole another way in the meantime, such as from a download while it played.
        if self.song(id).is_some() { return self.lose(&half.file) }
        self.jot(id, half.clone());
        let mut halves = lock(&self.halves);
        if let Some(at) = halves.iter().position(|(i, _)| i == id) { let old = halves.remove(at).1; if old.file != half.file { self.lose(&old.file) } }
        halves.push((id.to_owned(), half));
        while !halves.is_empty() && (halves.len() > HALVES || halves.iter().map(|(_, h)| h.got.count() * PIECE).sum::<u64>() > HALVES_BYTES || !self.room()) { self.lose(&halves.remove(0).1.file) }
    }

    /// Notes what is here of a song, also while it still comes in. Nothing at all takes the note away.
    pub(crate) fn jot(&self, id: &str, half: Half) { let _ = lock(&self.notes).send((id.to_owned(), half)); }

    /// Something is wrong with what is here of this song.
    pub fn forget(&self, id: &str) { if let Some(h) = self.half(id) { self.lose(&h.file) } }

    // Covers

    /// One folder for each cover, with a file for each size of it.
    fn cover_place(&self, address: &str) -> PathBuf {
        static SIZED: OnceLock<Regex> = OnceLock::new();
        let sized = SIZED.get_or_init(|| Regex::new(r"=w\d+-h\d+-l90-rj$|/\d+x\d+bb\.").expect("a pattern that is right"));
        self.covers.join(hash(&sized.replace_all(address, ""))).join(hash(address))
    }
    pub fn cover_file(&self, address: &str) -> Option<PathBuf> { Some(self.cover_place(address)).filter(|f| f.is_file()) }

    /// The saved cover, or else the one on the web, which is saved for the next time.
    pub fn cover(&self, address: &str) -> Option<Vec<u8>> {
        let file = self.cover_place(address);
        if let Ok(data) = fs::read(&file) { return Some(data) }
        let (wait, mine) = {
            let mut coming = lock(&self.coming);
            match coming.get(address) { Some(c) => (c.clone(), false), None => { let c = Arc::<Coming>::default(); coming.insert(address.to_owned(), c.clone()); (c, true) } }
        };
        if mine {
            // Whatever happens, the others must not wait for ever.
            let data = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.fetch(address, &file))).unwrap_or(None);
            *lock(&wait.data) = Some(data.clone());
            wait.here.notify_all();
            lock(&self.coming).remove(address);
            return data;
        }
        let data = wait.here.wait_while(lock(&wait.data), |d| d.is_none()).unwrap_or_else(|e| e.into_inner());
        data.clone().flatten()
    }

    fn fetch(&self, address: &str, file: &Path) -> Option<Vec<u8>> {
        match self.web.picture(address) {
            Some(data) => { if self.room() { let _ = save(file, &data); } Some(data) }
            // Without a connection, another size of the same cover is better than none.
            None => files(file.parent()?).into_iter().filter(|f| !ends(f, ".new")).max_by_key(|f| fs::metadata(f).map_or(0, |m| m.len())).and_then(|f| fs::read(f).ok()),
        }
    }

    /// A picture that Raag made itself, from a file on this phone.
    fn made_place(&self, name: &str) -> PathBuf { self.covers.join("device").join(hash(name)) }
    pub fn made(&self, name: &str) -> Option<Vec<u8>> { fs::read(self.made_place(name)).ok() }
    pub fn keep_made(&self, name: &str, data: &[u8]) { if self.room() { let _ = save(&self.made_place(name), data); } }

    // Settings, Storage

    pub fn songs_size(&self) -> u64 { size(&self.songs) }
    pub fn covers_size(&self) -> u64 { size(&self.covers) }
    pub fn clear_songs(&self) {
        for (_, h) in lock(&self.halves).drain(..) { self.lose(&h.file) }
        for f in files(&self.songs).iter().filter(|f| ends(f, ".mp3")) { let _ = fs::remove_file(f); }
    }
    pub fn clear_covers(&self) { let _ = fs::remove_dir_all(&self.covers); }
}
