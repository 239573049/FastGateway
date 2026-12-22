import { get, postJson, del, putJson, put } from "@/utils/fetch";

const baseUrl = "/api/v1/domain";

export const createDomain = async (data: unknown) => {
  return postJson(baseUrl, data);
};

export const getDomains = async (serviceId: string) => {
  const url = `${baseUrl}/${serviceId}`;
  return get(url);
};

export const deleteDomain = async (id: string) => {
  const url = `${baseUrl}/${id}`;
  return del(url);
};

export const updateDomain = async (id: string, domainName: unknown) => {
  const url = `${baseUrl}/${id}`;
  return putJson(url, domainName);
};

export const check = async (value: unknown) => {
  const url = `${baseUrl}/check`;
  return postJson(url, value);
};

export const checkSrvcie = async (value: unknown) => {
  const url = `${baseUrl}/check/service`;
  return postJson(url, value);
};

export const enableService = async (id: string) => {
  const url = `${baseUrl}/${id}/enable`;
  return put(url);
};
