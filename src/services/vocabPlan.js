/**
 * Lộ trình học từ mới: đi hết nhóm này rồi mới sang nhóm kế (theo thứ tự nhóm giáo viên sắp, ví dụ
 * Tập Sự của cô Phạm Linh trước, rồi mới tới TOEIC A), trong nhóm thì lần lượt từng Day.
 * Chỉ tính trên danh sách bài mà vocab.listDecks() trả về (đã xếp đúng thứ tự), không đụng database.
 */

const DEFAULT_NEW_PER_DAY = 25; // đúng cỡ một Day của lớp Tập Sự
const NEW_PER_DAY_CHOICES = [10, 15, 20, 25, 30, 40, 50];

function buildPath(decks) {
  const groups = [];
  const byName = new Map();
  for (const deck of decks) {
    const total = Number(deck.total) || 0;
    if (!total) continue; // bài rỗng, hoặc toàn từ trùng với bài khác
    let group = byName.get(deck.group);
    if (!group) {
      group = { name: deck.group, label: deck.group || "Bộ từ khác", rank: deck.rank, total: 0, studied: 0, decks: [] };
      byName.set(deck.group, group);
      groups.push(group);
    }
    const studied = Math.min(total, Number(deck.studied) || 0);
    group.decks.push({ id: deck.id, title: deck.title, total, studied, left: total - studied });
    group.total += total;
    group.studied += studied;
  }
  for (const group of groups) group.left = group.total - group.studied;
  const current = groups.find((group) => group.left > 0) || null;
  return { groups, current, left: groups.reduce((all, group) => all + group.left, 0) };
}

/**
 * Hôm nay cần học bao nhiêu từ mới và ở những bài nào.
 *   target: số từ mới mỗi ngày người học chọn; freshToday: số từ mới đã học hôm nay.
 */
function missionFor(path, { target = DEFAULT_NEW_PER_DAY, freshToday = 0 } = {}) {
  const need = Math.max(0, Math.min(path.left, target - freshToday));
  const items = [];
  let rest = need;
  for (const group of path.groups) {
    for (const deck of group.decks) {
      if (rest <= 0 || deck.left <= 0) continue;
      const count = Math.min(rest, deck.left);
      items.push({ deckId: deck.id, title: deck.title, group: group.name, groupLabel: group.label, count, deckLeft: deck.left, whole: count === deck.left });
      rest -= count;
    }
    if (rest <= 0) break;
  }
  return {
    target,
    freshToday,
    need,
    done: target - freshToday <= 0,
    finishedPath: path.left === 0,
    items,
  };
}

// "DAY 3 - Tập Sự" hoặc "DAY 3 - Tập Sự → DAY 4 - Tập Sự"
function describeMission(mission) {
  if (!mission.items.length) return "";
  const first = mission.items[0].title;
  const last = mission.items[mission.items.length - 1].title;
  return mission.items.length === 1 ? first : `${first} → ${last}`;
}

module.exports = { DEFAULT_NEW_PER_DAY, NEW_PER_DAY_CHOICES, buildPath, describeMission, missionFor };
