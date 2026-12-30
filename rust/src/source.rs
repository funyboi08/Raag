use crate::kept::Kept;
use crate::web::Trouble;
use crate::{Bits, lock};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::Read;
use std::os::unix::fs::FileExt;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

pub const PIECE: u64 = 64 * 1024;
const UNKNOWN: u64 = u64::MAX;
const WORKERS: usize = 4;

/// What is here of a song that was left early. The next time only the rest is fetched. `place` is where the site sent us,
/// which it does not promise for long.
#[derive(Clone, Debug)]
pub struct Half { pub file: PathBuf, pub got: Bits, pub length: u64, pub place: Option<String> }

/// Told from any thread, and never while the source holds its lock.
pub trait Listener: Send + Sync {
    /// The music has to wait for a piece, or can go on.
    fn waits(&self, on: bool);
    /// How much of a download is here, in percent.
    fn part(&self, percent: u64);
    /// The song stays on this phone now, or for a download: it did not work out.
    fn whole(&self, ok: bool);
    /// Nothing more will be told.
    fn over(&self);
}

#[derive(Debug, PartialEq)]
pub enum Stop { Closed, Broken(String) }

struct Disk { path: PathBuf, file: File }
enum Job { Bring { first: u64, last: u64, rest: bool }, Finish }

struct State {
    pieces: HashMap<u64, Arc<[u8]>>,
    coming: HashSet<u64>,
    jobs: VecDeque<Job>,
    /// Requests that are on their way or in line.
    busy: usize,
    workers: usize,
    idle: usize,
    /// The player is done with it.
    closed: bool,
    /// So is everything else.
    over: bool,
    /// Where the site sent us, so it is asked only once.
    place: String,
    length: u64,
    now: u64,
    broken: Option<String>,
    got: Bits,
    keeping: bool,
    extra: bool,
    saved: bool,
    /// A download, which nobody listens to.
    download: bool,
    told: u64,
    noted: u64,
}

impl State {
    fn here(&self, i: u64) -> bool { self.pieces.contains_key(&i) || self.got.has(i) }
    fn wants(&self, i: u64) -> bool { !self.here(i) && !self.coming.contains(&i) }
    /// Whether the song goes on this far, as far as anyone knows.
    fn reaches(&self, i: u64) -> bool { i.saturating_mul(PIECE) < self.length }
    fn complete(&self) -> bool { self.length != UNKNOWN && self.got.count() == self.length.div_ceil(PIECE) }
}

/// Reads a song from Audius or a long recording from the Internet Archive, and keeps ahead of the music. The Archive is slow
/// for each connection on its own, so that takes a few small pieces at once. Audius needs a second to answer, and is quick
/// after that, so there one request brings a long stretch. The same pieces go into a file, so a song that someone listened to
/// can stay on this phone without being fetched twice.
pub struct Source {
    id: String,
    address: String,
    archive: bool,
    /// How many pieces one request brings.
    stretch: u64,
    /// How many requests go out at once.
    lines: usize,
    /// How far ahead of the music it asks for more.
    reach: u64,
    disk: Option<Disk>,
    state: Mutex<State>,
    /// For whoever waits for a piece, and for the workers.
    news: Condvar,
    line: Condvar,
    kept: Arc<Kept>,
    listener: Arc<dyn Listener>,
}

pub fn suits(address: &str) -> bool { address.starts_with("https://archive.org/") || address.starts_with("https://api.audius.co/") }

impl Source {
    pub(crate) fn new(id: &str, address: &str, part: Option<PathBuf>, before: Option<Half>, kept: Arc<Kept>, listener: Arc<dyn Listener>) -> Arc<Source> {
        let archive = address.starts_with("https://archive.org/");
        let disk = part.and_then(|path| File::options().read(true).write(true).create(true).truncate(false).open(&path).ok().map(|file| Disk { path, file }));
        // Without the file, nothing of it is here.
        let (got, length, place) = before.filter(|_| disk.is_some()).map_or((Bits::default(), UNKNOWN, None), |h| (h.got, h.length, h.place));
        Arc::new(Source {
            id: id.to_owned(), address: address.to_owned(), archive, stretch: if archive { 1 } else { 32 }, lines: if archive { 4 } else { 3 }, reach: if archive { 40 } else { 24 }, disk, kept, listener, news: Condvar::new(), line: Condvar::new(),
            state: Mutex::new(State {
                pieces: HashMap::new(), coming: HashSet::new(), jobs: VecDeque::new(), busy: 0, workers: 0, idle: 0, closed: false, over: false, place: place.unwrap_or_else(|| address.to_owned()), length, now: 0, broken: None,
                noted: got.count(), got, keeping: false, extra: false, saved: false, download: false, told: 0,
            }),
        })
    }

    fn wait<'a>(&self, s: MutexGuard<'a, State>) -> MutexGuard<'a, State> { self.news.wait(s).unwrap_or_else(PoisonError::into_inner) }

    // For the player

    /// Hands over what is at this place in the song, and says how much that was. It waits for what is not here yet.
    pub fn read(self: &Arc<Self>, position: u64, size: usize, mut put: impl FnMut(usize, &[u8])) -> Result<usize, Stop> {
        let mut done = 0;
        while done < size {
            let at = position + done as u64;
            let Some(piece) = self.piece(at)? else { break };
            let from = (at % PIECE) as usize;
            let n = (size - done).min(piece.len().saturating_sub(from));
            if n == 0 { break }
            put(done, &piece[from..from + n]);
            done += n;
        }
        Ok(done)
    }

    /// Waits for the piece at this place. After a wait it also takes in the next one, so the music does not stop again at once.
    fn piece(self: &Arc<Self>, at: u64) -> Result<Option<Arc<[u8]>>, Stop> {
        let i = at / PIECE;
        let mut s = lock(&self.state);
        if at >= s.length { return Ok(None) }
        s.now = i;
        self.fetch(&mut s);
        if !s.here(i) {
            drop(s);
            self.listener.waits(true);
            s = lock(&self.state);
            while !s.closed && s.broken.is_none() && s.reaches(i) && (!s.here(i) || (!s.here(i + 1) && s.reaches(i + 1))) { s = self.wait(s) }
            drop(s);
            self.listener.waits(false);
            s = lock(&self.state);
            if s.closed { return Err(Stop::Closed) }
        }
        if let Some(p) = s.pieces.get(&i) { return Ok(Some(p.clone())) }
        if s.got.has(i) {
            // From the file, after moving back in the song.
            let p = self.stored(i, s.length).map_err(|e| Stop::Broken(e.to_string()))?;
            if !s.closed { s.pieces.insert(i, p.clone()); }
            return Ok(Some(p));
        }
        s.broken.clone().map_or(Ok(None), |b| Err(Stop::Broken(b)))
    }

    fn stored(&self, i: u64, length: u64) -> std::io::Result<Arc<[u8]>> {
        let disk = self.disk.as_ref().ok_or(std::io::ErrorKind::NotFound)?;
        let mut data = vec![0; PIECE.min(length.saturating_sub(i * PIECE)) as usize];
        disk.file.read_exact_at(&mut data, i * PIECE)?;
        Ok(data.into())
    }

    /// The rest could not be fetched.
    pub fn cut(&self) -> bool { lock(&self.state).broken.is_some() }

    /// Fetches only the start, for a song that is up next.
    pub fn begin(self: &Arc<Self>) { let mut s = lock(&self.state); if s.wants(0) && s.reaches(0) { self.get(&mut s, 0, 8, false) } }

    /// Saves this song once all of it is here. `more` also fetches what playing it does not. False when the phone is too full.
    pub fn keep(self: &Arc<Self>, more: bool) -> bool {
        if self.disk.is_none() { return false }
        {
            let mut s = lock(&self.state);
            if s.closed { return true }
            s.keeping = true; s.extra = more;
            self.push(&mut s, Job::Finish);
            self.fetch(&mut s);
        }
        true
    }

    /// Fetches the whole song without playing it. False when the phone is too full.
    pub fn download(self: &Arc<Self>) -> bool {
        if self.disk.is_none() { return false }
        {
            let mut s = lock(&self.state);
            s.download = true; s.keeping = true; s.extra = true;
            if s.length == UNKNOWN { self.get(&mut s, 0, self.stretch, true) } else { self.push(&mut s, Job::Finish); self.fetch(&mut s) }
        }
        true
    }

    /// Ends a download that is no longer wanted.
    pub fn stop(&self) {
        { let mut s = lock(&self.state); s.download = false; s.closed = true; s.pieces.clear(); }
        self.shut(None);
    }

    /// The player is done with this song. If it is to stay here, the rest still comes.
    pub fn close(self: &Arc<Self>) {
        let rest = {
            let mut s = lock(&self.state);
            if s.closed { return }
            s.closed = true;
            s.pieces.clear();
            let rest = s.keeping && s.extra && !s.saved && s.broken.is_none() && s.length != UNKNOWN;
            if rest { self.fetch(&mut s) }
            self.news.notify_all();
            rest
        };
        if !rest { self.shut(None) }
    }

    // Behind it

    /// Asks for the pieces that come next.
    fn fetch(self: &Arc<Self>, s: &mut State) {
        if s.over || s.broken.is_some() { return }
        if !s.closed && !s.download {
            let (low, high) = (s.now.saturating_sub(4), s.now + self.reach + self.stretch);
            s.pieces.retain(|i, _| *i == 0 || (low..=high).contains(i));
            for i in s.now..s.now + self.reach {
                if s.busy >= self.lines || !s.reaches(i) { break }
                if s.wants(i) { self.get(s, i, self.stretch, false) }
            }
        }
        // The rest of a song that stays here. The music comes first, so this only uses lines that are free.
        if !s.keeping || !s.extra || s.saved || s.length == UNKNOWN { return }
        // A download has nobody waiting for the next second of it, so it asks for more at a time.
        let (lines, count) = if s.download { (3, 32) } else { (2, self.stretch) };
        let mut i = s.got.gap(0);
        while s.busy < lines && s.reaches(i) {
            if !s.coming.contains(&i) { self.get(s, i, count, true) }
            i = s.got.gap(i + 1);
        }
    }

    fn get(self: &Arc<Self>, s: &mut State, first: u64, count: u64, rest: bool) {
        // For the rest, a piece that is only in memory has to come once more, because the file does not have it.
        let wanted = |s: &State, i: u64| s.reaches(i) && !s.coming.contains(&i) && !s.got.has(i) && (rest || !s.pieces.contains_key(&i));
        let mut last = first;
        while last + 1 < first + count && wanted(s, last + 1) { last += 1 }
        s.coming.extend(first..=last);
        s.busy += 1;
        self.push(s, Job::Bring { first, last, rest });
    }

    fn push(self: &Arc<Self>, s: &mut State, job: Job) {
        s.jobs.push_back(job);
        if s.idle >= s.jobs.len() { self.line.notify_all(); return }
        if s.workers >= WORKERS { return }
        let me = self.clone();
        match std::thread::Builder::new().name("raag-net".into()).spawn(move || me.work()) {
            Ok(_) => s.workers += 1,
            // One that is there already will come to it.
            Err(_) if s.workers > 0 => {}
            Err(e) => { s.jobs.clear(); s.coming.clear(); s.busy = 0; s.extra = false; s.broken = Some(e.to_string()); self.news.notify_all() }
        }
    }

    fn work(self: Arc<Self>) {
        loop {
            let job = {
                let mut s = lock(&self.state);
                loop {
                    if s.over { s.workers -= 1; return }
                    if let Some(j) = s.jobs.pop_front() { break j }
                    s.idle += 1;
                    s = self.line.wait(s).unwrap_or_else(PoisonError::into_inner);
                    s.idle -= 1;
                }
            };
            match job {
                // Nobody may be left waiting for a piece that will not come.
                Job::Bring { first, last, rest } => if catch_unwind(AssertUnwindSafe(|| self.bring(first, last, rest))).is_err() { self.settle(first, last, rest, Some("Something went wrong".into())) },
                Job::Finish => { let _ = catch_unwind(AssertUnwindSafe(|| self.finish())); }
            }
        }
    }

    fn bring(self: &Arc<Self>, first: u64, last: u64, rest: bool) {
        let (mut i, mut tries, mut problem) = (first, 0, None);
        loop {
            { let s = lock(&self.state); if s.over || i > last || !s.reaches(i) { break } }
            let before = i;
            let Err(e) = self.pull(&mut i, last, rest) else { continue };
            if i > before { tries = 0 }
            tries += 1;
            let mut s = lock(&self.state);
            // An address that Audius gave us runs out after a while. If its own address does not send pieces either, trying
            // again is no use. A download has the time to ask again, because now and then one of Audius's servers has a bad moment.
            let refused = matches!(e, Trouble::Refused(_)) && s.place == self.address && !self.archive && !s.download;
            s.place.clone_from(&self.address);
            problem = Some(match e { Trouble::Refused(code) => format!("Answered {code}"), Trouble::Lost(why) => why, Trouble::Past => "Past the end".into() });
            if tries >= 4 || refused { break }
            drop(self.news.wait_timeout_while(s, self.kept.pause * tries, |s| !s.over).unwrap_or_else(PoisonError::into_inner));
        }
        self.settle(i, last, rest, problem);
    }

    /// A request is done, well or not.
    fn settle(self: &Arc<Self>, i: u64, last: u64, rest: bool, problem: Option<String>) {
        let (lost, gone) = {
            let mut s = lock(&self.state);
            let done = i > last || !s.reaches(i);
            for n in i..=last { s.coming.remove(&n); }
            s.busy = s.busy.saturating_sub(1);
            // Saving the rest did not work out. The music itself goes on.
            if !done && !s.over { if rest || s.closed { s.extra = false } else { s.broken = problem } }
            self.fetch(&mut s);
            self.news.notify_all();
            // Nothing is on its way any more, and the song is not complete.
            (s.download && s.busy == 0 && !s.saved && !s.complete(), s.closed && !(s.keeping && s.extra && !s.saved))
        };
        if lost { self.lose() } else if gone { self.shut(None) }
    }

    /// Takes in each piece as soon as it is complete, and moves `i` along.
    fn pull(self: &Arc<Self>, i: &mut u64, last: u64, rest: bool) -> Result<(), Trouble> {
        let start = *i * PIECE;
        let place = lock(&self.state).place.clone();
        let mut answer = match self.kept.web.range(&place, start, (last + 1) * PIECE - 1) {
            Err(Trouble::Past) => { let mut s = lock(&self.state); s.length = s.length.min(start); return Ok(()) }
            other => other?,
        };
        {
            let mut s = lock(&self.state);
            if s.over { return Ok(()) }
            s.place = answer.place;
            // Another file than the one that was started, maybe days ago. The two do not fit together.
            if s.length != UNKNOWN && s.length != answer.total {
                s.got.clear(); s.pieces.clear(); s.noted = 0; s.told = 0;
                if let Some(d) = &self.disk { let _ = d.file.set_len(0); self.kept.jot(&self.id, Half { file: d.path.clone(), got: Bits::default(), length: answer.total, place: None }) }
            }
            s.length = answer.total;
        }
        while *i <= last {
            let size = PIECE.min(answer.total.saturating_sub(*i * PIECE)) as usize;
            if size == 0 { return Ok(()) }
            let mut data = vec![0; size];
            let mut n = 0;
            while n < size {
                if lock(&self.state).over { return Ok(()) }
                match answer.body.read(&mut data[n..]) {
                    Ok(0) => return Err(Trouble::Lost("Cut short".into())),
                    Ok(more) => n += more,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(e) => return Err(Trouble::Lost(e.to_string())),
                }
            }
            self.took(*i, data.into(), rest);
            *i += 1;
        }
        Ok(())
    }

    fn took(self: &Arc<Self>, i: u64, data: Arc<[u8]>, rest: bool) {
        let stored = self.disk.as_ref().is_some_and(|d| d.file.write_all_at(&data, i * PIECE).is_ok());
        let (part, half) = {
            let mut s = lock(&self.state);
            if stored { s.got.set(i) } else { s.extra = false }
            if (!rest || !stored) && !s.closed { s.pieces.insert(i, data); }
            s.coming.remove(&i);
            self.fetch(&mut s);
            self.news.notify_all();
            let count = s.got.count();
            let part = count * 100 / s.length.div_ceil(PIECE).max(1);
            let tell = s.download && part >= s.told + 2;
            if tell { s.told = part }
            // Now and then, because Android can close Raag at any moment.
            let jot = !s.saved && !s.over && count >= s.noted + 8;
            if jot { s.noted = count }
            (tell.then_some(part), if jot { self.snapshot(&s) } else { None })
        };
        if let Some(h) = half { self.kept.jot(&self.id, h) }
        if let Some(p) = part { self.listener.part(p) }
        self.finish();
    }

    fn finish(self: &Arc<Self>) {
        let Some(disk) = &self.disk else { return };
        let length = {
            let mut s = lock(&self.state);
            if !s.keeping || s.saved || s.over || !s.complete() { return }
            s.saved = true;
            s.length
        };
        let whole = disk.file.sync_all().is_ok() && disk.file.metadata().is_ok_and(|m| m.len() == length);
        if whole {
            let download = { let mut s = lock(&self.state); if s.download { s.closed = true }; std::mem::take(&mut s.download) };
            let ok = self.kept.finish(&self.id, &disk.path);
            if ok || download { self.listener.whole(ok) }
        } else {
            self.kept.lose(&disk.path);
            self.lose();
        }
        if lock(&self.state).closed { self.shut(None) }
    }

    /// A download did not work out.
    fn lose(&self) {
        { let mut s = lock(&self.state); if !std::mem::take(&mut s.download) { return } s.closed = true; }
        self.shut(Some(false));
    }

    fn snapshot(&self, s: &State) -> Option<Half> {
        let disk = self.disk.as_ref()?;
        (s.length != UNKNOWN && !s.got.is_empty()).then(|| Half { file: disk.path.clone(), got: s.got.clone(), length: s.length, place: Some(s.place.clone()) })
    }

    /// The end of it. What is here of a song that is not complete stays for the next time.
    fn shut(&self, tell: Option<bool>) {
        let (saved, half) = {
            let mut s = lock(&self.state);
            if s.over { return }
            s.over = true;
            s.jobs.clear();
            self.news.notify_all();
            self.line.notify_all();
            (s.saved, if s.saved { None } else { self.snapshot(&s) })
        };
        match (half, &self.disk) { (Some(h), _) => self.kept.leave(&self.id, h), (None, Some(d)) if !saved => self.kept.lose(&d.path), _ => {} }
        if let Some(ok) = tell { self.listener.whole(ok) }
        self.listener.over();
    }
}

