# Update notes

Newest first. Downloads are under [Releases](../../releases). Only the versions marked with a download were kept as finished apps.

## 1.7.4, 30 December 2026

Mac and Android. [Download](../../releases/tag/v1.7.4)

- **The Android app is now built with Rust:** the part behind the screen, which fetches, downloads and saves free songs and covers, is written in Rust. In our test, a 20 MB download in the background took about 30% less processor time. The screen, the player and the lock screen controls stay as they were, and so do the songs you saved. The app is larger to download, about 4 MB instead of 1 MB
- **Remove from this playlist:** a song's menu now also has it in the playlists you made on YouTube Music
- **See where you will land:** while you drag the position slider, the time follows your finger
- Android: downloads go on after you leave Raag, with a notification
- The time on the lock screen, in Raag and on your other devices stays right while Raag is in the background
- Fixed on Android: playing a song while downloading it could leave an unfinished copy behind

## 1.7.3, 28 December 2026

Mac and Android. [Download](../../releases/tag/v1.7.3)

- Fixed: right after opening Raag, Download pointed to the YouTube Music app, also for accounts with Premium. Raag now remembers what your account can do, and waits a moment when it does not know yet
- A song's menu always says Download. Without Premium, it explains what is needed
- Fixed: a song that finished downloading just before Raag was closed was missing under Downloads

## 1.7.2, 28 December 2026

Mac and Android

- **YouTube Music songs inside Raag, with Premium:** Download on a song or a whole playlist now saves it in Raag, and it plays there without internet, also after Raag was closed. No second app is needed. Raag presses YouTube Music's own Download button, so YouTube's rules stay: it needs Premium, and YouTube lets each song play for 30 days without internet
- **Songs you play are kept:** after ten seconds of listening a song stays on your device and starts at once the next time. This works for free songs, and with Premium for YouTube Music's songs too. Settings, Downloads turns it off for YouTube Music's songs, and Settings, Storage clears them
- **All of your YouTube Music:** Library shows your playlists, songs, albums, artists, uploads and history. Search goes on past the first twenty results, long playlists load to the end, and an artist's page opens all songs, albums and videos
- **Playlists open at once:** on Wi-Fi, Raag reads your playlists ahead once a day, so they open complete, also without internet
- Android: the lock screen shows the progress bar and the times, and they stay right after a jump or a pause
- Android: smoother scrolling and a smoother player. Live blur is off unless you choose Full blur in Settings, Glass
- Android: with Premium, Raag opens YouTube Music's website for computers in the background, because only that one offers Download

## 1.7.1, 28 December 2026

Mac and Android

- **Add songs from inside a playlist:** open any playlist, also an imported one, and press Add songs. Search, then press a song to add it. A second press takes it back. The search looks on your device, on YouTube Music and in free music.
  - Signed in to YouTube Music, this also works for the playlists you made there, and Add to playlist lists them too
  - Someone else's YouTube playlist is first copied to Raag in full, because only its owner can change it
- **Download:** every song and playlist has a Download button. Free songs are saved in Raag and play without internet. A bar shows how far it is, and Stop ends it.
  - Downloads go on after a restart or a lost connection. On a phone they wait for Wi-Fi, unless you change that in Settings
  - Only YouTube Music itself may download its songs, with Premium. Raag opens the song or playlist there, and can first put a playlist of yours into your YouTube Music as a private one
- Jump back in on Home shows how many songs your lists have now.

## 1.7, 28 December 2026

Mac and Android

- **Smart next song:** when a queue ends, Raag chooses what comes next by what you finish, skip and like. It follows the mood you are in, and three of every ten songs are by someone new. Up next says why each song is there.
  - Skip two songs of one kind and it turns to something else at once
  - Songs of your playlists, and songs you added with Play next, stay where they are
  - A song's menu has Less like this. Settings, Playback turns it off, or makes Raag forget your taste
  - It starts once you have heard about ten songs, and all of it stays on your device
- **Shuffle is a switch:** turn it on and the song goes on, with the songs after it mixed. Turn it off and the list goes on in its own order. It stays as you left it, also after a restart.
- **Works without internet:** free songs you listen to are kept on your device and start at once the next time. Pages and covers you have seen open without internet too. Library has a list of everything that plays offline.
- **Storage** in Settings shows how much is kept, and clears it. Nothing is deleted by itself.
- **Search history:** songs, artists, albums and playlists you opened from Search, and words you looked for, are listed there until you remove them.
- Pressing a search result is followed by songs that fit it, once Raag knows your taste.
- Uses less power with the window hidden or the screen off.
- Android: YouTube Music's page gives its memory back when nothing plays in the background.
- Recently played leaves out songs you heard for less than 10 seconds.
- Fixed: play on earphones did nothing after a pause of a few minutes.

## 1.6, 25 December 2026

Mac and Android. [Download](../../releases/tag/v1.6)

- **Free music:** songs, recordings and live radio that play without an account and go on in the background, also with the screen off. It is on Home under Free, in Search, under Add music and on each raag's page.
  - *Radio:* Vividh Bharati, Raagam, FM Gold and FM Rainbow from All India Radio, and Radio Paradise
  - *Songs:* Audius, where artists share their own music
  - *Recordings:* classical singers, small labels and live concerts from the Internet Archive
- **Where it plays from:** the player names the source of each song. When a YouTube Music song starts without Premium, Raag says that ads may show and, on a phone, that it stops when you leave Raag.
- **The day in raags:** press the raag card on Home to see all eight raags, from sunrise to the hours before dawn, and play any of them.
- **A page for each raag:** why it belongs to that hour, what to listen for, film songs based on it, and classical recordings.
- **Mac:** Raag now comes as a DMG, and one command in Terminal installs or updates it. See [Install](README.md#install).
- The raag card now changes by itself when the hour does.
- Signed out: Library says that your playlists stay on this device and do not sync.
- Fixed: after signing out, Home still showed shortcuts to that account's own playlists. Raag also notices now when a sign-in ran out while it was closed.

## 1.5.1, 25 December 2026

Mac and Android. [Download](../../releases/tag/v1.5.1)

- Android: the keyboard no longer covers search results. The player and tabs step aside while you type and the search box moves to the top, on any screen size.
- The Browse all tiles in Search now show covers.
- Categories that were listed twice now appear once.

## 1.5, 25 December 2026

Mac and Android

- **Devices:** connected speakers, screens and headphones by model name, with a switch for each. A Mac can play on several at once.
- **Pick up where I stopped:** the last song from your other device, ready at the same second.
- **Play together:** the same song on Mac and phone, controlled from either one.
- Fixed: with High quality on, a song left halfway started again from the beginning.

## 1.4, 25 December 2026

Android

- With YouTube Premium, YouTube Music goes on playing when you leave Raag or turn the screen off.
- Spotify, Apple Music and Amazon Music pages opened in Raag can go on in the background too.
- Play saved copies is now off unless you turn it on.

## 1.3, 25 December 2026

Mac 1.3, Android 1.3 to 1.3.2. [Download for Mac](../../releases/tag/v1.3)

- Earbuds, headsets, the lock screen and the control panel now control Raag, also after a long pause.
- Android: the floating window is gone. Songs on the phone play in the background instead.

## 1.2, 24 December 2026

Mac and Android. [Download for Mac](../../releases/tag/v1.2)

- Search answers as you type, without pressing Enter.
- Songs start faster. The last song and the next one are made ready in advance.
- Android: a floating window kept songs playing. Version 1.3 replaced it.

## 1.1, 24 December 2026

Mac 1.1, Android 1.1 and 1.1.1

- New colours for light and dark, and a new icon.
- Settings: theme, glass, audio quality, sleep timer, downloads and cache.
- The player, covers, Lyrics and Up next follow your finger.
- Android: much smoother, because YouTube Music's page now runs apart from Raag's own screens. 1.1.1 removed a short freeze when the player opened and closed.

## 1.0, 24 December 2026

Mac and Android. The first version: YouTube Music, playlist import, songs on your device, lyrics and queue.
