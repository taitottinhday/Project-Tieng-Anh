/**
 * TOEIC Speaking & Writing: cấu trúc đề + kho đề có sẵn.
 *
 * Nguồn nội dung:
 *  - Thời gian, số câu, tiêu chí: ETS "TOEIC Speaking & Writing Sample Tests" (ETS_PDF bên dưới).
 *  - Đoạn đọc to: trích nguyên văn từ nps.gov / nasa.gov (tài liệu chính phủ Mỹ, public domain).
 *  - Đề nêu ý kiến / essay: trích nguyên văn từ NAEP 2007 Grade 12 Sample Questions (NCES, public domain).
 *  - Ảnh: Wikimedia Commons, tác giả và giấy phép nằm trong public/sw/images/credits.json.
 */
const credits = require("../../../public/sw/images/credits.json");
const { buildFullTests } = require("./fullTests");

const ETS_PDF = "https://www.ets.org/pdfs/toeic/toeic-speaking-writing-sample-tests.pdf";

const TASKS = {
  read_aloud: { skill: "speaking", group: "read-aloud", prep: 45, answer: 45, maxScore: 3 },
  describe_picture: { skill: "speaking", group: "describe-picture", prep: 45, answer: 30, maxScore: 3 },
  respond_short: { skill: "speaking", group: "respond-questions", prep: 3, answer: 15, maxScore: 3, speak: true },
  respond_long: { skill: "speaking", group: "respond-questions", prep: 3, answer: 30, maxScore: 3, speak: true },
  info_short: { skill: "speaking", group: "respond-information", read: 45, prep: 3, answer: 15, maxScore: 3, speak: true, hidePrompt: true },
  info_long: { skill: "speaking", group: "respond-information", read: 45, prep: 3, answer: 30, maxScore: 3, speak: true, hidePrompt: true, playTwice: true },
  opinion: { skill: "speaking", group: "express-opinion", prep: 45, answer: 60, maxScore: 5, speak: true },
  write_sentence: { skill: "writing", group: "write-sentence", minutes: 8, sharedTimer: true, maxScore: 3 },
  email: { skill: "writing", group: "respond-request", minutes: 10, maxScore: 4 },
  essay: { skill: "writing", group: "opinion-essay", minutes: 30, maxScore: 5, minWords: 300 },
};

const GROUPS = [
  { slug: "read-aloud", skill: "speaking", range: "Câu 1–2", title: "Read a text aloud", titleVi: "Đọc to đoạn văn", etsPage: 4 },
  { slug: "describe-picture", skill: "speaking", range: "Câu 3–4", title: "Describe a picture", titleVi: "Mô tả bức tranh", etsPage: 4 },
  { slug: "respond-questions", skill: "speaking", range: "Câu 5–7", title: "Respond to questions", titleVi: "Trả lời câu hỏi", etsPage: 5 },
  { slug: "respond-information", skill: "speaking", range: "Câu 8–10", title: "Respond to questions using information provided", titleVi: "Trả lời dựa trên thông tin cho sẵn", etsPage: 6 },
  { slug: "express-opinion", skill: "speaking", range: "Câu 11", title: "Express an opinion", titleVi: "Trình bày quan điểm", etsPage: 7 },
  { slug: "write-sentence", skill: "writing", range: "Câu 1–5", title: "Write a sentence based on a picture", titleVi: "Viết câu theo tranh", etsPage: 9 },
  { slug: "respond-request", skill: "writing", range: "Câu 6–7", title: "Respond to a written request", titleVi: "Trả lời email", etsPage: 10 },
  { slug: "opinion-essay", skill: "writing", range: "Câu 8", title: "Write an opinion essay", titleVi: "Viết bài luận nêu quan điểm", etsPage: 11 },
];

const STANDARD = {
  speaking: [
    "read_aloud", "read_aloud", "describe_picture", "describe_picture",
    "respond_short", "respond_short", "respond_long",
    "info_short", "info_short", "info_long", "opinion",
  ],
  writing: [
    "write_sentence", "write_sentence", "write_sentence", "write_sentence", "write_sentence",
    "email", "email", "essay",
  ],
};

const NPS = "National Park Service (public domain)";
const NASA = "NASA (public domain)";
const passages = [
  ["The National Park Service strongly encourages you to purchase ferry tickets in advance of the day you plan to visit. Statue City Cruises is the ONLY AUTHORIZED ticket seller for Statue of Liberty National Monument and Ellis Island and the only ferries that bring visitors to the islands.", NPS, "https://www.nps.gov/stli/planyourvisit/index.htm"],
  ["The Washington Monument stands at the center of the National Mall as a tribute to George Washington, commander of the Continental Army and the first President of the United States. Rising more than 555 feet above Washington, DC, the monument offers panoramic views of the nation’s capital and remains one of the most recognizable landmarks in the country.", NPS, "https://www.nps.gov/wamo/planyourvisit/index.htm"],
  ["The Zion Canyon Line (marked with green signs) provides service in Zion Canyon. This route serves 9 locations inside the park. Stops include popular destinations such as Zion Canyon Visitor Center, Zion Lodge, and trailheads for hikes such as Emerald Pools, Scout Lookout, Angels Landing, Weeping Rock, and the Narrows.", NPS, "https://www.nps.gov/zion/planyourvisit/zion-canyon-shuttle-system.htm"],
  ["Webb is the largest and most complex observatory ever sent to space, serving thousands of astronomers worldwide. It studies every phase in the history of our Universe, ranging from the first luminous glows after the Big Bang, to the formation of solar systems capable of supporting life on planets like Earth, to the evolution of our own Solar System.", NASA, "https://science.nasa.gov/mission/webb/"],
  ["Winter season features fewer crowds, snow-covered landscapes, and unique travel experiences, though access is restricted and only a few facilities remain. Most roads are closed to regular vehicles in the winter. If you are on the road between the North and Northeast entrances—the only road open year-round to regular vehicles—drive carefully on snow and ice.", NPS, "https://www.nps.gov/yell/planyourvisit/index.htm"],
  ["Throughout the history of science, revolutionary instruments propel our understanding with their landmark discoveries. The Hubble Space Telescope is a testament to that concept. Its design, technology and serviceability have made it one of NASA's most transformative observatories. From determining the atmospheric composition of planets around other stars to discovering dark energy, Hubble has changed humanity's understanding of the universe.", NASA, "https://science.nasa.gov/mission/hubble/"],
  ["Be mindful of the time you board the shuttle back to the Zion Canyon Visitor Center at the end of the day. You should not wait for the last shuttle of the day. If the last shuttle is full, or if you miss the last shuttle, you may have to walk nine miles back to the Zion Canyon Visitor Center.", NPS, "https://www.nps.gov/zion/planyourvisit/zion-canyon-shuttle-system.htm"],
  ["There are several theories about our Moon’s formation, but almost all share this point in common. Our early solar system was the scene of violent smashups that could end in obliteration or new, larger objects. Those mashed-together objects make up the planets, moons, asteroids and other solar system objects we know today.", NASA, "https://science.nasa.gov/moon/"],
  ["General Admission: This ticket is our most widely available ticket. Visitors will have access to both islands, including entry to both the Statue of Liberty Museum and the Ellis Island National Museum of Immigration. This is the only ticket available when crown and pedestal reservations are sold out. General Admission tickets do not include access inside the statue or pedestal.", NPS, "https://www.nps.gov/stli/planyourvisit/index.htm"],
  ["Mars remains our horizon goal for human exploration because it is one of the only other places we know in the solar system where life may have existed. What we learn about the Red Planet will tell us more about our Earth’s past and future, and may help answer whether life exists beyond our home planet.", NASA, "https://science.nasa.gov/mars/"],
];

function photo(name) {
  const credit = credits[name];
  return {
    image: `/sw/images/${name}.jpg`,
    source: { name: `Ảnh: ${credit.author} · ${credit.license} · Wikimedia Commons`, url: credit.sourceUrl },
  };
}

function practiceSet(id, skill, title, description, questions) {
  return { id, kind: "practice", skill, title, description, external: false, questions };
}

const practiceTests = [];

for (let i = 0; i < passages.length; i += 2) {
  const set = i / 2 + 1;
  practiceTests.push(practiceSet(
    `read-aloud-${set}`, "speaking", `Đọc to đoạn văn — Bộ ${set}`,
    "2 đoạn văn thật từ National Park Service và NASA. 45 giây chuẩn bị, 45 giây đọc.",
    passages.slice(i, i + 2).map(([text, name, url], index) => ({
      no: index + 1, type: "read_aloud", text, source: { name, url },
    }))
  ));
}

[
  ["describe-fruit-stall", "describe-office-meeting"],
  ["describe-kitchen", "describe-classroom"],
  ["describe-bench", "describe-bicycle-repair"],
].forEach((names, index) => {
  practiceTests.push(practiceSet(
    `describe-picture-${index + 1}`, "speaking", `Mô tả bức tranh — Bộ ${index + 1}`,
    "2 ảnh đời thực. 45 giây chuẩn bị, 30 giây mô tả.",
    names.map((name, i) => ({ no: i + 3, type: "describe_picture", ...photo(name) }))
  ));
});

[
  [
    ["write-office-desk", "woman / computer"], ["write-newspaper", "man / read"],
    ["write-fruit-display", "fruit / display"], ["write-rain", "walk / rain"], ["write-food-stall", "man / behind"],
  ],
  [
    ["write-bike-wheel", "bicycle / repair"], ["write-students", "students / classroom"],
    ["write-two-men", "sit / under"], ["write-desk-group", "people / around"], ["write-seafood", "man / hold"],
  ],
].forEach((items, index) => {
  practiceTests.push(practiceSet(
    `write-sentence-${index + 1}`, "writing", `Viết câu theo tranh — Bộ ${index + 1}`,
    "5 ảnh, mỗi ảnh viết 1 câu có dùng cả hai từ cho sẵn. Tổng thời gian 8 phút.",
    items.map(([name, words], i) => ({ no: i + 1, type: "write_sentence", words, ...photo(name) }))
  ));
});

const NAEP = {
  name: "NAEP 2007 Grade 12 Sample Questions, U.S. Department of Education (public domain)",
  url: "https://nces.ed.gov/nationsreportcard/pdf/demo_booklet/sq-07-grade12_1.pdf",
};
const heroes = "Who are our heroes? The media attention given to celebrities suggests that these people are today's heroes. Yet ordinary people perform extraordinary acts of courage every day that go virtually unnoticed. Are these people the real heroes?";
const saveBookQuestion = "If you were told that you could save just one book for future generations, which book would you choose?";

practiceTests.push(
  practiceSet("opinion-heroes", "speaking", "Trình bày quan điểm — Who are our heroes?",
    "Câu hỏi nghị luận do NAEP công bố. 45 giây chuẩn bị, 60 giây nói.",
    [{ no: 11, type: "opinion", prompt: heroes, audio: "/sw/audio/opinion-heroes-q11.mp3", source: NAEP }]),
  practiceSet("opinion-save-a-book", "speaking", "Trình bày quan điểm — Save a book",
    "Câu hỏi do NAEP công bố. 45 giây chuẩn bị, 60 giây nói.",
    [{ no: 11, type: "opinion", prompt: saveBookQuestion, audio: "/sw/audio/opinion-save-a-book-q11.mp3", source: NAEP }]),
  practiceSet("essay-heroes", "writing", "Bài luận — Who are the heroes of today?",
    "Đề luận do NAEP công bố. 30 phút, nên viết từ 300 từ.",
    [{
      no: 8, type: "essay", source: NAEP,
      prompt: `${heroes}\n\nWrite an essay in which you define heroism and argue who you think our heroes really are—mass media stars, ordinary people, or maybe both. Be sure to use examples of specific celebrities, other people you have heard or read about, or people from your own community to support your position.`,
    }]),
  practiceSet("essay-save-a-book", "writing", "Bài luận — Save a book",
    "Đề luận do NAEP công bố. 30 phút, nên viết từ 300 từ.",
    [{
      no: 8, type: "essay", source: NAEP,
      prompt: `A novel written in the 1950's describes a world where people are not allowed to read books. A small group of people who want to save books memorize them, so that the books won't be forgotten. For example, an old man who has memorized the novel The Call of the Wild helps a young boy memorize it by reciting the story to him. In this way, the book is saved for the future.\n\n${saveBookQuestion}\n\nWrite an essay in which you discuss which book you would choose to save for future generations and what it is about the book that makes it important to save. Be sure to discuss in detail why the book is important to you and why it would be important to future generations.`,
    }])
);

module.exports = {
  ETS_PDF,
  GROUPS,
  STANDARD,
  TASKS,
  builtInTests: [...buildFullTests(photo), ...practiceTests],
};
