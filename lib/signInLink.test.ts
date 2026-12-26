import { describe, expect, it } from "vitest";
import { parseSignInLink } from "./signInLink";

const SITE = "https://project.supabase.co";
const link = `${SITE}/auth/v1/verify?token=abc123&type=magiclink&redirect_to=https://x.test`;

describe("parseSignInLink", () => {
  it("reads the token from the emailed link", () => {
    expect(parseSignInLink(` ${link}\n`, SITE)).toEqual({ token_hash: "abc123", type: "magiclink" });
    expect(parseSignInLink(link.replace("magiclink", "signup"), SITE)?.type).toBe("signup");
  });

  it("refuses anything else", () => {
    for (const bad of ["", "hello", "https://x.test", link.replace("project", "other"), `${SITE}/?type=magiclink`, link.replace("magiclink", "recovery")]) {
      expect(parseSignInLink(bad, SITE), bad).toBeNull();
    }
  });
});
