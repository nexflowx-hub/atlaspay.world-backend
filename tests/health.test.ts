import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";

beforeAll(() => {
  process.env.DATABASE_URL ??= "postgresql://postgres:postgres@localhost:5432/postgres";
  process.env.DIRECT_URL ??= process.env.DATABASE_URL;
  process.env.JWT_ACCESS_SECRET ??= "01234567890123456789012345678901";
  process.env.JWT_REFRESH_SECRET ??= "01234567890123456789012345678901";
  process.env.API_KEY_PEPPER ??= "01234567890123456789012345678901";
});

describe("health", () => {
  it("returns a liveness response without touching the database", async () => {
    const { createApp } = await import("../src/app.js");
    const response = await request(createApp()).get("/health/live");
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe("ok");
  });
});
