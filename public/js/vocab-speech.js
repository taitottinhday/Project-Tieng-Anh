// Đọc mẫu từ tiếng Anh bằng giọng có sẵn trên máy. Dùng chung cho trang danh sách và trang học từ vựng.
(() => {
    const canSpeak = 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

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

    const remembered = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    const remember = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
    const prefs = {
        accent: remembered('vocab-accent') === 'en-GB' ? 'en-GB' : 'en-US',
        auto: remembered('vocab-auto-read') !== 'off',
    };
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
    if (canSpeak) speechSynthesis.getVoices(); // Chrome nạp danh sách giọng ở lần hỏi đầu.

    function say(term, rate = 0.95) {
        if (!canSpeak) return;
        speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(spokenVariants(term).join(', ').replace(/\//g, ', '));
        utterance.lang = prefs.accent;
        utterance.rate = rate;
        const voice = bestVoice(prefs.accent);
        if (voice) utterance.voice = voice;
        speechSynthesis.speak(utterance);
    }

    window.VocabSpeech = { canSpeak, prefs, remember, spokenVariants, say };
})();
