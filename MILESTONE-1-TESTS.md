# Milestone 1: what to test

These need real films, devices and networks. Note what fails and in which browser; the message on the page matters most.

## 1. On your Mac first (10 minutes)

1. **Turn your VPN off.** With it on, two windows on the same Mac can't connect to each other.
2. Run `npm run dev`, open http://localhost:8787 and pick a film. Open the link in a second window and press Join.
3. Try your typical MKVs, including HEVC, one with AC-3 or DTS sound, and at least one Blu-ray copy. In each, seek around
   about ten times. Look for: no sound, lips out of sync, blocky picture, or a seek that never resumes.

## 2. The live site for other devices

Use the deployed address (see the README) on phones and other computers. It has no login and no approval yet, so anyone
with a room's link can watch. Send links privately, and close the host's tab when you finish.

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
