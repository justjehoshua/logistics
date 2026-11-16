import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "../../src/app.js";
import { pool } from "../../src/db/pool.js";
import { resetDb, registerAndLogin, PASSWORD } from "../helpers.js";

const api = "/api/v1";
const RANDOM_UUID = "00000000-0000-4000-8000-000000000000"; // valid format, belongs to nobody

const shipmentBody = {
  pickupAddress: "12 Market Street, Lagos",
  deliveryAddress: "5 Hill Road, Abuja",
  recipientName: "Chidi Okafor",
  recipientPhone: "08030000000",
  packageDescription: "Two boxes of books",
  weightKg: 4.5,
};

type Session = Awaited<ReturnType<typeof registerAndLogin>>;
let ana: Session,
  ben: Session,
  admin: Session,
  driver1: Session,
  driver2: Session;
let shipmentId = "";
let trackingNumber = "";

const eventCount = async (id: string) =>
  (
    await pool.query(
      "SELECT count(*)::int AS n FROM shipment_events WHERE shipment_id = $1",
      [id],
    )
  ).rows[0].n as number;

beforeAll(async () => {
  await resetDb();
  ana = await registerAndLogin("ana@test.com");
  ben = await registerAndLogin("ben@test.com");
  admin = await registerAndLogin("admin@test.com", "admin");
  driver1 = await registerAndLogin("driver1@test.com", "staff");
  driver2 = await registerAndLogin("driver2@test.com", "staff");
});

describe("booking", () => {
  it("lets a customer book: pending, own id, public tracking number, numeric weight", async () => {
    const res = await ana.agent.post(`${api}/shipments`).send(shipmentBody);
    expect(res.status).toBe(201);
    const s = res.body.data.shipment;
    expect(s.status).toBe("pending");
    expect(s.customerId).toBe(ana.id);
    expect(s.assignedStaffId).toBeNull();
    expect(s.trackingNumber).toMatch(/^LG[A-HJ-NP-Z2-9]{10}$/);
    expect(s.weightKg).toBe(4.5);
    shipmentId = s.id;
    trackingNumber = s.trackingNumber;
    expect(await eventCount(shipmentId)).toBe(1); // the first history row is written with it
  });

  it("rejects fields a client must not control", async () => {
    expect(
      (
        await ana.agent
          .post(`${api}/shipments`)
          .send({ ...shipmentBody, status: "delivered" })
      ).status,
    ).toBe(400);
    expect(
      (
        await ana.agent
          .post(`${api}/shipments`)
          .send({ ...shipmentBody, customerId: ben.id })
      ).status,
    ).toBe(400);
    expect(
      (
        await ana.agent
          .post(`${api}/shipments`)
          .send({ ...shipmentBody, weightKg: "5" })
      ).status,
    ).toBe(400);
    expect(
      (
        await ana.agent
          .post(`${api}/shipments`)
          .send({ ...shipmentBody, weightKg: -5 })
      ).status,
    ).toBe(400);
  });

  it("only customers may book, and only when logged in", async () => {
    expect(
      (await admin.agent.post(`${api}/shipments`).send(shipmentBody)).status,
    ).toBe(403);
    expect(
      (await driver1.agent.post(`${api}/shipments`).send(shipmentBody)).status,
    ).toBe(403);
    expect(
      (await request(app).post(`${api}/shipments`).send(shipmentBody)).status,
    ).toBe(401);
  });
});

describe("who can see a shipment", () => {
  it("the owner can", async () => {
    const res = await ana.agent.get(`${api}/shipments/${shipmentId}`);
    expect(res.status).toBe(200);
    expect(res.body.data.shipment.id).toBe(shipmentId);
  });

  it("another customer gets 404, identical to a shipment that does not exist", async () => {
    const other = await ben.agent.get(`${api}/shipments/${shipmentId}`);
    const missing = await ben.agent.get(`${api}/shipments/${RANDOM_UUID}`);
    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
    expect(
      (await ben.agent.get(`${api}/shipments/${shipmentId}/events`)).status,
    ).toBe(404);
  });

  it("lists are scoped: Ben sees nothing, Ana sees hers, the admin sees all", async () => {
    expect(
      (await ben.agent.get(`${api}/shipments`)).body.data.pagination.total,
    ).toBe(0);
    const mine = await ana.agent.get(`${api}/shipments?status=pending`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.shipments.map((s: { id: string }) => s.id)).toContain(
      shipmentId,
    );
    expect(
      (await admin.agent.get(`${api}/shipments`)).body.data.pagination.total,
    ).toBeGreaterThanOrEqual(1);
  });

  it("an unassigned driver sees nothing", async () => {
    expect(
      (await driver1.agent.get(`${api}/shipments/${shipmentId}`)).status,
    ).toBe(404);
    expect(
      (await driver1.agent.get(`${api}/shipments`)).body.data.pagination.total,
    ).toBe(0);
  });

  it("validates query and id", async () => {
    expect((await ana.agent.get(`${api}/shipments?status=bogus`)).status).toBe(
      400,
    );
    expect((await ana.agent.get(`${api}/shipments?limit=1000`)).status).toBe(
      400,
    );
    expect((await ana.agent.get(`${api}/shipments/not-a-uuid`)).status).toBe(
      400,
    );
    expect((await request(app).get(`${api}/shipments`)).status).toBe(401);
  });
});

describe("assignment (admin only)", () => {
  const assign = (who: Session, staffId: string, id = shipmentId) =>
    who.agent.patch(`${api}/shipments/${id}/assign`).send({ staffId });

  it("only admins may assign", async () => {
    expect((await assign(ana, driver1.id)).status).toBe(403);
    expect((await assign(driver1, driver1.id)).status).toBe(403);
  });

  it("rejects a target that is not staff, a missing shipment and bad input", async () => {
    const notStaff = await assign(admin, ana.id);
    expect(notStaff.status).toBe(400);
    expect(notStaff.body.error.code).toBe("INVALID_STAFF");
    expect((await assign(admin, driver1.id, RANDOM_UUID)).status).toBe(404);
    expect((await assign(admin, "not-a-uuid")).status).toBe(400);
    expect(
      (
        await admin.agent
          .patch(`${api}/shipments/${shipmentId}/assign`)
          .send({})
      ).status,
    ).toBe(400);
  });

  it("assigns to staff and records it in the history", async () => {
    const res = await assign(admin, driver1.id);
    expect(res.status).toBe(200);
    expect(res.body.data.shipment.status).toBe("assigned");
    expect(res.body.data.shipment.assignedStaffId).toBe(driver1.id);
    const events = await ana.agent.get(`${api}/shipments/${shipmentId}/events`);
    expect(
      events.body.data.events.map((e: { status: string }) => e.status),
    ).toEqual(["pending", "assigned"]);
  });

  it("reassigns, and visibility follows the assignment", async () => {
    expect((await assign(admin, driver2.id)).status).toBe(200);
    expect(
      (await driver1.agent.get(`${api}/shipments/${shipmentId}`)).status,
    ).toBe(404);
    expect(
      (await driver2.agent.get(`${api}/shipments/${shipmentId}`)).status,
    ).toBe(200);
  });
});

describe("status changes", () => {
  const setStatus = (who: Session, status: string, note?: string) =>
    who.agent
      .patch(`${api}/shipments/${shipmentId}/status`)
      .send(note ? { status, note } : { status });

  it("refuses illegal moves, forbidden roles and unknown statuses", async () => {
    const skip = await setStatus(driver2, "delivered");
    expect(skip.status).toBe(409);
    expect(skip.body.error.code).toBe("INVALID_TRANSITION");
    expect((await setStatus(driver2, "cancelled")).status).toBe(403); // staff may not cancel
    expect((await setStatus(driver2, "assigned")).status).toBe(400); // only the assign endpoint sets this
    expect((await setStatus(driver1, "picked_up")).status).toBe(404); // not their shipment
    expect((await setStatus(ana, "picked_up")).status).toBe(403); // customers cannot use this route
  });

  it("failed changes leave the history untouched", async () => {
    const before = await eventCount(shipmentId);
    await setStatus(driver2, "delivered");
    await setStatus(driver1, "picked_up");
    expect(await eventCount(shipmentId)).toBe(before);
  });

  it("moves forward one legal step at a time", async () => {
    expect(
      (await setStatus(driver2, "picked_up", "Collected at depot")).status,
    ).toBe(200);
    expect((await setStatus(driver2, "in_transit")).status).toBe(200);
    expect((await setStatus(driver2, "delivered")).status).toBe(200);
    const events = await ana.agent.get(`${api}/shipments/${shipmentId}/events`);
    expect(
      events.body.data.events.map((e: { status: string }) => e.status),
    ).toEqual([
      "pending",
      "assigned",
      "assigned",
      "picked_up",
      "in_transit",
      "delivered",
    ]);
  });

  it("a delivered shipment is final", async () => {
    expect((await setStatus(driver2, "in_transit")).status).toBe(409);
    expect(
      (
        await admin.agent
          .patch(`${api}/shipments/${shipmentId}/assign`)
          .send({ staffId: driver1.id })
      ).status,
    ).toBe(409);
    expect(
      (await ana.agent.patch(`${api}/shipments/${shipmentId}/cancel`)).status,
    ).toBe(409);
  });
});

describe("cancel", () => {
  it("lets the owner cancel once, and nobody else", async () => {
    const booked = await ana.agent.post(`${api}/shipments`).send(shipmentBody);
    const id = booked.body.data.shipment.id as string;

    expect(
      (await ben.agent.patch(`${api}/shipments/${id}/cancel`)).status,
    ).toBe(404);
    expect(
      (await driver1.agent.patch(`${api}/shipments/${id}/cancel`)).status,
    ).toBe(403);
    expect(
      (await admin.agent.patch(`${api}/shipments/${id}/cancel`)).status,
    ).toBe(403);

    const first = await ana.agent.patch(`${api}/shipments/${id}/cancel`);
    expect(first.status).toBe(200);
    expect(first.body.data.shipment.status).toBe("cancelled");
    const events = await eventCount(id);

    expect(
      (await ana.agent.patch(`${api}/shipments/${id}/cancel`)).status,
    ).toBe(409);
    expect(await eventCount(id)).toBe(events); // the failed second attempt wrote nothing
  });
});

describe("public tracking", () => {
  const track = (n: string) => request(app).get(`${api}/track/${n}`); // no cookies: a stranger

  it("shows the status and timeline and nothing private", async () => {
    const res = await track(trackingNumber);
    expect(res.status).toBe(200);
    expect(res.body.data.tracking.status).toBe("delivered");
    expect(res.body.data.tracking.timeline).toHaveLength(6);
    const text = JSON.stringify(res.body);
    for (const secret of [
      "Market Street",
      "Hill Road",
      "Chidi",
      "08030000000",
      "books",
      "Collected at depot",
      ana.id,
      "customerId",
      "weightKg",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("accepts lowercase and rejects bad or unknown numbers", async () => {
    expect((await track(trackingNumber.toLowerCase())).status).toBe(200);
    expect((await track("LG0000000000")).status).toBe(400);
    expect((await track("abc")).status).toBe(400);
    expect((await track("LG2222222222")).status).toBe(404);
  });
});

describe("admin users", () => {
  it("only admins may list users, and no password data is returned", async () => {
    const res = await admin.agent.get(`${api}/users`);
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    expect((await ana.agent.get(`${api}/users`)).status).toBe(403);
    expect((await driver1.agent.get(`${api}/users`)).status).toBe(403);
    expect((await request(app).get(`${api}/users`)).status).toBe(401);
    expect((await admin.agent.get(`${api}/users?role=bogus`)).status).toBe(400);
    expect(
      (await admin.agent.get(`${api}/users?role=staff`)).body.data.pagination
        .total,
    ).toBe(2);
  });

  it("creates staff accounts that can log in, and never admins", async () => {
    const body = {
      name: "New Driver",
      email: "newdriver@test.com",
      password: PASSWORD,
    };
    const created = await admin.agent.post(`${api}/users/staff`).send(body);
    expect(created.status).toBe(201);
    expect(created.body.data.user.role).toBe("staff");

    expect(
      (await admin.agent.post(`${api}/users/staff`).send(body)).status,
    ).toBe(409);
    expect(
      (
        await admin.agent
          .post(`${api}/users/staff`)
          .send({ ...body, email: "x@test.com", role: "admin" })
      ).status,
    ).toBe(400);
    expect((await ana.agent.post(`${api}/users/staff`).send(body)).status).toBe(
      403,
    );

    const agent = request.agent(app);
    await agent
      .post(`${api}/auth/login`)
      .send({ email: body.email, password: PASSWORD });
    expect((await agent.get(`${api}/users/me`)).body.data.user.role).toBe(
      "staff",
    );
  });
});

describe("profile", () => {
  it("updates name and phone, but never role or email", async () => {
    expect(
      (await ana.agent.patch(`${api}/users/me`).send({ name: "Ana Maria Lee" }))
        .body.data.user.name,
    ).toBe("Ana Maria Lee");
    expect(
      (await ana.agent.patch(`${api}/users/me`).send({ phone: "0711111111" }))
        .body.data.user.phone,
    ).toBe("0711111111");
    expect(
      (await ana.agent.patch(`${api}/users/me`).send({ phone: null })).body.data
        .user.phone,
    ).toBeNull();

    expect(
      (await ana.agent.patch(`${api}/users/me`).send({ role: "admin" })).status,
    ).toBe(400);
    expect(
      (await ana.agent.patch(`${api}/users/me`).send({ email: "new@test.com" }))
        .status,
    ).toBe(400);
    expect((await ana.agent.patch(`${api}/users/me`).send({})).status).toBe(
      400,
    );
    expect(
      (await request(app).patch(`${api}/users/me`).send({ name: "Nobody" }))
        .status,
    ).toBe(401);

    const { rows } = await pool.query(
      "SELECT role FROM users WHERE email = 'ana@test.com'",
    );
    expect(rows[0].role).toBe("customer");
  });
});
