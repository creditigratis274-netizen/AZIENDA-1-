function isJunaid(user) {
  if (!user?.is_global_worker) return false;
  return [user.worker_role, user.worker_name, user.name, user.username]
    .some((value) => String(value || "").trim().toLowerCase() === "junaid");
}

export function canAccessAssistant(user) {
  const isGlobalOwner = user?.role === "global_owner"
    || (user?.is_primary_owner && user?.is_owner && !user?.is_worker);
  return Boolean(isGlobalOwner || isJunaid(user));
}
