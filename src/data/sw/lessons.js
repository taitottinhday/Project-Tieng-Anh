/**
 * Bài học theo từng dạng câu TOEIC Speaking & Writing.
 * Cấu trúc, thời gian và tiêu chí chấm được tóm lược từ tài liệu chính thức
 * ETS "TOEIC Speaking & Writing Sample Tests" (xem ETS_PDF trong catalog.js).
 */
module.exports = {
  "read-aloud": {
    intro: "Trên màn hình xuất hiện một đoạn văn ngắn bằng tiếng Anh. Bạn chuẩn bị, sau đó đọc to toàn bộ đoạn văn vào micro. Phần này gồm 2 câu.",
    facts: [["Số câu", "2"], ["Chuẩn bị", "45 giây / câu"], ["Trả lời", "45 giây / câu"], ["Thang điểm", "0–3"]],
    steps: [
      "Đoạn văn hiện trên màn hình và đồng hồ chuẩn bị 45 giây bắt đầu chạy.",
      "Dùng thời gian này đọc lướt cả đoạn, xác định từ khó, tên riêng, con số và chỗ cần ngắt nghỉ.",
      "Hết giờ chuẩn bị, máy bắt đầu thu âm. Bạn có 45 giây để đọc to cả đoạn.",
    ],
    criteria: ["Pronunciation — phát âm", "Intonation and stress — ngữ điệu và trọng âm"],
  },
  "describe-picture": {
    intro: "Trên màn hình xuất hiện một bức ảnh. Bạn mô tả bức ảnh càng chi tiết càng tốt trong thời gian cho phép. Phần này gồm 2 câu.",
    facts: [["Số câu", "2"], ["Chuẩn bị", "45 giây / câu"], ["Trả lời", "30 giây / câu"], ["Thang điểm", "0–3"]],
    steps: [
      "Quan sát ảnh trong 45 giây chuẩn bị: nơi chốn, người hoặc vật chính, hành động, chi tiết xung quanh.",
      "Sắp xếp ý theo một trật tự: từ tổng thể đến chi tiết, hoặc từ trước ra sau, từ trái sang phải.",
      "Khi máy thu âm, nói liên tục trong 30 giây và nối các câu với nhau.",
    ],
    criteria: ["Pronunciation — phát âm", "Intonation and stress — ngữ điệu và trọng âm", "Grammar — ngữ pháp", "Vocabulary — từ vựng", "Cohesion — tính liên kết"],
  },
  "respond-questions": {
    intro: "Bạn trả lời 3 câu hỏi xoay quanh một chủ đề quen thuộc, giống như đang tham gia một cuộc phỏng vấn hoặc khảo sát ngắn.",
    facts: [["Số câu", "3"], ["Chuẩn bị", "3 giây / câu"], ["Trả lời", "15 giây (câu 5, 6) · 30 giây (câu 7)"], ["Thang điểm", "0–3"]],
    steps: [
      "Nghe và đọc câu hỏi. Sau câu hỏi chỉ có 3 giây để chuẩn bị.",
      "Câu 5 và 6: trả lời thẳng vào ý được hỏi trong 15 giây. Để ý câu hỏi có mấy vế.",
      "Câu 7: có 30 giây, nêu câu trả lời rồi bổ sung lý do hoặc ví dụ.",
    ],
    criteria: ["Pronunciation, intonation and stress — phát âm, ngữ điệu, trọng âm", "Grammar — ngữ pháp", "Vocabulary — từ vựng", "Cohesion — tính liên kết", "Relevance of content — đúng trọng tâm câu hỏi", "Completeness of content — trả lời đủ ý"],
  },
  "respond-information": {
    intro: "Bạn được xem một tài liệu (lịch trình, chương trình sự kiện, thông báo...) và trả lời 3 câu hỏi dựa trên tài liệu đó. Câu hỏi chỉ được nghe.",
    facts: [["Số câu", "3"], ["Đọc tài liệu", "45 giây"], ["Chuẩn bị", "3 giây / câu"], ["Trả lời", "15 giây (câu 8, 9) · 30 giây (câu 10)"], ["Thang điểm", "0–3"]],
    steps: [
      "45 giây đầu dành để đọc tài liệu. Ghi nhớ bố cục: ngày, giờ, địa điểm, giá, người phụ trách.",
      "Câu 8 và 9 được đọc một lần. Tìm đúng thông tin trong tài liệu và trả lời thành câu trong 15 giây.",
      "Câu 10 được đọc hai lần và thường cần tổng hợp nhiều dòng. Bạn có 30 giây để trả lời.",
    ],
    criteria: ["Pronunciation, intonation and stress — phát âm, ngữ điệu, trọng âm", "Grammar — ngữ pháp", "Vocabulary — từ vựng", "Cohesion — tính liên kết", "Relevance of content — đúng thông tin được hỏi", "Completeness of content — đủ thông tin"],
  },
  "express-opinion": {
    intro: "Bạn nêu quan điểm của mình về một vấn đề và giải thích bằng lý do, ví dụ. Đây là câu nói dài nhất và có thang điểm cao nhất của phần Speaking.",
    facts: [["Số câu", "1"], ["Chuẩn bị", "45 giây"], ["Trả lời", "60 giây"], ["Thang điểm", "0–5"]],
    steps: [
      "Trong 45 giây chuẩn bị, chọn một lập trường và 2 lý do bạn nói được dễ nhất.",
      "Mở đầu bằng quan điểm của bạn, sau đó triển khai từng lý do kèm ví dụ.",
      "Dành vài giây cuối để chốt lại quan điểm trước khi hết 60 giây.",
    ],
    criteria: ["Pronunciation, intonation and stress — phát âm, ngữ điệu, trọng âm", "Grammar — ngữ pháp", "Vocabulary — từ vựng", "Cohesion — tính liên kết", "Relevance of content — đúng trọng tâm", "Completeness of content — lập luận đầy đủ"],
  },
  "write-sentence": {
    intro: "Mỗi câu có một bức ảnh và hai từ hoặc cụm từ. Bạn viết MỘT câu tiếng Anh về bức ảnh, dùng cả hai từ. Được đổi dạng từ và dùng theo thứ tự bất kỳ.",
    facts: [["Số câu", "5"], ["Thời gian", "8 phút cho cả 5 câu"], ["Yêu cầu", "1 câu / ảnh, dùng đủ 2 từ"], ["Thang điểm", "0–3"]],
    steps: [
      "Nhìn ảnh và xác định ai/cái gì đang làm gì, ở đâu.",
      "Ghép hai từ cho sẵn vào một câu mô tả đúng bức ảnh.",
      "Tự chia thời gian cho 5 câu và chừa lúc soát lại chia động từ, mạo từ, số ít/số nhiều.",
    ],
    criteria: ["Grammar — ngữ pháp", "Relevance of the sentences to the pictures — câu phải đúng với nội dung ảnh"],
  },
  "respond-request": {
    intro: "Bạn đọc một email và viết email trả lời, thực hiện đủ các yêu cầu nêu trong phần hướng dẫn (ví dụ: nêu vấn đề, đặt câu hỏi, đưa ra đề nghị). Có 2 email.",
    facts: [["Số câu", "2"], ["Thời gian", "10 phút / email (đọc và viết)"], ["Thang điểm", "0–4"]],
    steps: [
      "Đọc phần hướng dẫn trước để biết phải viết những gì và bao nhiêu ý.",
      "Đọc email: ai gửi, gửi cho ai, trong tình huống nào.",
      "Viết theo bố cục email: lời chào, nội dung đáp ứng từng yêu cầu, lời kết. Đếm lại xem đã đủ số ý chưa.",
    ],
    criteria: ["Quality and variety of sentences — chất lượng và sự đa dạng của câu", "Vocabulary — từ vựng", "Organization — bố cục"],
  },
  "opinion-essay": {
    intro: "Bạn viết một bài luận trình bày, giải thích và bảo vệ quan điểm của mình về một vấn đề. Theo ETS, một bài hiệu quả thường dài tối thiểu 300 từ.",
    facts: [["Số câu", "1"], ["Thời gian", "30 phút (lập ý, viết, soát bài)"], ["Độ dài", "Tối thiểu khoảng 300 từ"], ["Thang điểm", "0–5"]],
    steps: [
      "Dành vài phút đầu lập dàn ý: quan điểm, các lý do, ví dụ cho từng lý do.",
      "Viết mở bài nêu quan điểm, mỗi đoạn thân bài cho một lý do, kết bài chốt lại.",
      "Dành vài phút cuối đọc lại để sửa ngữ pháp, lỗi chính tả và chỗ lặp từ.",
    ],
    criteria: ["Opinion supported with reasons and/or examples — quan điểm có lý do, ví dụ", "Grammar — ngữ pháp", "Vocabulary — từ vựng", "Organization — bố cục"],
  },
};
