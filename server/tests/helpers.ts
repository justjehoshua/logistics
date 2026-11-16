import request from "supertest";
import { app } from "../src/app.js";
import { pool } from "../src/db/pool.js";

export const PASSWORD = "password123";

export async function resetDb() {
  await pool.query(
    "TRUNCATE shipment_events, shipments, refresh_tokens, password_reset_tokens, users CASCADE",
  );
}

// Registers a user, optionally promotes them (the same SQL step as the real first admin),
// then logs in. An agent keeps cookies between requests, like Postman or a browser
export async function registerAndLogin(
  email: string,
  role: "customer" | "staff" | "admin" = "customer",
) {
  const agent = request.agent(app);
  const reg = await agent
    .post("/api/v1/auth/register")
    .send({ name: "Test User", email, password: PASSWORD });
  if (reg.status !== 201)
    throw new Error(`register failed for ${email}: ${reg.status}`);
  const id = reg.body.data.user.id as string;

  if (role !== "customer") {
    await pool.query("UPDATE users SET role = $1 WHERE id = $2", [role, id]);
  }
  const login = await agent
    .post("/api/v1/auth/login")
    .send({ email, password: PASSWORD });
  if (login.status !== 200)
    throw new Error(`login failed for ${email}: ${login.status}`);
  return { agent, id };
}
