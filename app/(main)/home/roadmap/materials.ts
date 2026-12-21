// Ngôn ngữ được hỗ trợ
export type Language = "en" | "fr";

// Các loại tài liệu trên Roadmap
export const labels = {
    word: "Word",
    pdf: "PDF",
} as const;

// Tự động tạo kiểu "word" | "pdf"
export type Station = keyof typeof labels;

// Cấu trúc tài liệu nhận từ API
export interface Material {
    id: string;
    language: Language;
    type: Station;
    title: string;
    description?: string;
    level?: string;
    collection?: string;
}

// Chuẩn hóa dữ liệu từ API /api/materials
export function readMaterials(data: unknown): Material[] {

    // Kiểm tra API có trả về mảng hay không
    if (!Array.isArray(data)) {
        throw new Error("Dữ liệu tài liệu không hợp lệ");
    }

    const rows: Material[] = [];

    for (const raw of data) {

        // Loại bỏ dữ liệu không hợp lệ
        if (!raw || typeof raw !== "object") continue;

        const item = raw as Record<string, unknown>;

        const {
            id,
            language,
            type,
            title,
            description,
            level,
            collection,
            status,
        } = item;

        // Chỉ lấy tài liệu đã xuất bản
        if (status !== undefined && status !== "published") {
            continue;
        }

        // Kiểm tra ID tài liệu
        if (typeof id !== "string" || !id.trim()) {
            continue;
        }

        // Chỉ hỗ trợ tiếng Anh và tiếng Pháp
        if (language !== "en" && language !== "fr") {
            continue;
        }

        // Chỉ lấy Word và PDF
        if (type !== "word" && type !== "pdf") {
            continue;
        }

        // Thêm tài liệu hợp lệ vào danh sách
        rows.push({
            id: id.trim(),
            language,
            type,

            title:
                typeof title === "string" && title.trim()
                    ? title.trim()
                    : `Tài liệu ${labels[type]}`,

            description:
                typeof description === "string"
                    ? description.trim()
                    : "",

            level:
                typeof level === "string"
                    ? level.trim()
                    : "",

            collection:
                typeof collection === "string"
                    ? collection.trim()
                    : "",
        });
    }

    return rows;
}