import { describe, it, expect } from "vitest";
import { registerSchema } from "../../src/modules/auth/auth.schemas.js";
import { createShipmentSchema } from "../../src/modules/shipments/shipments.schemas.js";
import {
  createStaffSchema,
  updateProfileSchema,
} from "../../src/modules/users/users.schemas.js";

const user = {
  name: "Ana Lee",
  email: "Ana@Test.com",
  password: "password123",
};
const shipment = {
  pickupAddress: "12 Market Street, Lagos",
  deliveryAddress: "5 Hill Road, Abuja",
  recipientName: "Chidi Okafor",
  recipientPhone: "08030000000",
  packageDescription: "Two boxes of books",
  weightKg: 4.5,
};

describe("registerSchema", () => {
  it("lowercases the email", () => {
    expect(registerSchema.parse(user).email).toBe("ana@test.com");
  });
  it("rejects a role field (mass assignment)", () => {
    expect(registerSchema.safeParse({ ...user, role: "admin" }).success).toBe(
      false,
    );
  });
  it("rejects short and over-long passwords", () => {
    expect(
      registerSchema.safeParse({ ...user, password: "1234567" }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...user, password: "a".repeat(73) }).success,
    ).toBe(false);
  });
});

describe("createShipmentSchema", () => {
  it("accepts a valid shipment", () => {
    expect(createShipmentSchema.safeParse(shipment).success).toBe(true);
  });
  it("rejects fields a client must not control", () => {
    expect(
      createShipmentSchema.safeParse({ ...shipment, status: "delivered" })
        .success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({ ...shipment, customerId: "x" }).success,
    ).toBe(false);
  });
  it("rejects a string weight and non-positive weights", () => {
    expect(
      createShipmentSchema.safeParse({ ...shipment, weightKg: "5" }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({ ...shipment, weightKg: 0 }).success,
    ).toBe(false);
    expect(
      createShipmentSchema.safeParse({ ...shipment, weightKg: -5 }).success,
    ).toBe(false);
  });
});

describe("createStaffSchema and updateProfileSchema", () => {
  it("createStaffSchema rejects a role field", () => {
    expect(
      createStaffSchema.safeParse({ ...user, role: "admin" }).success,
    ).toBe(false);
  });
  it("updateProfileSchema rejects an empty body, email and role", () => {
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ email: "x@test.com" }).success).toBe(
      false,
    );
    expect(updateProfileSchema.safeParse({ role: "admin" }).success).toBe(
      false,
    );
  });
  it("updateProfileSchema lets phone be cleared with null", () => {
    expect(updateProfileSchema.safeParse({ phone: null }).success).toBe(true);
  });
});
