const updatedAtFormatter = new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Ho_Chi_Minh",
});

export function formatUpdatedAt(value: string | null | undefined) {
    if (!value) return "Chưa cập nhật";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Chưa cập nhật";

    return updatedAtFormatter.format(date);
}