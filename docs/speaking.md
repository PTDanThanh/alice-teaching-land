# Speaking: thu âm và chấm điểm

Tài liệu giao diện lượt thi và tổng hợp triển khai Speaking.

> Nội dung được giữ theo từng tài liệu nguồn; trạng thái/kết quả trong các báo cáo là theo thời điểm ghi trong chính tài liệu.

## Mục lục tài liệu nguồn

- [speaking-attempt-ui.md](#source-speaking-attempt-ui-md)
- [speaking-implementation-summary.md](#source-speaking-implementation-summary-md)

---

<a id="source-speaking-attempt-ui-md"></a>

## Luồng thu âm và chấm Speaking

**Tài liệu nguồn:** `speaking-attempt-ui.md`


### File thay đổi

- `components/skills/speaking-practice.tsx`: nối micro, nghe lại, gửi bản thu, hủy tác vụ cũ và hiển thị kết quả; nút micro nằm cùng hàng điều hướng câu thay cho bộ đếm.
- `app/api/skills/speaking/[id]/attempts/route.ts`: chuẩn hóa audio, gọi OpenPronounce, lưu kết quả phát âm và trả kết quả mới nhất cho đúng học viên đã đăng nhập.
- `src/models/SpeakingAttempt.ts`: schema lưu user, topic, sentence và kết quả IPA/API; không lưu điểm khớp nội dung hoặc file audio.
- `components/skills/pronunciation-card.tsx`: cho phép mở lại chi tiết IPA đã lưu mà không cần giữ file audio tạm trên trình duyệt.

### Luồng hoạt động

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

### Kiểm tra đã chạy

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

### Cần kiểm tra thủ công trên web

1. Đăng nhập và mở tab **Speaking** hoặc `/skills/speaking`.
2. Mở một chủ đề đã xuất bản, bấm micro và cho phép trình duyệt dùng micro.
3. Đọc câu, bấm dừng, nghe lại rồi bấm **Chấm điểm**.
4. Thử đọc đúng, thay một từ, im lặng/không rõ lời; sau đó thử **Thu lại**.
5. Bắt đầu thu hoặc chấm rồi chuyển sang câu khác để xác nhận không còn bản thu/kết quả của câu trước.
6. Chấm xong, chuyển câu rồi quay lại hoặc tải lại trang để xác nhận kết quả IPA mới nhất vẫn hiện; đăng nhập bằng tài khoản khác để xác nhận không xem được kết quả của tài khoản trước.

Không thu âm bằng micro vật lý trong lần kiểm tra này; các tình huống giao diện được chạy với mock. Cần xác minh một lượt trên máy triển khai có `OPENPRONOUNCE_URL` và FFmpeg được cấu hình để kiểm tra âm thanh thật từ trình duyệt đến API.
Chưa chạy lượt lưu/đọc kết quả bằng tài khoản thật; cần làm bước 6 ở trên để xác nhận quyền truy cập và MongoDB trên môi trường đang dùng.

---

<a id="source-speaking-implementation-summary-md"></a>

## Tổng hợp triển khai Speaking

**Tài liệu nguồn:** `speaking-implementation-summary.md`


### Luồng học viên

- Tab Speaking và trang `/skills/speaking` dùng cùng component `SpeakingPractice`, lấy danh sách chủ đề từ API thay vì dữ liệu mẫu.
- Danh sách chỉ gồm chủ đề đã xuất bản và chưa lưu trữ; giữ bộ lọc ngôn ngữ hiện có.
- Khi mở chủ đề, giao diện tải chi tiết riêng, hiển thị section và câu theo đúng thứ tự lưu trong MongoDB. IPA và mẹo phát âm chỉ xuất hiện khi có dữ liệu.
- Giao diện có trạng thái tải, lỗi, danh sách rỗng, lỗi không tìm thấy chủ đề và thao tác thử tải lại.

### API học viên và audio

- `GET /api/skills/speaking`: trả danh sách đã xuất bản, chưa lưu trữ, sắp xếp theo thời điểm xuất bản mới nhất.
- `GET /api/skills/speaking/[id]`: chỉ trả chi tiết chủ đề đã xuất bản, chưa lưu trữ; không gửi khóa R2 về trình duyệt.
- `GET /api/skills/speaking/[id]/audio?sentenceId=...`: xác minh chủ đề và câu trước khi chuyển hướng tới URL R2 có chữ ký, hiệu lực 5 phút. Câu không có `sampleAudioKey` không có audio để phát.

### Lưu trạng thái Admin

Trước đây, API chỉ tạo chủ đề nháp. Các thao tác xuất bản, sửa, lưu trữ và xóa chỉ thay đổi state ở trình duyệt; danh sách Admin cũng không tải lại từ DB. Vì vậy trạng thái xuất bản không được giữ sau khi rời trang.

- Admin tải danh sách đã lưu khi mở tab Speaking.
- Tạo mới vẫn lưu dưới dạng nháp.
- Sửa, xuất bản/chuyển về nháp, lưu trữ/khôi phục và xóa đều gọi API và cập nhật MongoDB.
- Trước khi xuất bản, Admin tạo và lưu audio Piper cho từng câu chưa có mẫu lên R2; chỉ chuyển trạng thái sang `published` khi tất cả audio đã lưu thành công. Nếu có lỗi, bài vẫn là nháp và có thể tiếp tục ở lần thử sau.
- Chủ đề đã xuất bản nhưng còn câu thiếu audio có thao tác tạo bù; API chỉ ghi audio cho câu thuộc chủ đề đang hoạt động.
- Chỉnh sửa chủ đề đã xuất bản mà thêm câu chưa có audio sẽ tự chuyển chủ đề về nháp. Máy chủ cũng từ chối xuất bản nếu câu nào thiếu audio hợp lệ.
- Khi xuất bản, máy chủ ghi `publishedAt`; lưu trữ hoặc chuyển về nháp sẽ gỡ bài khỏi danh sách học viên.
- Các API Admin yêu cầu người dùng đăng nhập với role `admin`.

### Piper

Nút nghe thử trong Admin tiếp tục gọi API Piper phía máy chủ và chỉ tạo audio tạm. Luồng xuất bản gọi cùng API theo ID câu, máy chủ tự đọc nội dung/ngôn ngữ từ MongoDB và lưu WAV lên R2. Cấu hình `PIPER_*` tiếp tục chỉ nằm ở máy chủ; gói Piper không được import vào bundle trình duyệt.

### Các file chính

- Học viên: `components/skills/speaking-practice.tsx`, `components/skills/skill-tabs.tsx`, `app/(main)/skills/speaking/page.tsx`.
- API học viên: `app/api/skills/speaking/route.ts`, `app/api/skills/speaking/[id]/route.ts`, `app/api/skills/speaking/[id]/audio/route.ts`.
- Admin/audio: `components/admin/skills/speaking-admin.tsx`, `app/api/admin/skills/speaking/route.ts`, `app/api/admin/skills/speaking/[id]/route.ts`, `app/api/admin/skills/speaking/audio/route.ts`, `lib/skills/speaking-audio-storage.ts`.
- Kiểm tra payload và test: `lib/skills/speaking-topic-validation.ts`, `tests/speaking-topic-validation.test.ts`.

### Kiểm tra

- `NEXT_DIST_DIR=.next-speaking-audio-build npm run build`: đạt; dùng thư mục build riêng để không đụng cache của Next dev đang chạy.
- `npx tsc --noEmit`: đạt.
- `npx tsx --test tests/speaking-topic-validation.test.ts`: 2/2 đạt.
- ESLint các file Speaking: không có lỗi; còn một cảnh báo ref `utteranceRef.current` trong component Admin.
- Trên dữ liệu local, đã tạo bù audio cho chủ đề `Speaking Test`: API chi tiết báo 7/7 câu có audio; endpoint học viên tải về một file WAV hợp lệ từ R2.
- API chi tiết trả 404 khi truy cập trực tiếp một chủ đề nháp.
