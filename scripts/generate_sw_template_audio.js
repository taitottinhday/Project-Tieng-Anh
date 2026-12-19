#!/usr/bin/env node
/**
 * Tạo file âm thanh cho nút "Nghe" ở các mẫu câu Speaking (trang bài học và phòng luyện).
 *
 *   node scripts/generate_sw_template_audio.js           # tạo file còn thiếu, và thay file tạm bằng giọng Gemini
 *   node scripts/generate_sw_template_audio.js --local   # chỉ lấp chỗ thiếu bằng giọng có sẵn của Windows (không cần mạng)
 *   node scripts/generate_sw_template_audio.js --force   # tạo lại tất cả bằng Gemini
 *
 * Cần ffmpeg (đặt đường dẫn vào biến FFMPEG nếu không có sẵn trong PATH). Chế độ mặc định cần thêm GEMINI_API_KEY trong .env.
 * Kết quả là các file mp3 nhỏ trong public/audio/sw/, được commit cùng mã nguồn: trình duyệt phát bằng thẻ <audio>
 * nên nghe được cả trên iPhone đang gạt im lặng, và web không phải gọi Gemini mỗi lần có người bấm Nghe.
 *
 * Key Gemini miễn phí chỉ cho vài lượt mỗi phút và khoảng 10 lượt mỗi ngày cho mỗi model. Hết hạn mức ngày thì script dừng
 * êm, giữ nguyên những gì đã tạo; chạy lại vào ngày hôm sau sẽ làm tiếp. File nào đang dùng giọng Windows tạm thời được ghi
 * trong sources.json là "windows" và sẽ được thay bằng giọng Gemini ở lần chạy sau.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
require("dotenv").config({ path: path.join(root, ".env") });

const templates = require(path.join(root, "src/data/sw/templates"));
const OUT_DIR = path.join(root, "public/audio/sw");
const SOURCES_FILE = path.join(OUT_DIR, "sources.json");
const KEY = String(process.env.GEMINI_API_KEY || "").trim();
const BASE_URL = String(process.env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
const MODELS = String(process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts,gemini-3.1-flash-tts-preview")
  .split(",").map((item) => item.trim()).filter(Boolean);
const VOICE = String(process.env.GEMINI_TTS_VOICE || "Kore").trim() || "Kore";
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const RPM = Number(process.env.GEMINI_TTS_RPM) > 0 ? Number(process.env.GEMINI_TTS_RPM) : 3;
const GAP_MS = Math.ceil(60000 / RPM) + 1500; // khoảng cách tối thiểu giữa hai lượt gọi của cùng một model
const FORCE = process.argv.includes("--force");
const LOCAL = process.argv.includes("--local");
const SAMPLE_RATE = 24000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function wavFromPcm(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// Bỏ khoảng lặng thừa ở đầu và cuối, chừa lại một chút cho tự nhiên.
function trimSilence(pcm, rate) {
  const samples = Math.floor(pcm.length / 2);
  let first = 0;
  while (first < samples && Math.abs(pcm.readInt16LE(first * 2)) < 500) first += 1;
  if (first >= samples) return pcm;
  let last = samples - 1;
  while (last > first && Math.abs(pcm.readInt16LE(last * 2)) < 500) last -= 1;
  const from = Math.max(0, first - Math.floor(rate * 0.06));
  const to = Math.min(samples, last + 1 + Math.floor(rate * 0.2));
  return pcm.subarray(from * 2, to * 2);
}

const lastCall = new Map();
const outOfQuota = new Set(); // model đã hết hạn mức theo ngày
async function nextModel() {
  const usable = MODELS.filter((model) => !outOfQuota.has(model));
  if (!usable.length) return null;
  // Chọn model sắp được phép gọi sớm nhất, rồi đợi đến lúc đó.
  const ready = usable.map((model) => ({ model, at: (lastCall.get(model) || 0) + GAP_MS })).sort((a, b) => a.at - b.at)[0];
  const wait = ready.at - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall.set(ready.model, Date.now());
  return ready.model;
}

class QuotaExhausted extends Error {}

async function synthesize(text) {
  const prompt = `Read this aloud clearly, at a natural moderate pace, with natural intonation, in a standard American English accent: ${text}`;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const model = await nextModel();
    if (!model) throw new QuotaExhausted("Cả hai model đã hết hạn mức miễn phí trong ngày");
    const response = await fetch(`${BASE_URL}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
        },
      }),
      signal: AbortSignal.timeout(60000),
    }).catch((error) => ({ ok: false, status: 0, error }));
    if (!response.ok) {
      const body = response.json ? await response.json().catch(() => null) : null;
      const why = response.error ? response.error.name : String(body?.error?.message || "").slice(0, 100);
      const perDay = response.status === 429 && JSON.stringify(body?.error?.details || []).includes("PerDay");
      if (perDay) {
        outOfQuota.add(model);
        console.log(`   ${model}: hết hạn mức trong ngày`);
      } else {
        console.log(`   ${model}: lỗi ${response.status} ${why}, thử lại`);
        lastCall.set(model, Date.now() + (response.status === 429 ? 30000 : 5000));
      }
      continue;
    }
    const data = await response.json();
    const part = (data?.candidates?.[0]?.content?.parts || []).find((item) => item?.inlineData?.data);
    if (!part) {
      console.log(`   ${model}: không có âm thanh (${data?.candidates?.[0]?.finishReason || "?"}), thử lại`);
      continue;
    }
    const raw = Buffer.from(part.inlineData.data, "base64");
    const rate = Number((/rate=(\d+)/i.exec(part.inlineData.mimeType || "") || [])[1]) || SAMPLE_RATE;
    const pcm = trimSilence(raw, rate);
    const seconds = pcm.length / 2 / rate;
    if (seconds < 1 || seconds > 30) {
      console.log(`   ${model}: độ dài bất thường (${seconds.toFixed(1)} giây), thử lại`);
      continue;
    }
    return { wav: wavFromPcm(pcm, rate), seconds };
  }
  throw new Error("Không tạo được âm thanh sau nhiều lần thử");
}

// Giọng có sẵn của Windows (Microsoft Zira, tiếng Anh Mỹ): dùng để lấp chỗ thiếu khi chưa gọi được Gemini.
function synthesizeWindows(text, target) {
  if (process.platform !== "win32") throw new Error("Chế độ --local chỉ chạy trên Windows");
  const temp = path.join(os.tmpdir(), `sw-tpl-win-${process.pid}-${Date.now()}.wav`);
  const textFile = path.join(os.tmpdir(), `sw-tpl-win-${process.pid}-${Date.now()}.txt`);
  fs.writeFileSync(textFile, text, "utf8");
  const script = [
    "Add-Type -AssemblyName System.Speech",
    "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$s.SelectVoice('Microsoft Zira Desktop')",
    "$s.Rate = -1",
    "$s.SetOutputToWaveFile($env:SW_TTS_WAV)",
    "$s.Speak([IO.File]::ReadAllText($env:SW_TTS_TEXT, [Text.Encoding]::UTF8))",
    "$s.Dispose()",
  ].join("; ");
  const run = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    encoding: "utf8",
    env: { ...process.env, SW_TTS_WAV: temp, SW_TTS_TEXT: textFile },
  });
  fs.rmSync(textFile, { force: true });
  if (run.status !== 0 || !fs.existsSync(temp)) throw new Error(`Windows TTS lỗi: ${run.stderr || run.error}`);
  const wav = fs.readFileSync(temp);
  fs.rmSync(temp, { force: true });
  convert(wav, target, true);
}

function convert(wav, target, trim) {
  const temp = path.join(os.tmpdir(), `sw-tpl-${process.pid}-${Date.now()}.wav`);
  fs.writeFileSync(temp, wav);
  // Cắt khoảng lặng đầu và cuối (cắt đầu, đảo ngược, cắt tiếp rồi đảo lại). Không dùng stop_periods vì nó cắt luôn phần sau chỗ ngừng đầu tiên.
  const trimStart = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05";
  const filters = trim ? ["-af", `${trimStart},areverse,${trimStart},areverse,apad=pad_dur=0.15`] : [];
  const run = spawnSync(FFMPEG, ["-y", "-loglevel", "error", "-i", temp, ...filters, "-ac", "1", "-ar", "24000", "-codec:a", "libmp3lame", "-b:a", "56k", target], { encoding: "utf8" });
  fs.rmSync(temp, { force: true });
  if (run.status !== 0) throw new Error(`ffmpeg lỗi: ${run.stderr || run.error}`);
}

function loadSources() {
  try { return JSON.parse(fs.readFileSync(SOURCES_FILE, "utf8")); } catch (error) { return {}; }
}
function saveSources(sources) {
  const sorted = Object.fromEntries(Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(SOURCES_FILE, JSON.stringify(sorted, null, 2) + "\n");
}

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!LOCAL && !KEY) throw new Error("Thiếu GEMINI_API_KEY trong .env (hoặc dùng --local)");

  // Câu nghe thử loa ở màn hình kiểm tra trước khi thi: phát bằng file thật như các câu hỏi, nên thử loa đúng như lúc thi.
  const jobs = [{ file: path.join(OUT_DIR, "sound-check.mp3"), text: "This is a sound check. If you can hear this clearly, your speaker is working." }];
  for (const group of Object.values(templates)) {
    for (const item of group.frames) {
      if (!item.audio || !item.say) continue;
      jobs.push({ file: path.join(root, "public", item.audio), text: item.say });
    }
  }

  const sources = loadSources();
  const sourceOf = (job) => (fs.existsSync(job.file) ? sources[path.basename(job.file)] || "gemini" : null);
  // Bình thường: thiếu file, hoặc file đang dùng giọng Windows tạm thời. --local: chỉ file thiếu. --force: tất cả.
  const todo = jobs.filter((job) => {
    const source = sourceOf(job);
    if (FORCE && !LOCAL) return true;
    if (LOCAL) return FORCE ? source !== "gemini" : source === null;
    return source !== "gemini";
  });
  console.log(`${jobs.length} câu có nút Nghe, ${todo.length} câu cần tạo file (${LOCAL ? "giọng Windows" : "Gemini"}).`);

  let done = 0;
  let stoppedEarly = false;
  for (const job of todo) {
    done += 1;
    console.log(`[${done}/${todo.length}] ${job.text}`);
    const name = path.basename(job.file);
    try {
      if (LOCAL) {
        synthesizeWindows(job.text, job.file);
        sources[name] = "windows";
      } else {
        const { wav, seconds } = await synthesize(job.text);
        convert(wav, job.file, false);
        sources[name] = "gemini";
        console.log(`   xong (${seconds.toFixed(1)} giây)`);
      }
      saveSources(sources);
      console.log(`   ${name}: ${Math.round(fs.statSync(job.file).size / 1024)} KB`);
    } catch (error) {
      if (error instanceof QuotaExhausted) {
        console.log(`Dừng: ${error.message}. Những file đã tạo vẫn giữ nguyên; chạy lại vào ngày mai để làm tiếp.`);
        stoppedEarly = true;
        break;
      }
      throw error;
    }
  }

  // Xoá file mồ côi (câu đã đổi nội dung).
  const keep = new Set(jobs.map((job) => path.basename(job.file)));
  for (const name of fs.readdirSync(OUT_DIR)) {
    if (name.endsWith(".mp3") && !keep.has(name)) {
      fs.rmSync(path.join(OUT_DIR, name));
      delete sources[name];
      console.log(`đã xoá file không còn dùng: ${name}`);
    }
  }
  saveSources(sources);
  const remaining = jobs.filter((job) => sourceOf(job) !== "gemini").length;
  console.log(stoppedEarly ? "Chưa xong." : "Hoàn tất.", remaining ? `${remaining} file còn dùng giọng Windows tạm thời.` : "Tất cả file dùng giọng Gemini.");
})().catch((error) => {
  console.error("LỖI:", error.message);
  process.exit(1);
});
