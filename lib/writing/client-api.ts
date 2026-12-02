import axios, { type AxiosRequestConfig } from "axios";

import { apiClient, getApiErrorMessage } from "@/lib/http";

export async function writingRequest<T>(url: string, options?: AxiosRequestConfig): Promise<T> {
  const fallback = "Không tải được dữ liệu Writing. Hãy thử lại.";
  try {
    const { data } = await apiClient<T>({ ...options, url });
    if (data == null || typeof data !== "object") throw new Error(fallback);
    return data;
  } catch (error) {
    if (axios.isAxiosError(error) && typeof error.response?.data?.error === "string") {
      throw new Error(error.response.data.error);
    }
    throw new Error(getApiErrorMessage(error, fallback));
  }
}
