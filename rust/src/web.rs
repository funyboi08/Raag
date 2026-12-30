use std::io::Read;
use std::time::Duration;

/// Part of a file on the web.
pub struct Answer {
    /// How long the whole file is.
    pub total: u64,
    /// Where the site sent us. Asking there the next time saves a step.
    pub place: String,
    pub body: Box<dyn Read + Send>,
}

#[derive(Debug, PartialEq)]
pub enum Trouble {
    /// The file ends before this.
    Past,
    /// The site answered, but not with a part of the file.
    Refused(u16),
    Lost(String),
}

/// The web, or in a test something that behaves like it.
pub trait Web: Send + Sync {
    fn range(&self, address: &str, from: u64, to: u64) -> Result<Answer, Trouble>;
    fn picture(&self, address: &str) -> Option<Vec<u8>>;
}

/// Only over https, also after the site sends us on to another address.
pub struct Https { songs: ureq::Agent, pictures: ureq::Agent }

impl Default for Https {
    fn default() -> Self {
        let agent = |connect, read| ureq::AgentBuilder::new().https_only(true).user_agent("Raag").max_idle_connections_per_host(4)
            .timeout_connect(Duration::from_secs(connect)).timeout_read(Duration::from_secs(read)).timeout_write(Duration::from_secs(read)).build();
        Https { songs: agent(12, 15), pictures: agent(8, 12) }
    }
}

impl Web for Https {
    fn range(&self, address: &str, from: u64, to: u64) -> Result<Answer, Trouble> {
        match self.songs.get(address).set("Range", &format!("bytes={from}-{to}")).set("Accept-Encoding", "identity").call() {
            Ok(r) => match r.header("Content-Range").and_then(|h| h.rsplit_once('/')).and_then(|(_, n)| n.trim().parse().ok()) {
                Some(total) if r.status() == 206 => Ok(Answer { total, place: r.get_url().to_owned(), body: Box::new(r.into_reader()) }),
                _ => Err(Trouble::Refused(r.status())),
            },
            Err(ureq::Error::Status(416, _)) => Err(Trouble::Past),
            Err(ureq::Error::Status(code, _)) => Err(Trouble::Refused(code)),
            Err(e) => Err(Trouble::Lost(e.kind().to_string())),
        }
    }

    fn picture(&self, address: &str) -> Option<Vec<u8>> {
        const MOST: u64 = 8_000_000;
        let r = self.pictures.get(address).call().ok()?;
        let kind = r.content_type();
        if r.status() != 200 || !kind.starts_with("image/") || kind.starts_with("image/svg") { return None }
        let mut data = Vec::new();
        r.into_reader().take(MOST).read_to_end(&mut data).ok()?;
        ((data.len() as u64) < MOST).then_some(data)
    }
}
