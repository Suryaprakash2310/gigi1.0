// api/activeStatus.ts
import apiClient from "./client";

export const updateActiveStatus = async (isActive: boolean, timeout?: number) => {
  return apiClient.put("/active-status", { isActive }, { timeout });
};
