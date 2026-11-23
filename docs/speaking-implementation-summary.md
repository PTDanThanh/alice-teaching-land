# Tổng hợp triển khai Speaking

## Luồng học viên

- Tab Speaking và trang `/skills/speaking` dùng cùng component `SpeakingPractice`, lấy danh sách chủ đề từ API thay vì dữ liệu mẫu.
- Danh sách chỉ gồm chủ đề đã xuất bản và chưa lưu trữ; giữ bộ lọc ngôn ngữ hiện có.
- Khi mở chủ đề, giao diện tải chi tiết riêng, hiển thị section và câu theo đúng thứ tự lưu trong MongoDB. IPA và mẹo phát âm chỉ xuất hiện khi có dữ liệu.
- Giao diện có trạng thái tải, lỗi, danh sách rỗng, lỗi không tìm thấy chủ đề và thao tác thử tải lại.

## API học viên và audio

- `GET /api/skills/speaking`: trả danh sách đã xuất bản, chưa lưu trữ, sắp xếp theo thời điểm xuất bản mới nhất.
- `GET /api/skills/speaking/[id]`: chỉ trả chi tiết chủ đề đã xuất bản, chưa lưu trữ; không gửi khóa R2 về trình duyệt.
- `GET /api/skills/speaking/[id]/audio?sentenceId=...`: xác minh chủ đề và câu trước khi chuyển hướng tới URL R2 có chữ ký, hiệu lực 5 phút. Câu không có `sampleAudioKey` không có audio để phát.

## Lưu trạng thái Admin

Trước đây, API chỉ tạo chủ đề nháp. Các thao tác xuất bản, sửa, lưu trữ và xóa chỉ thay đổi state ở trình duyệt; danh sách Admin cũng không tải lại từ DB. Vì vậy trạng thái xuất bản không được giữ sau khi rời trang.

- Admin tải danh sách đã lưu khi mở tab Speaking.
- Tạo mới vẫn lưu dưới dạng nháp.
- Sửa, xuất bản/chuyển về nháp, lưu trữ/khôi phục và xóa đều gọi API và cập nhật MongoDB.
- Trước khi xuất bản, Admin tạo và lưu audio Piper cho từng câu chưa có mẫu lên R2; chỉ chuyển trạng thái sang `published` khi tất cả audio đã lưu thành công. Nếu có lỗi, bài vẫn là nháp và có thể tiếp tục ở lần thử sau.
- Chủ đề đã xuất bản nhưng còn câu thiếu audio có thao tác tạo bù; API chỉ ghi audio cho câu thuộc chủ đề đang hoạt động.
- Chỉnh sửa chủ đề đã xuất bản mà thêm câu chưa có audio sẽ tự chuyển chủ đề về nháp. Máy chủ cũng từ chối xuất bản nếu câu nào thiếu audio hợp lệ.
- Khi xuất bản, máy chủ ghi `publishedAt`; lưu trữ hoặc chuyển về nháp sẽ gỡ bài khỏi danh sách học viên.
- Các API Admin yêu cầu người dùng đăng nhập với role `admin`.

## Piper

Nút nghe thử trong Admin tiếp tục gọi API Piper phía máy chủ và chỉ tạo audio tạm. Luồng xuất bản gọi cùng API theo ID câu, máy chủ tự đọc nội dung/ngôn ngữ từ MongoDB và lưu WAV lên R2. Cấu hình `PIPER_*` tiếp tục chỉ nằm ở máy chủ; gói Piper không được import vào bundle trình duyệt.

## Các file chính

- Học viên: `components/skills/speaking-practice.tsx`, `components/skills/skill-tabs.tsx`, `app/(main)/skills/speaking/page.tsx`.
- API học viên: `app/api/skills/speaking/route.ts`, `app/api/skills/speaking/[id]/route.ts`, `app/api/skills/speaking/[id]/audio/route.ts`.
- Admin/audio: `components/admin/skills/speaking-admin.tsx`, `app/api/admin/skills/speaking/route.ts`, `app/api/admin/skills/speaking/[id]/route.ts`, `app/api/admin/skills/speaking/audio/route.ts`, `lib/skills/speaking-audio-storage.ts`.
- Kiểm tra payload và test: `lib/skills/speaking-topic-validation.ts`, `tests/speaking-topic-validation.test.ts`.

## Kiểm tra

- `NEXT_DIST_DIR=.next-speaking-audio-build npm run build`: đạt; dùng thư mục build riêng để không đụng cache của Next dev đang chạy.
- `npx tsc --noEmit`: đạt.
- `npx tsx --test tests/speaking-topic-validation.test.ts`: 2/2 đạt.
- ESLint các file Speaking: không có lỗi; còn một cảnh báo ref `utteranceRef.current` trong component Admin.
- Trên dữ liệu local, đã tạo bù audio cho chủ đề `Speaking Test`: API chi tiết báo 7/7 câu có audio; endpoint học viên tải về một file WAV hợp lệ từ R2.
- API chi tiết trả 404 khi truy cập trực tiếp một chủ đề nháp.
