export function isPublicWorkerAccessRequest(url) {
  return /(?:^|\/)worker-access\//.test(String(url || ""));
}
