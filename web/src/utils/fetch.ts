import { config } from "../config";

function getStoredToken(): string | null {
  try {
    return localStorage.getItem("token");
  } catch {
    return null;
  }
}

function clearStoredToken() {
  try {
    localStorage.removeItem("token");
  } catch {
    // Ignore storage access errors
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetch(url: string, options: RequestInit = {}): Promise<any> {
  const token = getStoredToken();
  const extraHeaders = (options.headers as Record<string, string> | undefined) ?? {};
  const headers: Record<string, string> = { ...extraHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const baseUrl = config.FAST_API_URL?.replace(/\/$/, "") ?? "";
  const fullUrl = baseUrl + url;
  const response = await window.fetch(fullUrl, { ...options, headers });

  if (response.status === 204) {
    return null;
  }

  if (response.status >= 200 && response.status < 300) {
    const contentType = response.headers.get("content-type");
    if (contentType?.includes("application/json") || contentType?.includes("json")) {
      const data = await response.text();
      if (data === "" || data === null) {
        return null;
      }
      return JSON.parse(data);
    }
    if (contentType?.includes("text/plain")) {
      const data = await response.text();
      if (data === "" || data === null) {
        return null;
      }
      return data;
    }
    return response.blob();
  }

  if (response.status === 401) {
    clearStoredToken();
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
    throw new Error("未授权，请重新登录");
  }

  if (response.status === 429) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.message || "请求过于频繁，请稍后重试");
  }

  const errorPayload = await response.json().catch(() => null);
  if (typeof errorPayload === "string" && errorPayload.trim()) {
    throw new Error(errorPayload);
  }
  if (
    errorPayload &&
    typeof errorPayload === "object" &&
    "message" in errorPayload &&
    typeof (errorPayload as { message?: unknown }).message === "string" &&
    (errorPayload as { message: string }).message.trim()
  ) {
    throw new Error((errorPayload as { message: string }).message);
  }

  throw new Error(`HTTP ${response.status}`);
}

export async function fetchRaw(url: string, data: unknown) {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const baseUrl = config.FAST_API_URL?.replace(/\/$/, "") ?? "";
  const fullUrl = `${baseUrl}${url}`.replace(/([^:]\/)\/+/g, "$1");
  const response = await window.fetch(fullUrl, {
    headers,
    method: "POST",
    body: JSON.stringify(data),
  });

  if (!response.ok) {
    const reader = await response.text();
    throw new Error(reader || `HTTP ${response.status}`);
  }

  const reader = response.body!.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  return {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          const { done, value } = await reader.read();
          if (done) {
            const tail = buffer + decoder.decode();
            buffer = "";
            const remaining = tail
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data: "))
              .map((line) => JSON.parse(line.substring("data: ".length)));
            if (remaining.length > 0) {
              return { done: false, value: remaining };
            }
            return { done: true, value: null };
          }
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split(/\r?\n/);
          buffer = parts.pop() ?? "";
          const values = parts
            .filter((line) => line.startsWith("data: "))
            .map((line) => JSON.parse(line.substring("data: ".length)));
          return {
            done: false,
            value: values,
          };
        },
      };
    },
  };
}

export const get = (url: string, options?: RequestInit) => {
  return fetch(url, {
    method: "GET",
    ...options,
  });
};

export const post = (url: string, options?: RequestInit) => {
  return fetch(url, {
    method: "POST",
    ...options,
  });
};

export const postJson = (url: string, data: unknown) => {
  return post(url, {
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
};

export const put = (url: string, options?: RequestInit) => {
  return fetch(url, {
    method: "PUT",
    ...options,
  });
};

export const putJson = (url: string, data: unknown) => {
  return put(url, {
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
};

export const del = (url: string, options?: RequestInit) => {
  return fetch(url, {
    method: "DELETE",
    ...options,
  });
};
