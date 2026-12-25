export async function requestSecurityKeyVerification(user, key, purpose) {
  const token = await user.getIdToken();
  const response = await fetch("/api/verify-security-key", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ key, purpose }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(result?.error || "Security verification is unavailable. Try again later.");
  }
  return result;
}
