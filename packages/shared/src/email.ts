/** True only for `name@domain`, ignoring case. Subdomains and look-alikes fail. */
export function isAllowedEmail(email: string, domain: string): boolean {
  const parts = email.toLowerCase().split('@');
  return parts.length === 2 && /^[^\s]+$/.test(parts[0]!) && parts[1] === domain.toLowerCase();
}
