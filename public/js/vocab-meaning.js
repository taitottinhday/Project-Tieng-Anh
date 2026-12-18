// Tách ô "nghĩa" của từ vựng thành: nghĩa, câu ví dụ tiếng Anh, câu dịch tiếng Việt.
// Giáo viên hay dán cả ví dụ vào cùng ô nghĩa: "Sắp xếp The chairs have been arranged in rows Những chiếc ghế được xếp thành hàng".
// Dùng chung cho trình duyệt (window.VocabMeaning) và máy chủ/kiểm thử (require).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.VocabMeaning = factory();
}(typeof self !== 'undefined' ? self : this, function () {
    var VI_DIACRITIC = /[àáảãạăắằẳẵặâấầẩẫậèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵđ]/i;
    var EXAMPLE_MARK = /(?:^|\s)(?:Ex|Eg|e\.g|VD|Ví dụ)\s*[:.]\s*/i;
    // Từ mở đầu câu tiếng Việt nhưng không có dấu, dễ bị nhầm là tiếng Anh.
    var VI_STARTERS = { Anh: 1, Ba: 1, Em: 1 };

    var clean = function (value) { return String(value == null ? '' : value).normalize('NFC').replace(/\s+/g, ' ').trim(); };
    var isEnglishToken = function (token) { return /^[A-Za-z0-9'’".,!?;:()\-]+$/.test(token); };
    var trimGloss = function (text) { return text.replace(/[,;:\s]+$/u, ''); };

    // Chỗ bắt đầu câu ví dụ tiếng Anh trong ô nghĩa (chỉ số token), hoặc -1.
    // Câu thật có chữ thường ("A woman is..."); "IT Support Team" chỉ là tên riêng nằm trong nghĩa.
    function exampleStart(tokens) {
        for (var i = 1; i + 2 < tokens.length; i += 1) {
            var chunk = tokens.slice(i, i + 3);
            if (/^[A-Z][A-Za-z'’-]*$/.test(tokens[i]) && chunk.every(isEnglishToken) && chunk.some(function (token) { return /^[a-z][a-z'’-]*[,.]?$/.test(token); })) return i;
        }
        return -1;
    }

    // Ví dụ chỉ có tiếng Việt dán liền sau nghĩa: "Điều chỉnh Một vị khách đang với lấy ... Một nhóm nhạc đang điều chỉnh ...".
    // Mỗi câu bắt đầu bằng chữ viết hoa (hoặc số) đứng ngay sau một chữ thường, và có động từ chỉ hành động (đang/đã/được/bị).
    // Nghĩa nhiều từ loại ("Nguyên nhân (N), Gây ra (V)"), nghĩa có dấu / ; , và câu hỏi trắc nghiệm không bị tách.
    var VI_ACTION = /^(đang|đã|được|bị)$/i;
    var viStartAt = function (tokens, i) {
        var token = tokens[i];
        var previous = tokens[i - 1];
        if (!/^(\d+|\p{Lu}\p{Ll}*)$/u.test(token)) return false;
        if (!/^\(?\p{Ll}+\)?$/u.test(previous)) return false;
        for (var k = i + 1; k < tokens.length && k <= i + 6; k += 1) if (VI_ACTION.test(tokens[k])) return tokens.length - i >= 5;
        return false;
    };
    function viSentences(tokens) {
        var starts = [];
        for (var i = 1; i < tokens.length; i += 1) if (viStartAt(tokens, i)) starts.push(i);
        if (!starts.length || starts[0] > 12) return null;
        var sentences = [];
        for (var s = 0; s < starts.length; s += 1) sentences.push(tokens.slice(starts[s], s + 1 < starts.length ? starts[s + 1] : tokens.length).join(' '));
        return { gloss: tokens.slice(0, starts[0]).join(' '), sentences: sentences };
    }

    // "The chairs ... rows Những chiếc ghế ..." → câu Anh, câu Việt. Câu Việt bắt đầu ở từ đầu tiên có dấu tiếng Việt.
    function splitExample(text) {
        var tokens = clean(text).split(' ').filter(Boolean);
        var j = -1;
        for (var k = 0; k < tokens.length; k += 1) {
            if (VI_DIACRITIC.test(tokens[k])) { j = k; break; }
        }
        if (j < 0) return { en: tokens.join(' '), vi: '' };
        // "… containers 1 người phụ nữ …", "… rows Anh ấy …": số và từ mở đầu không dấu thuộc về câu Việt.
        while (j > 1 && (/^\d+$/.test(tokens[j - 1]) || VI_STARTERS[tokens[j - 1]] === 1)) j -= 1;
        return { en: tokens.slice(0, j).join(' '), vi: tokens.slice(j).join(' ') };
    }

    // split(meaning, example?) → { gloss, en, vi }. `example` là cột ví dụ riêng nếu từ đó có.
    function split(meaning, example) {
        var text = clean(meaning);
        var gloss = text;
        var rest = '';
        var mark = EXAMPLE_MARK.exec(text);
        if (mark) {
            gloss = text.slice(0, mark.index);
            rest = text.slice(mark.index + mark[0].length);
        } else {
            var tokens = text.split(' ');
            var at = exampleStart(tokens);
            var vi = at < 0 ? viSentences(tokens) : null;
            if (vi && !/^[a-e]\.(\s|$)/i.test(vi.gloss)) {
                return { gloss: trimGloss(vi.gloss) || text, en: '', vi: vi.sentences.join('\n') };
            }
            if (at > 0) {
                var head = tokens.slice(0, at).join(' ');
                var tail = tokens.slice(at).join(' ');
                // Toàn tiếng Anh ("b. Differences of social systems…", định nghĩa tiếng Anh) thì không phải nghĩa + ví dụ: giữ nguyên.
                // Phương án trắc nghiệm ("d. Britain had carried out … Đúng") cũng không phải nghĩa + ví dụ.
                if (!/^[a-e]\.(\s|$)/i.test(head) && (VI_DIACRITIC.test(head) || VI_DIACRITIC.test(tail))) {
                    gloss = head;
                    rest = tail;
                }
            }
        }
        var explicit = clean(example);
        var parts = splitExample(explicit || rest);
        return { gloss: trimGloss(gloss) || text, en: parts.en, vi: parts.vi };
    }

    return { split: split, splitExample: splitExample };
}));
