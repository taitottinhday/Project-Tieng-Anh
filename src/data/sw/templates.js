/**
 * Mẫu câu (template) theo từng dạng TOEIC Speaking & Writing.
 * Hiện ở trang bài học và trong phòng luyện tập. Không gửi vào phòng thi.
 */
const crypto = require("crypto");

// example: câu nói trọn vẹn minh hoạ cho mẫu có chỗ trống. Nút "Nghe" đọc câu ví dụ này (hoặc chính câu mẫu nếu đã trọn vẹn).
const frame = (label, en, vi, example = "") => ({ label, en, vi, example, say: example || en, audio: "" });

// Chỉ các dạng Speaking có nút Nghe. Mẫu của phần Writing là khung để điền chữ, đọc thành tiếng không giúp gì.
const SPOKEN = new Set(["read-aloud", "describe-picture", "respond-questions", "respond-information", "express-opinion"]);
// Tên file âm thanh lấy từ nội dung câu: đổi câu thì tên đổi theo, nên không bao giờ phát nhầm file cũ.
// File nằm trong public/audio/sw/, tạo bằng: node scripts/generate_sw_template_audio.js
const clipId = (sentence) => crypto.createHash("sha1").update(sentence.trim().toLowerCase()).digest("hex").slice(0, 12);

const templates = {
  "read-aloud": {
    heading: "Mẹo đọc kèm ví dụ",
    note: "Phần này không cần soạn câu, chỉ cần đọc đúng kiểu. Nghe từng ví dụ rồi đọc theo.",
    frames: [
      frame("Liệt kê", "We offer coffee, tea, and fresh juice.", "Lên giọng ở coffee và tea, xuống giọng ở juice vì đó là món cuối."),
      frame("Câu hỏi Yes/No", "Are you looking for a new office space?", "Câu trả lời được bằng yes hoặc no thì lên giọng ở cuối câu."),
      frame("Câu hỏi Wh-", "What could be better than a weekend by the sea?", "Câu hỏi bắt đầu bằng what, where, when, how thì xuống giọng ở cuối câu."),
      frame("Con số, giờ giấc", "The store is open from 9:30 a.m. to 8 p.m.", "Đọc chậm lại và nhấn vào con số. Lướt trước các con số trong 45 giây chuẩn bị."),
      frame("Ngắt theo cụm", "If you have any questions, please speak to one of our staff members.", "Nghỉ một nhịp ở dấu phẩy. Trong mỗi cụm thì đọc liền, không dừng từng từ."),
      frame("Âm cuối", "She asked for three tickets and two maps.", "Bật rõ -ed trong asked và -s trong tickets, maps. Nuốt âm cuối là lỗi mất điểm rất hay gặp."),
    ],
  },
  "describe-picture": {
    heading: "Mẫu câu dùng ngay",
    note: "30 giây đủ cho khoảng 5 câu: nơi chốn, người chính, một hai chi tiết, rồi cảm nhận chung.",
    frames: [
      frame("Mở đầu", "This picture was taken in ___.", "Bức ảnh này chụp ở ___.", "This picture was taken in a busy office."),
      frame("Người chính", "In the middle of the picture, a woman wearing ___ is ___.", "Ở giữa ảnh, một người phụ nữ mặc ___ đang ___.", "In the middle of the picture, a woman wearing a blue jacket is talking on the phone."),
      frame("Bên trái, bên phải", "On the left, I can see ___, and on the right, there is ___.", "Bên trái tôi thấy ___, còn bên phải có ___.", "On the left, I can see two men carrying boxes, and on the right, there is a large shelf."),
      frame("Phía sau", "In the background, there are some ___.", "Ở phía sau có vài ___.", "In the background, there are some tall buildings."),
      frame("Phỏng đoán", "It looks like they are ___.", "Có vẻ như họ đang ___.", "It looks like they are waiting for a bus."),
      frame("Kết", "Overall, it seems to be a ___ day at ___.", "Nhìn chung, có vẻ là một ngày ___ ở ___.", "Overall, it seems to be a busy day at the train station."),
    ],
  },
  "respond-questions": {
    heading: "Mẫu câu dùng ngay",
    note: "Chỉ có 3 giây chuẩn bị, nên mượn lại chữ trong câu hỏi để mở đầu. Câu 5, 6: trả lời + một chi tiết. Câu 7: trả lời + hai lý do.",
    frames: [
      frame("Bao lâu một lần", "I usually ___ about twice a week, mostly on weekends.", "Tôi thường ___ khoảng hai lần một tuần, chủ yếu vào cuối tuần.", "I usually go jogging about twice a week, mostly on weekends."),
      frame("Lần gần nhất", "The last time I ___ was about a month ago, with my friends.", "Lần gần nhất tôi ___ là khoảng một tháng trước, cùng bạn bè.", "The last time I went to a concert was about a month ago, with my friends."),
      frame("Chọn A hay B", "I prefer ___ to ___ because it saves me a lot of time.", "Tôi thích ___ hơn ___ vì nó giúp tôi đỡ tốn thời gian.", "I prefer taking the subway to driving because it saves me a lot of time."),
      frame("Câu 7: mở", "I'd say ___, and I have two reasons for that.", "Tôi nghĩ là ___, và tôi có hai lý do.", "I'd say online shopping is better, and I have two reasons for that."),
      frame("Câu 7: hai lý do", "First of all, it's much ___. On top of that, I can ___.", "Trước hết, nó ___ hơn nhiều. Thêm nữa, tôi có thể ___.", "First of all, it's much cheaper. On top of that, I can compare prices easily."),
      frame("Khi bí ý", "I haven't really thought about that, but I guess I would ___.", "Tôi chưa nghĩ kỹ về chuyện này, nhưng chắc là tôi sẽ ___. Câu này mua cho bạn hai giây để nghĩ.", "I haven't really thought about that, but I guess I would take a short trip."),
    ],
  },
  "respond-information": {
    heading: "Mẫu câu dùng ngay",
    note: "Trong 45 giây đọc bảng, tìm trước: ngày giờ, địa điểm, giá, và dòng nào bị huỷ hoặc đổi giờ. Câu 9 rất hay hỏi vào chỗ đó.",
    frames: [
      frame("Giờ và nơi", "The ___ will start at ___ in ___.", "___ sẽ bắt đầu lúc ___ tại ___.", "The conference will start at nine o'clock in the main hall."),
      frame("Trích từ bảng", "According to the schedule, the registration fee is ___.", "Theo lịch trình, phí đăng ký là ___.", "According to the schedule, the registration fee is twenty-five dollars."),
      frame("Đính chính", "I'm afraid that's not correct. Actually, it will be held on ___.", "Tiếc là thông tin đó chưa đúng. Thật ra nó sẽ được tổ chức vào ___.", "I'm afraid that's not correct. Actually, it will be held on Thursday, June twelfth."),
      frame("Đã huỷ", "I'm sorry, but the ___ session has been canceled.", "Rất tiếc, phiên ___ đã bị huỷ.", "I'm sorry, but the afternoon session has been canceled."),
      frame("Câu 10: mở", "Sure. There are two sessions related to ___.", "Vâng. Có hai phiên liên quan đến ___.", "Sure. There are two sessions related to marketing."),
      frame("Câu 10: từng mục", "First, at ___, ___ will give a talk on ___. Then, at ___, there will be a workshop on ___.", "Đầu tiên, lúc ___, ___ sẽ nói về ___. Sau đó, lúc ___, sẽ có hội thảo về ___.", "First, at ten fifteen, Ms. Kim will give a talk on customer service. Then, at eleven thirty, there will be a workshop on online advertising."),
    ],
  },
  "express-opinion": {
    heading: "Mẫu câu dùng ngay",
    note: "60 giây, khoảng 120 đến 140 từ: quan điểm (10 giây), lý do 1 kèm ví dụ (20 giây), lý do 2 (20 giây), chốt (10 giây).",
    frames: [
      frame("Nêu quan điểm", "I strongly believe that ___, and I have two main reasons.", "Tôi tin chắc rằng ___, và tôi có hai lý do chính.", "I strongly believe that working from home is a good idea, and I have two main reasons."),
      frame("Lý do 1", "First of all, ___ helps people ___.", "Trước hết, ___ giúp mọi người ___.", "First of all, working from home helps people save time and money."),
      frame("Ví dụ", "For example, when I was a student, I ___, and as a result, I ___.", "Ví dụ, hồi còn đi học tôi đã ___, và nhờ vậy tôi ___.", "For example, when I was a student, I studied with a group, and as a result, I improved my grades."),
      frame("Lý do 2", "Another reason is that ___.", "Một lý do nữa là ___.", "Another reason is that employees can focus better in a quiet place."),
      frame("Thừa nhận ý ngược", "Some people might say that ___, but I think ___ is more important.", "Có người sẽ nói rằng ___, nhưng tôi nghĩ ___ quan trọng hơn.", "Some people might say that teamwork suffers, but I think flexibility is more important."),
      frame("Chốt", "For these reasons, I think ___.", "Vì những lý do đó, tôi nghĩ rằng ___.", "For these reasons, I think companies should allow remote work."),
    ],
  },
  "write-sentence": {
    heading: "Mẫu câu dùng ngay",
    note: "Chỉ viết một câu. Câu đơn đúng ngữ pháp ăn điểm hơn câu dài có lỗi. Viết xong soát: có be trước V-ing chưa, danh từ đếm được số ít có a/the chưa.",
    frames: [
      frame("Ai đang làm gì", "A man is ___ing ___ in front of the ___.", "Một người đàn ông đang ___ ở trước ___."),
      frame("Có gì đang diễn ra", "There are some people ___ing at the ___.", "Có vài người đang ___ ở ___."),
      frame("Đồ vật được đặt ở đâu", "Several boxes have been placed on the ___.", "Vài cái hộp đã được đặt lên ___. Dùng khi ảnh không có người."),
      frame("Hai việc cùng lúc", "While the woman is ___ing, the man is ___ing.", "Trong khi người phụ nữ đang ___ thì người đàn ông đang ___. Hợp khi hai từ cho sẵn là while hoặc as."),
      frame("Mục đích", "She is ___ing so that she can ___.", "Cô ấy đang ___ để có thể ___. Hợp khi từ cho sẵn là so hoặc so that."),
      frame("Nguyên nhân", "They are wearing coats because it is ___ outside.", "Họ mặc áo khoác vì bên ngoài ___. Hợp khi từ cho sẵn là because."),
    ],
  },
  "respond-request": {
    heading: "Mẫu câu dùng ngay",
    note: "Đọc phần Directions trước và đếm yêu cầu. Thiếu một yêu cầu là mất điểm dù câu chữ hay. Khoảng 100 đến 120 từ là đủ.",
    frames: [
      frame("Mở thư", "Dear Mr. ___, thank you for your email regarding ___.", "Kính gửi ông ___, cảm ơn ông đã gửi thư về việc ___."),
      frame("Hỏi thông tin", "Could you please let me know whether ___?", "Anh/chị có thể cho tôi biết liệu ___ không?"),
      frame("Nêu vấn đề", "Unfortunately, I will not be able to ___ because ___.", "Rất tiếc, tôi sẽ không thể ___ vì ___."),
      frame("Đề xuất", "I would suggest that we ___ instead.", "Tôi đề xuất thay vào đó chúng ta ___."),
      frame("Nhờ việc", "I would appreciate it if you could ___ by ___.", "Tôi rất cảm kích nếu anh/chị có thể ___ trước ___."),
      frame("Kết thư", "Please let me know if you need any further information. Best regards, ___", "Nếu cần thêm thông tin xin cứ báo tôi. Trân trọng, ___"),
    ],
  },
  "opinion-essay": {
    heading: "Khung bài 4 đoạn",
    note: "30 phút: 3 phút lập ý, 23 phút viết, 4 phút soát. Bốn đoạn, tổng khoảng 300 đến 350 từ.",
    frames: [
      frame("Mở bài", "These days, many people disagree about whether ___. In my opinion, ___ for two main reasons: ___ and ___.", "Ngày nay nhiều người bất đồng về việc ___. Theo tôi, ___ vì hai lý do chính: ___ và ___."),
      frame("Thân bài 1", "The first reason is that ___. This matters because ___. For instance, ___.", "Lý do thứ nhất là ___. Điều này quan trọng vì ___. Chẳng hạn, ___."),
      frame("Thân bài 2", "Another important point is that ___. A good example of this is ___. As a result, ___.", "Một điểm quan trọng nữa là ___. Ví dụ rõ nhất là ___. Kết quả là ___."),
      frame("Phản biện", "Admittedly, some people argue that ___. However, I believe this overlooks the fact that ___.", "Phải thừa nhận, có người cho rằng ___. Tuy nhiên, tôi cho rằng như vậy là bỏ qua việc ___."),
      frame("Kết bài", "In conclusion, although ___, I am convinced that ___ because ___ and ___.", "Tóm lại, dù ___, tôi tin rằng ___ vì ___ và ___."),
    ],
  },
};

for (const [slug, group] of Object.entries(templates)) {
  for (const item of group.frames) {
    item.audio = SPOKEN.has(slug) ? `/audio/sw/${clipId(item.say)}.mp3` : "";
    if (!SPOKEN.has(slug)) item.say = "";
  }
}

module.exports = templates;
