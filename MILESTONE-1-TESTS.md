# Milestone 1: what to test

These need real films, devices and networks. Note what fails and in which browser; the message on the page matters most.

## 1. On your Mac first (10 minutes)

1. **Turn your VPN off.** With it on, two windows on the same Mac can't connect to each other.
2. Run `npm run dev`, open http://localhost:8787 and pick a film. Open the link in a second window and press Join.
3. Try your typical MKVs, including HEVC, one with AC-3 or DTS sound, and at least one Blu-ray copy. In each, seek around
   about ten times. Look for: no sound, lips out of sync, blocky picture, or a seek that never resumes.

## 2. A private address for other devices

Phones and other computers need HTTPS, and this build has no protection of its own. Put it behind a login:

1. Run `npx wrangler deploy`. It gets no address yet, on purpose.
2. In the Cloudflare dashboard, set up an Access application for this Worker's `workers.dev` address, and allow only your
   and your friends' email addresses.
3. Turn on the Worker's `workers.dev` address there, and check in a private window that it asks for a login first.
   Turn it off again when you finish. Deploying again also turns it off.

## 3. Real conditions

| Test | How | Good result |
|---|---|---|
| Biggest film | Play one near 40 Mbps for 20 minutes to one guest, skipping often | No long stalls, computers stay responsive |
| Networks | Join from each friend's home, and from campus or office | Plays. If it says a relay is needed, add the TURN key from the README and try again |
| iPhone | In Safari: join, play, seek, fullscreen, switch apps and back | Plays with sound, and recovers after switching |
| Browsers | Join from each browser your friends use, especially Windows with HEVC | Plays, or says why not |

## Expected for now

- Only one guest is supported. Nobody waits for a slow guest, so one that stalls falls behind and then jumps forward.
- No track choice, subtitles, chat, names or approval.
- If the host refreshes, the room is gone.
- After a seek, Firefox can't play most HEVC films.
