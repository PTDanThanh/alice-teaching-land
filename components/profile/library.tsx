"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useRouter } from "next/navigation";

import { Bookmark } from "lucide-react";

import apiClient from "@/lib/http";

import type {
  Entry,
  Resource,
} from "@/lib/learning-library";

import type {
  SessionUser,
} from "@/lib/auth/session";

// NEW: Provider quản lý chuỗi truy cập
import {
  VisitProvider,
} from "@/components/profile/visit-streak";

// ======================================================
// 01. KHAI BÁO KIỂU DỮ LIỆU
// ======================================================

type Change =
  Resource &
  Pick<Entry, "list"> &
  Partial<
    Pick<Entry, "position" | "total" | "mode">
  >;

/*
  undefined: Đang kiểm tra phiên đăng nhập
  null: Chưa đăng nhập
  SessionUser: Đã đăng nhập
*/

type Account =
  | SessionUser
  | null
  | undefined;

// ======================================================
// 02. ACCOUNT CONTEXT
//
// HeaderAuth sử dụng Context này để thông báo
// tài khoản hiện tại cho LibraryProvider.
// ======================================================

const AccountContext = createContext<
  ((user: Account) => void) | null
>(null);

export const useAccountPublisher = () =>
  useContext(AccountContext);

// ======================================================
// 03. LIBRARY CONTEXT
// ======================================================

const LibraryContext = createContext<{
  user: Account;
  entries: Entry[];
  ready: boolean;
  failed: boolean;
  change: (
    item: Change,
    remove?: boolean
  ) => void;
} | null>(null);

// ======================================================
// 04. LIBRARY PROVIDER
// ======================================================

export function LibraryProvider({
  children,
}: {
  children: ReactNode;
}) {

  // Thông tin tài khoản hiện tại
  const [user, setUser] =
    useState<Account>();

  // ID dùng chung cho Library và Streak
  const owner = user?.id;

  // Dữ liệu thư viện cá nhân
  const [data, setData] = useState<{
    owner: string;
    entries: Entry[];
    failed?: boolean;
  }>();

  // Thông báo lỗi
  const [notice, setNotice] =
    useState("");

  /*
    Hàng đợi xử lý API theo thứ tự.

    Tránh trường hợp request cũ trả về chậm
    và ghi đè tiến độ học tập mới hơn.
  */

  const queue = useRef(
    Promise.resolve()
  );

  // ==================================================
  // 05. TẢI THƯ VIỆN CÁ NHÂN
  // ==================================================

  useEffect(() => {

    if (!owner) return;

    const controller =
      new AbortController();

    apiClient
      .get("/api/me/library", {
        signal: controller.signal,
      })
      .then(({ data }) => {

        if (controller.signal.aborted) {
          return;
        }

        // Kiểm tra dữ liệu có đúng tài khoản không
        if (
          data.owner !== owner ||
          !Array.isArray(data.entries)
        ) {
          setData({
            owner,
            entries: [],
            failed: true,
          });

          return;
        }

        setData(data);
      })
      .catch(() => {

        if (!controller.signal.aborted) {
          setData({
            owner,
            entries: [],
            failed: true,
          });
        }
      });

    return () => {
      controller.abort();
    };

  }, [owner]);

  // ==================================================
  // 06. KIỂM TRA TRẠNG THÁI THƯ VIỆN
  // ==================================================

  const ready =
    !!owner &&
    data?.owner === owner &&
    !data.failed;

  // ==================================================
  // 07. THÊM / XÓA / CẬP NHẬT THƯ VIỆN
  // ==================================================

  const change = useCallback(
    (
      item: Change,
      remove = false
    ) => {

      if (!ready || !owner) return;

      const entry = {
        position: 0,
        total: 0,
        mode: "",
        ...item,
        updatedAt: new Date().toISOString(),
      };

      // Thực hiện từng request theo thứ tự
      queue.current = queue.current
        .then(async () => {

          await apiClient.request({
            url: "/api/me/library",

            method: remove
              ? "DELETE"
              : "PUT",

            data: {
              ...entry,
              owner,
            },
          });

          setData((previous) => {

            // Tránh cập nhật dữ liệu của tài khoản cũ
            if (
              !previous ||
              previous.owner !== owner
            ) {
              return previous;
            }

            // Loại bỏ phiên bản cũ của cùng tài nguyên
            const rest =
              previous.entries.filter(
                (e) =>
                  e.kind !== entry.kind ||
                  e.id !== entry.id ||
                  e.list !== entry.list
              );

            return {
              owner,

              entries: remove
                ? rest
                : [entry, ...rest],
            };
          });
        })
        .catch(() => {

          setNotice(
            "Chưa lưu được thay đổi. Vui lòng kiểm tra kết nối."
          );
        });
    },
    [owner, ready]
  );

  // ==================================================
  // 08. CUNG CẤP CONTEXT
  // ==================================================

  return (
    <AccountContext.Provider value={setUser}>

      <LibraryContext.Provider
        value={{
          user,

          ready,

          entries: ready
            ? data.entries
            : [],

          failed:
            !!owner &&
            data?.owner === owner &&
            !!data.failed,

          change,
        }}
      >

        {/*
          NEW: Tích hợp VisitProvider.

          Khi HeaderAuth xác nhận đăng nhập,
          owner sẽ có giá trị.

          VisitProvider nhận owner và tự động
          gọi API ghi nhận chuỗi.

          Không phụ thuộc vào việc tải thư viện
          thành công hay thất bại.
        */}

        <VisitProvider owner={owner}>
          {children}
        </VisitProvider>

        {/* Thông báo lỗi thư viện */}

        {notice && (
          <button
            type="button"
            role="alert"
            onClick={() => setNotice("")}
            className="
              fixed bottom-5 left-1/2 z-50
              -translate-x-1/2
              rounded-xl
              bg-slate-900 px-5 py-3
              text-sm text-white
            "
          >
            {notice} ×
          </button>
        )}

      </LibraryContext.Provider>

    </AccountContext.Provider>
  );
}

// ======================================================
// 09. HOOK LẤY DỮ LIỆU THƯ VIỆN
// ======================================================

export function useLibrary() {

  const value =
    useContext(LibraryContext);

  if (!value) {
    throw new Error(
      "Missing LibraryProvider"
    );
  }

  return value;
}

// ======================================================
// 10. HOOK LƯU TIẾN ĐỘ HỌC TẬP
// ======================================================

export function useProgress(
  kind: Resource["kind"],
  id: string,
  title: string,
  position = 0,
  total = 0,
  mode = "",
  completed = false,
) {

  const { change } = useLibrary();

  useEffect(() => {

    if (
      !id ||
      !title ||
      position < 0 ||
      (
        !total &&
        kind !== "flashcard" &&
        kind !== "writing"
      )
    ) {
      return;
    }

    /*
      completed = true
      => Xóa khỏi danh sách học tiếp.
    */

    change(
      {
        kind,
        id,
        title,
        position,
        total,
        mode,
        list: "progress",
      },
      completed
    );

  }, [
    change,
    kind,
    id,
    title,
    position,
    total,
    mode,
    completed,
  ]);
}

// ======================================================
// 11. NÚT LƯU TÀI LIỆU / BÀI HỌC
// ======================================================

export function SaveButton({
  item,
  compact = false,
}: {
  item: Resource;
  compact?: boolean;
}) {

  const router = useRouter();

  const {
    user,
    entries,
    change,
    ready,
    failed,
  } = useLibrary();

  // Kiểm tra tài nguyên đã được lưu chưa
  const saved = entries.some(
    (e) =>
      e.list === "saved" &&
      e.kind === item.kind &&
      e.id === item.id
  );

  const label = saved
    ? "Bỏ lưu"
    : "Lưu";

  return (
    <button
      type="button"

      aria-pressed={saved}

      aria-label={`${label} ${item.title}`}

      disabled={
        user === undefined ||
        (!!user && !ready)
      }

      title={
        failed
          ? "Không tải được mục đã lưu"
          : user
            ? label
            : "Đăng nhập để lưu"
      }

      onClick={() => {

        if (!user) {
          router.push("/login");
          return;
        }

        change(
          {
            ...item,
            list: "saved",
          },
          saved
        );
      }}

      className={
        compact
          ? `
            shrink-0
            text-slate-400
            hover:text-violet-600
            aria-pressed:text-violet-600
          `
          : `
            inline-flex ml-auto shrink-0
            items-center gap-2
            rounded-full
            border border-violet-200
            bg-white px-4 py-2
            text-sm font-semibold
            text-violet-700
            hover:bg-violet-50
          `
      }
    >

      <Bookmark
        className={
          saved
            ? "size-5 fill-current"
            : "size-5"
        }
      />

      {!compact && (
        saved ? "Đã lưu" : "Lưu"
      )}

    </button>
  );
}