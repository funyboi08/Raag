export type Service = 'ytmusic' | 'spotify' | 'apple' | 'amazon' | 'file' | 'free'

export interface Track {
  /** `yt:<videoId>`, `local:<id>`, the short name of free music, or `imp:<hash>` for an imported song that has no match yet. */
  id: string
  title: string
  artist: string
  album?: string
  /** Seconds. */
  duration?: number
  art?: string
  videoId?: string
  localId?: string
  /** Free music, by its short name in lib/free.ts. */
  free?: string
  /** The service this song was imported from. */
  from?: Service
  /** Set when matching ran and found nothing good enough. */
  missing?: boolean
  /** A file that Raag saved to this device. */
  saved?: boolean
  artistId?: string
  albumId?: string
  /** What Audius says about a song: its genre and its mood, with a bar between them. */
  kind?: string
  /** Which row of a YouTube Music playlist this is. YouTube Music wants to know that to take the song out. */
  spot?: string
}

/** True when it is known what to play for this song. */
export const ready = (t: Track) => !!(t.videoId || t.localId || t.free)

export type CardKind = 'playlist' | 'album' | 'artist' | 'song' | 'podcast'

export interface Card {
  kind: CardKind
  /** YouTube Music browse id, or a Raag playlist id prefixed with `raag:`. */
  id: string
  title: string
  subtitle: string
  art?: string
  params?: string
  track?: Track
  /** A playlist that this account made. */
  own?: boolean
}

/** What Search remembers: something opened from the results, or only the words that were looked for. */
export type Found = Card | { kind: 'words'; id: string; title: string }

export interface Shelf {
  title: string
  strap?: string
  layout: 'cards' | 'songs'
  items: Card[]
  /** There are more of these. */
  next?: string
  /** The page with all of them. */
  more?: { id: string; params?: string }
}

/** One part of a long list. */
export interface Part { items: Card[]; next?: string }

export interface Mood {
  title: string
  color: string
  id: string
  params?: string
}

export interface Collection {
  id: string
  kind: CardKind
  title: string
  subtitle: string
  detail?: string
  description?: string
  art?: string
  tracks: Track[]
  shelves: Shelf[]
  next?: string
  /** A playlist that this account made, so songs can be added to it. */
  own?: boolean
  /** Its name in an address on YouTube Music. */
  list?: string
}

export interface Playlist {
  id: string
  name: string
  from: Service | 'raag'
  art?: string
  tracks: Track[]
  createdAt: number
  sourceUrl?: string
}

export interface ImportedList {
  name: string
  from: Service
  art?: string
  sourceUrl?: string
  tracks: Track[]
  /** True when the service only shows part of the list on its public page. */
  partial?: boolean
}

export interface Suggestions { words: string[]; items: Card[] }
