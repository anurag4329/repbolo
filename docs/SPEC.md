# RepBolo: build spec

- **Hackathon:** Sarvam Year-End Hackathon, Dec 25–30 2026 (IST), solo entry
- **Track:** Resolution 02, Hit the Gym ("build a fitness or health habit app")
- **One line:** Say your set in your own language; RepBolo logs it, coaches the next one out loud, and keeps you coming back.

## 1. Problem and pitch

People quit the gym because they stop seeing progress, and they stop seeing progress because they stop tracking. Tracking fails for a simple reason: nobody wants to unlock a phone and type "Bench Press, 60, 8" with tired hands between sets. Existing trackers are also English-only and form-heavy.

RepBolo makes tracking one spoken sentence, in the way Indian gym-goers actually talk: "bench साठ kilo आठ reps". A coach answers out loud in the same language with the next target, taken from your own history. Voice is not a gimmick here; it is the only input that works mid-workout.

## 2. Scope

**Built**

- Tap to record, or type or tap a suggestion; the recorder stops when you stop talking
- Transcription, structured logging, spoken coaching reply, rest timer
- Today's plan from the lifter's own rotation, or from a photo of a trainer's chart
- Guided session: spoken set announcements, plate loading, rest timer, spoken recap
- Voice requests: plan, undo, equipment swap, "easy" or "too heavy", plate loading, questions
- Weekly goal, streak and four-week grid
- History by day and personal records per exercise
- Sample history so a judge sees progress without lifting anything
- Eleven languages selectable; log stored in the browser
- Per-visitor and daily caps, kill switch, speech and translation caches

**Still to build**

- "I only have 30 minutes": trim today's plan to the lifts that matter most
- Plateau detection with a lighter week
- A session report to share with a trainer, in the trainer's language
- Hands-free session (listen again after the coach speaks)

**Out**

- Accounts and a server database (the log is personal and lives on one phone)
- Camera rep counting, wearables, calorie tracking, social feeds
- Medical or injury advice

## 3. Sarvam integration

All calls are made server-side in `src/lib/sarvam.ts` from the routes in `src/app/api`.

| Step | Product | Model | Notes |
|---|---|---|---|
| Hear | Speech to text | `saaras:v4` | `mode=codemix`; exercise names sent as `keyterms` (max 50); 30-second limit, recorder stops at 15 |
| Understand | Chat | `sarvam-105b` | JSON-schema output: intent, sets, feel, answer. One retry and a repair step for cut-off JSON |
| Decide | none | none | Rules in `src/lib/coach.ts` write the reply in plain English |
| Translate | Translation | `mayura:v1` | `modern-colloquial` mode; cached |
| Speak | Text to speech | `bulbul:v4-flash` | MP3, cached by text |
| Read a chart | Document AI | `sarvam-vision-v1` | Parse job on one photo, then `sarvam-105b` structures it into a plan |

## 4. Architecture

- Next.js 16 (App Router), TypeScript, Tailwind; deploy on Vercel
- `POST /api/turn`: audio or text in; transcript, sets, coach text and audio out
- `POST /api/say`: the coach speaking on its own; the client sends what happened, never the words
- `POST /api/chart`: a chart photo in, a plan out
- Client state in `localStorage` through `src/lib/store.ts`; the client sends a compact history summary with each turn so the coach can compare with the last session
- No database, no auth

## 5. Credit guards

- Speech cache keyed by text, language and speaker
- 60 turns per visitor per hour; daily cap from `SARVAM_DAILY_CAP` (default 600)
- `SARVAM_DISABLED=1` pauses live voice and leaves the log usable
- Coach replies capped at two sentences; recordings capped at 15 seconds
- The demo history is static data and costs nothing

A turn costs roughly ₹0.25 at published prices (a few seconds of speech in, about 100 characters of speech out, a small chat call).

## 6. Plan

| Day | Build | Done when | Leaderboard |
|---|---|---|---|
| Dec 25 | Core loop | You say a set and hear the coach reply | Commit, public repo, first update (Started, 3 products) |
| Dec 26 | Deploy to Vercel; history view; personal records; voice undo | The live link logs a set from a phone | Commit; update with live link (Building); post #1 with a screen recording |
| Dec 27 | Streak, weekly recap spoken aloud, "what should I do today?" | A week of seeded data produces a recap you can listen to | Commit; update |
| Dec 28 | Demo history, landing section, mobile polish, error and empty states | A stranger on a phone understands and uses it with no help | Commit; submit product feedback form from `FEEDBACK.md` |
| Dec 29 | README, architecture diagram, 90-second demo video; no new features | Someone can run it locally in five minutes | Commit; update with video; post #2 |
| Dec 30 | Bug fixes; final submission early in the day | Submitted per the Discord instructions | Commit; final update (Shipped) |

## 7. Demo script (90 seconds)

1. (10 s) "I track nothing at the gym because typing between sets is a pain. So I stopped typing."
2. (25 s) In a gym or holding a dumbbell: tap, say "bench press साठ kilo आठ reps". Show the transcript, the logged set, and let the coach's Hindi reply play.
3. (15 s) Say a second set with no exercise name ("same weight, nine reps"). It lands under bench press and the coach notes the improvement.
4. (15 s) Switch language to Tamil or English and log a squat; the coach answers in that language.
5. (15 s) History and streak: last week against this week, a new personal record, the spoken weekly recap.
6. (10 s) Close on the three Sarvam models and the live link.

## 8. Verify with a real key

- [ ] Chrome `MediaRecorder` webm and Safari mp4 are accepted by `saaras:v4` as-is
- [ ] Which auth header `/v2/chat/completions` needs (the code sends both)
- [ ] Strict JSON-schema output works with nullable fields on `sarvam-105b`
- [ ] The default Bulbul voice sounds right for a coach in Hindi; pick a speaker per language by ear
- [ ] Hindi number words ("साठ", "dedh sau", "ढाई") are parsed correctly
- [ ] Hackathon credit top-up has landed

## 9. Risks

| Risk | Mitigation |
|---|---|
| Gym noise hurts transcription | Key terms for exercise names; always show the transcript; one-tap remove; typed fallback |
| Wrong number logged silently | The coach repeats what was logged out loud, so errors are heard immediately |
| Looks like a plain tracker | Lead with voice in a noisy gym and the spoken coach; the recap and streak carry the "habit" story |
| Three calls in a row feel slow | Show the transcript as soon as it is ready (split the route on Dec 26 if latency is over three seconds) |
