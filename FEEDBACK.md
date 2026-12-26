# Sarvam product feedback log

Notes collected while building, for the hackathon feedback form.

## Docs

- The chat completions v2 reference lists both `api-subscription-key` and `Authorization: Bearer` as required, while the docs index says Bearer is accepted for chat. It is unclear which one is needed.
- The text-to-speech reference says the default v4 speaker is `shubh_enhi_ads` in the model table and "shubh" in the `speaker` field description.
- Bulbul v4 Flash personas have no gender label in the text docs, and the voice catalogue is rendered client-side, so it cannot be read without a browser.
- The speech-to-text page lists WebM as accepted but does not say whether browser `MediaRecorder` output (webm/opus, or mp4 on Safari) works as-is.
- No maximum file size is stated for `POST /speech-to-text`, only the 30-second limit.
- The default `reasoning_effort` for `sarvam-105b` is not stated on the chat reference.

## API behaviour

- `POST /speech-to-text` rejects a file part whose content type is `audio/webm;codecs=opus`, which is exactly what Chrome's `MediaRecorder` produces, with "Invalid file type". The docs list WebM as supported. The codecs parameter should be ignored, or the docs should say to strip it.
- `sarvam-105b` with a strict JSON schema: when asked to write one field in a chosen Indian language while the user input is romanised Hinglish, it replied in romanised Hinglish for English and Hindi targets and returned an empty string for Tamil. Workaround: generate in English, translate with `mayura:v1`.
- `mayura:v1` in `modern-colloquial` mode keeps gym words such as "reps", "set" and "kg" in English inside Hindi and Tamil output, which is exactly right for speech.
- End to end (Saaras, 105B, Mayura, Bulbul in sequence) takes about 2.5 seconds for a five-second clip.
- `sarvam-105b` with a strict JSON schema sometimes returns JSON that stops before the closing braces (about a quarter of first attempts in one run of 40). A retry plus closing the open brackets fixes it, but `finish_reason` did not make the cut-off obvious.
- `mayura:v1` mistranslated a few short English coaching phrases: "two and a half minutes" in Hindi, "Rest is over" in Tamil (it became "the remainder is finished"), and "set 2 of 3" in Hindi (it became "do 2 of 3 sets"). Plain seconds and "break" translate correctly.
- Document AI parsed a one-page printed workout chart in about two seconds, and the block reading order was correct.
- Sarvam Prism (`/v2/systemone`) answered three yes/no questions about a short Hinglish sentence in about 0.1 seconds, and separated "ghutne mein dard hai" (0.97) from "bahut bhaari tha" (0.13) cleanly. One question could not hold two ideas: a single "pain" question missed "chakkar aa raha hai" and flagged day-after soreness. Splitting it into three questions fixed both. A docs note on "one idea per question" would help.
- `glm5.3-flash` on Token Factory accepted the same strict JSON schema as `sarvam-105b` with no changes, which made it an easy backup.
