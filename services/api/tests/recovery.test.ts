/**
 * Recovery-code correctness. These codes are the last way into an account, so their
 * format, entropy and normalisation get tested rather than assumed.
 */
import { describe, expect, it } from "vitest";
import { generateCode, hashCode, normalizeCode } from "../src/modules/auth/recovery";

describe("recovery code generation", () => {
  it("emits the documented human format", () => {
    const code = generateCode();
    expect(code).toMatch(/^CS-[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}-[2-9A-HJKMNP-TV-Z]{5}$/);
  });

  it("never uses characters people confuse when copying", () => {
    // I, L, O, U, 0 and 1 are excluded by design.
    for (let i = 0; i < 50; i++) {
      const body = generateCode().slice(3).replace(/-/g, "");
      expect(body).not.toMatch(/[ILOU01]/);
    }
  });

  it("carries 15 symbols of payload (about 73 bits)", () => {
    const body = generateCode().slice(3).replace(/-/g, "");
    expect(body).toHaveLength(15);
  });

  it("does not repeat itself across a realistic batch", () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateCode()));
    expect(codes.size).toBe(500);
  });

  it("draws from the whole alphabet rather than a narrow slice", () => {
    // A biased generator (e.g. naive modulo) shows up as a thin set of observed symbols.
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      for (const ch of generateCode().slice(3).replace(/-/g, "")) seen.add(ch);
    }
    expect(seen.size).toBeGreaterThanOrEqual(28);
  });
});

describe("recovery code normalisation", () => {
  it("is case-insensitive", () => {
    expect(normalizeCode("cs-7k3mq-9xptr-2wdhn")).toBe(normalizeCode("CS-7K3MQ-9XPTR-2WDHN"));
  });

  it("ignores spaces and existing dashes", () => {
    expect(normalizeCode("CS 7K3MQ 9XPTR 2WDHN")).toBe(normalizeCode("CS-7K3MQ-9XPTR-2WDHN"));
    expect(normalizeCode("cs7k3mq9xptr2wdhn")).toBe(normalizeCode("CS-7K3MQ-9XPTR-2WDHN"));
  });

  it("is stable through hashing", async () => {
    const a = await hashCode("cs-7k3mq-9xptr-2wdhn");
    const b = await hashCode("CS-7K3MQ-9XPTR-2WDHN");
    expect(a).toBe(b);
  });

  it("produces different hashes for different codes", async () => {
    const a = await hashCode("CS-7K3MQ-9XPTR-2WDHN");
    const b = await hashCode("CS-7K3MQ-9XPTR-2WDHM");
    expect(a).not.toBe(b);
  });

  it("never stores the plaintext in the hash", async () => {
    const code = "CS-7K3MQ-9XPTR-2WDHN";
    const hash = await hashCode(code);
    expect(hash).not.toContain("7K3MQ");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
