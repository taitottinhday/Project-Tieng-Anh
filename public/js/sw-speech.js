// Nghe câu tiếng Anh ở phần Speaking & Writing: bài học (mẫu câu), phòng luyện, phòng thi, xem lại bài.
//
// Thứ tự ưu tiên:
//  1. File âm thanh thật (mp3 của mẫu câu, file câu hỏi của đề) phát bằng thẻ <audio>. Thẻ này chạy được cả khi iPhone gạt im lặng
//     và không phụ thuộc máy có giọng đọc hay không.
//  2. Giọng đọc có sẵn của máy (speechSynthesis) khi chưa có file, hoặc file lỗi. Văn bản dài được cắt theo câu vì Chrome hay ngắt giữa chừng
//     ở khoảng 15 giây; giọng được chọn tay (giọng tự nhiên nhất) vì giọng mặc định của máy thường là giọng tiếng Việt.
//  3. Không phát được gì thì báo rõ lý do thường gặp, thay vì im lặng.
(() => {
    'use strict';
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const hasAudio = typeof Audio !== 'undefined';
    const hasSpeech = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
    const canSpeak = hasAudio || hasSpeech;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    /* ---------- Thông báo nhỏ ---------- */

    let note = null;
    let noteTimer = null;
    function showNote(message, ms) {
        if (!document.body) return;
        if (!note) {
            note = document.createElement('div');
            note.setAttribute('role', 'status');
            note.style.cssText = 'position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);'
                + 'max-width:min(92vw,440px);padding:9px 14px;border-radius:16px;background:rgba(20,28,45,.94);color:#fff;'
                + 'font:600 13px/1.4 system-ui,-apple-system,sans-serif;text-align:center;z-index:2147483000;pointer-events:none;';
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

    /* ---------- Giọng đọc có sẵn của máy ---------- */

    function bestVoice(lang) {
        const score = (voice) => {
            let points = voice.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 100 : 0;
            if (/natural|neural|premium|enhanced|siri/i.test(voice.name)) points += 30;
            else if (/google/i.test(voice.name)) points += 20;
            else if (/samantha|daniel|karen|moira|serena|zira|aria|jenny/i.test(voice.name)) points += 10;
            if (/albert|bad news|bahh|bells|boing|bubbles|cellos|wobble|good news|jester|organ|superstar|trinoids|whisper|zarvox|fred|junior|ralph|grandma|grandpa/i.test(voice.name)) points -= 60;
            return points;
        };
        return speechSynthesis.getVoices().filter((voice) => /^en/i.test(voice.lang)).sort((a, b) => score(b) - score(a))[0] || null;
    }
    if (hasSpeech) {
        speechSynthesis.getVoices(); // Chrome chỉ nạp danh sách giọng ở lần hỏi đầu tiên.
        if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', () => {});
    }

    // Cắt theo câu, mỗi đoạn không quá ~220 ký tự.
    function chunksOf(text) {
        const sentences = String(text).replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [];
        const out = [];
        let line = '';
        for (const sentence of sentences) {
            if (line && (line + sentence).length > 220) { out.push(line.trim()); line = ''; }
            line += sentence;
        }
        if (line.trim()) out.push(line.trim());
        return out.length ? out : [String(text).trim()];
    }

    let speechToken = 0;
    // Resolve true nếu máy thật sự bắt đầu đọc (có sự kiện start), false nếu không có giọng/bị chặn.
    function speakDevice(text, rate = 0.95) {
        return new Promise((resolve) => {
            const clean = String(text || '').replace(/_{2,}(ing)?/g, '...').trim();
            if (!hasSpeech || !clean) return resolve(false);
            const mine = (speechToken += 1);
            const parts = chunksOf(clean);
            let started = false;
            let over = false;
            let noStart = null;
            let hardStop = null;
            const finish = () => {
                if (over) return;
                over = true;
                clearTimeout(noStart);
                clearTimeout(hardStop);
                resolve(started);
            };
            const speakPart = (index) => {
                try {
                    speakOne(index);
                } catch (error) {
                    finish();
                }
            };
            const speakOne = (index) => {
                if (over || mine !== speechToken) return finish();
                if (index >= parts.length) return finish();
                const utterance = new SpeechSynthesisUtterance(parts[index]);
                utterance.lang = 'en-US';
                utterance.rate = rate;
                try {
                    const voice = bestVoice('en-US');
                    if (voice) utterance.voice = voice;
                } catch (error) { /* dùng giọng mặc định của máy */ }
                utterance.onstart = () => { started = true; clearTimeout(noStart); };
                utterance.onend = () => speakPart(index + 1);
                utterance.onerror = (event) => {
                    // "canceled"/"interrupted" là do mình huỷ để đọc câu khác: dừng hẳn, không đọc tiếp.
                    if (event && (event.error === 'canceled' || event.error === 'interrupted')) return finish();
                    return finish();
                };
                // Chỉ huỷ khi đang có gì đó đọc dở: huỷ rồi đọc ngay trên Chrome/iOS đôi khi làm lượt mới bị nuốt mất.
                const busy = speechSynthesis.speaking || speechSynthesis.pending;
                if (busy && index === 0) speechSynthesis.cancel();
                setTimeout(() => {
                    if (over || mine !== speechToken) return finish();
                    try {
                        if (speechSynthesis.paused) speechSynthesis.resume();
                        speechSynthesis.speak(utterance);
                    } catch (error) {
                        finish();
                    }
                }, busy && index === 0 ? 60 : 0);
            };
            noStart = setTimeout(() => { if (!started) { try { speechSynthesis.cancel(); } catch (error) { /* bỏ qua */ } finish(); } }, 3000);
            hardStop = setTimeout(finish, 8000 + clean.length * 120);
            speakPart(0);
        });
    }

    /* ---------- File âm thanh ---------- */

    // Một thẻ <audio> dùng chung. iPhone chỉ cho phát khi thẻ đã được "mở khoá" bằng một lần chạm của người dùng;
    // mở khoá ngay lần chạm đầu tiên thì các lần phát sau (tự đọc câu hỏi khi đang làm bài) mới chạy được.
    let player = null;
    function silentUrl() {
        const rate = 8000;
        const samples = 800;
        const buffer = new ArrayBuffer(44 + samples * 2);
        const view = new DataView(buffer);
        const text = (offset, value) => { for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i)); };
        text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVEfmt ');
        view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
        view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
        text(36, 'data'); view.setUint32(40, samples * 2, true);
        return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    }
    function getPlayer() {
        if (!player) {
            player = new Audio();
            player.preload = 'auto';
            player.setAttribute('playsinline', '');
            try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (error) { /* bỏ qua */ }
        }
        return player;
    }
    if (hasAudio) {
        const events = ['pointerdown', 'touchend', 'click', 'keydown'];
        const unlock = () => {
            events.forEach((name) => document.removeEventListener(name, unlock, true));
            const audio = getPlayer();
            if (audio.src) return;
            try {
                const silent = silentUrl();
                audio.src = silent;
                const started = audio.play();
                // Chỉ dừng nếu thẻ vẫn đang giữ đoạn im lặng: nếu người dùng đã bấm Nghe thì không được cắt ngang file thật.
                if (started && started.then) started.then(() => { if (audio.src === silent) audio.pause(); }).catch(() => {});
            } catch (error) { /* bỏ qua */ }
        };
        events.forEach((name) => document.addEventListener(name, unlock, true));
    }

    // Resolve true khi phát xong (hoặc đã phát được), false nếu file không phát được.
    let fileToken = 0;
    function playFile(src) {
        return new Promise((resolve) => {
            if (!hasAudio || !src) return resolve(false);
            const mine = (fileToken += 1);
            const audio = getPlayer();
            audio.pause();
            let over = false;
            let timer = null;
            const finish = (heard) => {
                if (over) return;
                over = true;
                clearTimeout(timer);
                audio.onplaying = null;
                audio.onended = null;
                audio.onerror = null;
                resolve(heard);
            };
            audio.onended = () => finish(true);
            audio.onerror = () => finish(false);
            audio.onplaying = () => {
                clearTimeout(timer);
                const seconds = Number.isFinite(audio.duration) ? audio.duration : 120;
                timer = setTimeout(() => finish(true), seconds * 1000 + 5000);
            };
            timer = setTimeout(() => { if (mine === fileToken) audio.pause(); finish(false); }, 9000);
            audio.src = src;
            audio.currentTime = 0;
            const started = audio.play();
            if (started && started.catch) started.catch(() => finish(false));
            // Phát file khác (hoặc dừng) thì lượt này kết thúc, không treo.
            const watch = setInterval(() => {
                if (over) return clearInterval(watch);
                if (mine !== fileToken) { clearInterval(watch); finish(false); }
            }, 150);
        });
    }

    let sayId = 0;
    function stop() {
        sayId += 1;
        fileToken += 1;
        speechToken += 1;
        hideNote();
        if (player) { try { player.pause(); } catch (error) { /* bỏ qua */ } }
        if (hasSpeech && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    }

    // Đọc một đoạn: ưu tiên file, không được thì giọng của máy.
    // Trả về true nếu nghe được, false nếu không phát được gì, null nếu bị lượt khác (hoặc nút Dừng) thay thế giữa chừng.
    async function say({ src, text, rate }) {
        stop();
        const mine = sayId;
        let heard = false;
        if (src) heard = await playFile(src);
        if (mine !== sayId) return null;
        if (!heard && text) heard = await speakDevice(text, rate);
        if (mine !== sayId) return null;
        return heard;
    }

    const HINT = 'Không phát được âm thanh. Hãy tăng âm lượng, gạt nút im lặng (iPhone) hoặc bật loa rồi thử lại.';

    // Gắn nút "Nghe": bấm lần nữa để dừng. Nút đổi chữ thành "Dừng" trong lúc phát.
    let active = null;
    function bind(button, options = {}) {
        if (!button || !canSpeak) return;
        button.addEventListener('click', async () => {
            if (options.before && options.before() === false) return;
            if (active && active.button === button) {
                stop();
                active.reset();
                active = null;
                return;
            }
            if (active) { stop(); active.reset(); active = null; }
            const label = button.textContent;
            const reset = () => { button.textContent = label; button.removeAttribute('aria-pressed'); };
            const mine = { button, reset };
            active = mine;
            button.textContent = '⏹ Dừng';
            button.setAttribute('aria-pressed', 'true');
            let heard = false;
            try {
                heard = await say({
                    src: typeof options.src === 'function' ? options.src() : options.src,
                    text: typeof options.text === 'function' ? options.text() : options.text,
                    rate: options.rate,
                });
            } catch (error) {
                heard = false;
            }
            if (active !== mine) return; // đã bấm dừng hoặc sang nút khác
            reset();
            active = null;
            if (heard === false) showNote(HINT, 6000);
        });
    }

    window.SwSpeech = { canSpeak, hasSpeech, hasAudio, bind, say, playFile, speak: speakDevice, stop, showNote, hideNote, hint: HINT, sleep };
})();
