//! The whole way of a song, from a made-up web to the file that stays, without a phone.
use raag::Bits;
use raag::kept::Kept;
use raag::source::{Listener, PIECE, Source, Stop};
use raag::web::{Answer, Trouble, Web};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const ARCHIVE: &str = "https://archive.org/download/a/b.mp3";
const AUDIUS: &str = "https://api.audius.co/v1/tracks/x/stream";

/// A site that has one song, and can be made to behave badly.
struct Site {
    song: Mutex<Vec<u8>>,
    /// How many bytes went out.
    sent: AtomicU64,
    asked: Mutex<Vec<(String, u64)>>,
    /// Every answer stops after this many bytes.
    cut: AtomicUsize,
    /// Nothing from this place in the song on.
    wall: AtomicU64,
    slow: AtomicU64,
    /// Where it sends everyone, and whether that address still works.
    moved: Mutex<Option<(String, bool)>>,
    covers: AtomicUsize,
}
struct Body { data: Vec<u8>, at: usize, cut: usize, slow: u64, site: Arc<Site> }
impl Read for Body {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.slow > 0 { std::thread::sleep(Duration::from_millis(self.slow)) }
        let n = out.len().min(16_000).min(self.data.len().min(self.cut) - self.at);
        out[..n].copy_from_slice(&self.data[self.at..self.at + n]);
        self.at += n;
        self.site.sent.fetch_add(n as u64, SeqCst);
        Ok(n)
    }
}
struct Net(Arc<Site>);
impl Web for Net {
    fn range(&self, address: &str, from: u64, to: u64) -> Result<Answer, Trouble> {
        let s = &self.0;
        s.asked.lock().unwrap().push((address.into(), from));
        let mut place = address.to_owned();
        if let Some((to, works)) = &*s.moved.lock().unwrap() { if address == to && !works { return Err(Trouble::Refused(403)) }
            if *works { place.clone_from(to) } }
        if from >= s.wall.load(SeqCst) { return Err(Trouble::Lost("No way".into())) }
        let song = s.song.lock().unwrap();
        if from >= song.len() as u64 { return Err(Trouble::Past) }
        let data = song[from as usize..=(to as usize).min(song.len() - 1)].to_vec();
        Ok(Answer { total: song.len() as u64, place, body: Box::new(Body { data, at: 0, cut: s.cut.load(SeqCst), slow: s.slow.load(SeqCst), site: s.clone() }) })
    }
    fn picture(&self, address: &str) -> Option<Vec<u8>> {
        self.0.covers.fetch_add(1, SeqCst);
        std::thread::sleep(Duration::from_millis(60));
        (!address.contains("gone")).then(|| address.as_bytes().to_vec())
    }
}

#[derive(Default)]
struct Ear { waits: Mutex<Vec<bool>>, parts: Mutex<Vec<u64>>, whole: Mutex<Vec<bool>>, over: AtomicUsize }
impl Listener for Ear {
    fn waits(&self, on: bool) { self.waits.lock().unwrap().push(on) }
    fn part(&self, p: u64) { self.parts.lock().unwrap().push(p) }
    fn whole(&self, ok: bool) { self.whole.lock().unwrap().push(ok) }
    fn over(&self) { self.over.fetch_add(1, SeqCst); }
}

struct World { home: PathBuf, site: Arc<Site>, kept: Arc<Kept> }
impl Drop for World { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.home); } }
fn noise(len: usize, mut seed: u64) -> Vec<u8> { (0..len).map(|_| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; seed as u8 }).collect() }
fn store(home: &Path, site: &Arc<Site>) -> Arc<Kept> { Kept::with(home, Arc::new(Net(site.clone())), 0, Duration::from_millis(5)) }
fn world(len: usize) -> World {
    static TURN: AtomicUsize = AtomicUsize::new(0);
    let home = std::env::temp_dir().join(format!("raag-test-{}-{}", std::process::id(), TURN.fetch_add(1, SeqCst)));
    let site = Arc::new(Site { song: Mutex::new(noise(len, 7)), sent: 0.into(), asked: Mutex::default(), cut: usize::MAX.into(), wall: u64::MAX.into(), slow: 0.into(), moved: Mutex::default(), covers: 0.into() });
    let kept = store(&home, &site);
    World { home, site, kept }
}
impl World {
    fn open(&self, id: &str, address: &str) -> (Arc<Source>, Arc<Ear>) { let ear = Arc::<Ear>::default(); (self.kept.open(id, address, ear.clone()), ear) }
    fn song(&self) -> Vec<u8> { self.site.song.lock().unwrap().clone() }
    fn files(&self, end: &str) -> Vec<PathBuf> { fs::read_dir(self.home.join("songs")).unwrap().map(|f| f.unwrap().path()).filter(|p| p.to_str().unwrap().ends_with(end)).collect() }
    /// Raag closes and opens again.
    fn again(&mut self) { self.kept = store(&self.home, &self.site) }
}
fn read(s: &Arc<Source>, at: u64, size: usize) -> Result<Vec<u8>, Stop> {
    let mut out = vec![0; size];
    let n = s.read(at, size, |to, p| out[to..to + p.len()].copy_from_slice(p))?;
    out.truncate(n);
    Ok(out)
}
fn listen(s: &Arc<Source>, step: usize) -> Vec<u8> { let mut all = vec![]; loop { let more = read(s, all.len() as u64, step).unwrap(); if more.is_empty() { return all } all.extend(more) } }
fn until(what: &str, ok: impl Fn() -> bool) { let t = Instant::now(); while !ok() { assert!(t.elapsed() < Duration::from_secs(10), "never: {what}"); std::thread::sleep(Duration::from_millis(2)) } }

#[test]
fn plays_a_song_as_it_is_and_keeps_it() {
    for (id, address) in [("archive:a", ARCHIVE), ("audius:a", AUDIUS)] {
        let w = world(41 * PIECE as usize + 123);
        let (s, ear) = w.open(id, address);
        assert!(s.keep(false));
        assert!(listen(&s, 50_000) == w.song());
        until("kept", || w.kept.song(id).is_some());
        assert!(fs::read(w.kept.song(id).unwrap()).unwrap() == w.song());
        assert_eq!(w.site.sent.load(SeqCst), w.song().len() as u64, "nothing twice");
        s.close();
        until("over", || ear.over.load(SeqCst) == 1);
        assert_eq!(*ear.whole.lock().unwrap(), [true]);
        assert!(w.files("part").is_empty() && w.files("note").is_empty());
    }
}

#[test]
fn jumps_anywhere_in_a_song() {
    let w = world(200 * PIECE as usize + 9);
    let (s, _) = w.open("archive:a", ARCHIVE);
    let song = w.song();
    let mut seed = 99_u64;
    for _ in 0..150 {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        let at = (seed >> 20) as usize % song.len(); let size = 1 + (seed >> 9) as usize % 150_000;
        assert!(read(&s, at as u64, size).unwrap() == song[at..(at + size).min(song.len())], "at {at}");
    }
    assert!(read(&s, song.len() as u64, 10).unwrap().is_empty() && read(&s, u64::MAX / 2, 10).unwrap().is_empty());
}

#[test]
fn a_song_left_early_goes_on_where_it_was_even_after_a_restart() {
    let mut w = world(60 * PIECE as usize);
    let (s, _) = w.open("archive:a", ARCHIVE);
    read(&s, 0, 20 * PIECE as usize).unwrap();
    s.close();
    until("the last note", || w.files("note").first().and_then(|f| fs::read_to_string(f).ok()).is_some_and(|t| Bits::read(t.split("\"got\":\"").nth(1).unwrap().split('"').next().unwrap()).unwrap().count() >= 20));
    w.again();
    let before = w.site.sent.load(SeqCst);
    let (s, _) = w.open("archive:a", ARCHIVE);
    s.keep(true);
    assert!(listen(&s, 70_000) == w.song());
    until("kept", || w.kept.song("archive:a").is_some());
    assert!(fs::read(w.kept.song("archive:a").unwrap()).unwrap() == w.song());
    let more = (w.site.sent.load(SeqCst) - before) / PIECE;
    assert!(more <= 40, "{more} pieces came again");
}

#[test]
fn reads_the_notes_from_before_there_was_rust() {
    let mut w = world(12 * PIECE as usize);
    // Written by Kotlin: pieces 0 to 8 of "archive:old", with the slash the way org.json writes it.
    let part = w.home.join("songs/0123456789abcdef01234567.55.part");
    fs::write(&part, &w.song()[..9 * PIECE as usize]).unwrap();
    fs::write(part.with_extension("part.note"), format!(r#"{{"id":"archive:old","length":{},"got":"\/wE="}}"#, w.song().len())).unwrap();
    w.again();
    let (s, _) = w.open("archive:old", ARCHIVE);
    assert!(read(&s, 0, 9 * PIECE as usize).unwrap() == w.song()[..9 * PIECE as usize]);
    assert!(w.site.asked.lock().unwrap().iter().all(|(_, from)| *from >= 9 * PIECE));
}

#[test]
fn throws_away_what_it_cannot_trust() {
    let mut w = world(12 * PIECE as usize);
    let dir = w.home.join("songs");
    fs::write(dir.join("a.1.part"), b"nobody knows").unwrap();
    fs::write(dir.join("b.1.part"), b"short").unwrap();
    fs::write(dir.join("b.1.part.note"), r#"{"id":"b","length":786432,"got":"/wE="}"#).unwrap();
    fs::write(dir.join("c.1.part.note"), "{ not a note").unwrap();
    fs::write(dir.join("d.1.part.note.new"), "").unwrap();
    fs::write(dir.join("e.mp3"), b"a song").unwrap();
    w.again();
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    assert!(dir.join("e.mp3").is_file());
}

#[test]
fn a_lost_connection_ends_the_wait_and_keeps_what_is_here() {
    let w = world(60 * PIECE as usize);
    w.site.wall.store(10 * PIECE, SeqCst);
    let (s, ear) = w.open("archive:a", ARCHIVE);
    assert!(read(&s, 0, 9 * PIECE as usize).unwrap() == w.song()[..9 * PIECE as usize]);
    assert!(matches!(read(&s, 12 * PIECE, 10), Err(Stop::Broken(_))));
    assert!(s.cut());
    let waits = ear.waits.lock().unwrap().clone();
    assert_eq!(waits.iter().filter(|on| **on).count() * 2, waits.len(), "every wait ends");
    s.close();
    w.site.wall.store(u64::MAX, SeqCst);
    let (s, _) = w.open("archive:a", ARCHIVE);
    let before = w.site.sent.load(SeqCst);
    assert!(read(&s, 0, 9 * PIECE as usize).unwrap() == w.song()[..9 * PIECE as usize]);
    assert!(listen(&s, 90_000) == w.song());
    assert!(w.site.sent.load(SeqCst) - before <= 51 * PIECE);
}

#[test]
fn goes_on_after_answers_that_stop_halfway() {
    let w = world(50 * PIECE as usize + 1);
    w.site.cut.store(3 * PIECE as usize + 500, SeqCst);
    let (s, _) = w.open("audius:a", AUDIUS);
    assert!(listen(&s, 80_000) == w.song());
}

#[test]
fn asks_the_first_address_again_when_the_other_one_ran_out() {
    let w = world(80 * PIECE as usize);
    *w.site.moved.lock().unwrap() = Some(("https://node.example/song".into(), true));
    let (s, _) = w.open("audius:a", AUDIUS);
    read(&s, 0, 10).unwrap();
    read(&s, 40 * PIECE, 10).unwrap();
    assert!(w.site.asked.lock().unwrap().iter().any(|(a, _)| a.contains("node.example")));
    *w.site.moved.lock().unwrap() = Some(("https://node.example/song".into(), false));
    assert!(listen(&s, 200_000) == w.song());
}

#[test]
fn never_mixes_two_versions_of_a_song() {
    let w = world(40 * PIECE as usize);
    let (s, _) = w.open("archive:a", ARCHIVE);
    read(&s, 0, 20 * PIECE as usize).unwrap();
    s.close();
    std::thread::sleep(Duration::from_millis(60));
    *w.site.song.lock().unwrap() = noise(33 * PIECE as usize + 77, 1234);
    let (s, _) = w.open("archive:a", ARCHIVE);
    let _ = read(&s, 30 * PIECE, 10); // This is where it finds out.
    s.keep(true);
    until("kept", || w.kept.song("archive:a").is_some());
    assert!(fs::read(w.kept.song("archive:a").unwrap()).unwrap() == w.song());
}

#[test]
fn closing_lets_go_of_a_player_that_waits() {
    let w = world(60 * PIECE as usize);
    w.site.slow.store(400, SeqCst);
    let (s, ear) = w.open("archive:a", ARCHIVE);
    let other = s.clone();
    let reader = std::thread::spawn(move || read(&other, 30 * PIECE, 10));
    until("waits", || ear.waits.lock().unwrap().len() == 1);
    let t = Instant::now();
    s.close();
    assert_eq!(reader.join().unwrap(), Err(Stop::Closed));
    assert!(t.elapsed() < Duration::from_millis(300));
    assert_eq!(*ear.waits.lock().unwrap(), [true, false]);
    s.close(); s.stop();
    until("over", || ear.over.load(SeqCst) == 1);
}

#[test]
fn a_song_to_keep_still_comes_after_the_player_left() {
    let w = world(70 * PIECE as usize + 5);
    let (s, ear) = w.open("archive:a", ARCHIVE);
    read(&s, 0, 10).unwrap();
    s.keep(true);
    s.close();
    until("kept", || w.kept.song("archive:a").is_some() && ear.over.load(SeqCst) == 1);
    assert!(fs::read(w.kept.song("archive:a").unwrap()).unwrap() == w.song());
}

#[test]
fn downloads_and_tells_how_far_it_is() {
    for address in [ARCHIVE, AUDIUS] {
        let w = world(150 * PIECE as usize + 5);
        let (s, ear) = w.open("x:a", address);
        assert!(s.download());
        until("over", || ear.over.load(SeqCst) == 1);
        assert_eq!(*ear.whole.lock().unwrap(), [true]);
        assert!(fs::read(w.kept.song("x:a").unwrap()).unwrap() == w.song());
        let mut parts = ear.parts.lock().unwrap().clone();
        assert!(parts.len() > 20 && parts.iter().all(|p| *p <= 100), "{parts:?}");
        parts.sort_unstable(); parts.dedup();
        assert!(*parts.last().unwrap() >= 98);
    }
}

#[test]
fn a_download_that_fails_or_is_stopped_says_so_once_and_can_go_on_later() {
    let w = world(100 * PIECE as usize);
    w.site.wall.store(50 * PIECE, SeqCst);
    let (s, ear) = w.open("x:a", ARCHIVE);
    s.download();
    until("over", || ear.over.load(SeqCst) == 1);
    assert_eq!(*ear.whole.lock().unwrap(), [false]);
    assert!(w.kept.song("x:a").is_none());
    w.site.wall.store(u64::MAX, SeqCst); w.site.slow.store(3, SeqCst);
    let (s, ear) = w.open("x:a", ARCHIVE);
    s.download();
    until("some of it", || !ear.parts.lock().unwrap().is_empty());
    s.stop();
    until("over", || ear.over.load(SeqCst) == 1);
    assert!(ear.whole.lock().unwrap().is_empty(), "stopped by the user, so nobody is told that it failed");
    w.site.slow.store(0, SeqCst);
    let before = w.site.sent.load(SeqCst);
    let (s, ear) = w.open("x:a", ARCHIVE);
    s.download();
    until("whole", || !ear.whole.lock().unwrap().is_empty());
    assert!(fs::read(w.kept.song("x:a").unwrap()).unwrap() == w.song());
    assert!(w.site.sent.load(SeqCst) - before < 65 * PIECE);
}

#[test]
fn nothing_is_left_over_when_a_song_plays_and_downloads_at_once() {
    let mut w = world(40 * PIECE as usize);
    let (plays, _) = w.open("x:a", ARCHIVE);
    read(&plays, 0, 12 * PIECE as usize).unwrap();
    until("a note", || !w.files("note").is_empty());
    let (comes, ear) = w.open("x:a", ARCHIVE);
    comes.download();
    until("whole", || !ear.whole.lock().unwrap().is_empty());
    let part = w.files("part")[0].clone();
    fs::copy(&part, w.home.join("copy")).unwrap(); fs::copy(part.with_extension("part.note"), w.home.join("copy.note")).unwrap();
    plays.close();
    assert_eq!((w.files("part").len(), w.files("note").len()), (0, 0));
    // The same on a phone that has some of these from before.
    fs::copy(w.home.join("copy"), &part).unwrap(); fs::copy(w.home.join("copy.note"), part.with_extension("part.note")).unwrap();
    w.again();
    assert_eq!((w.files("part").len(), w.files("note").len(), w.files("mp3").len()), (0, 0, 1));
}

#[test]
fn radio_and_a_full_phone_are_never_saved() {
    let w = world(20 * PIECE as usize);
    let (s, _) = w.open("radio:a", ARCHIVE);
    assert!(!s.keep(true) && !s.download());
    assert!(listen(&s, 60_000) == w.song());
    let full = Kept::with(&w.home, Arc::new(Net(w.site.clone())), u64::MAX, Duration::ZERO);
    let s = full.open("archive:a", ARCHIVE, Arc::<Ear>::default());
    assert!(!s.keep(true));
    assert!(listen(&s, 60_000) == w.song());
    assert!(w.files("part").is_empty());
}

#[test]
fn only_so_many_unfinished_songs_stay() {
    let mut w = world(4 * PIECE as usize);
    for i in 0..45 { let (s, _) = w.open(&format!("archive:{i}"), ARCHIVE); read(&s, 0, 10).unwrap(); s.close(); }
    until("notes", || w.files("note").len() == 40);
    std::thread::sleep(Duration::from_millis(80));
    assert_eq!((w.files("part").len(), w.files("note").len()), (40, 40));
    w.again();
    assert_eq!(w.files("part").len(), 40);
    w.kept.forget("archive:44");
    assert_eq!((w.files("part").len(), w.files("note").len()), (39, 39));
    w.kept.clear_songs();
    assert_eq!(w.kept.songs_size(), 0);
}

#[test]
fn many_songs_opened_and_closed_at_random_leave_nothing_wrong() {
    let w = world(30 * PIECE as usize + 3);
    std::thread::scope(|t| for n in 0..6_u64 { let w = &w; t.spawn(move || {
        let song = w.song();
        let mut seed = n + 1;
        for _ in 0..40 {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            let (s, _) = w.open(&format!("archive:{}", (seed >> 33) % 5), ARCHIVE);
            let at = (seed >> 20) as usize % song.len();
            assert!(read(&s, at as u64, 90_000).unwrap() == song[at..(at + 90_000).min(song.len())]);
            if seed >> 40 & 1 == 1 { s.keep(seed >> 41 & 1 == 1); }
            s.close();
        }
    }); });
    std::thread::sleep(Duration::from_millis(300));
    for f in w.files("mp3") { assert!(fs::read(f).unwrap() == w.song()) }
}

#[test]
fn covers_come_once_and_stay() {
    let w = world(1);
    let (big, small) = ("https://lh3.example/abc=w600-h600-l90-rj", "https://lh3.example/abc=w96-h96-l90-rj");
    std::thread::scope(|t| for _ in 0..8 { t.spawn(|| assert_eq!(w.kept.cover(big).unwrap(), big.as_bytes())); });
    assert_eq!(w.site.covers.load(SeqCst), 1);
    let file = w.kept.cover_file(big).unwrap();
    // The names are those that Raag had before, so covers that are on a phone stay in use.
    assert!(file.ends_with("92cc2e83fe5bea42e2e03b17/8b8b50e9f3bd782fd68fa78d"), "{file:?}");
    assert_eq!(w.kept.cover(small).unwrap(), small.as_bytes());
    assert_eq!(w.kept.cover_file(small).unwrap().parent(), file.parent());
    assert!(w.kept.cover("https://lh3.example/gone=w600-h600-l90-rj").is_none());
    w.kept.keep_made("device-96-12", b"made");
    assert_eq!(w.kept.made("device-96-12").unwrap(), b"made");
    assert!(w.kept.covers_size() > 0);
    w.kept.clear_covers();
    assert_eq!(w.kept.covers_size(), 0);
}

#[test]
fn bits_are_written_like_java_writes_them() {
    let mut b = Bits::default();
    for i in 0..9 { b.set(i) }
    assert_eq!((b.write().as_str(), b.count(), b.end(), b.gap(0), b.gap(20)), ("/wE=", 9, 9, 9, 20));
    b.set(1000);
    assert_eq!(Bits::read(&b.write()).unwrap(), b);
    b.clear();
    assert_eq!((b.write().as_str(), b.is_empty(), b.end()), ("", true, 0));
    assert!(Bits::read("not base64!").is_none());
}
