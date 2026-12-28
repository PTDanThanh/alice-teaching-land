"use client";

import {
    useRef,
    useState,
    type FormEvent,
} from "react";

import {
    CheckCircle2,
    Eye,
    EyeOff,
    LoaderCircle,
    LockKeyhole,
    X,
} from "lucide-react";

import { changePassword } from "@/lib/api/auth";
import { changePasswordSchema } from "@/schema/auth.schema";

// ======================================================
// 01. PASSWORD INPUT
// ======================================================

interface PasswordInputProps {
    id: string;
    label: string;
    placeholder: string;
    value: string;
    onChange: (value: string) => void;
    autoComplete: "current-password" | "new-password";
    disabled?: boolean;
    error?: string;
}

function PasswordInput({
    id,
    label,
    placeholder,
    value,
    onChange,
    autoComplete,
    disabled,
    error,
}: PasswordInputProps) {
    const [visible, setVisible] = useState(false);

    return (
        <div className="space-y-2">
            <label
                htmlFor={id}
                className="block text-[13px] font-semibold text-[#070e30]"
            >
                {label}
            </label>

            <div className="relative">
                <input
                    id={id}
                    name={id}
                    type={visible ? "text" : "password"}
                    value={value}
                    onChange={(event) =>
                        onChange(event.target.value)
                    }
                    placeholder={placeholder}
                    autoComplete={autoComplete}
                    disabled={disabled}
                    required
                    aria-invalid={Boolean(error)}
                    aria-describedby={
                        error ? `${id}-error` : undefined
                    }
                    className={`
                        h-11 w-full rounded-xl border
                        bg-white px-3.5 pr-11
                        text-sm text-[#070e30]
                        outline-none transition
                        placeholder:text-slate-400
                        disabled:cursor-not-allowed
                        disabled:bg-slate-50
                        ${
                            error
                                ? "border-red-400 focus:ring-2 focus:ring-red-100"
                                : "border-slate-200 focus:border-[#8200ff] focus:ring-2 focus:ring-purple-100"
                        }
                    `}
                />

                <button
                    type="button"
                    disabled={disabled}
                    onClick={() => setVisible(!visible)}
                    aria-label={
                        visible
                            ? `Ẩn ${label.toLowerCase()}`
                            : `Hiện ${label.toLowerCase()}`
                    }
                    className="
                        absolute right-3 top-1/2
                        -translate-y-1/2
                        rounded-md p-1
                        text-slate-400 transition
                        hover:text-[#5800e6]
                    "
                >
                    {visible ? (
                        <EyeOff size={18} />
                    ) : (
                        <Eye size={18} />
                    )}
                </button>
            </div>

            {error && (
                <p
                    id={`${id}-error`}
                    className="text-xs text-red-600"
                >
                    {error}
                </p>
            )}
        </div>
    );
}

// ======================================================
// 02. FORM DATA
// ======================================================

type PasswordForm = {
    oldPassword: string;
    newPassword: string;
    confirmPassword: string;
};

type FieldErrors = Partial<
    Record<keyof PasswordForm, string>
>;

const initialForm: PasswordForm = {
    oldPassword: "",
    newPassword: "",
    confirmPassword: "",
};

// ======================================================
// 03. CHANGE PASSWORD DIALOG
// ======================================================

export default function ChangePasswordDialog() {
    const dialogRef = useRef<HTMLDialogElement>(null);

    const busyRef = useRef(false);

    const [form, setForm] =
        useState<PasswordForm>(initialForm);

    const [errors, setErrors] =
        useState<FieldErrors>({});

    const [apiError, setApiError] = useState("");

    const [loading, setLoading] = useState(false);

    const [success, setSuccess] = useState(false);

    const [formKey, setFormKey] = useState(0);

    // ==================================================
    // 04. RESET FORM
    // ==================================================

    function resetForm() {
        setForm(initialForm);
        setErrors({});
        setApiError("");
        setSuccess(false);
        setFormKey((previous) => previous + 1);
    }

    // ==================================================
    // 05. OPEN / CLOSE
    // ==================================================

    function openDialog() {
        resetForm();
        dialogRef.current?.showModal();
    }

    function closeDialog() {
        if (busyRef.current) return;

        if (success) {
            window.location.replace("/login");
            return;
        }

        dialogRef.current?.close();
        resetForm();
    }

    // ==================================================
    // 06. UPDATE FIELD
    // ==================================================

    function updateField(
        field: keyof PasswordForm,
        value: string,
    ) {
        setForm((previous) => ({
            ...previous,
            [field]: value,
        }));

        setErrors({});
        setApiError("");
    }

    // ==================================================
    // 07. VALIDATION
    // ==================================================

    function validateForm(): boolean {
        const fieldErrors: FieldErrors = {};

        const validation = changePasswordSchema.safeParse({
            oldPassword: form.oldPassword,
            newPassword: form.newPassword,
        });

        if (!validation.success) {
            for (const issue of validation.error.issues) {
                const field = issue.path[0];

                if (
                    field === "oldPassword" ||
                    field === "newPassword"
                ) {
                    fieldErrors[field] ??= issue.message;
                }
            }
        }

        if (!form.confirmPassword) {
            fieldErrors.confirmPassword =
                "Vui lòng nhập lại mật khẩu mới.";
        } else if (
            form.newPassword !== form.confirmPassword
        ) {
            fieldErrors.confirmPassword =
                "Mật khẩu xác nhận không khớp.";
        }

        setErrors(fieldErrors);

        return Object.keys(fieldErrors).length === 0;
    }

    // ==================================================
    // 08. SUBMIT
    // ==================================================

    async function handleSubmit(
        event: FormEvent<HTMLFormElement>,
    ) {
        event.preventDefault();

        if (busyRef.current) return;

        setApiError("");

        if (!validateForm()) return;

        busyRef.current = true;
        setLoading(true);

        try {
            await changePassword({
                oldPassword: form.oldPassword,
                newPassword: form.newPassword,
            });

            setForm(initialForm);
            setErrors({});
            setSuccess(true);
        } catch (error) {
            setApiError(
                error instanceof Error
                    ? error.message
                    : "Không thể đổi mật khẩu.",
            );
        } finally {
            busyRef.current = false;
            setLoading(false);
        }
    }

    // ==================================================
    // 09. UI
    // ==================================================

    return (
        <>
            {/* NÚT ĐỔI MẬT KHẨU */}

            <button
                type="button"
                onClick={openDialog}
                className="
                    ml-auto shrink-0
                    rounded-lg border border-[#5800e6]
                    bg-white px-2.5 py-1.5
                    text-xs font-semibold text-[#5800e6]
                    transition
                    hover:bg-[#5800e6]
                    hover:text-white
                "
            >
                Đổi mật khẩu
            </button>

            {/* POPUP */}

            <dialog
                ref={dialogRef}
                aria-labelledby="change-password-title"
                onCancel={(event) => {
                    event.preventDefault();
                    closeDialog();
                }}
                onClick={(event) => {
                    if (
                        event.target === event.currentTarget &&
                        !success
                    ) {
                        closeDialog();
                    }
                }}
                className="
                    fixed inset-0 m-auto
                    max-h-[90dvh] w-[92%]
                    max-w-[440px]
                    overflow-y-auto
                    rounded-3xl border-0
                    bg-white p-0
                    text-[#070e30]
                    shadow-2xl
                    backdrop:bg-slate-950/35
                    backdrop:backdrop-blur-[3px]
                "
            >
                {success ? (
                    <div
                        role="status"
                        className="
                            flex flex-col items-center
                            px-7 py-9 text-center
                        "
                    >
                        <div
                            className="
                                mb-5 grid size-16
                                place-items-center
                                rounded-full bg-emerald-50
                            "
                        >
                            <CheckCircle2
                                size={34}
                                className="text-emerald-500"
                            />
                        </div>

                        <h2
                            id="change-password-title"
                            className="text-xl font-bold"
                        >
                            Đổi mật khẩu thành công
                        </h2>

                        <p className="mt-3 text-sm leading-6 text-slate-500">
                            Mật khẩu của bạn đã được cập nhật.
                            Vui lòng đăng nhập lại để tiếp tục.
                        </p>

                        <button
                            type="button"
                            autoFocus
                            onClick={() =>
                                window.location.replace("/login")
                            }
                            className="
                                mt-6 h-11 w-full
                                rounded-xl bg-[#5800e6]
                                text-sm font-semibold
                                text-white transition
                                hover:bg-[#4700bd]
                            "
                        >
                            Đăng nhập lại
                        </button>
                    </div>
                ) : (
                    <form
                        key={formKey}
                        onSubmit={handleSubmit}
                        noValidate
                        className="p-6 sm:p-7"
                    >
                        {/* HEADER */}

                        <div className="flex items-start justify-between gap-4">
                            <div className="flex items-center gap-3">
                                <div
                                    className="
                                        grid size-10
                                        shrink-0 place-items-center
                                        rounded-xl bg-[#f1eaff]
                                    "
                                >
                                    <LockKeyhole
                                        size={21}
                                        className="text-[#5800e6]"
                                    />
                                </div>

                                <h2
                                    id="change-password-title"
                                    className="
                                        text-[19px] font-bold
                                        tracking-tight
                                    "
                                >
                                    Đổi mật khẩu
                                </h2>
                            </div>

                            <button
                                type="button"
                                onClick={closeDialog}
                                disabled={loading}
                                aria-label="Đóng"
                                className="
                                    rounded-lg p-2
                                    text-slate-400 transition
                                    hover:bg-slate-100
                                    hover:text-slate-700
                                "
                            >
                                <X size={19} />
                            </button>
                        </div>

                        <p className="mt-4 text-[13px] leading-5 text-slate-500">
                            Nhập mật khẩu hiện tại và mật khẩu
                            mới để cập nhật tài khoản của bạn.
                        </p>

                        {/* INPUTS */}

                        <div className="mt-6 space-y-4">
                            <PasswordInput
                                id="oldPassword"
                                label="Mật khẩu hiện tại"
                                placeholder="Nhập mật khẩu hiện tại"
                                value={form.oldPassword}
                                autoComplete="current-password"
                                disabled={loading}
                                error={errors.oldPassword}
                                onChange={(value) =>
                                    updateField("oldPassword", value)
                                }
                            />

                            <div>
                                <PasswordInput
                                    id="newPassword"
                                    label="Mật khẩu mới"
                                    placeholder="Nhập mật khẩu mới"
                                    value={form.newPassword}
                                    autoComplete="new-password"
                                    disabled={loading}
                                    error={errors.newPassword}
                                    onChange={(value) =>
                                        updateField("newPassword", value)
                                    }
                                />

                                <p className="mt-1.5 text-xs text-slate-500">
                                    Tối thiểu 8 ký tự và khác
                                    mật khẩu hiện tại.
                                </p>
                            </div>

                            <PasswordInput
                                id="confirmPassword"
                                label="Xác nhận mật khẩu mới"
                                placeholder="Nhập lại mật khẩu mới"
                                value={form.confirmPassword}
                                autoComplete="new-password"
                                disabled={loading}
                                error={errors.confirmPassword}
                                onChange={(value) =>
                                    updateField("confirmPassword", value)
                                }
                            />
                        </div>

                        {/* API ERROR */}

                        {apiError && (
                            <div
                                role="alert"
                                className="
                                    mt-4 rounded-xl
                                    border border-red-100
                                    bg-red-50 px-4 py-3
                                    text-[13px] text-red-600
                                "
                            >
                                {apiError}
                            </div>
                        )}

                        {/* SECURITY NOTICE */}

                        <div
                            className="
                                mt-5 rounded-xl
                                bg-[#f6f3ff] px-4 py-3
                                text-xs leading-5
                                text-[#69558b]
                            "
                        >
                            Sau khi đổi mật khẩu, bạn sẽ cần
                            đăng nhập lại trên tất cả thiết bị.
                        </div>

                        {/* ACTIONS */}

                        <div className="mt-6 flex justify-end gap-3">
                            <button
                                type="button"
                                onClick={closeDialog}
                                disabled={loading}
                                className="
                                    h-10 rounded-xl
                                    border border-slate-200
                                    px-5 text-sm font-medium
                                    text-slate-600 transition
                                    hover:bg-slate-50
                                    disabled:opacity-50
                                "
                            >
                                Hủy
                            </button>

                            <button
                                type="submit"
                                disabled={loading}
                                className="
                                    flex h-10 items-center
                                    justify-center gap-2
                                    rounded-xl bg-[#5800e6]
                                    px-5 text-sm font-semibold
                                    text-white transition
                                    hover:bg-[#4700bd]
                                    disabled:cursor-not-allowed
                                    disabled:opacity-60
                                "
                            >
                                {loading && (
                                    <LoaderCircle
                                        size={16}
                                        className="animate-spin"
                                    />
                                )}

                                {loading
                                    ? "Đang cập nhật..."
                                    : "Lưu thay đổi"}
                            </button>
                        </div>
                    </form>
                )}
            </dialog>
        </>
    );
}