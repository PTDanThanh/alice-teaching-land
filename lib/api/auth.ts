
import { apiClient, getApiErrorMessage } from "@/lib/http";
import type { ChangePasswordInput } from "@/schema/auth.schema";

export type RegisterResponse = {
    success?: boolean;
    message?: string;
    data?: {
        email?: string;
        fullName?: string;
    };
};

export async function register(
    fullName: string,
    email: string,
    password: string,
): Promise<RegisterResponse> {
    try {
        const { data } = await apiClient.post<RegisterResponse>(
            "/api/register",
            { fullName, email, password },
        );

        return data;
    } catch (error) {
        throw new Error(
            getApiErrorMessage(error, "Không thể đăng ký."),
        );
    }
}
// ======================================================
// CHANGE PASSWORD
// ======================================================

export type ChangePasswordResponse = {
    message: string;
    requireLogin: boolean;
};

export async function changePassword(
    input: ChangePasswordInput,
): Promise<ChangePasswordResponse> {
    try {
        const { data } =
            await apiClient.patch<ChangePasswordResponse>(
                "/api/me/password",
                {
                    oldPassword: input.oldPassword,
                    newPassword: input.newPassword,
                },
            );

        return data;
    } catch (error) {
        throw new Error(
            getApiErrorMessage(
                error,
                "Không thể đổi mật khẩu. Vui lòng thử lại.",
            ),
        );
    }
}