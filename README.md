# RepBolo

**Say your set. Your coach does the rest.**

RepBolo is a hands-free gym partner. Between sets you say what you just did, in the way you actually talk ("bench press साठ kilo आठ reps"), and it logs the set, tells you out loud what to aim for next, and starts your rest timer. No typing with chalky hands.

Built for the Sarvam Year-End Hackathon 2026, track **Resolution 02: Hit the Gym**.

## How it works

1. You tap the mic and speak for a few seconds.
2. **Saaras v4** transcribes it, including mixed Hindi-English and spoken numbers. Exercise names are passed as key terms so it hears "Romanian deadlift" correctly.
3. **Sarvam 105B** turns the sentence into structured sets (exercise, kilograms, reps) and writes a one-line coaching reply from your history, using JSON-schema output.
4. **Mayura** puts the coach's line into everyday spoken Hindi, Tamil, Telugu, Bengali or any of the other supported languages.
5. **Bulbul v4 Flash** speaks it.
6. The set lands in today's log and a rest timer starts.

| Sarvam product | Model | Where |
|---|---|---|
| Speech to text | `saaras:v4` | `src/lib/sarvam.ts` `transcribe()` |
| Chat | `sarvam-105b` | `src/lib/sarvam.ts` `chatJson()` |
| Translation | `mayura:v1` | `src/lib/sarvam.ts` `translate()` |
| Text to speech | `bulbul:v4-flash` | `src/lib/sarvam.ts` `speak()` |

All four are called from one server route, `src/app/api/turn/route.ts`. The API key stays on the server.

## Languages

RepBolo hears you and answers in ten Indian languages, plus English: Hindi (and Hinglish), Tamil, Telugu, Bengali, Marathi, Kannada, Gujarati, Punjabi, Malayalam and Odia. Pick the coach's language from the menu at the top; you can speak in any mix.

## Run it locally

Requires Node.js 20 or newer and a Sarvam API key from https://indus.sarvam.ai.

```bash
npm install
cp .env.example .env.local   # then put your key in SARVAM_API_KEY
npm run dev
```

Open http://localhost:3000, allow the microphone, and say a set. You can also type one.

## Privacy

Your workout log is stored in your browser only. Audio is sent to Sarvam to be transcribed and is not stored by RepBolo.

## Status

Day 1: the core loop (speak, log, spoken coaching, rest timer) works end to end. See `docs/SPEC.md` for the plan.
