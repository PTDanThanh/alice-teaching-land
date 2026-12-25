# Kiến trúc dự án Alice In Teachingland

Alice In Teachingland là ứng dụng học tiếng Pháp dùng **Next.js App Router**. Giao diện học viên, trang quản trị và API HTTP nằm trong cùng ứng dụng. MongoDB lưu dữ liệu có cấu trúc, Cloudflare R2 lưu tệp học liệu. Một tiến trình riêng quét tệp tải lên để việc quét không kéo dài thời gian chờ của yêu cầu HTTP.

Tài liệu mô tả cách mã nguồn được tổ chức. Cấu hình triển khai thực tế của từng môi trường có thể khác nhau.

## 1. Sơ đồ hệ thống

```mermaid
flowchart TD
    Browser["Trình duyệt học viên và quản trị viên"]
    subgraph Web["Ứng dụng Next.js"]
        Pages["Trang và layout trong app/"]
        Routes["Route Handlers trong app/api/"]
        Logic["Nghiệp vụ trong lib/ và services/"]
        Models["Mongoose và MongoDB driver"]
        Pages --> Logic
        Routes --> Logic
        Logic --> Models
        Routes --> Models
    end
    Browser -->|Tải trang| Pages
    Browser -->|HTTP và cookie| Routes
    Models --> DB[("MongoDB")]
    Logic --> R2[("Cloudflare R2")]
    Logic --> AI["Dịch vụ AI theo cấu hình"]
    Worker["Tiến trình quét học liệu"] -->|Nhận và cập nhật tác vụ| DB
    Worker -->|Đọc staging và ghi verified| R2
    Worker --> Scanner["ClamAV"]
```

Có hai đường xử lý chính. Khi kết xuất trang, mã chạy trên server có thể gọi trực tiếp hàm nghiệp vụ, ví dụ kiểm tra quyền quản trị. Khi người dùng tương tác trên trình duyệt, các thành phần React có thể gọi API để đọc hoặc cập nhật dữ liệu mà không tải lại toàn bộ trang.

## 2. Điểm vào và điều hướng

| Khu vực | Điểm vào | Trách nhiệm |
| --- | --- | --- |
| Toàn ứng dụng | [app/layout.tsx](../app/layout.tsx) | Nạp CSS, phông chữ, theo dõi thời gian hoạt động và khôi phục vị trí cuộn. |
| Trang chủ `/` | [app/page.tsx](../app/page.tsx) | Kết xuất động, tự bọc nội dung Home bằng LibraryProvider, Header và Footer. |
| Học viên | [app/(main)/layout.tsx](../app/%28main%29/layout.tsx) | Dùng chung thư viện, đầu trang và chân trang cho các trang kỹ năng, học liệu, hoạt động và hồ sơ. |
| Tài khoản | [app/(auth)/](../app/%28auth%29/) | Chứa các trang `/login` và `/register`. |
| Quản trị | [app/(dashboard)/layout.tsx](../app/%28dashboard%29/layout.tsx) | Gọi `requireAdmin()` trước khi hiển thị `AdminShell` và nội dung quản trị. |
| API | [app/api/](../app/api/) | Các tệp `route.ts` nhận yêu cầu HTTP và trả phản hồi cho từng chức năng. |

Các thư mục trong ngoặc là nhóm định tuyến. Ví dụ, `app/(main)/profile/page.tsx` tương ứng với `/profile`. Trang chủ nằm ngoài nhóm này. Khi thay đổi thành phần dùng chung cho học viên, cần kiểm tra cả trang chủ và layout của nhóm `(main)`.

## 3. Bản đồ mã nguồn

| Vị trí | Khi nào cần đọc |
| --- | --- |
| [components/](../components/) | Thay đổi giao diện dùng chung, biểu mẫu, trạng thái React, trình phát hoặc công cụ quản trị. Một số thành phần riêng của từng trang nằm ngay trong `app/`. |
| [lib/](../lib/) | Tìm logic nghiệp vụ, xác thực, kết nối cơ sở dữ liệu, xử lý tệp, tích hợp AI và các hàm dùng chung. |
| [services/](../services/) và [src/services/](../src/services/) | Tra cứu dịch vụ xác thực, phân tích hoạt động và nội dung. Hai thư mục cùng tồn tại, nên lần theo import từ nơi gọi. |
| [schema/](../schema/) | Xem định nghĩa dữ liệu xác thực và nội dung trang chủ, trang giới thiệu. |
| [src/models/](../src/models/) | Xem các model Mongoose cho tài khoản, học liệu, bài tập và lượt làm bài. |
| [scripts/](../scripts/) | Tìm tiến trình nền, công cụ quản trị và chương trình đánh giá chất lượng. |
| [tests/](../tests/) | Tìm kiểm thử theo chức năng. Xem lệnh tương ứng trong [package.json](../package.json). |

Dự án dùng TypeScript, React 19, Next.js 16 và Tailwind CSS 4. Theo [tsconfig.json](../tsconfig.json), `@/` trỏ đến thư mục gốc. Ba tệp `src/app.ts`, `src/route.ts` và `src/server.ts` hiện trống. Điểm bắt đầu để lần theo một API là `app/api/`.

## 4. Phiên đăng nhập và phân quyền

1. Trình duyệt gửi cookie cùng yêu cầu. [lib/http.ts](../lib/http.ts) cấu hình Axios và xử lý làm mới phiên khi API đủ điều kiện trả về 401. Các yêu cầu trong cùng tab dùng chung thao tác làm mới đang chạy.
2. Với `/admin/*` và `/api/admin/*`, [proxy.ts](../proxy.ts) kiểm tra JWT trong cookie `alice_access` trước khi chuyển tiếp. Khi token không hợp lệ, trang chuyển về đăng nhập, còn API trả 401.
3. Proxy không truy vấn MongoDB. Quyền quản trị được kiểm tra tiếp ở phía server qua [lib/auth/admin.ts](../lib/auth/admin.ts) và [lib/auth/session.ts](../lib/auth/session.ts). Khi thêm API quản trị, cần kiểm tra quyền ngay tại đường xử lý API vì người gọi có thể gửi yêu cầu trực tiếp.
4. Với dữ liệu cá nhân, API lấy danh tính từ phiên. Ví dụ, API chuỗi truy cập kiểm tra nguồn yêu cầu và so sánh `owner` với ID của phiên để phát hiện tab cũ sau khi đổi tài khoản.

## 5. Dữ liệu và các luồng tiêu biểu

### Hồ sơ, thư viện và chuỗi truy cập

```mermaid
sequenceDiagram
    participant H as HeaderAuth
    participant L as LibraryProvider
    participant V as VisitProvider
    participant A as POST /api/me/streak
    participant D as MongoDB
    H->>L: Cập nhật tài khoản
    L->>V: Truyền owner
    V->>A: Gửi owner kèm cookie phiên
    A->>A: Kiểm tra phiên và tính ngày Việt Nam
    A->>D: Đọc visit_streaks theo ID tài khoản
    opt Ngày mới
        A->>D: Tạo mới hoặc cập nhật có điều kiện
    end
    A-->>V: streak, added, owner, remainingMs
    V-->>H: Cập nhật huy hiệu qua Context
```

[LibraryProvider](../components/profile/library.tsx) quản lý thư viện cá nhân qua `/api/me/library`. [VisitProvider](../components/profile/visit-streak.tsx) dùng cùng ID tài khoản và chia sẻ kết quả cho huy hiệu trên Header cùng thống kê trong Profile.

- [API chuỗi](../app/api/me/streak/route.ts) dùng collection `visit_streaks` trực tiếp. Mỗi tài khoản có một document với `_id` là ID tài khoản. Khi cập nhật, API kiểm tra cả `lastDay` để tránh hai tab cùng cộng ngày.
- [Thuật toán tính chuỗi](../lib/visit-streak.ts) tính theo ngày truy cập ở Việt Nam. Truy cập liên tiếp tăng chuỗi, bỏ ngày thì bắt đầu lại từ 1. Kỷ lục và tổng số ngày được giữ lại.
- [Cơ chế đồng bộ](../lib/visit-sync.ts) dùng khoảng thời gian server trả về để xác định lúc cần kiểm tra lại. Khi gặp lỗi mạng, trình duyệt thử lại có giới hạn. Xem [kịch bản nghiệm thu](./nghiem-thu-giu-chuoi.md).

### Học liệu và xử lý tệp

1. API tải lên và [lớp lưu trữ](../lib/material-storage.ts) quản lý tệp mới trong vùng `staging` trên R2. MongoDB lưu thông tin học liệu và trạng thái xử lý.
2. [Tiến trình quét](../scripts/material-scan-worker.ts) kết nối MongoDB riêng, nhận tác vụ có thời hạn và dùng ClamAV để quét tệp. Tác vụ hết thời hạn có thể được tiếp nhận lại.
3. Tệp đạt yêu cầu được chuyển sang vùng `verified`. Vùng `preview` chứa bản PDF xem trước. Quyền tải xuống được xử lý riêng với trạng thái quét.

Khi tệp tải lên thành công nhưng chờ xử lý lâu, hãy kiểm tra trạng thái tác vụ trong MongoDB, tiến trình quét, kết nối ClamAV và quyền truy cập R2.

### Các kỹ năng học tập

| Chức năng | API | Dữ liệu và xử lý |
| --- | --- | --- |
| Đọc | [reading](../app/api/skills/reading/) | ReadingMaterial, ReadingRevision, từ vựng và phân tích trong `lib/reading/`, `lib/dictionary/`. |
| Viết | [writing](../app/api/skills/writing/) | WritingPrompt, WritingDraft, WritingAttempt và logic đánh giá trong `lib/writing/`. |
| Nghe | [listening](../app/api/skills/listening/) | ListeningLesson và các hàm xử lý chính tả trong `lib/skills/dictation.ts`. |
| Nói | [speaking](../app/api/skills/speaking/) | SpeakingTopic, SpeakingAttempt, lưu âm thanh, chuyển giọng nói thành văn bản và chấm điểm trong `lib/skills/`. |

Các mô-đun liên quan gồm [AI](../lib/ai/), [kho tri thức](../lib/knowledge/), [flashcard](../lib/flashcards/) và [hoạt động](../lib/activities/). Để xác định một chức năng gọi dịch vụ bên ngoài nào, hãy lần theo import từ API tương ứng và kiểm tra cấu hình của môi trường.

## 6. Vận hành và kiểm thử

Ứng dụng web dùng [lib/mongodb.ts](../lib/mongodb.ts) để tái sử dụng kết nối Mongoose và lần kết nối đang chờ trong cùng tiến trình. Worker có [kết nối riêng](../lib/material-worker-mongodb.ts). Cần cấu hình `MONGODB_URI` cho ứng dụng, `AUTH_SECRET` cho xác thực và các biến riêng của dịch vụ được sử dụng. Không đưa giá trị bí mật vào tài liệu hoặc mã phía trình duyệt.

| Lệnh | Phạm vi |
| --- | --- |
| `npm run dev` | Chạy ứng dụng web ở cổng 3002. |
| `npm run worker:materials` | Chạy riêng tiến trình quét với MongoDB, R2 và ClamAV đã cấu hình. |
| `npm run build` và `npm start` | Tạo bản dựng và chạy máy chủ Next.js ở cổng 3002. |
| `npm run typecheck` và `npm run lint` | Kiểm tra kiểu TypeScript và quy tắc ESLint. |
| `npm test` | Chạy nhóm kiểm thử Reading. |
| `npm run test:writing` | Chạy nhóm kiểm thử Writing được liệt kê trong package.json. |
| `node --import tsx --test tests/visit-sync.test.ts` | Kiểm tra đồng bộ chuỗi truy cập. |

## 7. Tài liệu chuyên sâu

Xem [danh mục tài liệu](./README.md) để tra cứu [xác thực](./auth-and-registration.md), [học liệu và flashcard](./learning-materials.md), [Reading](./reading-dictionary.md), [Writing AI](./writing-ai.md), [Speaking](./speaking.md), [kho tri thức](./knowledge-base.md) và [phân tích hoạt động](./analytics-and-activities.md). Một số báo cáo mô tả các giai đoạn phát triển trước đây. Khi có khác biệt, đối chiếu với mã nguồn của chức năng đang kiểm tra.
