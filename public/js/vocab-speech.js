// Đọc mẫu từ tiếng Anh. Dùng chung cho trang danh sách, học từ vựng và kiểm tra.
//
// Cách đọc: xin máy chủ một file âm thanh thật (giọng AI, phát bằng thẻ <audio>, chạy được cả khi iPhone gạt im lặng)
// rồi phát. Máy chủ chưa sẵn sàng hoặc mạng lỗi thì dùng giọng có sẵn của máy (speechSynthesis).
// File này cũng được máy chủ nạp để dùng chung đúng một cách làm sạch chữ cần đọc.
(() => {
    // Phần tiếng Anh cần đọc: bỏ phiên âm, từ loại, "+ N"; "sb" đọc là somebody; "a = b" là hai cách nói.
    const IPA = /(^|[\s(])(?:\/[^/\s](?:[^/]*[^/\s])?\/|\[[^\]]+\])(?=$|[\s)=,.;~])/g;
    const POS_ONLY = /^(?:n|v|vt|vi|a|adj|adv|prep|conj|pron|det|phr|phrv|phrase|phrasal|idiom|num|noun|verb|adjective|adverb|np|vp)$/i;
    function spokenVariants(term) {
        const text = term.normalize('NFC').split('≠')[0]
            .replace(IPA, '$1 ')
            .replace(/\(([^()]*)\)/g, (whole, inside) => {
                const parts = inside.split(/[\s,./&+;-]+/).filter(Boolean);
                const english = /^[a-z' ,-]+$/i.test(inside.trim()) && !parts.every((part) => POS_ONLY.test(part));
                return english ? ` ${inside} ` : ' ';
            })
            .replace(/\+\s*to\s+v(?:-?ing)?\b/gi, ' to ')
            .replace(/\+\s*(?:v-?ing|n|v|adj|o|s)\b/gi, ' ')
            .replace(/\+/g, ' ')
            .replace(/(^|[^\p{L}])(?:sb|smb|s\.o\.?)(?=$|[^\p{L}])/giu, '$1somebody')
            .replace(/(^|[^\p{L}])(?:sth|smt|s\.t\.?)(?=$|[^\p{L}])/giu, '$1something');
        const variants = text.split(/[=~]/)
            .map((part) => part.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim())
            .filter((part) => /[a-z]/i.test(part));
        return variants.length ? variants : [term];
    }
    const spokenText = (term) => spokenVariants(String(term)).join(', ').replace(/\//g, ', ');

    if (typeof window === 'undefined' || typeof document === 'undefined') {
        if (typeof module !== 'undefined' && module.exports) module.exports = { spokenVariants, spokenText };
        return;
    }

    const hasSpeech = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
    const hasAudio = typeof Audio !== 'undefined';
    const canSpeak = hasSpeech || hasAudio;

    const remembered = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    const remember = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
    const prefs = {
        accent: remembered('vocab-accent') === 'en-GB' ? 'en-GB' : 'en-US',
        auto: remembered('vocab-auto-read') !== 'off',
    };

    const here = document.currentScript && document.currentScript.src;
    const endpoint = (() => {
        try { return new URL('../vocab/api/tts', here).href; } catch { return '/vocab/api/tts'; }
    })();

    /* ---------- Thông báo nhỏ ---------- */

    let note = null;
    let noteTimer = null;
    function showNote(message, ms) {
        if (!document.body) return;
        if (!note) {
            note = document.createElement('div');
            note.setAttribute('role', 'status');
            note.style.cssText = 'position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);'
                + 'max-width:min(92vw,420px);padding:9px 14px;border-radius:999px;background:rgba(20,28,45,.92);color:#fff;'
                + 'font:600 13px/1.35 system-ui,-apple-system,sans-serif;text-align:center;z-index:2147483000;pointer-events:none;';
            document.body.append(note);
        }
        note.textContent = message;
        note.hidden = false;
        clearTimeout(noteTimer);
        if (ms) noteTimer = setTimeout(hideNote, ms);
    }
    function hideNote() {
        clearTimeout(noteTimer);
        if (note) note.hidden = true;
    }

    /* ---------- Giọng có sẵn của máy (dự phòng) ---------- */

    // Mỗi máy có vài giọng tiếng Anh, giọng đứng đầu danh sách thường là giọng máy cũ: chọn giọng tự nhiên nhất.
    function bestVoice(accent) {
        const score = (voice) => {
            let points = voice.lang.replace('_', '-').toLowerCase() === accent.toLowerCase() ? 100 : 0;
            if (/natural|neural|premium|enhanced|siri/i.test(voice.name)) points += 30;
            else if (/google/i.test(voice.name)) points += 20;
            else if (/samantha|daniel|karen|moira|serena/i.test(voice.name)) points += 10;
            if (/albert|bad news|bahh|bells|boing|bubbles|cellos|wobble|good news|jester|organ|superstar|trinoids|whisper|zarvox|fred|junior|ralph|grandma|grandpa/i.test(voice.name)) points -= 60;
            return points;
        };
        return speechSynthesis.getVoices().filter((voice) => /^en/i.test(voice.lang)).sort((a, b) => score(b) - score(a))[0] || null;
    }
    if (hasSpeech) speechSynthesis.getVoices(); // Chrome nạp danh sách giọng ở lần hỏi đầu.

    let fallbackHinted = false;
    function speakWithDevice(term, rate) {
        if (!hasSpeech) {
            showNote('Máy này chưa phát được giọng đọc.', 3500);
            return;
        }
        const utterance = new SpeechSynthesisUtterance(spokenText(term));
        utterance.lang = prefs.accent;
        utterance.rate = rate;
        const voice = bestVoice(prefs.accent);
        if (voice) utterance.voice = voice;
        // Chỉ huỷ khi đang có gì đó đọc dở: huỷ rồi đọc ngay trên iOS/Chrome đôi khi làm lượt mới bị nuốt mất.
        const busy = speechSynthesis.speaking || speechSynthesis.pending;
        if (busy) speechSynthesis.cancel();
        setTimeout(() => {
            if (speechSynthesis.paused) speechSynthesis.resume();
            speechSynthesis.speak(utterance);
        }, busy ? 60 : 0);
        if (!fallbackHinted) {
            fallbackHinted = true;
            showNote('Đang dùng giọng có sẵn của máy. Nếu không nghe thấy, hãy tăng âm lượng và gạt nút im lặng.', 5000);
        }
    }

    /* ---------- File âm thanh từ máy chủ ---------- */

    const SILENT = 'data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    let player = null;
    let serverPausedUntil = 0; // máy chủ báo chưa có giọng (503) hoặc đang giới hạn (429): tạm dùng giọng của máy
    let token = 0;

    function getPlayer() {
        if (!player) {
            player = new Audio();
            player.preload = 'auto';
            player.setAttribute('playsinline', '');
            try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
        }
        return player;
    }

    // iPhone chỉ cho phát tiếng khi thẻ audio đã được "mở khoá" bằng một lần chạm của người dùng.
    // Mở khoá ở lần chạm đầu tiên trên trang, sau đó phát tự động (tự đọc khi sang thẻ mới) mới hoạt động.
    if (hasAudio) {
        const events = ['pointerdown', 'touchend', 'click', 'keydown'];
        const unlock = () => {
            events.forEach((name) => document.removeEventListener(name, unlock, true));
            const audio = getPlayer();
            if (audio.src) return; // đã có tiếng thật được nạp rồi
            audio.src = SILENT;
            const started = audio.play();
            if (started && started.then) {
                started.then(() => { if (audio.src === SILENT) audio.pause(); }).catch(() => {});
            }
        };
        events.forEach((name) => document.addEventListener(name, unlock, true));
    }

    const clips = new Map(); // "giọng|chữ" -> Promise<blob URL>
    const MAX_CLIPS = 48;

    // prefetch: chỉ hỏi kho có sẵn chưa (không tốn lượt tạo mới); chưa có thì máy chủ tự xếp hàng tạo sẵn.
    function clipFor(term, prefetch = false) {
        const key = `${prefs.accent}|${term}`;
        if (clips.has(key)) return clips.get(key);
        const request = (async () => {
            const control = new AbortController();
            const timer = setTimeout(() => control.abort(), 15000);
            try {
                const response = await fetch(`${endpoint}?term=${encodeURIComponent(term)}&accent=${prefs.accent}${prefetch ? '&prefetch=1' : ''}`, {
                    credentials: 'same-origin',
                    signal: control.signal,
                });
                if (response.status === 503) serverPausedUntil = Date.now() + 5 * 60 * 1000; // chưa bật giọng đọc: khỏi hỏi lại
                if (!response.ok || response.status === 202) throw new Error(`tts ${response.status}`);
                const blob = await response.blob();
                if (!blob.size) throw new Error('tts empty');
                return URL.createObjectURL(blob);
            } finally {
                clearTimeout(timer);
            }
        })();
        clips.set(key, request);
        request.catch(() => { if (clips.get(key) === request) clips.delete(key); });
        while (clips.size > MAX_CLIPS) {
            const oldest = clips.keys().next().value;
            const gone = clips.get(oldest);
            clips.delete(oldest);
            gone.then((url) => { if (!player || player.src !== url) URL.revokeObjectURL(url); }).catch(() => {});
        }
        return request;
    }

    const serverUsable = () => hasAudio && Date.now() >= serverPausedUntil;

    function stop() {
        token += 1;
        hideNote();
        if (player) player.pause();
        if (hasSpeech && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    }

    function say(term, rate = 0.95) {
        if (!canSpeak || !term) return Promise.resolve();
        const mine = token += 1;
        if (player) player.pause();
        if (hasSpeech && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
        if (!serverUsable()) {
            speakWithDevice(term, rate);
            return Promise.resolve();
        }
        const speed = rate < 0.8 ? 0.65 : 1;
        const waiting = setTimeout(() => { if (mine === token) showNote('Đang tải giọng đọc…'); }, 250);
        return clipFor(term).then(async (url) => {
            clearTimeout(waiting);
            if (mine !== token) return;
            hideNote();
            const audio = getPlayer();
            audio.pause();
            audio.src = url;
            audio.defaultPlaybackRate = speed;
            audio.playbackRate = speed;
            audio.preservesPitch = true;
            audio.webkitPreservesPitch = true;
            try {
                await audio.play();
            } catch (error) {
                if (mine !== token) return;
                if (error && error.name === 'NotAllowedError') showNote('Chạm vào nút 🔊 để nghe.', 3000);
                else speakWithDevice(term, rate);
            }
        }).catch(() => {
            clearTimeout(waiting);
            if (mine !== token) return;
            hideNote();
            speakWithDevice(term, rate);
        });
    }

    // Tải trước giọng đọc của vài từ sắp tới (chỉ lấy loại đã có sẵn trên máy chủ) để bấm là nghe ngay. Chưa có thì bỏ qua.
    let preloading = Promise.resolve();
    function preload(terms) {
        if (!serverUsable()) return;
        for (const term of terms || []) {
            if (!term) continue;
            preloading = preloading.then(() => (serverUsable() ? clipFor(term, true) : null)).catch(() => {});
        }
    }

    window.VocabSpeech = { canSpeak, prefs, remember, spokenVariants, say, stop, preload };
})();
