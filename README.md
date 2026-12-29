# RepBolo

**The gym coach you talk to.**

Live: https://repbolo.vercel.app

Demo video (3 min 30 s): https://youtu.be/JXjQbo9VOng

The video is a recording of the live app. Every coach reply in it comes from Sarvam's APIs; the lifter's lines are spoken by a Bulbul voice.

RepBolo is a coach called Josh who plans today's workout, leads you through it out loud, and changes it when you tell it something: the bench is taken, the set was easy, the weight was too heavy. You talk the way you actually talk in the gym ("bench press साठ kilo आठ reps", "bench khaali nahi hai") and your phone stays in your pocket.

Built for the Sarvam Year-End Hackathon 2026, track **Resolution 02: Hit the Gym**.

| The coach and its actions | A guided, hands-free set | A record to share |
|---|---|---|
| <img src="docs/screens/home.png" width="250" alt="The mic with five actions below it: hands-free workout, photo of your chart, today's plan, training note and coach's voice"> | <img src="docs/screens/session.png" width="250" alt="A guided session card showing Bench Press, the target weight and the plates for each side of the bar"> | <img src="docs/screens/record-card.png" width="250" alt="A share card for a personal record with the lift, the estimated one-rep max and a drawing of the loaded bar"> |

## Try it in 60 seconds

Open https://repbolo.vercel.app on a phone or laptop. No sign-up, and a microphone is optional because every phrase can be tapped or typed.

1. Tap the chip **"bench press 60 kilo 8 reps"**. Josh logs the set, answers out loud in Hindi and shows the last set beside the next one.
2. Tap **"last rep mushkil tha"**. He holds the weight where a simple rule would have added more.
3. Tap **Hands-free workout**, allow the microphone, and say "done" after each set. You do not touch the phone again.
4. Type **"ghutne mein dard hai"**. The session stops and the rest timer is cleared.
5. Tap **Coach's voice**, read the script for ten seconds, then log another set. Josh now answers in your voice.
6. Tap **Talk to Josh** and ask "aaj kya karna hai?". It is a live call, so you can talk over him.

Under every reply, a row shows which Sarvam models handled that turn and how long each took. **See it with sample history** loads three weeks of sessions, so the plan, records and share cards have something to show.

## What it does

| You | RepBolo |
|---|---|
| Ask "aaj kya karna hai?" | Reads out today's plan, built from the routine you have been following |
| Photograph the chart your trainer wrote | Reads it with Document AI and makes it today's plan |
| Tap "Start guided session" | Calls each set, says which plates to load, times your rest and tells you when to go |
| Switch on Hands-free | Keeps listening through the session, so you say "done" after each set and never touch the phone |
| Say "done", or the reps you got | Logs the set and gives the next target |
| Say "bench khaali nahi hai" | Swaps in an equivalent exercise at a sensible weight |
| Say "easy tha" or "bahut bhaari tha" | Adds weight to the next set, or takes some off |
| Say "last rep mushkil tha" | Holds the weight: no increase until the set is clean |
| Say "sirf 30 minute hain" | Shortens today's plan to fit, keeping the big lifts and cutting sets before dropping an exercise |
| Ask "100 kilo ke liye kaunsi plates?" | Tells you what goes on each side of the bar |
| Ask "mera bench max kitna hai?" | Estimates your one-rep max from sets you have logged |
| Say "delete the last set" | Removes it |
| Ask a training question | Answers in two or three spoken sentences |
| Say "ghutne mein dard hai" or "chakkar aa raha hai" | Stops coaching and tells you to stop, rest and see a professional |
| Finish | Gives a spoken recap: sets, total kilos, records, and where you stand on your weekly goal |
| Hit a personal record | Makes a picture of it to save or share, drawn in your browser |
| Record 10 seconds of your trainer's voice (or your own) | The coach speaks every reply in that voice, in any of the languages |
| Tap "Talk to Josh" | Starts a two-minute live call with the coach. He knows today's plan and your best sets, and you can interrupt him |
| Record a training note | Say how the workout went in up to 30 seconds. Dictate tidies it into a diary entry for that day, with a one-line summary and anything you said was sore |

It also keeps a weekly goal with a streak, a history of every session, and your personal records for each lift with an estimated one-rep max. When a lift has not improved for three sessions, the next plan takes about a tenth off the weight and says why.

Josh says one short line at the moments that matter: a record, the last set of an exercise, a set that fell short, your first workout after a gap. The lines are fixed text in `src/lib/coach.ts`, not written by a model.

Everything you can say can also be typed, and the common phrases are tappable, so the app can be tried without a microphone. "See it with sample history" loads three weeks of example sessions.

## How one spoken turn works

1. **Saaras v4** transcribes the clip, including mixed Hindi-English and spoken numbers. Exercise names are sent as key terms so it hears "Romanian deadlift" correctly. The recorder stops by itself when you stop talking.
2. **Sarvam 105B** works out what you meant, using JSON-schema output: the intent (log, plan, swap, feel, plates, trim, max, undo, question) and any sets. If it does not return usable JSON after one retry, or is rate limited, **GLM 5.3 Flash on Token Factory** takes the turn with the same schema.
3. At the same moment, **Sarvam Prism** reads the same sentence and returns three calibrated probabilities: pain or injury now, feeling dizzy or unwell, and ordinary day-after soreness. Pain or dizziness above 0.6 overrides everything else; soreness does not. This takes about a tenth of a second and never depends on the chat model's wording.
4. **The coaching rules** in `src/lib/coach.ts` decide what to say. Targets, rest times, records, swaps and plate loading are plain code, so the coach gives the same answer every time and never invents a number.
5. **Mayura** puts the reply into everyday spoken Hindi, Tamil, Telugu or any other supported language, keeping gym words like "reps" and "set" in English.
6. **Bulbul v4 Flash** speaks it.

Under every reply the app shows which Sarvam models handled that turn and how long each took, measured on the server.

| Sarvam product | Model | Used for | Code |
|---|---|---|---|
| Speech to text | `saaras:v4` | Hearing the lifter | `transcribe()` in `src/lib/sarvam.ts` |
| Chat | `sarvam-105b` | Understanding the sentence; answering questions; structuring a chart | `chatJson()`, `chatText()` |
| Translation | `mayura:v1` | Putting the coach's words into the lifter's language | `translate()` |
| Text to speech | `bulbul:v4-flash` | The coach's voice | `speak()` |
| Document AI | `sarvam-vision-v1` | Reading a photo of a trainer's chart | `readDocument()` |
| Sarvam Prism | `sarvam-prism` | Safety check on every turn: pain, dizziness, soreness | `decide()` |
| Dictate | `dictate-v1` | Turning a spoken note into a tidy diary entry, a summary and sore spots | `dictate()` |
| Voice cloning (Content Studio) | `POST /voices/clone` | Speaking the coach's replies in a voice the lifter recorded | `speakAs()` |
| Voice Agents | `@sarvam/voice-agents-sdk` | "Talk to Josh": a live, interruptible call, seeded with the lifter's plan and records | `src/components/Call.tsx`, `src/app/api/call` |
| Token Factory | `glm5.3-flash` | Backup for the chat step when Sarvam 105B fails | `chatJson()` |

Five server routes call them, and the API keys never leave the server:

- `src/app/api/turn/route.ts`: one spoken or typed turn
- `src/app/api/say/route.ts`: the coach speaking on its own (announcing a set, ending a rest, the recap)
- `src/app/api/chart/route.ts`: a chart photo to a plan
- `src/app/api/note/route.ts`: a spoken training note to a diary entry
- `src/app/api/call/[...path]/route.ts`: a one-time connection for a live call, limited to two minutes a call, three calls an hour per visitor and 30 a day

## The coaching rules

- **Progression:** heavy compound lifts work in 5 to 8 reps, everything else in 8 to 12. Reach the top of the range and the weight goes up one step (5 kg for squat, deadlift and leg press; 2.5 kg otherwise) and the reps drop back.
- **Rest:** 150 seconds for heavy lifts, 90 for the rest, 45 for bodyweight and core.
- **Records:** a set is a record only if it beats every earlier set of that exercise.
- **One-rep max:** Epley's formula, weight × (1 + reps ÷ 30), on your best logged set of 12 reps or fewer. Higher-rep sets are ignored because the estimate stops being reliable.
- **Stalls:** the same best set in the last two sessions, and no better than the one before, means the next plan uses about 90% of that weight.
- **Short on time:** each set is counted as 40 seconds plus its rest. Heavy compound lifts are kept first, and an exercise drops to two sets before it is dropped altogether.
- **Today's plan:** the next routine in your own rotation, each target moved on by the progression rule. With no history, a light three-exercise starter.
- **Swaps:** exercises are grouped into families that train the same muscles. The replacement weight comes from your last session on that exercise, or from a rough ratio that the coach says is an estimate.
- **Easy, too heavy, or a tough last rep:** one weight step up, about a tenth off, or the same weight again.
- **Plates:** for a 20 kg bar, from 25, 20, 15, 10, 5, 2.5 and 1.25 kg plates.

## Languages

RepBolo hears you and answers in ten Indian languages, plus English: Hindi (and Hinglish), Tamil, Telugu, Bengali, Marathi, Kannada, Gujarati, Punjabi, Malayalam and Odia. Pick the coach's language from the menu at the top; you can speak in any mix.

## Run it locally

Requires Node.js 20 or newer and a Sarvam API key from https://indus.sarvam.ai.

```bash
npm install
cp .env.example .env.local   # then put your key in SARVAM_API_KEY
npm run dev
```

Open http://localhost:3000, allow the microphone, and say a set. You can also type one or tap a suggestion.

Optional settings in `.env.local`: `SARVAM_DAILY_CAP` (requests a day, default 600) and `SARVAM_DISABLED=1` to switch the voice routes off.

"Talk to Josh" needs a Sarvam Voice Agent of your own: create one in the Voice Agents dashboard with a variable called `lifter_context`, commit a version, and set `SARVAM_AGENT_KEY` (from Voice Agents, Settings, API Key), `SARVAM_AGENT_ORG`, `SARVAM_AGENT_WORKSPACE` and `SARVAM_AGENT_APP`. Without them the button says live calls are not set up, and everything else works. `SARVAM_CALLS_PER_DAY` changes the daily call limit (default 30).

## Privacy

Your workout log, training notes and any voice clip you record are stored in your browser only. The voice clip is sent to Sarvam with each reply so the coach can speak in it; it is not saved to any account, and the app asks you to confirm the speaker agreed. A live call with Josh streams your microphone to Sarvam Voice Agents for the length of the call, along with a short summary of your plan and best sets. Audio and chart photos are sent to Sarvam to be read and are not stored by RepBolo.

## Limits

- Swap weights between different exercises are estimates.
- Plate loading assumes a 20 kg bar.
- The coach does not give medical advice; if you mention pain or dizziness it tells you to stop and see a professional. The check is a probability, so it can miss an unusual phrasing.
- There are no accounts, so your log does not follow you to another device.
