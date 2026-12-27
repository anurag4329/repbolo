// A square picture of a personal record or a finished workout, drawn in the browser.
// Nothing is uploaded: the lifter saves or shares the file themselves.

import { plates } from "./coach";

export type CardData =
  | { kind: "record"; exercise: string; set: string; weightKg: number | null; maxKg: number | null; barbell: boolean; quote: string; day: string }
  | { kind: "workout"; sets: number; volumeKg: number; week: string; records: string[]; quote: string; day: string };

const SIZE = 1080;
const PAD = 84;
const LIME = "#a3e635";
const INK = "#09090b";

function fontFamily(variable: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
  return v ? `${v}, ${fallback}` : fallback;
}

/** Shrinks the font until the text fits on one line. */
function fit(c: CanvasRenderingContext2D, text: string, weight: number, size: number, family: string, maxWidth: number): void {
  let px = size;
  do {
    c.font = `${weight} ${px}px ${family}`;
    px -= 4;
  } while (c.measureText(text).width > maxWidth && px > 24);
}

function wrap(c: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(" ")) {
    const next = current ? `${current} ${word}` : word;
    if (c.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else current = next;
  }
  if (current) lines.push(current);
  return lines;
}

/** The loaded bar, seen from the side: the same plates the coach calls out. */
function drawBar(c: CanvasRenderingContext2D, weightKg: number, y: number): void {
  const load = plates(weightKg);
  const perSide = load?.perSide ?? [];
  const mid = SIZE / 2;
  c.fillStyle = "#52525b";
  c.fillRect(PAD + 40, y - 6, SIZE - 2 * (PAD + 40), 12);
  // The stop the plates sit against, then the plates, heaviest nearest the middle.
  c.fillStyle = "#a1a1aa";
  for (const side of [-1, 1]) c.fillRect(mid + side * 224 - 5, y - 22, 10, 44);
  for (const side of [-1, 1]) {
    let x = mid + side * 234;
    for (const p of perSide) {
      const h = 50 + p * 3.2;
      const w = p >= 15 ? 30 : p >= 5 ? 22 : 14;
      c.fillStyle = p >= 20 ? LIME : p >= 10 ? "#d4d4d8" : "#71717a";
      c.beginPath();
      c.roundRect(side === 1 ? x : x - w, y - h / 2, w, h, 5);
      c.fill();
      x += side * (w + 5);
    }
  }
}

export async function drawCard(d: CardData): Promise<Blob> {
  const display = fontFamily("--font-space-grotesk", "system-ui, sans-serif");
  const body = fontFamily("--font-geist-sans", "system-ui, sans-serif");
  await Promise.all([document.fonts.load(`700 96px ${display}`), document.fonts.load(`500 40px ${body}`)]).catch(() => {});

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("This browser cannot draw the card.");
  const inner = SIZE - 2 * PAD;

  c.fillStyle = INK;
  c.fillRect(0, 0, SIZE, SIZE);
  const glow = c.createRadialGradient(SIZE * 0.82, SIZE * 0.1, 0, SIZE * 0.82, SIZE * 0.1, SIZE * 0.85);
  glow.addColorStop(0, "rgba(163,230,53,0.30)");
  glow.addColorStop(1, "rgba(163,230,53,0)");
  c.fillStyle = glow;
  c.fillRect(0, 0, SIZE, SIZE);
  c.strokeStyle = "rgba(163,230,53,0.45)";
  c.lineWidth = 4;
  c.beginPath();
  c.roundRect(28, 28, SIZE - 56, SIZE - 56, 56);
  c.stroke();

  // Wordmark
  c.textBaseline = "alphabetic";
  c.font = `700 60px ${display}`;
  c.fillStyle = "#fafafa";
  c.fillText("Rep", PAD, 150);
  c.fillStyle = LIME;
  c.fillText("Bolo", PAD + c.measureText("Rep").width, 150);

  const label = d.kind === "record" ? "PERSONAL RECORD" : "WORKOUT DONE";
  c.font = `600 34px ${body}`;
  c.fillStyle = LIME;
  c.letterSpacing = "6px";
  c.fillText(label, PAD, 290);
  c.letterSpacing = "0px";

  let y: number;
  if (d.kind === "record") {
    c.fillStyle = "#fafafa";
    fit(c, d.exercise, 700, 104, display, inner);
    c.fillText(d.exercise, PAD, 410);
    c.fillStyle = LIME;
    fit(c, d.set, 700, 176, display, inner);
    c.fillText(d.set, PAD, 590);
    y = 660;
    if (d.maxKg != null) {
      c.font = `500 40px ${body}`;
      c.fillStyle = "#a1a1aa";
      c.fillText(`Estimated one-rep max: ${d.maxKg} kg`, PAD, y);
      y += 40;
    }
    if (d.barbell && d.weightKg != null && d.weightKg >= 20) drawBar(c, d.weightKg, y + 58);
    y = 890;
  } else {
    const stats: [string, string][] = [
      [String(d.sets), "sets"],
      [d.volumeKg.toLocaleString("en-IN"), "kg lifted"],
      [d.week, "this week"],
    ];
    const gap = 24;
    const w = (inner - 2 * gap) / 3;
    stats.forEach(([value, name], i) => {
      const x = PAD + i * (w + gap);
      c.fillStyle = "#18181b";
      c.beginPath();
      c.roundRect(x, 350, w, 230, 32);
      c.fill();
      c.textAlign = "center";
      c.fillStyle = LIME;
      fit(c, value, 700, 92, display, w - 40);
      c.fillText(value, x + w / 2, 480);
      c.font = `500 32px ${body}`;
      c.fillStyle = "#a1a1aa";
      c.fillText(name, x + w / 2, 540);
      c.textAlign = "left";
    });
    y = 680;
    if (d.records.length) {
      c.font = `600 34px ${body}`;
      c.fillStyle = LIME;
      c.fillText(d.records.length === 1 ? "New personal record" : "New personal records", PAD, y);
      c.fillStyle = "#fafafa";
      fit(c, d.records.join(", "), 700, 60, display, inner);
      c.fillText(d.records.join(", "), PAD, y + 74);
    }
    y = 880;
  }

  // What the coach said, then where it came from.
  c.font = `500 38px ${body}`;
  c.fillStyle = "#e4e4e7";
  const quote = wrap(c, `“${d.quote}”`, inner).slice(0, 2);
  const quoteY = Math.min(y, 890 - (quote.length - 1) * 50);
  quote.forEach((l, i) => c.fillText(l, PAD, quoteY + i * 50));
  c.font = `500 30px ${body}`;
  c.fillStyle = "#71717a";
  c.fillText("Josh, my RepBolo coach", PAD, quoteY + quote.length * 50 + 2);

  c.font = `500 30px ${body}`;
  c.fillStyle = "#a1a1aa";
  c.fillText(d.day, PAD, SIZE - 76);
  c.textAlign = "right";
  c.fillStyle = LIME;
  c.fillText("repbolo.vercel.app", SIZE - PAD, SIZE - 76);
  c.textAlign = "left";

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not make the picture."))), "image/png"));
}
