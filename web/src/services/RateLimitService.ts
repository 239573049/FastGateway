import { del, get, postJson, putJson } from "@/utils/fetch";

const baseUrl = "/api/v1/rate-limit";

export const CreateRateLimit = (value: unknown) => {
  return postJson(baseUrl, value);
};

export const GetRateLimit = (page: number, pageSize: number) => {
  return get(`${baseUrl}?page=${page}&pageSize=${pageSize}`);
};

export const DeleteRateLimit = (id: string) => {
  return del(`${baseUrl}/${id}`);
};

export const UpdateRateLimit = (id: string, value: unknown) => {
  return putJson(`${baseUrl}/${id}`, value);
};
