import { postJson, putJson, del, get, put } from "@/utils/fetch";

const baseUrl = "/api/v1/stream-forward";

export const createStreamForward = async (data: unknown) => {
  return postJson(baseUrl, data);
};

export const updateStreamForward = async (id: string, data: unknown) => {
  return putJson(`${baseUrl}/${id}`, data);
};

export const deleteStreamForward = async (id: string) => {
  return del(`${baseUrl}/${id}`);
};

export const getStreamForwards = async () => {
  return get(baseUrl);
};

export const getStreamForwardStats = async (id: string) => {
  return get(`${baseUrl}/${id}/stats`);
};

export const enableStreamForward = async (id: string) => {
  return put(`${baseUrl}/${id}/enable`);
};

export const onlineStreamForward = async (id: string) => {
  return put(`${baseUrl}/${id}/online`);
};

export const reloadStreamForward = async (id: string) => {
  return put(`${baseUrl}/${id}/reload`);
};
