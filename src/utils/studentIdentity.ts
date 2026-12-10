import { parseHitamCredentials } from "@/utils/hitamParser";

type IdentitySource = {
  roll_number?: string;
  rollNumber?: string;
  email?: string;
};

// Accounts that are not in the college roster get an internal record key such as
// "LU1771B42EC64349629C35D5F4285253CA". It identifies stored results; it is not a roll number.
const INTERNAL_RECORD_KEY = /^LU[0-9A-F]{32}$/i;

export function isInternalRecordKey(value?: string | null): boolean {
  return INTERNAL_RECORD_KEY.test((value || "").trim());
}

/**
 * The student ID to show to people. Prefers a real roll number stored on the profile,
 * then the roll number inside an @hitam.org address, and never shows an internal record key.
 * Data requests must keep using the stored key; this is for display only.
 */
export function displayStudentId(profile?: IdentitySource | null): string | null {
  if (!profile) return null;
  const stored = (profile.roll_number || profile.rollNumber || "").trim();
  if (stored && !isInternalRecordKey(stored)) return stored;
  const fromEmail = profile.email ? parseHitamCredentials(profile.email) : null;
  return fromEmail?.rollNumber || null;
}
