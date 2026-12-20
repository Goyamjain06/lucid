# Lucid: a cognitive accessibility engine for the web

Lucid is a Chrome extension (Manifest V3) that adapts any web page as you read it for **ADHD**, **dyslexic** and **autistic** readers. It measures how mentally demanding a page is (the **Cognitive Load Score**), then runs a **22-agent pipeline across 4 layers** to reduce that load. Every change can be undone with one click.

It also has **sign language captions**: on a video call, click the Lucid icon → *Caption a signer on this tab*, pick **ASL** (2,000 words) or **ISL** (263 words), draw a box around the person signing, and live captions appear on the call page.

Without an API key it runs fully on the device. With an Anthropic API key, three of the agents use Claude for plain-language rewriting, literal-language explanations and summaries.

![Same page before and after Lucid: cognitive load drops from 71 to 45](media/02-slide.png)

![Lucid popup and agent pipeline](media/03-slide.png)

![Live ISL sign captions](media/04-slide.png)

## Install (2 minutes)

```bash
npm install
npm run build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.
3. Optional: paste an Anthropic API key on the settings page that opens.
4. Open any article, click the Lucid icon, pick your profile(s) and press **Adapt this page**.

To demo it, open `demo/article.html` from a local server (`python3 -m http.server`, then `http://localhost:8000/demo/article.html`). It's a fake news page full of popups, ads, sticky bars, animation and walls of text. Content scripts don't run on `file://` pages by default.

## How it works

```
             ┌───────────────────── Layer 1 · Perceive ─────────────────────┐
  page ───▶  │ Content Locator · Text Analyzer · Density Analyzer ·         │
             │ Distraction Scanner · Motion Scanner · Structure Analyzer    │ ─▶ 8 features
             └──────────────────────────────────────────────────────────────┘
             ┌────────────────── Layer 2 · Assess & Plan ───────────────────┐
             │ Cognitive Load Scorer (ridge regression) · Profile           │
             │ Interpreter · Adaptation Planner · Budget Guard              │ ─▶ plan
             └──────────────────────────────────────────────────────────────┘
             ┌──────────────────── Layer 3 · Transform ─────────────────────┐
             │ Declutter · Motion Calmer · Typography · Palette ·           │
             │ Simplifier (AI) · Literal-Language (AI) · Chunking ·         │
             │ Focus Anchors · Summary (AI)                                 │
             └──────────────────────────────────────────────────────────────┘
             ┌───────────────── Layer 4 · Support & Verify ─────────────────┐
             │ Reading Guide · Outline & Progress · Verifier (re-scores,    │ ─▶ adapted page
             │ rolls back if the article was damaged)                       │    + report
             └──────────────────────────────────────────────────────────────┘
```

| # | Agent | Layer | What it does |
|---|---|---|---|
| 1 | Content Locator | Perceive | Finds the main article (readability-style scoring) |
| 2 | Text Analyzer | Perceive | Average sentence length, share of 3+ syllable words |
| 3 | Density Analyzer | Perceive | Words per block, link clutter |
| 4 | Distraction Scanner | Perceive | Ads, popups, cookie walls, sticky bars, sidebars, embeds |
| 5 | Motion Scanner | Perceive | Autoplay video, GIFs, looping CSS animation, tickers |
| 6 | Structure & Visual Analyzer | Perceive | Headings/lists per 300 words, font and colour variety |
| 7 | Cognitive Load Scorer | Assess | Ridge regression gives a 0–1 score plus the top causes |
| 8 | Profile Interpreter | Assess | Combines the chosen profiles and strength into a needs vector |
| 9 | Adaptation Planner | Assess | Needs × page evidence × score decides which agents run |
| 10 | Budget Guard | Assess | Chooses AI or on-device; caps text sent to the API |
| 11 | Declutter | Transform | Hides distractions reversibly and unlocks scroll-locked pages |
| 12 | Motion Calmer | Transform | Pauses video, freezes GIFs (click to play), stops animation |
| 13 | Typography | Transform | Dyslexia-friendly font, size, spacing, ≤68ch lines, no justify or italics |
| 14 | Palette | Transform | Cream paper (dyslexia) or muted, low-saturation colours (autism) |
| 15 | Plain-Language Simplifier | Transform | Claude rewrites into short sentences; on-device word swaps otherwise |
| 16 | Literal-Language Explainer | Transform | Underlines idioms and sarcasm with their literal meaning (Claude, plus a built-in idiom list) |
| 17 | Chunking | Transform | Splits walls of text at sentence boundaries, keeping links and markup |
| 18 | Focus Anchors | Transform | Bolds word beginnings to give wandering eyes a fixation point |
| 19 | Summary | Transform | TL;DR plus key points card (Claude, or an extractive summary) |
| 20 | Reading Guide | Support | Line ruler (dyslexia) or dims everything except the current paragraph (ADHD) |
| 21 | Outline & Progress | Support | Floating outline, reading progress bar, time left |
| 22 | Verifier | Support | Re-measures the page, reports the score change, rolls back if paragraphs vanished |

### What each profile turns on

| Need | ADHD | Dyslexia | Autism |
|---|:-:|:-:|:-:|
| Declutter / calm motion | ●●● | ● | ●●● |
| Summary first | ●●● | ● | ●● |
| Chunking | ●● | ●● | ● |
| Focus dimming | ●● | | |
| Typography + cream paper | | ●●● | ● |
| Line ruler | | ●● | |
| Plain language | ● | ●● | ●● |
| Literal-language explanations | | | ●●● |
| Muted palette + outline (predictability) | | | ●●● |

You can pick more than one profile; their needs are merged. The Strength setting (Gentle / Balanced / Strong) moves every need up or down one level.

## Sign language captions

For calls where someone signs because they can't speak. It turns their Indian Sign Language into live captions for everyone else.

1. **One-time setup:** start the local sign server (setup steps in [`sign-server/README.md`](sign-server/README.md)):
   ```bash
   cd sign-server
   OPENHANDS_DIR=$PWD/OpenHands ./venv/bin/python server.py --ckpt ckpt
   ```
2. Open the call (Google Meet, Zoom or Teams in Chrome) and click the **Lucid icon → 🤟 Caption a signer on this tab**.
3. A small Lucid window opens showing the call. Drag a box around the person who is signing.
4. Captions appear in a draggable bar on the call page (and in the Lucid window, with a transcript).

How it works:
- `chrome.tabCapture` captures the call tab, so no screen picker is needed. For a desktop app (e.g. Zoom), use *Capture another window*.
- **MediaPipe Holistic** (bundled in the extension, about 39 MB) finds the hands and body in the box.
- The hand and body points (not video) go to the local server, which runs **AI4Bharat OpenHands SL-GCN** models: ASL (WLASL, 2,000 words) or ISL (INCLUDE, 263 words).
- Each sign is detected by when the hands start moving and when they pause, then classified as a whole.

Limits: single signs, not full sentences; the signer should pause briefly between signs; and the tile needs to be reasonably big. In tests on a fake 4-person call: **ISL 4/4**, **ASL 3/6**. The ASL model is less accurate because it chooses between 2,000 words.

| File | Role |
|---|---|
| `src/sign/sign.html`, `sign.js` | Captions window: capture, box selection, tracking, caption logic |
| `src/content/sign-overlay.js` | Caption bar on the call page (shadow DOM) |
| `sign-server/server.py` | Local ISL model server (`POST /predict`) |

## The Cognitive Load Score model

`training/train_cls.py` (run with `npm run train`):

- **Data:** 500 synthetic pages. Each of the 8 features is drawn from a **Beta distribution** shaped like real pages, because no public "page difficulty" dataset exists. The ground-truth load combines readability and cognitive-load findings with interaction terms (long sentences × long words, distractions × motion), saturation and noise.
- **Model:** ridge regression (α = 1) on standardised raw features, with an 80/20 train/test split.
- **Held-out result:** **R² = 0.60, MAE = 0.071** (seed 42). The model is linear and the truth isn't, so it deliberately doesn't fit perfectly.
- The weights go to `src/model/cls_model.json`, and the build turns them into `content/model.js`.

Be honest about the limitation when you pitch: the model learns from synthetic labels. The obvious next step is to collect real ratings from readers with ADHD, dyslexia and autism, then retrain.

On the demo page, the score drops from about **0.74 to 0.44** on-device, and to about **0.30** with AI rewriting.

## Privacy

- Nothing leaves the browser unless you set up AI (Lucid cloud or an API key) **and** press Adapt. Without either, Lucid works fully on-device and offline.
- Sign captions send only hand and body points (never video) to the sign server on your own computer (`localhost:8770`).
- In cloud mode, only the article text (up to 30 paragraphs) and the page title go to your Lucid Lambda, which forwards them to the model. The model key lives only in the Lambda's environment; the browser holds just the Lucid access token.
- In direct mode, the same text goes to `api.anthropic.com`. The key is stored in `chrome.storage.local` and used only by the background service worker, never by the page.

## Where AWS fits

```
 Chrome extension (background worker)
   │  POST {task, system, user, schema, max_tokens}
   │  header x-lucid-token          only article text (≤30 paragraphs) + title
   ▼
 AWS Lambda Function URL  ── lucid-ai-proxy (Node 20)
   │  holds the model key · token check · CORS (chrome-extension:// only)
   │  200 KB body limit · strips ```json fences · validates JSON
   ├──────────────► CloudWatch Logs: one JSON line per request
   │                {task, inputChars, latencyMs, provider, model, status}
   ▼
 LLM, chosen by the PROVIDER env var
   • gemini     Gemini 3.5 Flash-Lite (live now)
   • bedrock    Claude on Amazon Bedrock (Converse API; model access pending on our account)
   • anthropic  Claude Haiku 5.5 via api.anthropic.com

 Amazon S3 static website: demo page + downloadable extension zip
```

- **Live Function URL:** https://t33lpkqaha2q4dkl4mxyxqhesi0dwral.lambda-url.us-east-1.on.aws/ (needs the `x-lucid-token` header)
- **Demo page:** http://lucid-demo-188785237253.s3-website-us-east-1.amazonaws.com/
- **Extension download:** http://lucid-demo-188785237253.s3-website-us-east-1.amazonaws.com/lucid-extension.zip
- **Smoke test (5 runs, one-paragraph summary task):** valid JSON every time. End to end from a client: median **1.7 s** (1.5–3.8 s). Inside the Lambda, per CloudWatch `latencyMs`: median **0.84 s** (0.68–2.3 s).
- **Model note:** `gemini-2.5-flash` is closed to new API keys (the API returns 404), so the live function uses `gemini-3.5-flash-lite`. Change it with `MODEL_ID=... bash aws/deploy.sh`.

No key is ever shipped in the extension. If the Lambda is down or not configured, Lucid falls back to its on-device agents and still works fully offline.

Deploy it yourself (us-east-1, needs the AWS CLI and Node):

```bash
bash aws/deploy.sh          # IAM role, Lambda, Function URL; prints the URL and access token
bash aws/set-gemini-key.sh  # stores the Gemini key on the Lambda only (hidden prompt)
npm run build && bash aws/deploy-site.sh   # S3 demo page + extension zip
```

Then open Lucid settings → **Lucid cloud (AWS Lambda)**, paste the URL and token, and press **Test connection**. Details and cleanup: [aws/README.md](aws/README.md).

## AI details

- Cloud mode (preferred): the extension calls the Lucid Lambda, which calls the configured model and returns validated JSON.
- Direct mode model: `claude-opus-5-5` at `effort: "low"`, which is fast enough for live page rewriting.
- Structured outputs (JSON schema) guarantee each agent gets valid JSON back.
- The server-side refusal fallback is on (`fallbacks: "default"`). If the model declines a page, the API retries on a fallback model within the same call.
- The three AI calls start in parallel as soon as the plan is ready, while the on-device agents keep running.

## Project layout

```
src/
  manifest.json
  background/index.js     AI calls: Lucid cloud (Lambda) or direct Claude (bundled with esbuild + @anthropic-ai/sdk)
  content/                the 22 agents: core, perceive, assess, transform, support, run
  content/lucid.css       every rule scoped to lucid-* classes
  content/sign-overlay.js sign-caption bar on the call page
  sign/                   sign captions window (MediaPipe files are copied in at build time)
  popup/, options/        UI
  model/cls_model.json    trained weights
training/train_cls.py     model training
demo/article.html         cluttered demo page
aws/lambda/index.mjs      AI proxy Lambda (Gemini / Bedrock / Anthropic)
aws/deploy.sh, deploy-site.sh, set-gemini-key.sh   AWS deploy scripts
test/make-harness.mjs     builds test/harness.html (runs the pipeline in a normal tab, with an AI mock)
```

## Tested on real sites

Lucid has been run against saved copies of Wikipedia, Healthline, BBC News, Hindustan Times and India Today, plus the demo page. All 22 agents ran without errors, and Restore put the pages back exactly. Homepages and listing pages are detected automatically; they get declutter, calmer colours and gentle typography, but no summary or rewriting. To repeat this on any site:

```bash
node test/snapshot-site.mjs https://en.wikipedia.org/wiki/Heat_wave wiki
```

Then open `http://localhost:8765/test/sites/wiki.html` and call `Lucid.run(...)` in the console.

## Testing without installing

```bash
npm run build
node test/make-harness.mjs
python3 -m http.server 8765
```

Open `http://localhost:8765/test/harness.html`, then run this in the console:

```js
await Lucid.run({ profiles: ["adhd", "autism"], intensity: 2, overrides: {} })
Lucid.restore()
```

## Team

Built at IIIT-Delhi by:

- Goyam Jain
- Madhav Gaur
- Anjali Chhikara
- Nikhil Bansiwal
