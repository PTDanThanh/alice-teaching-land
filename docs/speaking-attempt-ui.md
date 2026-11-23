# Luồng thu âm và chấm Speaking

## File thay đổi

- `components/skills/speaking-practice.tsx`: nối micro, nghe lại, gửi bản thu, hủy tác vụ cũ và hiển thị kết quả; nút micro nằm cùng hàng điều hướng câu thay cho bộ đếm.
- `app/api/skills/speaking/[id]/attempts/route.ts`: chuẩn hóa audio, gọi OpenPronounce, lưu kết quả phát âm và trả kết quả mới nhất cho đúng học viên đã đăng nhập.
- `src/models/SpeakingAttempt.ts`: schema lưu user, topic, sentence và kết quả IPA/API; không lưu điểm khớp nội dung hoặc file audio.
- `components/skills/pronunciation-card.tsx`: cho phép mở lại chi tiết IPA đã lưu mà không cần giữ file audio tạm trên trình duyệt.

## Luồng hoạt động

1. Khi bấm micro, component chốt `topicId` và `sentenceId` thật của câu đang chọn trước khi gọi `getUserMedia`. Không dùng số thứ tự câu để gửi lên API.
   Nút micro được đặt tại vị trí bộ đếm giữa **Câu trước** và **Câu tiếp**; phần bên dưới chỉ dành cho trạng thái thu, nghe lại và kết quả.
2. Audio mẫu đang phát được dừng và tua về đầu. Component chọn MIME type mà trình duyệt hỗ trợ (`audio/webm`, `audio/ogg` hoặc `audio/mp4`); MIME thực tế được giữ trên Blob.
3. Bản thu tự dừng sau 29,5 giây để chừa thời gian cho MediaRecorder hoàn tất trước giới hạn 30 giây. Khi dung lượng gần 4 MB, bản thu cũng tự dừng; Blob vượt 4 MB không được gửi.
4. Chỉ sau sự kiện `stop` (sau dữ liệu cuối cùng của MediaRecorder), giao diện mới tạo Blob và URL để nghe lại. Học viên có thể nghe, thu lại hoặc chấm điểm.
5. Nút **Chấm điểm** gửi `FormData` chỉ gồm `sentenceId` và `audio` tới `/api/skills/speaking/{topicId}/attempts`. Không tự đặt `Content-Type`, để trình duyệt tạo multipart boundary.
6. Lỗi mạng/API không xóa Blob hoặc URL, do đó học viên có thể gửi lại. Trong lúc chấm, nút gửi và nút thu lại bị khóa để tránh request trùng.
7. API chuyển audio thành WAV rồi gửi audio, câu mẫu và ngôn ngữ trực tiếp đến OpenPronounce. Luồng Speaking học viên không gọi Whisper và không tính/hiển thị điểm khớp transcript.
8. Kết quả IPA từ OpenPronounce (`score`, các âm và chi tiết phát âm) được hiển thị trong `PronunciationCard`. Trạng thái audio rỗng hoặc API không khả dụng chỉ hiện thông báo tương ứng, không tạo điểm nội dung.
9. Sau mỗi lần gửi, API lưu trạng thái/kết quả IPA gắn với user, topic và sentence vào MongoDB. Khi mở lại câu, API chỉ trả lần mới nhất của chính user đó; các lần cũ vẫn được giữ lại.
10. Khi đổi câu/chủ đề hoặc rời trang, component dừng track, dọn timer, hủy request và thu hồi URL. Nếu quyền micro được cấp trễ, stream được dừng thay vì gắn vào câu mới.

## Kiểm tra đã chạy

- `npx tsc --noEmit`: đạt.
- ESLint cho route, model và component Speaking: không có lỗi; còn các cảnh báo unused/image đã tồn tại trong component.
- `npx tsx --test tests/speaking-score.test.ts tests/speaking-topic-validation.test.ts`: 5/5 đạt; bài test `speaking-score` kiểm thử tiện ích riêng, không còn được gọi trong luồng Speaking học viên.
- `NEXT_DIST_DIR=.next-speaking-attempt-build npm run build`: đạt. Thư mục build tạm đã được dọn sau khi kiểm tra.
- Kiểm tra trình duyệt bằng mock MediaRecorder, microphone và phản hồi API:
  - OpenPronounce trả điểm và dữ liệu IPA: hiển thị `PronunciationCard` và lưu kết quả.
  - Audio rỗng: hiện yêu cầu thu lại, không hiện điểm 0.
  - OpenPronounce không khả dụng: hiện thông báo, không hiện điểm khớp nội dung.
  - API lỗi: giữ bản thu; gửi lại thành công.
  - Đổi câu trong lúc request đang chờ: kết quả cũ không hiện dưới câu mới.
  - Đổi câu khi đang chờ quyền micro: track được cấp trễ đã được dừng.
  - Từ chối quyền micro: hiện thông báo hướng dẫn cấp quyền.
  - Cả tiếng Anh và dữ liệu tiếng Pháp mock đều gửi đúng topic ID, sentence ID và đúng hai trường FormData.
- Đã chạy cả `npx tsx --test tests/*.test.ts`; 5 test liên quan các module khác thất bại do import `server-only` trực tiếp trong môi trường Node test. Hai test Speaking liên quan vẫn đạt.
- Kết quả được lưu trong MongoDB theo user/topic/câu; API GET chỉ lấy lần chấm mới nhất của user hiện tại. File audio không được lưu lâu dài, vì vậy khi tải lại chỉ khôi phục điểm, transcript và chi tiết phát âm đã lưu.

## Cần kiểm tra thủ công trên web

1. Đăng nhập và mở tab **Speaking** hoặc `/skills/speaking`.
2. Mở một chủ đề đã xuất bản, bấm micro và cho phép trình duyệt dùng micro.
3. Đọc câu, bấm dừng, nghe lại rồi bấm **Chấm điểm**.
4. Thử đọc đúng, thay một từ, im lặng/không rõ lời; sau đó thử **Thu lại**.
5. Bắt đầu thu hoặc chấm rồi chuyển sang câu khác để xác nhận không còn bản thu/kết quả của câu trước.
6. Chấm xong, chuyển câu rồi quay lại hoặc tải lại trang để xác nhận kết quả IPA mới nhất vẫn hiện; đăng nhập bằng tài khoản khác để xác nhận không xem được kết quả của tài khoản trước.

Không thu âm bằng micro vật lý trong lần kiểm tra này; các tình huống giao diện được chạy với mock. Cần xác minh một lượt trên máy triển khai có `OPENPRONOUNCE_URL` và FFmpeg được cấu hình để kiểm tra âm thanh thật từ trình duyệt đến API.
Chưa chạy lượt lưu/đọc kết quả bằng tài khoản thật; cần làm bước 6 ở trên để xác nhận quyền truy cập và MongoDB trên môi trường đang dùng.
