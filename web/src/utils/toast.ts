import type { ToastOptions, ToastStackApi } from "@/components/arc/toast-stack/toast-stack";

let toastApi: ToastStackApi | null = null;

export function registerToastApi(api: ToastStackApi | null) {
  toastApi = api;
}

function push(options: ToastOptions): string {
  if (!toastApi) return "";
  return toastApi.toast(options);
}

export const toast = {
  show: (options: ToastOptions) => push(options),
  success: (title: string, description?: string) =>
    push({ type: "success", title, description }),
  error: (title: string, description?: string) =>
    push({ type: "error", title, description }),
  warning: (title: string, description?: string) =>
    push({ type: "warning", title, description }),
  info: (title: string, description?: string) =>
    push({ type: "info", title, description }),
  loading: (title: string, description?: string) =>
    push({ type: "loading", title, description }),
  update: (id: string, patch: Partial<Omit<ToastOptions, "id">>) => {
    if (toastApi && id) toastApi.update(id, patch);
  },
  dismiss: (id?: string) => {
    if (toastApi) toastApi.dismiss(id);
  },
};

export const message = {
  success: (content: string) => toast.success(content),
  error: (content: string) => toast.error(content),
  warning: (content: string) => toast.warning(content),
  info: (content: string) => toast.info(content),
  loading: (content: string) => toast.loading(content),
};
