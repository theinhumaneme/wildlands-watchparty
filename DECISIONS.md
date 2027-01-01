# Decisions

Departures from `SPEC.md`, answers to its **[verify]** items, and choices worth knowing about. Tested on macOS 15 (M4 Pro)
with Chrome for Testing 160, Firefox 162 and WebKit 27.2, the versions that come with Playwright 1.66.0.

## [verify] items

| Item | Answer |
|---|---|
| Audio decoder workers run under the security policy (section 4) | **Yes.** AC-3, DTS and TrueHD all decode with the exact policy from the spec, in all three browsers. It's sent by `public/_headers`. |
| Mediabunny copies the video after a seek (section 8) | **Yes.** `Conversion` copied H.264 when trimmed between key frames. We don't use `Conversion` though, see below. |
| Audio stays in sync after a seek (section 8) | **Yes.** Within 70 ms in every run, usually within 30 ms, over ten random seeks each in six films in Chrome. In Firefox the sync was measured after two seeks in each film. WebKit doesn't let a page measure this sound, so there only the picture was checked. |

## Deployment

- **Public before milestone 2.** The spec keeps the milestone 1 build off public addresses. On 2026-12-31 the owner chose
  to deploy it anyway, under the name Wildlands. In that build the server could read connection setup messages, and anyone
  with a room's link got in without being approved. Milestone 2, deployed the same day, fixed both.
- **Milestones 4 and 5 deployed on 2026-12-31**, version `d3ddce81`. Against the live site 55 browser tests passed. Two were
  skipped because they need the local server.
- **New look, name and film reveal deployed on 2026-12-31**, version `fcba7bc6`. The tests that open a film had passed on
  this computer, and on the live site only the files were checked.
- **Speed, phone layout, security and long distances deployed on 2026-12-31**, version `1f6f6aca`. On the live site the files
  were compared, and a film played for a guest at a simulated 250 ms with 1% of packets lost.
- **Faster checks and HEVC in Firefox deployed on 2026-12-31**, version `2ad65dfd`. On the live site the files were compared,
  and three tests passed: a guest at a simulated 250 ms, a Firefox guest, and an HEVC film playing on in Firefox.
- **The fix for skips that never ended, the second security review and the second design review deployed on 2026-12-31**,
  version `65dd1d61`. On the live site the files were compared, and nine tests of what changed passed.

## Joining and encryption

- **`seq` starts from the clock**, not 0, and so do connection numbers. They keep going up after a refresh without having
  to be stored.
- **Guests repeat an unanswered request every 15 seconds.** The spec has the host ignore someone for 60 seconds after
  turning them away. Without repeating, a guest who refreshed in that time would wait forever.
- **One place per guest key.** Opening the link in a second tab moves the guest there, and the first tab says so.
- **Everyone needs a name**, the host included (the owner asked for this). Everyone in the room sees the list of names.
- **A connection that closes is retried like one that failed**, as long as the guest is still on the room server.
- **A guest who vanishes without closing the tab** stays on the list for around 10 seconds, until the connection times out.
- **Message checks are about 60 lines of our own** in `shared/validate.ts`. A validation library would be a new runtime
  dependency.
- **Security headers for pages come from `public/_headers`**, not `worker/index.ts`, because Cloudflare serves the page
  files without running the Worker.

- **A film that doesn't open says why after 15 seconds** without progress, to the guest and in the host's list. Some
  networks and VPNs carry the chat but drop the film.
- **A saved room opens only with its own link.** With another secret in the link, someone could be led into a fake room
  with their real key.

## Rooms and hosts

The owner asked for rooms that go on without their film or their first host. In the spec, a room is one film and one host,
and changing hosts is out of scope.

- **Ten people instead of the spec's five**, as the owner asked. The host still sends every guest their own copy, so nine
  guests need nine times the film's bitrate. The server allows 40 connections per room instead of 20. On one computer, ten
  people stayed within 181 ms for 40 seconds.
- **The link never changes.** It still holds the hash of the key of whoever created the room. Each host signs the key of
  everyone they let in, together with the room's ID, and passes on the signatures that made them a host themselves. Guests
  accept a host only with an unbroken chain of these from the room's creator. Handing the room back shortens the chain, and
  20 different hosts is the limit.
- **The server chooses when, not who.** Hosts give it hashes of the tokens of those who may take over. It lets the present
  host hand over at any time, and anyone on that list take over once the host has been gone for 30 seconds.
- **Someone who was removed is off that list, but keeps their signature.** If the host lost the server at that moment and
  never came back, the server would still let them take over. So the host also tells everyone in the room whose keys were
  removed. They don't accept those as the host, nor someone made the host by them. Then the room is stuck, but safe. A
  guest who wasn't there for a removal doesn't know of it, and one who missed that somebody was let in again keeps
  refusing them as the host.
- **A new host checks their list against the server's.** A guest's copy of who has been let in can be from before someone
  was removed. The server's list of hashes is current, so whoever isn't on it has to ask again.
- **Ending the room needs the server.** Without its answer within 5 seconds the room goes on and says so. It used to look
  ended while the server still had it.
- **Connections that never say who they are** are closed after 10 to 20 seconds, and one place is always left for
  the host.
- **Relay credentials** last 6 hours and are only given out while a guest is there. Someone can still open a room and
  join it themselves to get some. Without accounts that can't be prevented, so all rooms together get 200 a day, and people
  connect without a relay after that. The number of bytes isn't limited, so set a spending alert before turning relays on.
- **What one guest can ask of the host is limited**: 128 parts of the film at once over all their connections, 32 batches
  of fingerprints, and one film channel for each extra connection. Subtitle files can be up to 10 MB, and all subtitles of
  a film together about 30 million characters.
- **Taking over goes by who was let in first**, with 3 seconds for each before the next one tries.
- **Pages tell the server every 10 seconds that they're still there.** The server answers without waking the room. A host
  who hasn't done so for 75 seconds counts as gone. It isn't sooner because browsers slow down hidden pages.
- **A host who only loses the server stays the host**: guests don't try to take over while their connection to the host works.
- **Everyone's browser saves the room**: its secret, their own keys and token, the chat, and who has been let in. Being
  removed or turned away deletes the chat and the right to take over, and ending the room deletes everything. A room is opened again by the
  first of them to come back.
- **Rooms saved by earlier versions are deleted**, because they lack what the new ones need.

## Staying together

- **Measured:** five people on one computer stayed within 200 ms over 585 checks in ten minutes. The largest gap was right
  after the test pushed one of them half a second away on purpose. It ended at 31 ms. Real networks weren't tested.
- **Coming back from being away counts as joining late.** The spec doesn't say. Otherwise everyone would stop whenever
  someone unlocks their phone.
- **Pausing doesn't make players jump** unless they're more than 0.3 seconds off, or a second when the film only waits for
  someone. They used to jump after every pause, which made slow computers decode up to ten seconds again and Firefox load
  the film again. What's left is made up for by the speed once it goes on.
- **A stall counts after 0.9 seconds**, not half a second, so that one person's hiccup doesn't stop everyone.
- **A guest who falls far behind jumps only when it can play or has 5 seconds loaded.** Jumping sooner would throw away
  what's loading and make it fall behind again.
- **A lost connection pauses that guest** and shows "Waiting for the host to come back", since a guest can't tell whether
  the host is gone or only the connection. The others play on.
- **The host's position can be up to 5 seconds old after a refresh**, because that's how often it's saved.
- **Each room is saved separately**, and the start page offers the most recent one.
- **`leave` isn't sent.** Closing the page closes the connection, which the host notices at once.
- **`status` messages name the film** they're about, so a late one can't count for the next film.
- **Someone who asks to join after the host ended the room** waits without an answer until the server forgets the room,
  24 hours later. Telling them would need the server to know that rooms can end.

## Player

- **Built from packets, not `Conversion`.** After a trim, `Conversion` starts its output at a negative time (−4.9 s in our
  test) and relies on an MP4 edit list to correct it. Passing packets through with the film's own timestamps avoids
  depending on how each browser treats edit lists. It also means no code path exists that could re-encode the video. A test
  compares every frame that reaches the guest's player with the original file, byte for byte.
- **Key frame flags in the file are trusted.** Mediabunny can check them, but in Chrome its check rejects the key frames
  of "open GOP" H.264, which is common on Blu-ray. Chrome plays from them correctly, and without them every seek would go
  back to the start of the film.
- **A fragment is one key frame interval.** Mediabunny only ends a fragment at a key frame, so after a seek the whole
  interval must arrive before playback resumes. With key frames 10 seconds apart at 20 Mbps, that's 25 MB.
- **Loading goes past its limits for films with rare key frames**, until 10 seconds can be played or 160 MB are waiting.
  Stopping at 30 seconds, or 12 while someone is waited for, left films with longer intervals stuck before the start.
- **Fixed: a skip could leave everyone waiting for good.** A fragment is finished only when the sound has reached the key
  frame too, and converted sound comes out a little late. Loading stopped before that, with four seconds ready where five
  are needed, and nothing was loading any more. Now it stops a second after a key frame, and whoever the film waits for
  loads as far ahead as usual.
- **The sound starts up to 0.1 seconds after the key frame.** Its first bit usually comes before the key frame in the file,
  and getting it meant reading everything back to the key frame before that. In a 1.9 Mbps film that was 3 MB for each
  skip, and with only 4 MB kept, some was loaded twice. Now 32 MB are kept.
- **A seek cancels reads** by failing the open ones, since Mediabunny has no way to cancel a read itself.

- **The seek bar stays where it was put** until the film is there, for at most 5 seconds. The film follows the host's
  clock, so without this the bar jumped back for a moment after every move.

## Audio, subtitles, chat and stats

- **Our own reader for subtitles inside MKV**, as the spec plans, because Mediabunny doesn't read them. It runs in a worker
  on the host. On a real two-hour film with four subtitle tracks, it found the same 11,043 lines as `ffmpeg`, with
  the same text and times, in about a second.
- **Subtitles start off**, and audio starts with the film's first playable track.
- **Choices are reset when the host changes films**, because track numbers mean something else in another film.
- **Sound delay, and subtitle delay, size and position**, were asked for by the owner, though the spec only has a personal
  subtitle delay. The host's values go to everyone, and each person can replace them one by one. Delays go back to zero
  with another film. The size and position stay.
- **A sound delay changes the times of the audio, without converting it.** Late sound leaves a gap at the start of the
  film, and Chrome closed that gap by playing copied AAC seconds too early. Silent AAC frames of our own now fill it
  (`src/media/silence.ts`). `ffmpeg` decodes them to exact silence for all seven channel layouts. For copied audio in
  other formats the sound is converted instead, until playback next starts from beyond the delay.
- **iPhones' own fullscreen player** gets the delay and position of subtitles, but not their size.
- **The host's track choices, settings and added subtitles are saved with the room** in the host's browser, so they're
  still there after a refresh. Picking another file instead keeps only the size and position of subtitles.
- **Text subtitles inside an MP4** aren't read or listed.
- **Everyone's stats go to everyone**, without addresses. The film channel was limited to 1 and 2 Mbps in a test, and the
  stats showed 0.9–1.1 and 2.0–2.1. Chrome's own throttling doesn't affect WebRTC, so the test slows the host's sending.

## Guests passing the film on

The spec leaves this out. The owner asked for it, and accepted that guests can find out each other's IP address.

- **The host decides who gets the film from whom** (`src/room/sharing.ts`). It sends three copies to five or more guests, two
  to three or four, and one each to one or two. Everyone else has one main source and up to two backups. The host is
  always the last resort.
- **A guest passes the film on to one other, and to two once that goes well.** If someone keeps running low, their helper is
  asked to do less for a minute. Right after a skip everyone is low, so nobody is blamed for 20 seconds.
- **The film travels in pieces of 256 KB, checked against the host's SHA-256 fingerprints.** Guests only show or pass on what
  matches. Whoever sends something else isn't used again. Checking a piece takes 0.13 ms.
- **Helpers fetch what they're asked for**, so nobody needs the film first. They say so while they do, and are given up on
  after 3 seconds of silence.
- **Guests connect to each other through the host's control channel**, without the server, and never through a relay.
- **People who are ready load only 12 seconds ahead while the film waits for others**, and Mediabunny's own reading ahead is
  off, because it grew to 8 MB. Both used upload that others needed. The queue for sending is 256 KB instead of 1 MB, since
  it has to empty before a skip's film can go out.
- **Measured with ten people on one computer**, with the host limited to 8 Mbps and guests to 4 Mbps, and a 1.4 Mbps film: the
  host sent 2.9 of 9 copies. After a skip everyone played on after 14 seconds, and after 26 without passing on. When a
  helper left, the film didn't stop. It hasn't been tried between separate networks.

## File check and codec test

- **The test clips are made by `scripts/make-codec-clips.sh`**: H.264, HEVC and 10-bit HEVC, about 20 KB each.
- **A hidden tab skips the codec test**, because browsers don't draw video there and it would fail for no reason.
- **There's no report before a film starts.** The owner wanted technical details out of the way, so they're under "Advanced
  info". A film that's too large for most connections still gets a warning.

## Look

- **More than the "plain dark layout" in the spec.** The owner asked for a better look. Colors and fonts are still in one
  file, `src/ui/theme.css`. There are no added libraries, fonts or outside files.
- **The glow behind the film** is a 32 × 18 pixel copy of the picture, taken 2–3 times a second. It stops in fullscreen and in
  hidden tabs. The copy itself is blurred. As a style, the blur was done again for every frame of the film.
- **The controls fade after 3 seconds** while the film plays, except on narrow screens, where they're below it. On a
  touchscreen the first tap only brings them back.
- **Fullscreen shows only the film.** The bar goes after 3 seconds, also when paused, and tracks open from a button in it.
- **The invite link is copied by a button** and isn't shown, unless the browser refuses to copy it.
- **The look:** a cinema at a campsite. `scripts/make-dusk.mjs` paints the sunset and the pines, `Campfire.tsx` draws the
  people and the lookout, invitations and requests are tickets, and a
  room without a film has a bedsheet between the pines and its own people by the fire. While a
  film plays and nobody moves, everything around it goes dim. The first page shows a real screenshot.
- **Picking a film** has the bedsheet grow into the player, with the browser's own view transitions. What comes in during
  the change is held back until then, so that updates stay in order. Browsers without it, hidden tabs, and people who
  turned motion off get the player at once.
- **Fonts:** Caprasimo for titles and National Park for the rest, both under the Open Font License. They come from
  Fontsource at build time and are served from the site itself, so no other server hears about a visit.
- **The people and the chat fold away** where they're below the film. A folded chat counts what's new in it.
- **A click ends the reveal.** Browsers ignore clicks on whatever a view transition is moving.
- **The logo** is a campfire with a play button in it, `public/logo.svg`, also the icon of the tab.
- **Phones have no volume slider**, only mute. iPhones don't let a page change the volume.

## Known browser limits

- **Firefox starts only from HEVC key frames of the IDR kind**, and x265 makes others by default. Most films have a single
  IDR, at the beginning. So a skip failed, and so did a film that was simply left playing: about 30 seconds in, removing
  what had been watched made Firefox drop everything. Now every key frame gets an empty part of the IDR type that belongs to
  layer 63. Firefox takes that for an IDR, and decoders have to ignore it. A skip always starts loading again, because
  Firefox fails on the frames after a key frame that depend on earlier ones. Tried on macOS, not on Windows or Linux.
- **An error while playing starts the film again where it was**, up to three times within a minute, instead of ending it.

## Speed

`test/e2e/bench.spec.ts` measures the app, and its first lines say how to run it. On the build machine:

- **Fixed: the first page downloaded everything for playing films**, 227 kB. Now it's 73 kB, and the rest follows right after.
- **While the film stands still the room is saved every 5 minutes**, not every 5 seconds. Anything that changes is still
  saved at once.
- **Fixed: the blur of the glow** was about a third of the graphics work while a film plays. Now it can't be measured.
- **Fine as they are:** a film starts in 0.2–0.3 seconds, also with converted sound. Playing keeps the page's main thread 1–4%
  busy, for a host with nine guests too. A 36 Mbps film goes to one guest at about 350 Mbps. Subtitles in an 800 MB film are
  found in 2 to 2.5 seconds. Nothing here is slow enough for WebAssembly of our own to help.
- **Looked at and left alone.** Saving the room every 5 seconds takes too little
  time to measure in it. On the first page the player is loaded once someone starts using the page, and on an invitation
  right away.
- **Relay credentials are reused for an hour** in each room, and if they can't be had within 2 seconds people connect
  without. The host's page asks for them as soon as someone wants to join. Only tested without a relay, since there is none set up.

## Long distances

Friends in India saw the timeline move while the film kept loading. `test/e2e/far.ts` puts such a distance between pages on
one computer: 250 ms there and back, and lost packets. Browsers slow a connection down for every lost packet, and the longer
the way, the longer it takes to recover. At 1% loss, one connection carried 0.2–0.6 Mbps, and a film needs 2 or more.

- **Guests more than 25 ms away open 4 to 16 extra connections to the host**, for the film only, and all guests together
  at most 64. Some are closed again when others join or the distance gets shorter. It comes in parts of
  16 KB over all of them, and a part that takes too long is asked for again over another. Several data channels in one
  connection wouldn't help, because they slow down together. Nearby guests use one connection, as before.
- **They drop a helper who takes over 3 seconds for a piece**, and get it from the host. This costs the host more upload.
- **Those connections deliver messages in any order**, so one lost packet holds up only its own part. Every answer has to fit in
  one message then. When larger ones were sent over them, film sometimes arrived scrambled, before this was fixed.
- **A film's index is fetched along with its beginning**, and small looks into a film no longer read ahead.

| 250 ms, a 1.9 Mbps film | Ready before | Ready now | Download now |
|---|---|---|---|
| 0.5% of packets lost | never | 9.5 s | 5.4 Mbps |
| 2% lost | never | 12 s | 4.1 Mbps |

At 1% loss a film also played for 20 seconds without stopping for one guest, and for five who were all that far apart.
**Checking the film took up to 20–30 seconds that far away.** What's sent through the usual connection waits in line, so
setting up the extra ones waited for film and for all of the film's subtitles. Now:

- The host tells everyone which bytes are needed to open the film, usually its beginning and its index. They're fetched
  at once, together with the first pieces, instead of one after the other in pieces of 256 KB.
- The usual connection carries next to no film while the extra ones are being set up.
- Subtitles are sent once someone's film is open, from the current scene on, and never more than 16 KB in line.

| There and back, packets lost | Checking before | Checking now | Ready to play after joining |
|---|---|---|---|
| 10 ms, none | 0.3 s | 0.15 s | 0.8 s |
| 100 ms, 0.1% | 3.9 s | 1 s | 2.2 s |
| 250 ms, 0.5% | 21 s | 2.6 s | 6.7 s |
| 250 ms, 2% | not measured | 3.1 s | 10.4 s |

**Skips far away could hang too.** With the owner's film, 10 seconds between key frames and converted sound, everyone was
still waiting 25 seconds after most skips. Now, until everyone plays on:

| There and back, packets lost, speed | Before | Now |
|---|---|---|
| 30 ms, 0.2%, 50 Mbps | not within 25 s | 0.3–3.2 s |
| 250 ms, 1%, 100 Mbps | not within 25 s | 9.6–12.7 s |

- **A part that nobody answers for 10 seconds is asked for again**, also when there's only one connection. Silent
  connections used to look like the fastest, because their speed was still unknown.

All of this is simulated. It hasn't been tried between real continents yet.

## Reused code

`src/net/peer.ts`, `src/net/film.ts` and `src/media/player.ts` are adapted from
[howardchung/watchparty](https://github.com/howardchung/watchparty) at `24f23f1` (MIT, license in `licenses/`).

## Tests

- **Chrome for Testing instead of installed Chrome.** Chrome isn't installed on the build machine. Chrome for Testing has
  H.264, AAC and HEVC, unlike older bundled Chromium. `CHANNEL=chrome npm run test:e2e` uses an installed Chrome.
- **Guests are tested in Chrome, and one test has a guest in Firefox.** The build machine's VPN stops two pages on it from
  connecting to each other. Chrome gets around that when granted microphone permission, because it then offers every
  network interface. The microphone is never opened, and the test browser has a fake one. Firefox has settings that do
  the same. WebKit has no way around it, so there only the player is tested, on the host's side. By hand, with the
  addresses replaced, a guest in WebKit also played a film in sync.
- **Safari may refuse to start even a silent clip**, with auto-play off or on an iPhone that saves power. The codec test took
  that for a film it can't play. Now such a clip counts as untested, and the film starts with a click. A test imitates this.

## Dependencies

- `npm audit` reports `ws` inside `wrangler`, a development tool. Nothing that's deployed uses it.
- `TypeScript` 7.0.2, `Vite` 8.4.4, `React` 19.2.9 and the rest were all at least 14 days old on 2026-12-31.
