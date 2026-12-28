import type { NextRequest } from "next/server";

import {
    AuthError,
    errorResponse,
    json,
} from "@/lib/auth/http";

import {
    ACCESS_COOKIE,
    clearAuthCookies,
} from "@/lib/auth/tokens";

import {
    changePassword,
    currentUser,
} from "@/services/auth/auth.service";

import {
    changePasswordSchema,
} from "@/schema/auth.schema";

export const runtime = "nodejs";

// ======================================================
// PATCH /api/me/password
// ======================================================

export async function PATCH(request: NextRequest) {
    try {
        // 01. Kiểm tra nguồn request
        const origin = request.headers.get("origin");

        const configuredUrl =
            process.env.NEXT_PUBLIC_SITE_URL?.trim();

        const expectedOrigin = configuredUrl
            ? new URL(configuredUrl).origin
            : process.env.NODE_ENV === "development"
                ? request.nextUrl.origin
                : null;

        if (
            !expectedOrigin ||
            !origin ||
            origin !== expectedOrigin
        ) {
            throw new AuthError(
                "Nguồn gửi yêu cầu không hợp lệ.",
                403,
            );
        }

        // 02. Kiểm tra Content-Type
        const contentType = request.headers
            .get("content-type")
            ?.split(";")[0]
            .trim()
            .toLowerCase();

        if (contentType !== "application/json") {
            throw new AuthError(
                "Định dạng dữ liệu không được hỗ trợ.",
                415,
            );
        }

        // 03. Xác thực người dùng
        const accessToken =
            request.cookies.get(ACCESS_COOKIE)?.value;

        const user = await currentUser(accessToken);

        // 04. Đọc request body
        const body = await request.json().catch(() => null);

        // 05. Validation
        const validation =
            changePasswordSchema.safeParse(body);

        if (!validation.success) {
            return json(
                {
                    message:
                        validation.error.issues[0]?.message ??
                        "Dữ liệu không hợp lệ.",
                },
                400,
            );
        }

        // 06. Thay đổi mật khẩu
        const result = await changePassword(
            user.id,
            validation.data,
        );

        // 07. Trả kết quả
        const response = json(result, 200);

        // 08. Xóa cookie đăng nhập hiện tại
        clearAuthCookies(response);

        return response;
    } catch (error) {
        return errorResponse(error);
    }
}