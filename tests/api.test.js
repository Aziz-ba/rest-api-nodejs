const request = require("supertest");
const app = require("../src/app");

let token;

beforeAll(async () => {
  await app.ready;
});

describe("Auth", () => {
  test("register returns a user + token, password hidden", async () => {
    const res = await request(app).post("/auth/register").send({
      firstname: "Aziz", lastname: "BENAYED", email: "aziz@example.com", password: "s3cret",
    });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.password).toBeUndefined();
    token = res.body.token;
  });

  test("duplicate email is rejected (409)", async () => {
    const res = await request(app).post("/auth/register").send({
      firstname: "A", lastname: "B", email: "aziz@example.com", password: "s3cret",
    });
    expect(res.status).toBe(409);
  });

  test("login with wrong password fails (401)", async () => {
    const res = await request(app).post("/auth/login").send({ email: "aziz@example.com", password: "nope" });
    expect(res.status).toBe(401);
  });

  test("registering with the same email in a different case is still a duplicate (409)", async () => {
    const res = await request(app).post("/auth/register").send({
      firstname: "A", lastname: "B", email: "Aziz@Example.com", password: "s3cret",
    });
    expect(res.status).toBe(409);
  });

  test("login succeeds regardless of the email's letter case", async () => {
    const res = await request(app).post("/auth/login").send({ email: "AZIZ@EXAMPLE.COM", password: "s3cret" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
  });
});

describe("Users", () => {
  test("GET /users/me without a token is rejected (401)", async () => {
    const res = await request(app).get("/users/me");
    expect(res.status).toBe(401);
  });

  test("GET /users/me returns the authenticated profile with posts, no password", async () => {
    const res = await request(app).get("/users/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.email).toBe("aziz@example.com");
    expect(res.body.password).toBeUndefined();
    expect(res.body.posts).toBeDefined();
  });

  test("GET /users lists users without exposing passwords", async () => {
    const res = await request(app).get("/users");
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((u) => u.password === undefined)).toBe(true);
  });

  test("GET /users/:id returns 404 for an unknown id", async () => {
    const res = await request(app).get("/users/999999");
    expect(res.status).toBe(404);
  });

  test("updating the profile without a token is rejected (401)", async () => {
    const res = await request(app).put("/users/me").send({ firstname: "Nope" });
    expect(res.status).toBe(401);
  });

  test("the authenticated user can update their own name", async () => {
    const res = await request(app).put("/users/me").set("Authorization", `Bearer ${token}`)
      .send({ firstname: "Updated" });
    expect(res.status).toBe(200);
    expect(res.body.firstname).toBe("Updated");
    expect(res.body.lastname).toBe("BENAYED");
  });

  test("PUT /users/me cannot reassign email or password (mass assignment)", async () => {
    const res = await request(app).put("/users/me").set("Authorization", `Bearer ${token}`)
      .send({ email: "hijacked@example.com", password: "whatever" });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe("aziz@example.com");

    const login = await request(app).post("/auth/login").send({ email: "aziz@example.com", password: "s3cret" });
    expect(login.status).toBe(200);
  });
});

describe("Posts", () => {
  let postId;

  test("creating a post without a token is rejected (401)", async () => {
    const res = await request(app).post("/posts").send({ title: "x", content: "y" });
    expect(res.status).toBe(401);
  });

  test("authenticated create works and sets the author", async () => {
    const res = await request(app).post("/posts").set("Authorization", `Bearer ${token}`)
      .send({ title: "My post", content: "Hello", tags: "tech,intro" });
    expect(res.status).toBe(201);
    expect(res.body.authorId).toBeDefined();
    postId = res.body.id;
  });

  test("list is paginated and includes the author", async () => {
    const res = await request(app).get("/posts?limit=5&page=1");
    expect(res.status).toBe(200);
    expect(res.body.pagination.limit).toBe(5);
    expect(res.body.data[0].author).toBeDefined();
  });

  test("search by ?q filters results", async () => {
    const res = await request(app).get("/posts?q=My%20post");
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  test("?tag matches a whole tag, not a substring of another tag", async () => {
    await request(app).post("/posts").set("Authorization", `Bearer ${token}`)
      .send({ title: "Retail post", content: "about retail", tags: "retail,shopping" });

    // "eta" is a substring of "retail" but is not itself a tag — must not match.
    const substringMatch = await request(app).get("/posts?tag=eta");
    expect(substringMatch.body.data.some((p) => p.title === "Retail post")).toBe(false);

    // Exact tags, including the first and last entries of the comma list, must match.
    const first = await request(app).get("/posts?tag=retail");
    expect(first.body.data.some((p) => p.title === "Retail post")).toBe(true);
    const last = await request(app).get("/posts?tag=shopping");
    expect(last.body.data.some((p) => p.title === "Retail post")).toBe(true);

    // "intro" (an existing tag on a different post) must not match "tech,intro" is unaffected.
    const existing = await request(app).get("/posts?tag=tech");
    expect(existing.body.data.some((p) => p.title === "My post")).toBe(true);
  });

  test("owner can update the title (200)", async () => {
    const res = await request(app).put(`/posts/${postId}`).set("Authorization", `Bearer ${token}`)
      .send({ title: "Edited title" });
    expect(res.status).toBe(200);
    expect(res.body.title).toBe("Edited title");
    expect(res.body.content).toBe("Hello");
  });

  test("PUT cannot reassign authorId (mass assignment)", async () => {
    const before = await request(app).get(`/posts/${postId}`);
    const other = await request(app).post("/auth/register").send({
      firstname: "Mallory", lastname: "X", email: "mallory@example.com", password: "s3cret",
    });
    const res = await request(app).put(`/posts/${postId}`).set("Authorization", `Bearer ${token}`)
      .send({ title: "Still mine", authorId: other.body.user.id });
    expect(res.status).toBe(200);
    const after = await request(app).get(`/posts/${postId}`);
    expect(after.body.authorId).toBe(before.body.authorId);
    expect(after.body.title).toBe("Still mine");
  });

  test("another user cannot delete someone else's post (403)", async () => {
    const other = await request(app).post("/auth/register").send({
      firstname: "Eve", lastname: "X", email: "eve@example.com", password: "s3cret",
    });
    const res = await request(app).delete(`/posts/${postId}`).set("Authorization", `Bearer ${other.body.token}`);
    expect(res.status).toBe(403);
  });

  test("owner can delete their post (204)", async () => {
    const res = await request(app).delete(`/posts/${postId}`).set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(204);
  });
});
