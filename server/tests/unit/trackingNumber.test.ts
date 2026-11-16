import { describe, it, expect } from "vitest";
import { generateTrackingNumber } from "../../src/utils/trackingNumber.js";
import { trackingParamsSchema } from "../../src/modules/tracking/tracking.schemas.js";

describe("generateTrackingNumber", () => {
  it("always matches the public tracker format", () => {
    for (let i = 0; i < 200; i++) {
      expect(generateTrackingNumber()).toMatch(/^LG[A-HJ-NP-Z2-9]{10}$/);
    }
  });

  it("does not repeat", () => {
    const numbers = new Set(
      Array.from({ length: 1000 }, () => generateTrackingNumber()),
    );
    expect(numbers.size).toBe(1000);
  });

  it("is always accepted by the tracking schema", () => {
    const result = trackingParamsSchema.safeParse({
      trackingNumber: generateTrackingNumber(),
    });
    expect(result.success).toBe(true);
  });
});

describe("trackingParamsSchema", () => {
  it("trims and uppercases", () => {
    const parsed = trackingParamsSchema.parse({
      trackingNumber: "  lg7k2m9xq4pd ",
    });
    expect(parsed.trackingNumber).toBe("LG7K2M9XQ4PD");
  });

  it("rejects look-alike characters and wrong shapes", () => {
    for (const bad of [
      "LG0000000000",
      "LG1111111111",
      "abc",
      "",
      "LG7K2M9XQ4P",
    ]) {
      expect(
        trackingParamsSchema.safeParse({ trackingNumber: bad }).success,
      ).toBe(false);
    }
  });
});
