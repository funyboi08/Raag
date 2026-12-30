# Raag

One glass music player for macOS and Android. It plays YouTube Music, brings in playlists from Spotify, Apple Music, Amazon Music and YouTube Music, and plays the songs already on your device. It also has free music and live radio that need no account.

**[Download the latest version](../../releases/latest)** · [Update notes](CHANGELOG.md)

**Needs:** Android 10 or newer, or a Mac with Apple silicon and macOS 14 or newer. [Details](#what-you-need)

![Raag on a Mac, with sample songs](docs/mac.jpg)

## Why Raag

**One player for music that is spread over many places.** You don't need one app for YouTube Music, one for your own files and one for radio.

| You want | In Raag |
| --- | --- |
| All your music together | YouTube Music, your own files, free songs and live radio in one app. A playlist or queue can mix them. |
| Your playlists from other services | Paste a public link from Spotify, Apple Music or YouTube Music. No sign-in needed. |
| To just press play | Full songs without any account |
| Music with no ads and no subscription | Free songs and recordings, also with the screen off. Live radio is free too, but a station may have its own ads. |
| Music that fits the time of day | The raag of the hour, with film songs based on it and classical recordings |
| The same music on Mac and phone | Go on where you stopped, or play the same song on both, directly over your Wi-Fi |
| Sound on several speakers | A Mac can play on more than one at once, with a switch for each |
| To know what the app does | Open code, no tracking and no Raag account |

**Where the big apps are ahead.** They have their own catalogue, let you download its songs, and run on iPhone and Windows. Raag does not. It can save free songs, and YouTube Music's songs only with Premium. Most of its songs come from YouTube Music, so YouTube's ads and Premium rules apply, and a change there can break parts of Raag.

## Do I need to sign in?

**No.** Open Raag, search for a song and press it. It plays in full, not as a preview. There is no Raag account.

Without Premium, YouTube may play ads before a song, and some are long. To skip one, open the player, press **Ad on YouTube Music. Open it**, then press YouTube's own **Skip** button.

**Want no ads, or music with the screen off, without paying?** Press **Free** on Home. That music may be played by everyone, so it needs no account and goes on in the background.

Tested on Android with no account of any kind. The first two rows are from version 1.6, the others from 1.5.1:

| Without any account | Works? |
| --- | --- |
| Free live radio and Audius songs | Yes, also after leaving Raag and with the screen off |
| Free recordings from the Internet Archive | Yes, also after leaving Raag and with the screen off. The Archive's server can be slow, so they may take 15 to 30 seconds to start |
| Home, search with suggestions, artist pages, covers | Yes |
| Play full songs from YouTube Music, jump within a song, next, Up next | Yes |
| Lyrics | Yes |
| Like songs and keep playlists in Raag | Yes, stored on the device |
| Import a public playlist from a Spotify, Apple Music or YouTube Music link, and play it | Yes, 50 songs each from Spotify and Apple Music, 89 from YouTube Music |
| Play the songs on your phone | Yes, also without internet, after leaving Raag and with the screen off |
| YouTube Music songs after leaving Raag or with the screen off (Android) | No, they pause. This needs YouTube Premium |
| Your YouTube Music library, and playing together on Mac and phone | No, sign in to YouTube Music |
| Spotify's own page inside Raag | You can look around, but playing needs a Spotify account. A free one is enough to start |
| Apple Music's own page inside Raag | 90-second previews. Full songs need a subscription |
| Amazon Music's own page inside Raag | Not tested |

On a Mac, searching and playing full songs without an account was tested too.

**What an account adds**

- *Signed in to YouTube Music:* your own playlists and suggestions, and Pick up where I stopped and Play together between your Mac and phone.
- *With YouTube Premium:* no ads, 256 kb/s sound, YouTube songs that go on with the screen off on Android, and YouTube songs that download in Raag and play without internet.

## Features

- **Search as you type:** suggestions first, then songs, artists, albums and playlists
- **Free music:** live radio, Audius songs and Internet Archive recordings, without an account and in the background
- **Shows the source:** the player names where each song comes from, and tells you when YouTube Music may show ads
- **Import playlists** from a Spotify, Apple Music or YouTube Music link, or from a CSV, M3U or text file
- **Add songs** from inside any playlist, also an imported one, with one press each
- **Your own files:** MP3, FLAC and more from your phone or Mac, in the same player
- **Devices:** see each connected speaker and pair of headphones by name and choose where the music plays. A Mac can play on several at once.
- **Mac and phone together:** pick up the last song on the other device, or play the same song on both and control it from either one
- **Controls everywhere:** lock screen, control panel, media keys, earbuds and headsets
- **Lyrics and Up next**, a swipe apart
- **Smart next song:** when a queue ends, Raag chooses by what you finish, skip and like, and says why
- **Shuffle** as a switch that stays on or off
- **Download** songs and whole playlists: free ones always, and YouTube Music's with Premium
- **Without internet:** songs you downloaded or listened to, your own files, your playlists, and pages you have seen
- **Search history** for songs, artists, albums and playlists
- **Settings:** light and dark, glass blur, audio quality, data saver, sleep timer, equaliser on Android
- **The day in raags:** Home shows the raag of the hour. Press it for all eight, each with a short note, film songs based on it and classical recordings.
- **Private:** no server, no tracking, no Raag account

<p align="center"><img src="docs/phone.jpg" width="300" alt="Raag on a phone, with sample songs"></p>

## What you need

| | Android | Mac |
| --- | --- | --- |
| **Minimum version** | Android 10 | macOS 14 Sonoma |
| **Device** | Phone | Mac with Apple silicon (M1 or newer) |
| **Also needed** | Android System WebView 111 or newer. It updates by itself through the Play Store. | Nothing else |
| **Download size** | Under 1 MB | About 1 MB |
| **Tested on** | Android 17 | macOS 27 |

The minimum versions are the oldest that Raag installs on. They haven't been tested one by one.

- **Internet:** needed for streaming and radio. Songs saved on your device play without it.
- **Account:** none needed. See [what works without one](#do-i-need-to-sign-in).
- **Not available for:** iPhone, iPad and Windows. For a Mac with an Intel processor there is no ready app, but you can try to [build it yourself](#build).

## Install

Get the file for your device from [Releases](../../releases/latest).

### Mac

Choose one way.

**With one command.** Open Terminal, paste this and press Return. The same command updates Raag later.

```bash
curl -fsSL https://raw.githubusercontent.com/funyboi08/Raag/main/install.sh | bash
```

It downloads the latest DMG from Releases, checks it against the list of checksums there and puts Raag in Applications. It asks for no password. Raag has no Apple developer signature, and a Mac does not warn about that for apps installed this way, so read [install.sh](install.sh) first if you want to know what it does.

**With the DMG:**

1. Download `Raag-…-mac-apple-silicon.dmg`, open it and drag Raag onto Applications.
2. Open Raag. The Mac blocks it the first time, because it has no Apple developer signature.
3. Go to System Settings, Privacy & Security, scroll down and press Open Anyway. This is needed once.

On a Mac with an Intel processor, you can try to [build it yourself](#build). Nobody has tested that yet.

### Android

1. Download `Raag-…-android.apk` on the phone and open it.
2. Allow installing from your browser or files app when Android asks.
3. Android may warn that it doesn't know the app, because it isn't from the Play Store.

**From a computer:** with [adb](https://developer.android.com/tools/releases/platform-tools) installed, USB debugging on and the phone connected by USB, this does the same:

```bash
curl -fsSL https://raw.githubusercontent.com/funyboi08/Raag/main/install.sh | bash -s android
```

### Updating

Install the new version over the old one, in any of these ways. Your library and sign-in stay.

## How to use

**Play something.** Press Search and type a song, an artist or an album. Results appear as you type. Press one to play it.

**Free music.** Press Free on Home for live radio, Audius songs and Internet Archive recordings. A recording can take up to half a minute to start, and Raag shows that it is waiting. The small player always names the source of the song.

**Sign in to YouTube Music.** You don't have to. If you want your own library, open Settings (the gear), then press Sign in. The page you type into is Google's own. Raag never sees your password.

**Import a playlist.** Press Add music, then Import a playlist.

| From | Paste a public link | Private playlists |
| --- | --- | --- |
| YouTube Music | Yes | Appear in Your library once you sign in |
| Spotify | Yes, first 100 songs | Open Spotify in Raag, sign in, open the playlist, press Import this playlist |
| Apple Music | Yes, first 300 songs | Same, with Apple Music |
| Amazon Music | No | Same, with Amazon Music |
| A file | CSV, M3U, M3U8 or plain text with one song per line | |

Raag then finds each song, looking at your own files first and YouTube Music second. You can play the list while it works.

**Add songs to a playlist.** Open it and press Add songs at the top of the list. Search and press each song you want. Press it again to take it back. This works for playlists you made in Raag, imported ones, and, once you sign in, your own on YouTube Music. A playlist by someone else is copied to Raag first.

**Songs on this device.** On a Mac, choose your music folders. On Android, allow access to music.

**Move by hand.** Swipe the small player up to open it and pull it down to close it. Swipe the cover for the next or previous song. Pull the panel up for Lyrics and Up next, and swipe sideways between the two.

**Smart next song.** When a queue ends, Raag goes on with songs that fit. It looks at which songs you finish, skip and like, most of all in the last few minutes, and begins once you have heard about ten. Up next gives the reason for each song. In a song's menu, Less like this keeps that song from coming by itself again. Settings, Playback has the switch, and Forget my taste. Playlists, and songs you add with Play next, keep their order.

**Without internet.** Library, Available offline lists all that plays without internet: your own files, songs you downloaded, and songs you have listened to for ten seconds. For YouTube Music's songs this needs Premium, and YouTube lets each one play for 30 days without internet. Settings, Storage shows how much is kept, and clears it.

**Devices.** Press the name under the play button (on the Mac also the device icon in the player bar), or open Settings, Devices.

- *Where the music plays.* Every connected speaker, screen and pair of headphones, by name, with a switch for each. A Mac can play on several at once. That covers all of the Mac's sound until you go back to one or quit Raag, and the volume keys do nothing meanwhile, so each one gets a slider. Android decides for itself whether it can play on more than one. Where it can't, a switch moves the music.
- *Your other devices.* Turn on Find my devices on both, on the same Wi-Fi and signed in to the same YouTube Music account. Press Connect on one and Allow on the other if both show the same number. This is needed once.
- *Pick up where I stopped* has the last song from the other device ready at the same second. Without it, the last song is listed there with Play here or Move here.
- *Play together* plays the same song at the same moment on both, and every button works from either one. If one is heard late, for example over Bluetooth, adjust Timing.

**Settings.** The gear on Home and in Library, or Command and comma on the Mac:

- Theme: the device's own, light or dark
- Glass: full blur, no blur, or chosen for you by how fast this device is
- Audio quality: automatic, low or high, set apart for Wi-Fi and mobile data on Android. High gives 256 kb/s with YouTube Premium. Without Premium it is the same as automatic.
- Data saver, sleep timer, similar songs when a queue ends, cache, and the phone's own equaliser

**Downloads.** Press the download button on a playlist or album, or Download in a song's menu. Free songs are saved in Raag, one after the other, and Library, Downloads lists them. On Android they wait for Wi-Fi unless you turn that off in Settings. With YouTube Premium, YouTube Music's songs download in Raag too: Raag presses YouTube Music's own Download button in its page, which keeps the songs protected and plays them. Raag never copies the sound. Without Premium, Raag can open the song or playlist in YouTube Music instead. A playlist you made or imported in Raag can first be put into your YouTube Music as a private playlist.

You can also paste an https link to an audio file you are allowed to keep, such as an MP3 or FLAC, on the Downloads page. Raag saves it in `Music/Raag`.

**Keys on the Mac.** Space plays and pauses, Command with the left or right arrow changes song, Escape goes back. Media keys work too.

## How each service plays

| Service | Inside Raag's own player | On the service's own page inside Raag |
| --- | --- | --- |
| YouTube Music | Yes | Yes |
| Audius, Internet Archive, All India Radio, Radio Paradise | Yes, without an account | |
| Songs on this device | Yes | |
| Spotify, Apple Music, Amazon Music | Imported songs play through YouTube Music or your files | Yes, with your subscription |

Spotify, Apple and Amazon let other apps play their streams only with developer keys: Spotify needs a Premium account and a Client ID, Apple a paid developer membership, and Amazon's program is a closed beta.

## Good to know

- Raag plays YouTube Music through YouTube Music's own page. Ads, Premium and play history work as they do on the website. During an ad, press "Ad on YouTube Music. Open it" in the player to see it and use YouTube's Skip button when there is one.
- On Android, songs keep playing when you leave Raag or turn the screen off, with controls on the lock screen, in the control panel and on earbuds and headsets. For YouTube Music this needs an account with YouTube Premium: without it YouTube stops the song, and Raag leaves that rule alone.
- YouTube Music's page does not tell its player that a Premium account may play in the background, so Raag sets that itself, only when YouTube says the account is a subscriber. See `extras` in `web/src/engine/index.ts`. A change at YouTube can break it.
- Spotify, Apple Music and Amazon Music pages opened in Raag on Android also go on playing in the background, with the same controls. Any ads of a free account play as they do on the website.
- Settings, Playback, Play saved copies makes Raag play the copy on the device when a song you pick is also saved there. It is off unless you turn it on.
- Search answers as you type: suggestions and best matches first, then songs, artists, albums and playlists.
- If scrolling falls behind on a modest phone or an older Mac, Raag stops blurring what is behind the glass bars and keeps everything else. It tries the full effect again after a week.
- If a service changes its pages, parts of Raag can stop working until the matching file is updated: `web/src/ytm/parse.ts` for YouTube Music, `web/src/lib/importers.ts` for links, `web/src/lib/free.ts` for free music and radio, `web/src/engine/reader.ts` for the Import button.
- YouTube Premium for one person allows [one device at a time](https://support.google.com/youtube/answer/7361503?hl=en), a Two-person plan two and a Family plan six. When YouTube stops a song during Play together, Raag says so and leaves it stopped. Press play to join in again.
- Your devices talk to each other directly, encrypted, and only on the same Wi-Fi. The key is made when you press Allow. Some guest and office networks keep devices apart, and then they can't find each other. The code is in `Link.swift`, `Link.kt` and `web/src/store/link.ts`.
- Raag has no server and no tracking. Your library, your search history and what Raag learns about your taste stay on the device. The code that chooses songs is in `web/src/lib/taste.ts`.

## Build

You need Node 22.12 or newer. The Mac app also needs Apple's Command Line Tools. The Android app needs JDK 17, the Android SDK, the Android NDK 30.0.16248370 and [Rust](https://rustup.rs). These two commands get the NDK, and what Rust needs for phones:

```bash
sdkmanager 'ndk;30.0.16248370'
```

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
```

Then, for both apps:

```bash
npm install
```

```bash
npm run mac
```

```bash
npm run android
```

`npm run dev` opens the interface in a browser with sample data. `npm test` runs the tests, `cargo test` in `rust/` runs the ones for the Rust part, and `npm run icons` redraws the app icon. `RAAG_CHECKS=1 bash scripts/build-mac.sh` builds a separate `build/Raag Check.app` for scripted testing, with its own data.

The APK you build is signed with your own computer's debug key. Android won't install it over the one from Releases, which has a different key, so remove that one first. Removing it also removes its library.

## Where things are

| Folder | What it holds |
| --- | --- |
| `web/` | The interface, shared by both apps, and the scripts that talk to YouTube Music |
| `macos/` | The Mac app, in Swift |
| `android/` | The Android app's screen, player and notifications, in Kotlin |
| `rust/` | Fetches, saves and keeps the songs and covers in the Android app, in Rust |
| `brand/` | The app icon as PNG and SVG |
| `scripts/` | Build scripts |
| `install.sh` | The install command |

## Licence and copyright

Copyright 2026 funyboi08. Raag is shared under the [Apache License 2.0](LICENSE).

**You may** use, copy, change and share Raag, also in your own app.

**If you share a copy, or an app made from it, you must:**

1. Give credit by keeping the [NOTICE](NOTICE) file's text with it. It includes this line:
   > Based on Raag by funyboi08, https://github.com/funyboi08/Raag
2. Include the [LICENSE](LICENSE) file.
3. Keep the copyright notices in the code.
4. Say in the files you changed that you changed them.

**You may not** use the name Raag as your own brand, or suggest that your version is the official one.

Raag comes without any warranty. These are the terms in short; the [LICENSE](LICENSE) file is what counts. They apply to every version in this repository, including the older ones.

## Credit

The layout follows [Spotify Liquid glass UI](https://www.figma.com/community/file/1515049646126843083/spotify-liquid-glass-ui) by mehdi, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Colours, type, icon and code are Raag's own. Raag is an unofficial app. It is not made or approved by YouTube, Spotify, Apple, Amazon, Audius, the Internet Archive, All India Radio or Radio Paradise.

Free songs and recordings belong to the people who made them. Raag plays them from the site that offers them. Once you have listened to a song or recording for ten seconds, or pressed Download, Raag keeps a copy on your own device, so it starts at once and plays without internet. The copy stays there until you remove it, and Raag does not share it. Live radio is never saved. From the Internet Archive it lists only items with a Creative Commons licence, and concerts by bands that allow sharing.

Fonts and libraries made by others keep their own licences, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
