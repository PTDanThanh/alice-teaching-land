import mongoose from "mongoose";

import type { NextRequest } from "next/server";

import {
  checkOrigin,
  errorResponse,
  json,
} from "@/lib/auth/http";

import {
  requireSessionUser,
} from "@/lib/auth/session";

import {
  checkIn,
  shiftDay,
  visitDay,
  type Streak,
} from "@/lib/visit-streak";

// ======================================================
// POST /api/me/streak
//
// Ghi nhận lượt truy cập của tài khoản hiện tại
// và trả về trạng thái chuỗi mới nhất.
// ======================================================

export async function POST(
  request: NextRequest
) {
  try {

    // --------------------------------------------------
    // 01. Kiểm tra nguồn request
    // --------------------------------------------------

    checkOrigin(request);

    // --------------------------------------------------
    // 02. Xác thực tài khoản đăng nhập
    //
    // ID thực tế phải lấy từ session của server.
    // Client không được tự quyết định tài khoản
    // cần cập nhật.
    // --------------------------------------------------

    const user = await requireSessionUser();

    // --------------------------------------------------
    // 03. Đọc dữ liệu client gửi lên
    // --------------------------------------------------

    const body = await request
      .json()
      .catch(() => null);

    /*
      Kiểm tra trường hợp:

      Tab A đang sử dụng tài khoản 01.

      Tab B đăng xuất và đăng nhập tài khoản 02.

      Tab A gửi request cũ với owner = 01
      trong khi session hiện tại là 02.

      Khi đó API phải từ chối request.
    */

    if (body?.owner !== user.id) {
      return json(
        {
          message: "Phiên đã thay đổi",
        },
        403
      );
    }

    // --------------------------------------------------
    // 04. Lấy kết nối MongoDB hiện tại
    //
    // Tái sử dụng kết nối giống kiến trúc API Library.
    // --------------------------------------------------

    const db = mongoose.connection.db;

    if (!db) {
      throw new Error(
        "MongoDB chưa kết nối"
      );
    }

    // --------------------------------------------------
    // 05. Khai báo collection
    //
    // Mỗi tài khoản có một document.
    // _id chính là ID tài khoản.
    // --------------------------------------------------

    const rows = db.collection<
      Streak & {
        _id: string;
      }
    >("visit_streaks");

    const _id = user.id;

    // --------------------------------------------------
    // 06. Lấy ngày hiện tại từ SERVER
    //
    // Không nhận ngày do client gửi lên.
    // --------------------------------------------------

    const now = new Date();
    const today = visitDay(now);
    const midnight = Date.parse(shiftDay(today, 1) + "T00:00:00+07:00");

    // --------------------------------------------------
    // 07. Thực hiện thuật toán tính chuỗi
    // --------------------------------------------------

    const result = await checkIn(

      // Ngày hiện tại
      today,

      // ================================================
      // Callback 1: Đọc dữ liệu Database
      // ================================================

      () =>
        rows.findOne(
          {
            _id,
          },
          {
            projection: {
              _id: 0,
            },
          }
        ),

      // ================================================
      // Callback 2: Lưu dữ liệu Database
      // ================================================

      async (expected, next) => {

        // ----------------------------------------------
        // Trường hợp tài khoản chưa từng có chuỗi
        // ----------------------------------------------

        if (expected === null) {
          try {

            await rows.insertOne({
              ...next,
              _id,
            });

            return true;

          } catch (error) {

            /*
              MongoDB error 11000 = Duplicate Key.

              Có thể xảy ra khi hai tab cùng tạo
              document đầu tiên của tài khoản.

              Request đến sau sẽ đọc lại dữ liệu.
            */

            if (
              error &&
              typeof error === "object" &&
              "code" in error &&
              error.code === 11000
            ) {
              return false;
            }

            throw error;
          }
        }

        // ----------------------------------------------
        // Trường hợp đã có dữ liệu chuỗi
        // ----------------------------------------------

        /*
          Chỉ cho phép cập nhật khi:

          1. Đúng tài khoản.
          2. lastDay chưa bị request khác thay đổi.

          Đây là điều kiện chống ghi đè dữ liệu.
        */

        const update = await rows.updateOne(
          {
            _id,
            lastDay: expected,
          },
          {
            $set: next,
          }
        );

        // matchedCount = 1 nghĩa là cập nhật thành công.
        return update.matchedCount === 1;
      }
    );

    // --------------------------------------------------
    // 08. Trả dữ liệu về Frontend
    // --------------------------------------------------

    return json({
      owner: _id,
      remainingMs: midnight - now.getTime(),
      ...result,
    });

  } catch (error) {

    // Dùng cơ chế xử lý lỗi chung của dự án
    return errorResponse(error);
  }
}