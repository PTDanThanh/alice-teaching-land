import { ExternalLink } from "lucide-react";
import { validateQuizletUrl } from "@/lib/quizlet-url";

type Props = {
    url?: string;
    hasEmbed: boolean;
}

/**
 * FC-03: Component hỗ trợ truy cập Quizlet trực tiếp.
 *
 * - Kiểm tra URL trước khi hiển thị.
 * - Hỗ trợ người học khi iframe yêu cầu CAPTCHA.
 * - Mở Quizlet trong tab mới.
 * - Dùng chung cho Homepage và FlashcardStudy.
 */

export default function QuizletAccess(
    { url,
        hasEmbed
    }: Props) {
    //kiểm tra URL bằng validator hiện có của hệ thống
    const href =
        typeof url === "string"
            ? validateQuizletUrl(url)
            : null;

    // không hiển thị nút nếu Url không hợp lệ 
    if (!href || /\/embed\/?$/.test(new URL(href).pathname)) {
        return null;
    }

    return (
        <div className="mb-3 flex items-wrap items-center gap-3 rounded-xl bg-violet-50 p-3">
            {/* hướng dẫn người học khi gặp xự cố */}
            <p className="min-w-0 flex-1 basis-56 text-sm leading-5  text-stale-700">
                {hasEmbed
                    ? "Nếu Quizlet không hiển thị, bạn có thể mở trực tiếp trong tab mới."
                    : "Bạn có thể mở Quizlet trong tab mới."}
            </p>

            {/* nút mở Quizlet */}
            <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-lg bg-violet-100 px-3 py-1 text-sm font-medium text-violet-700 transition-colors hover:bg-violet-200 focus:outline-none focus:ring-2 focus:ring-violet-500 focus:ring-offset-2"
            >
                Mở Quizlet
                <ExternalLink
                    aria-hidden="true"
                    className="h-4 w-4"
                />
            </a>
        </div>
    );
}