import { postJson, putJson, del, get, put } from "@/utils/fetch";

const baseUrl = "/api/v1/server";

export const createServer = async (serverData: unknown) => {
  return postJson(baseUrl, serverData);
};

export const updateServer = async (id: string, serverData: unknown) => {
  return putJson(`${baseUrl}/${id}`, serverData);
};

export const deleteServer = async (id: string) => {
  return del(`${baseUrl}/${id}`);
};

export const getServers = async () => {
  return get(baseUrl);
};

export const enableServer = async (id: string) => {
  return put(`${baseUrl}/${id}/enable`);
};

export const onlineServer = async (id: string) => {
  return put(`${baseUrl}/${id}/online`);
};

export const reloadServer = async (id: string) => {
  return put(`${baseUrl}/${id}/reload`);
};

export const getServerHealth = async (id: string) => {
  return get(`${baseUrl}/${id}/health`);
};
