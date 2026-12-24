import type { SkillKey } from "./skill-tabs";

// Mỗi khóa phải khớp với tab hiện có. TypeScript sẽ báo nếu thiếu cấu hình.
const banners = {
  listening: {
    title: "Luyện nghe",
    description: "Nghe từng câu và viết lại những gì bạn nghe được.",
    background: "bg-violet-50",
  },
  speaking: {
    title: "Luyện nói",
    description: "Luyện phát âm và nói tự tin hơn theo từng chủ đề.",
    background: "bg-rose-50",
  },
  reading: {
    title: "Luyện đọc",
    description: "Đọc hiểu từng đoạn và khám phá từ mới trong ngữ cảnh.",
    background: "bg-sky-50",
  },
  writing: {
    title: "Luyện viết",
    description: "Viết theo đề bài và chỉnh sửa bài viết qua từng lần luyện tập.",
    background: "bg-orange-50",
  },
} satisfies Record<SkillKey, { title: string; description: string; background: string }>;

export function SkillBanner({ skill }: { skill: SkillKey }) {
  const banner = banners[skill];
  // Ảnh nằm trong public/images. Trên điện thoại, đặt chữ dưới tranh
  // để không che Alice và hai công trình ở hai đầu banner.
  return (
    <header className={`relative isolate overflow-hidden rounded-2xl text-center sm:rounded-3xl ${banner.background}`}>
      <div
        aria-hidden="true"
        className="aspect-[9/1] w-full bg-[length:100%_100%] bg-center bg-no-repeat md:absolute md:inset-0 md:-z-10 md:aspect-auto"
        style={{ backgroundImage: `url("/images/banner-${skill}.png")` }}
      />
      <div className="px-4 pb-4 pt-2 md:mx-auto md:flex md:aspect-[3.6/1] md:w-[40%] md:flex-col md:justify-center md:px-0 md:py-2">
        <h1 id="skills-heading" className="text-2xl font-extrabold tracking-tight text-[#17143d] lg:text-4xl xl:text-[42px]">
          {banner.title}
        </h1>
        <p className="mt-1 text-balance text-sm leading-snug text-slate-700 lg:mt-2 lg:text-base">
          {banner.description}
        </p>
      </div>
    </header>
  );
}
