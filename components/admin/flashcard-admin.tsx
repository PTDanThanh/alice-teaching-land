
"use client";

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type FormEvent,
} from "react";
import {
    Search,
    X,
    CheckCircle2,
    WandSparkles,
    Edit,
    Trash
} from "lucide-react";

import { LuPlus } from "davi-icons/lu";
import { Button as DaviButton } from "@/components/davi-ui/Button";
import Pagination from "../ui/pagination";
import {
    parseQuizletEmbed,
} from "@/lib/quizlet-url";

import type { FlashcardRow } from "@/lib/flashcards/types";
import {
    MODE_KEYS,
    type FlashcardPayload,
} from "@/lib/flashcards/validation";

const MODE_LABELS: Record<string, string> = {
    flashcards: "Flashcards",
    learn: "Learn",
    test: "Test",
    match: "Match",
    spell: "Spell (cần kiểm thử)",
};

const PAGE_SIZE = 10;

function empty(): FlashcardPayload {
    return {
        slug: "",
        title: "",
        description: "",
        language: "en",
        level: "A1",
        quizletUrl: "",
        status: "draft",
        sortOrder: 0,
        modes: {
            flashcards: { enabled: true, embedUrl: "" },
            learn: { enabled: false, embedUrl: "" },
            test: { enabled: false, embedUrl: "" },
            match: { enabled: false, embedUrl: "" },
            spell: { enabled: false, embedUrl: "" },
        },
    };
}

const input =
    "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-100";

// ============================================
// FC-04.1: TỰ ĐỘNG TẠO SLUG TỪ TÊN BỘ THẺ
// ============================================

function generateSlug(value: string): string {
    return value

        // Chuyển toàn bộ thành chữ thường.
        .toLowerCase()

        // Loại bỏ khoảng trắng ở hai đầu.
        .trim()

        // Tách ký tự và dấu Unicode.
        .normalize("NFD")

        // Loại bỏ dấu tiếng Việt và tiếng Pháp.
        .replace(/[\u0300-\u036f]/g, "")

        // Xử lý các ký tự đặc biệt.
        .replace(/đ/g, "d")
        .replace(/œ/g, "oe")
        .replace(/æ/g, "ae")

        // Chuyển khoảng trắng và ký tự đặc biệt
        // thành một dấu gạch nối.
        .replace(/[^a-z0-9]+/g, "-")

        // Giới hạn độ dài theo validation Backend.
        .slice(0, 100)

        // Loại bỏ dấu gạch nối ở đầu và cuối.
        .replace(/^-+|-+$/g, "");
}

export default function FlashcardAdmin() {
    // Dữ liệu bảng và form
    const [rows, setRows] = useState<FlashcardRow[]>([]);
    const [page, setPage] = useState(1);
    const [form, setForm] = useState<FlashcardPayload>(empty);
    const [editing, setEditing] = useState<string | null>(null);
    const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)

    // Trạng thái dialog
    const [dialogOpen, setDialogOpen] = useState(false);

    // MODAL XEM CHI TIẾT FLASHCARD
    //Lưu thông tin bộ thẻ mà admin vừa lựa chọn
    const [detailRow, setDetailRow] =
        useState<FlashcardRow | null>(null);
    //tham chiếu đến phần tử dialog trong DOM
    const detailDialogRef = useRef<HTMLDialogElement>(null);

    // Trạng thái API
    const [busy, setBusy] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [formError, setFormError] = useState("");

    // ============================================
    // Trạng thái nhập nhanh URL Quizlet
    // ============================================

    // Nội dung iframe hoặc URL mà Admin dán vào.
    const [embedInput, setEmbedInput] = useState("");

    // Thông báo khi tạo URL thành công.
    const [embedSuccess, setEmbedSuccess] = useState("");

    // Thông báo khi iframe không hợp lệ.
    const [embedError, setEmbedError] = useState("");

    const [search, setSearch] = useState("");
    //quản lý bộ lọc trạng thái 
    const [statusFilter, setStatusFilter] = useState<"all" | "draft" | "published">("all");


    // ============================================
    // TẢI DANH SÁCH FLASHCARD TỪ MONGODB
    // ============================================

    // Hàm dùng để làm mới danh sách sau khi thêm, sửa, xóa.
    const load = useCallback(async () => {
        setLoading(true);

        try {
            const res = await fetch("/api/admin/flashcards", {
                cache: "no-store",
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(
                    data.error || "Không tải được danh sách bộ thẻ",
                );
            }

            const nextRows = data as FlashcardRow[];
            setRows(nextRows);
            const normalizedQuery = search.trim().toLowerCase();
            const filteredCount = nextRows.filter((row) => {
                if (
                    statusFilter !== "all" &&
                    row.status !== statusFilter
                ) {
                    return false;
                }

                return (
                    !normalizedQuery ||
                    [row.title, row.description, row.slug].some(
                        (value) =>
                            value?.toLowerCase().includes(normalizedQuery),
                    )
                );
            }).length;
            const totalPages = Math.max(
                1,
                Math.ceil(filteredCount / PAGE_SIZE),
            );
            setPage((currentPage) =>
                Math.min(Math.max(currentPage, 1), totalPages),
            );
            setError("");
        } catch (e) {
            setError(
                e instanceof Error
                    ? e.message
                    : "Không thể tải dữ liệu",
            );
        } finally {
            setLoading(false);
        }
    }, [search, statusFilter]);

    // Tải dữ liệu lần đầu khi component được mount.
    useEffect(() => {
        const controller = new AbortController();

        async function loadInitialData() {
            try {
                const res = await fetch("/api/admin/flashcards", {
                    cache: "no-store",
                    signal: controller.signal,
                });

                const data = await res.json();

                if (!res.ok) {
                    throw new Error(
                        data.error || "Không tải được danh sách bộ thẻ",
                    );
                }

                // Chỉ cập nhật khi request chưa bị hủy.
                if (!controller.signal.aborted) {
                    setRows(data);
                    setError("");
                }
            } catch (e) {
                if (controller.signal.aborted) return;

                setError(
                    e instanceof Error
                        ? e.message
                        : "Không thể tải dữ liệu",
                );
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }

        void loadInitialData();

        // Hủy request khi component unmount.
        return () => controller.abort();
    }, []);


    // Khóa cuộn trang khi dialog, modal đang mở
    useEffect(() => {
        if (!dialogOpen && !detailRow) return;

        const oldOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.body.style.overflow = oldOverflow;
        };
    }, [dialogOpen, detailRow]);

    //Xử lý xem Modal chi tiết flashcard
    //Mở modal và truyền dữ liệu được chọn 
    function openDetail(row: FlashcardRow) {
        if (busy) return;

        //lưu dữ liêu bộ thẻ đang xem 
        setDetailRow(row);

        //hiển thị Modal 
        detailDialogRef.current?.showModal();
    }
    //Đóng modal chi tiết 
    function closeDetail() {
        detailDialogRef.current?.close();
    }
    //chuyển từ xem chi tiết sang chỉnh sửa
    function editFromDetail() {
        if (!detailRow || busy) return;

        //dữ lại dữ liệu khi đóng modal 
        const selectedRow = detailRow;
        closeDetail();
        //tái sử dụng hàm chỉnh sửa đã có 
        edit(selectedRow);
    }

    //reset lại dữ liệu khi nhập nhanh 
    function resetEmbedInput() {
        setEmbedInput("");
        setEmbedSuccess("");
        setEmbedError("");
    }

    // Mở dialog thêm mới
    function create() {
        setSlugManuallyEdited(false);
        resetEmbedInput();
        setEditing(null);
        setForm(empty());
        setFormError("");
        setDialogOpen(true);
    }

    // tự động điền cấu trúc 
    function generateEmbedUrls() {
        //xóa thông báo trước đó 
        setEmbedError("");
        setEmbedSuccess("");

        //kiểm tra Admin đã nhập dữ liệu chưa
        if (!embedInput.trim()) {
            setEmbedError("Vui lòng nhập URL hoặc iframe Quizlet.");
            return;
        }

        //trích xuất thông tin từ iframe hoặc URL
        const result = parseQuizletEmbed(embedInput);

        if (!result) {
            setEmbedError("Không nhận diện được URL hoặc iframe Quizlet hợp lệ.");
            return;
        }


        // Kiểm tra có URL hiện tại nào sẽ bị thay thế không. 
        const hasExistingUrls = MODE_KEYS.some((key) => {
            const currentUrl = form.modes[key].embedUrl.trim();
            return (
                currentUrl !== "" &&
                currentUrl !== result.forMode(key)
            );
        });

        //tránh ghi đè cấu hình cũ ngoài ý kiến 
        if (
            hasExistingUrls &&
            !window.confirm(
                "Bộ thẻ đã có cấu hình URL khác. Bạn có muốn thay thế toàn bộ URL nhúng không"
            )
        ) {
            return;
        }
        // Cập nhật form bằng dữ liệu mới.
        setForm((prev) => {

            // Sao chép cấu hình để không thay đổi state trực tiếp.
            const nextModes = structuredClone(prev.modes);

            // Tạo URL cho toàn bộ các chế độ.
            for (const key of MODE_KEYS) {

                nextModes[key] = {
                    ...nextModes[key],

                    // Giữ nguyên trạng thái bật/tắt của Admin.
                    embedUrl: result.forMode(key),
                };
            }

            return {
                ...prev,
                modes: nextModes,
            };
        });

        // Thông báo kết quả.
        setEmbedSuccess(
            `Đã tạo ${MODE_KEYS.length} URL nhúng cho bộ thẻ ID ${result.id}.`,
        );
    }
    // Mở dialog chỉnh sửa
    function edit(row: FlashcardRow) {
        setEditing(row._id);
        resetEmbedInput();
        setForm({
            slug: row.slug,
            title: row.title,
            description: row.description,
            language: row.language,
            level: row.level,
            quizletUrl: row.quizletUrl,
            status: row.status,
            sortOrder: row.sortOrder,
            modes: structuredClone(row.modes),
        });

        setFormError("");
        setDialogOpen(true);
    }

    // Đóng dialog
    function closeDialog() {
        if (busy) return;

        setDialogOpen(false);
        setEditing(null);
        setForm(empty());
        setFormError("");
    }

    // Lưu dữ liệu thêm hoặc sửa
    async function save(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        setBusy(true);
        setFormError("");

        try {
            const res = await fetch(
                editing
                    ? `/api/admin/flashcards/${editing}`
                    : "/api/admin/flashcards",
                {
                    method: editing ? "PUT" : "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(form),
                },
            );

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Không lưu được");
            }

            // Lưu thành công: đóng dialog và tải lại bảng
            setDialogOpen(false);
            setEditing(null);
            setForm(empty());

            await load();
        } catch (e) {
            setFormError(
                e instanceof Error ? e.message : "Không lưu được",
            );
        } finally {
            setBusy(false);
        }
    }

    // Xóa bộ thẻ
    async function remove(row: FlashcardRow) {
        if (!window.confirm(`Xóa bộ thẻ “${row.title}”?`)) {
            return;
        }

        setBusy(true);
        setError("");

        try {
            const res = await fetch(
                `/api/admin/flashcards/${row._id}`,
                { method: "DELETE" },
            );

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || "Không xóa được");
            }

            await load();
        } catch (e) {
            setError(
                e instanceof Error ? e.message : "Không xóa được",
            );
        } finally {
            setBusy(false);
        }
    }

    // ==================================================
    // TÌM KIẾM VÀ LỌC DỮ LIỆU
    // ==================================================

    // Chuẩn hóa từ khóa tìm kiếm
    const query = search.trim().toLowerCase();

    const filtered = rows.filter((row) => {
        // Lọc theo trạng thái xuất bản
        if (statusFilter !== "all" && row.status !== statusFilter) {
            return false;
        }

        // Tìm kiếm theo tên, mô tả hoặc slug
        return (
            !query ||
            [row.title, row.description, row.slug].some(
                (value) => value?.toLowerCase().includes(query),
            )
        );
    });

    // ==================================================
    // PHÂN TRANG
    // ==================================================

    // Số lượng bộ thẻ tối đa trên mỗi trang
    const pageSize = PAGE_SIZE;

    // Tổng số bộ thẻ sau khi lọc
    const totalItems = filtered.length;

    // Tính tổng số trang
    const totalPages = Math.ceil(totalItems / pageSize);

    // Đảm bảo trang hiển thị luôn hợp lệ
    // Ví dụ đang ở trang 3 nhưng sau khi xóa chỉ còn 2 trang
    // thì giao diện sẽ hiển thị trang 2
    const currentPage = Math.max(
        1,
        Math.min(page, totalPages),
    );

    // Vị trí bắt đầu lấy dữ liệu
    const startIndex = (currentPage - 1) * pageSize;

    // Vị trí kết thúc lấy dữ liệu
    const endIndex = Math.min(
        startIndex + pageSize,
        totalItems,
    );

    // Chỉ lấy dữ liệu thuộc trang hiện tại
    const pageRows = filtered.slice(
        startIndex,
        endIndex,
    );

    return (
        <main className="mx-auto max-w-7xl space-y-5 p-5">
            {/* ===================================== */}
            {/* HEADER */}
            {/* ===================================== */}

            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-bold text-slate-900">
                        Quản lý Flashcard
                    </h1>

                    <p className="mt-1 text-sm text-slate-500">
                        Quản lý bộ thẻ và các chế độ nhúng Quizlet
                    </p>
                </div>

                <DaviButton
                    type="button"
                    size="lg"
                    onClick={create}
                    disabled={busy}
                    iconLeft={<LuPlus size={16} aria-hidden />}
                >
                    Thêm bộ thẻ
                </DaviButton>
            </div>

            {error && (
                <p
                    role="alert"
                    className="rounded-xl bg-red-50 p-3 text-sm text-red-700"
                >
                    {error}
                </p>
            )}

            {/* ===================================== */}
            {/* BẢNG DANH SÁCH BỘ THẺ */}
            {/* ===================================== */}

            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-bold text-slate-900">
                        Danh sách bộ thẻ ({totalItems}/{rows.length})
                    </h2>
                    {/* Khu vực tìm kiếm và bộ lọc trạng thái */}
                    <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">

                        {/* Tìm kiếm bộ thẻ */}
                        <div className="relative w-full sm:w-72">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />

                            <input
                                aria-label="Tìm kiếm bộ thẻ"
                                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none "
                                placeholder="Tìm bộ thẻ..."
                                value={search}
                                onChange={(e) => {
                                    setSearch(e.target.value);
                                    setPage(1);
                                }}
                            />
                        </div>

                        {/* Bộ lọc trạng thái */}
                        <select
                            aria-label="Lọc theo trạng thái"
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none sm:w-auto"
                            value={statusFilter}
                            onChange={(e) => {
                                // Cập nhật trạng thái cần lọc
                                setStatusFilter(
                                    e.target.value as typeof statusFilter,
                                );

                                // Quay về trang đầu tiên khi thay đổi bộ lọc
                                setPage(1);
                            }}

                        >
                            <option value="all">Tất cả trạng thái</option>
                            <option value="draft">Bản nháp</option>
                            <option value="published">Xuất bản</option>
                        </select>

                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-sm">
                        <thead>
                            <tr className="border-b cursor-pointer border-slate-200 text-slate-500">
                                <th className="py-3 pr-3">Bộ thẻ</th>
                                <th className="pr-3">Ngôn ngữ</th>
                                <th className="pr-3">Chế độ học</th>
                                <th className="pr-3">Trạng thái</th>
                                <th>Thao tác</th>
                            </tr>
                        </thead>

                        <tbody>
                            {!loading &&
                                pageRows.map((row) => (
                                    <tr
                                        key={row._id}
                                        className="border-b cursor-pointer border-slate-100 last:border-b-0 hover:bg-slate-50"
                                        onClick={() => setDetailRow(row)}
                                    >
                                        <td className="py-4 pr-3 font-medium text-slate-900">
                                            {row.title}

                                            <p className="mt-0.5 text-xs font-normal text-slate-400">
                                                {row.slug}
                                            </p>
                                        </td>

                                        <td className="pr-3">
                                            {row.language === "en"
                                                ? "Tiếng Anh"
                                                : "Tiếng Pháp"}
                                        </td>

                                        <td className="pr-3 text-slate-600">
                                            {MODE_KEYS.filter(
                                                (key) => row.modes?.[key]?.enabled,
                                            )
                                                .map((key) => MODE_LABELS[key])
                                                .join(", ") || "—"}
                                        </td>

                                        <td className="pr-3">
                                            <span
                                                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${row.status === "published"
                                                    ? "bg-emerald-50 text-emerald-700"
                                                    : "bg-amber-50 text-amber-700"
                                                    }`}
                                            >
                                                {row.status === "published"
                                                    ? "Xuất bản"
                                                    : "Bản nháp"}
                                            </span>
                                        </td>

                                        <td className="whitespace-nowrap">
                                            <button
                                                type="button"
                                                disabled={busy}
                                                className="mr-3 font-medium text-violet-700 hover:underline"
                                                onClick={() => edit(row)}
                                            >
                                                <Edit className="h-4 w-4" />
                                            </button>

                                            <button
                                                type="button"
                                                disabled={busy}
                                                className="font-medium text-red-600 hover:underline disabled:opacity-50"
                                                onClick={() => void remove(row)}
                                            >
                                                <Trash className="h-4 w-4 " />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>

                    {loading && (
                        <p className="py-8 text-center text-sm text-slate-500">
                            Đang tải...
                        </p>
                    )}

                    {!loading && filtered.length === 0 && (
                        <p className="py-8 text-center text-sm text-slate-500">
                            Chưa có bộ thẻ phù hợp
                        </p>
                    )}
                </div>
                {/* ===================================== */}
                {/* THANH PHÂN TRANG */}
                {/* ===================================== */}

                {!loading && totalItems > 0 && (
                    <div
                        className="mt-4 flex flex-col items-center justify-between gap-4 border-t boder-slate-200 pt-4 sm:flex-row"
                    >
                        {/* Hiển thị phạm vi dữ liệu hiện tại  */}
                        <p className="text-sm text-slate-500">
                            Hiển thị {" "}
                            <span className="font-semibold text-slate-700">
                                {startIndex + 1} - {endIndex}
                            </span>
                            {" "} trong tổng số {" "}
                            <span className="font-seimnold text-slate-700">
                                {totalItems}
                            </span>
                        </p>
                        {/* chỉ hiển thị nút phân trang khi có từ hai trang */}
                        {totalPages > 1 &&
                            <Pagination
                                currentPage={currentPage}
                                totalPages={totalPages}
                                onPageChange={setPage}
                            />
                        }
                    </div>
                )}
            </section>


            {/* ===================================== */}
            {/* DIALOG THÊM / CHỈNH SỬA */}
            {/* ===================================== */}

            {dialogOpen && (
                <div
                    className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-[2px] sm:p-6"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) {
                            closeDialog();
                        }
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="flashcard-dialog-title"
                        className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
                    >
                        {/* Header dialog */}

                        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
                            <div>
                                {/* <h2
                  id="flashcard-dialog-title"
                  className="text-lg font-bold text-slate-900"
                >
                  {editing
                    ? "Chỉnh sửa bộ thẻ"
                    : "Thêm bộ thẻ mới"}
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  Thông tin bộ thẻ và cấu hình chế độ học
                </p> */}
                            </div>

                            <button
                                type="button"
                                aria-label="Đóng dialog"
                                onClick={closeDialog}
                                disabled={busy}
                                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>

                        <form
                            onSubmit={save}
                            className="flex min-h-0 flex-1 flex-col"
                        >
                            {/* Nội dung dialog cuộn độc lập */}

                            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
                                {formError && (
                                    <p
                                        role="alert"
                                        className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-red-700"
                                    >
                                        {formError}
                                    </p>
                                )}

                                <div className="grid gap-6 lg:grid-cols-2">
                                    {/* ============================ */}
                                    {/* CỘT TRÁI: THÔNG TIN BỘ THẺ */}
                                    {/* ============================ */}

                                    <section className="space-y-4 lg:border-r lg:border-slate-200 lg:pr-6">
                                        <div>
                                            <h3 className="font-bold text-slate-900">
                                                Thông tin bộ thẻ
                                            </h3>

                                            <p className="mt-1 text-xs text-slate-500">
                                                Nội dung hiển thị trong danh sách Flashcards
                                            </p>
                                        </div>

                                        <label className="block text-sm font-medium text-slate-700">
                                            Tên bộ thẻ
                                            <input
                                                required
                                                maxLength={180}
                                                className={input}
                                                value={form.title}
                                                onChange={(e) => {

                                                    const title = e.target.value;

                                                    // Cập nhật tên và tự động sinh slug.
                                                    setForm((prev) => ({
                                                        ...prev,

                                                        title,

                                                        // Nếu Admin đã chỉnh sửa thủ công
                                                        // thì giữ nguyên slug hiện tại.
                                                        slug: slugManuallyEdited
                                                            ? prev.slug
                                                            : generateSlug(title),
                                                    }));
                                                }}
                                            />
                                        </label>

                                        {/* ===================================== */}
                                        {/* FC-04.1: SLUG TỰ ĐỘNG                */}
                                        {/* ===================================== */}

                                        <div className="space-y-1">

                                            {/* Tiêu đề và nút tạo lại slug */}
                                            <div className="flex items-center justify-between gap-2">

                                                <label
                                                    htmlFor="flashcard-slug"
                                                    className="text-sm font-medium text-slate-700"
                                                >
                                                    Slug
                                                </label>

                                                {/* Cho phép Admin tạo lại slug từ tên hiện tại */}
                                                <button
                                                    type="button"
                                                    disabled={busy || !form.title.trim()}
                                                    onClick={() => {

                                                        // Bật lại chế độ tự động.
                                                        setSlugManuallyEdited(false);

                                                        // Tạo lại slug từ tên bộ thẻ.
                                                        setForm((prev) => ({
                                                            ...prev,
                                                            slug: generateSlug(prev.title),
                                                        }));
                                                    }}
                                                    className="
                inline-flex
                items-center
                gap-1
                text-xs
                font-semibold
                text-violet-600
                transition-colors
                hover:text-violet-800
                disabled:cursor-not-allowed
                disabled:opacity-40
            "
                                                >
                                                    <WandSparkles className="size-3.5" />

                                                    Tạo lại
                                                </button>

                                            </div>

                                            {/* Ô nhập slug */}
                                            <input
                                                id="flashcard-slug"
                                                type="text"
                                                required
                                                maxLength={100}
                                                className={input}
                                                placeholder="Tự động tạo từ tên bộ thẻ"
                                                value={form.slug}
                                                onChange={(e) => {

                                                    const value = e.target.value;

                                                    // Khi Admin tự nhập slug,
                                                    // tạm dừng việc tự động cập nhật theo tên.
                                                    setSlugManuallyEdited(true);

                                                    setForm((prev) => ({
                                                        ...prev,
                                                        slug: value,
                                                    }));
                                                }}

                                                // Chuẩn hóa slug thủ công khi rời khỏi ô nhập.
                                                onBlur={() => {

                                                    if (!slugManuallyEdited) return;

                                                    setForm((prev) => ({
                                                        ...prev,
                                                        slug: generateSlug(prev.slug),
                                                    }));
                                                }}
                                            />

                                            {/* Xem trước đường dẫn của học viên */}
                                            {form.slug && (
                                                <p className="mt-1.5 wrap-anywhere text-xs text-slate-400">
                                                    /flashcards/
                                                    <span className="font-medium text-violet-600">
                                                        {form.slug}
                                                    </span>
                                                </p>
                                            )}


                                        </div>

                                        <label className="block text-sm font-medium text-slate-700">
                                            Mô tả
                                            <textarea
                                                rows={3}
                                                className={input}
                                                value={form.description}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        description: e.target.value,
                                                    })
                                                }
                                            />
                                        </label>

                                        <div className="grid grid-cols-2 gap-3">
                                            <label className="block text-sm font-medium text-slate-700">
                                                Ngôn ngữ
                                                <select
                                                    className={input}
                                                    value={form.language}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            language: e.target.value as
                                                                | "en"
                                                                | "fr",
                                                        })
                                                    }
                                                >
                                                    <option value="en">Tiếng Anh</option>
                                                    <option value="fr">Tiếng Pháp</option>
                                                </select>
                                            </label>

                                            <label className="block text-sm font-medium text-slate-700">
                                                Trình độ
                                                <input
                                                    className={input}
                                                    value={form.level}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            level: e.target.value,
                                                        })
                                                    }
                                                />
                                            </label>
                                        </div>

                                        <label className="block text-sm font-medium text-slate-700">
                                            Link bộ thẻ Quizlet
                                            <input
                                                required
                                                type="url"
                                                className={input}
                                                placeholder="https://quizlet.com/..."
                                                value={form.quizletUrl}
                                                onChange={(e) =>
                                                    setForm({
                                                        ...form,
                                                        quizletUrl: e.target.value,
                                                    })
                                                }
                                            />
                                        </label>

                                        <div className="grid grid-cols-2 gap-3">
                                            <label className="block text-sm font-medium text-slate-700">
                                                Trạng thái
                                                <select
                                                    className={input}
                                                    value={form.status}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            status: e.target.value as
                                                                | "draft"
                                                                | "published",
                                                        })
                                                    }
                                                >
                                                    <option value="draft">Bản nháp</option>
                                                    <option value="published">Xuất bản</option>
                                                </select>
                                            </label>

                                            <label className="block text-sm font-medium text-slate-700">
                                                Thứ tự
                                                <input
                                                    type="number"
                                                    className={input}
                                                    value={form.sortOrder}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            sortOrder: Number(e.target.value),
                                                        })
                                                    }
                                                />
                                            </label>
                                        </div>
                                    </section>

                                    {/* ============================ */}
                                    {/* CỘT PHẢI: CHẾ ĐỘ HỌC */}
                                    {/* ============================ */}

                                    <section className="space-y-4">

                                        {/* ===================================== */}
                                        {/* FC-04: NHẬP NHANH QUIZLET             */}
                                        {/* ===================================== */}

                                        <div className="rounded-2xl border border-violet-200 bg-[#F6F3FF] p-4">

                                            {/* Tiêu đề */}
                                            <div className="flex items-center gap-2">

                                                <div className="flex size-9 items-center justify-center rounded-xl bg-violet-100">

                                                    <WandSparkles
                                                        className="size-5 text-violet-700"
                                                    />

                                                </div>

                                                <h3 className="font-bold text-slate-900">
                                                    Tạo cấu hình tự động
                                                </h3>

                                            </div>

                                            {/* Hướng dẫn Admin */}
                                            <p className="mt-3 text-xs leading-5 text-slate-600">
                                                Trên Quizlet, chọn dấu ba chấm → Nhúng →
                                                Sao chép HTML. Sau đó dán toàn bộ nội dung
                                                vào ô bên dưới.
                                            </p>

                                            {/* Nhập iframe hoặc URL */}
                                            <textarea
                                                aria-label="Mã nhúng Quizlet"
                                                rows={4}
                                                value={embedInput}
                                                disabled={busy}
                                                onChange={(e) => {
                                                    setEmbedInput(e.target.value);

                                                    // Xóa thông báo khi Admin nhập lại.
                                                    setEmbedError("");
                                                    setEmbedSuccess("");
                                                }}
                                                placeholder={'<iframe src="https://quizlet.com/..."></iframe>'}
                                                className="
                mt-3
                w-full
                resize-y
                rounded-xl
                border
                border-violet-200
                bg-white
                px-3
                py-3
                font-mono
                text-xs
                leading-5
                text-slate-700
                outline-none
                transition
                focus:border-violet-500
                focus:ring-2
                focus:ring-violet-100
            "
                                            />

                                            {/* Nút tạo URL */}
                                            <button
                                                type="button"
                                                disabled={busy || !embedInput.trim()}
                                                onClick={generateEmbedUrls}
                                                className="
                mt-3
                inline-flex
                w-full
                items-center
                justify-center
                gap-2
                rounded-xl
                bg-[#5143EF]
                px-4
                py-2.5
                text-sm
                font-semibold
                text-white
                transition-colors
                hover:bg-[#4435DC]
                disabled:cursor-not-allowed
                disabled:opacity-50
            "
                                            >
                                                <WandSparkles className="size-4" />

                                                Tạo URL tự động

                                            </button>

                                            {/* Thông báo thành công */}
                                            {embedSuccess && (
                                                <div
                                                    role="status"
                                                    className="mt-3 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-700"
                                                >
                                                    <CheckCircle2 className="size-4 shrink-0" />

                                                    <span>{embedSuccess}</span>
                                                </div>
                                            )}

                                            {/* Thông báo lỗi */}
                                            {embedError && (
                                                <div
                                                    role="alert"
                                                    className="mt-3 rounded-xl bg-red-50 p-3 text-xs text-red-600"
                                                >
                                                    {embedError}
                                                </div>
                                            )}

                                        </div>

                                        {/* ===================================== */}
                                        {/* DANH SÁCH CHẾ ĐỘ HỌC                  */}
                                        {/* ===================================== */}

                                        <div>

                                            <h3 className="font-bold text-slate-900">
                                                Chế độ học Quizlet
                                            </h3>

                                            <p className="mt-1 text-xs leading-5 text-slate-500">
                                                Chọn những chế độ học muốn sử dụng.
                                                Bạn vẫn có thể chỉnh sửa từng URL bên dưới.
                                            </p>

                                        </div>

                                        {MODE_KEYS.map((key) => (
                                            <div
                                                key={key}
                                                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
                                            >
                                                <label className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                                                    <input
                                                        type="checkbox"
                                                        disabled={key === "flashcards"}
                                                        checked={form.modes[key].enabled}
                                                        className="h-4 w-4 accent-violet-600"
                                                        onChange={(e) =>
                                                            setForm({
                                                                ...form,
                                                                modes: {
                                                                    ...form.modes,
                                                                    [key]: {
                                                                        ...form.modes[key],
                                                                        enabled: e.target.checked,
                                                                    },
                                                                },
                                                            })
                                                        }
                                                    />

                                                    {MODE_LABELS[key]}

                                                    {key === "flashcards" && (
                                                        <span className="ml-auto text-xs font-normal text-violet-600">
                                                            Mặc định
                                                        </span>
                                                    )}
                                                </label>

                                                <input
                                                    type="url"
                                                    className={input}
                                                    placeholder="https://quizlet.com/.../embed"
                                                    value={form.modes[key].embedUrl}
                                                    onChange={(e) =>
                                                        setForm({
                                                            ...form,
                                                            modes: {
                                                                ...form.modes,
                                                                [key]: {
                                                                    ...form.modes[key],
                                                                    embedUrl: e.target.value,
                                                                },
                                                            },
                                                        })
                                                    }
                                                />
                                            </div>
                                        ))}
                                    </section>
                                </div>
                            </div>

                            {/* Footer dialog luôn nằm phía dưới */}

                            <div className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:px-6">
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={closeDialog}
                                    className="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                    Hủy
                                </button>

                                <button
                                    type="submit"
                                    disabled={busy}
                                    className="rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
                                >
                                    {busy
                                        ? "Đang lưu..."
                                        : editing
                                            ? "Lưu thay đổi"
                                            : "Thêm bộ thẻ"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </main>
    );
}
