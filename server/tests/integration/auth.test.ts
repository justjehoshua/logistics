import { describe, it, expect, beforeAll, vi } from "vitest";
import request from "supertest";
import { app } from "../../src/app.js";
import { pool } from "../../src/db/pool.js";
import { resetDb, PASSWORD } from "../helpers.js";

const api = "/api/v1";

async function register(email: string) {
  const res = await request(app)
    .post(`${api}/auth/register`)
    .send({ name: "Test User", email, password: PASSWORD });
  expect(res.status).toBe(201);
  return res.body.data.user as { id: string; email: string; role: string };
}

const login = (email: string, password = PASSWORD) =>
  request(app).post(`${api}/auth/login`).send({ email, password });

const cookiesOf = (res: { headers: Record<string, unknown> }) =>
  (res.headers["set-cookie"] ?? []) as unknown as string[];

async function activeTokens(email: string) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id
     WHERE u.email = $1 AND rt.revoked_at IS NULL`,
    [email],
  );
  return rows[0].n as number;
}

beforeAll(async () => {
  await resetDb();
});

describe("POST /auth/register", () => {
  const body = { name: "Ana Lee", email: "ana@test.com", password: PASSWORD };

  it("creates a customer and never returns the password or its hash", async () => {
    const res = await request(app).post(`${api}/auth/register`).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe("customer");
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });

  it("stores a bcrypt hash, not the password", async () => {
    const { rows } = await pool.query(
      "SELECT password_hash FROM users WHERE email = $1",
      [body.email],
    );
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$12\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it("rejects a duplicate email with 409", async () => {
    const res = await request(app).post(`${api}/auth/register`).send(body);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("rejects a role field and creates no user", async () => {
    const res = await request(app).post(`${api}/auth/register`).send({
      name: "Mallory",
      email: "mallory@test.com",
      password: PASSWORD,
      role: "admin",
    });
    expect(res.status).toBe(400);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM users WHERE email = 'mallory@test.com'",
    );
    expect(rows[0].n).toBe(0);
  });

  it("returns field details for invalid input", async () => {
    const res = await request(app)
      .post(`${api}/auth/register`)
      .send({ name: "A", email: "bad", password: "123" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it("returns 400 INVALID_JSON for broken JSON", async () => {
    const res = await request(app)
      .post(`${api}/auth/register`)
      .set("Content-Type", "application/json")
      .send('{ "a": }');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});

describe("POST /auth/login", () => {
  beforeAll(async () => {
    await register("login@test.com");
  });

  it("logs in, sets httpOnly cookies and keeps tokens out of the body", async () => {
    const res = await login("login@test.com");
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain("eyJ");
    const cookies = cookiesOf(res);
    const access = cookies.find((c) => c.startsWith("access_token="));
    const refresh = cookies.find((c) => c.startsWith("refresh_token="));
    expect(access).toBeDefined();
    expect(refresh).toBeDefined();
    expect(access).toContain("HttpOnly");
    expect(refresh).toContain("HttpOnly");
    expect(refresh).toContain("Path=/api/v1/auth");
  });

  it("gives identical errors for a wrong password and an unknown email", async () => {
    const wrongPassword = await login("login@test.com", "wrongpass");
    const unknownEmail = await login("nobody@test.com");
    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body);
    expect(cookiesOf(wrongPassword)).toEqual([]);
  });

  it("accepts the email in any case", async () => {
    expect((await login("LOGIN@TEST.COM")).status).toBe(200);
  });

  it("rejects an extra role field", async () => {
    const res = await request(app)
      .post(`${api}/auth/login`)
      .send({ email: "login@test.com", password: PASSWORD, role: "admin" });
    expect(res.status).toBe(400);
  });
});

describe("sessions", () => {
  it("requires a valid cookie for /users/me", async () => {
    await register("session@test.com");
    const agent = request.agent(app);
    await agent
      .post(`${api}/auth/login`)
      .send({ email: "session@test.com", password: PASSWORD });

    const ok = await agent.get(`${api}/users/me`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.email).toBe("session@test.com");

    const none = await request(app).get(`${api}/users/me`);
    expect(none.status).toBe(401);
    expect(none.body.error.code).toBe("UNAUTHENTICATED");

    const tampered = await request(app)
      .get(`${api}/users/me`)
      .set("Cookie", "access_token=garbage");
    expect(tampered.status).toBe(401);
    expect(tampered.body.error.code).toBe("INVALID_TOKEN");
  });

  it("rotates the refresh token", async () => {
    await register("rotate@test.com");
    const agent = request.agent(app);
    await agent
      .post(`${api}/auth/login`)
      .send({ email: "rotate@test.com", password: PASSWORD });
    expect(await activeTokens("rotate@test.com")).toBe(1);

    const res = await agent.post(`${api}/auth/refresh`);
    expect(res.status).toBe(200);
    expect(await activeTokens("rotate@test.com")).toBe(1); // old revoked, new active
  });

  it("revokes every session when a rotated refresh token is replayed", async () => {
    await register("reuse@test.com");
    const first = await login("reuse@test.com");
    const oldRefresh = cookiesOf(first)
      .find((c) => c.startsWith("refresh_token="))!
      .split(";")[0];

    const rotated = await request(app)
      .post(`${api}/auth/refresh`)
      .set("Cookie", oldRefresh);
    expect(rotated.status).toBe(200);

    const replay = await request(app)
      .post(`${api}/auth/refresh`)
      .set("Cookie", oldRefresh);
    expect(replay.status).toBe(401);
    expect(await activeTokens("reuse@test.com")).toBe(0); // the whole family is dead
  });

  it("logs out: 204, cookies cleared, refresh no longer works", async () => {
    await register("logout@test.com");
    const agent = request.agent(app);
    await agent
      .post(`${api}/auth/login`)
      .send({ email: "logout@test.com", password: PASSWORD });

    expect((await agent.post(`${api}/auth/logout`)).status).toBe(204);
    expect((await agent.get(`${api}/users/me`)).status).toBe(401);
    expect((await agent.post(`${api}/auth/refresh`)).status).toBe(401);
    expect(await activeTokens("logout@test.com")).toBe(0);
  });
});

describe("password reset", () => {
  it("resets once, ends all sessions and rejects reuse of the link", async () => {
    await register("reset@test.com");
    await login("reset@test.com"); // creates a session that the reset must end

    // In development and test the reset link is printed, so we read it from the log
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const forgot = await request(app)
      .post(`${api}/auth/forgot-password`)
      .send({ email: "reset@test.com" });
    const line = spy.mock.calls
      .map((c) => String(c[0]))
      .find((l) => l.includes("reset-password?token="));
    spy.mockRestore();
    expect(forgot.status).toBe(200);
    expect(line).toBeDefined();
    const token = line!.split("token=")[1];

    const reset = await request(app)
      .post(`${api}/auth/reset-password`)
      .send({ token, newPassword: "newpassword123" });
    expect(reset.status).toBe(200);
    expect(await activeTokens("reset@test.com")).toBe(0);

    expect((await login("reset@test.com", PASSWORD)).status).toBe(401);
    expect((await login("reset@test.com", "newpassword123")).status).toBe(200);

    const again = await request(app)
      .post(`${api}/auth/reset-password`)
      .send({ token, newPassword: "anotherpass123" });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("INVALID_RESET_TOKEN");
  });

  it("answers forgot-password identically for known and unknown emails", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const known = await request(app)
      .post(`${api}/auth/forgot-password`)
      .send({ email: "reset@test.com" });
    const unknown = await request(app)
      .post(`${api}/auth/forgot-password`)
      .send({ email: "nobody@test.com" });
    spy.mockRestore();
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
  });

  it("rejects an unknown token with the same error as a used one", async () => {
    const res = await request(app)
      .post(`${api}/auth/reset-password`)
      .send({ token: "abc", newPassword: "newpassword123" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_RESET_TOKEN");
  });
});
