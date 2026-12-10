import { describe, expect, it } from "vitest";
import { displayStudentId, isInternalRecordKey } from "@/utils/studentIdentity";

const INTERNAL = "LU1771B42EC64349629C35D5F4285253CA";

describe("displayStudentId", () => {
  it("never shows an internal record key", () => {
    expect(isInternalRecordKey(INTERNAL)).toBe(true);
    expect(displayStudentId({ roll_number: INTERNAL })).toBeNull();
  });

  it("uses the roll number inside an @hitam.org email when the stored key is internal", () => {
    expect(displayStudentId({ roll_number: INTERNAL, email: "23e51a0561@hitam.org" })).toBe("23E51A0561");
  });

  it("keeps a real stored roll number", () => {
    expect(displayStudentId({ roll_number: "23E51A0561", email: "someone@hitam.org" })).toBe("23E51A0561");
    expect(displayStudentId({ rollNumber: "SCHED0001" })).toBe("SCHED0001");
  });

  it("returns null when nothing usable exists", () => {
    expect(displayStudentId(null)).toBeNull();
    expect(displayStudentId({ roll_number: INTERNAL, email: "assistantdean.careers@hitam.org" })).toBeNull();
    expect(displayStudentId({ roll_number: INTERNAL, email: "23e51a0561@gmail.com" })).toBeNull();
  });
});
