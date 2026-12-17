import type { RouteContext } from "@emulators/core";
import { invalidRequest, nextXId, requireXAuth, resourceNotFound, userByAnyId } from "../helpers.js";
import { getXStore } from "../store.js";
import { listPostsResponse } from "./posts.js";
import type { XList } from "../entities.js";

function listToApi(list: XList): Record<string, unknown> {
  return {
    id: list.x_id,
    name: list.name,
    description: list.description,
    private: list.private,
    owner_id: list.owner_id,
    created_at: list.created_at,
    member_count: list.member_ids.length,
    follower_count: list.follower_ids.length,
  };
}

function findList(ctx: RouteContext, id: string): XList | undefined {
  return getXStore(ctx.store).lists.findOneBy("x_id", id);
}

export function listsRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap } = ctx;
  const xs = getXStore(store);

  app.post("/2/lists", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const name = String(body.name ?? "").trim();
    if (!name || name.length > 25)
      return invalidRequest(c, "The list name is required and cannot exceed 25 characters.", { parameter: "name" });
    if (
      xs.lists.all().some((list) => list.owner_id === auth.user.x_id && list.name.toLowerCase() === name.toLowerCase())
    ) {
      return invalidRequest(c, "You already have a list with this name.", { parameter: "name" });
    }
    const id = nextXId(store);
    const list = xs.lists.insert({
      x_id: id,
      owner_id: auth.user.x_id,
      name,
      description: typeof body.description === "string" ? body.description.slice(0, 100) : "",
      private: Boolean(body.private),
      member_ids: [],
      follower_ids: [],
      pinned_by: [],
    });
    return c.json({ data: listToApi(list) }, 201);
  });

  app.get("/2/lists/:id", (c) => {
    const list = findList(ctx, c.req.param("id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("id"));
    return c.json({ data: listToApi(list) });
  });

  app.put("/2/lists/:id", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("id"));
    if (list.owner_id !== auth.user.x_id) return resourceNotFound(c, "list", c.req.param("id"));
    const body = await c.req.json().catch(() => ({}));
    xs.lists.update(list.id, {
      ...(typeof body.name === "string" ? { name: body.name } : {}),
      ...(typeof body.description === "string" ? { description: body.description } : {}),
      ...(typeof body.private === "boolean" ? { private: body.private } : {}),
    });
    return c.json({ data: { updated: true } });
  });

  app.delete("/2/lists/:id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("id"));
    if (!list || list.owner_id !== auth.user.x_id) return resourceNotFound(c, "list", c.req.param("id"));
    xs.lists.delete(list.id);
    return c.json({ data: { deleted: true } });
  });

  app.get("/2/users/:id/owned_lists", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const lists = xs.lists.all().filter((list) => list.owner_id === user.x_id);
    return c.json({ data: lists.map(listToApi), meta: { result_count: lists.length } });
  });

  app.get("/2/users/:id/list_memberships", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const data = xs.lists.all().filter((list) => list.member_ids.includes(user.x_id));
    return c.json({ data: data.map(listToApi), meta: { result_count: data.length } });
  });

  app.get("/2/lists/:id/tweets", (c) => {
    const list = findList(ctx, c.req.param("id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("id"));
    const posts = xs.posts.all().filter((post) => list.member_ids.includes(post.author_id));
    return c.json(listPostsResponse(c, store, posts));
  });

  app.get("/2/lists/:id/members", (c) => {
    const list = findList(ctx, c.req.param("id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("id"));
    const data = list.member_ids
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user)
      .map((user) => ({ id: user.x_id, name: user.name, username: user.username }));
    return c.json({ data, meta: { result_count: data.length } });
  });

  app.post("/2/lists/:id/members", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("id"));
    if (!list || list.owner_id !== auth.user.x_id) return resourceNotFound(c, "list", c.req.param("id"));
    const body = await c.req.json().catch(() => ({}));
    const user = userByAnyId(store, String(body.user_id ?? ""));
    if (!user) return resourceNotFound(c, "user", String(body.user_id ?? ""));
    if (!list.member_ids.includes(user.x_id)) xs.lists.update(list.id, { member_ids: [...list.member_ids, user.x_id] });
    return c.json({ data: { is_member: true } });
  });

  app.delete("/2/lists/:id/members/:user_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("id"));
    if (!list || list.owner_id !== auth.user.x_id) return resourceNotFound(c, "list", c.req.param("id"));
    xs.lists.update(list.id, { member_ids: list.member_ids.filter((id) => id !== c.req.param("user_id")) });
    return c.json({ data: { is_member: false } });
  });

  app.post("/2/users/:id/followed_lists", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const list = findList(ctx, String(body.list_id ?? ""));
    if (!list) return resourceNotFound(c, "list", String(body.list_id ?? ""));
    if (!list.follower_ids.includes(auth.user.x_id))
      xs.lists.update(list.id, { follower_ids: [...list.follower_ids, auth.user.x_id] });
    return c.json({ data: { following: true } });
  });

  app.delete("/2/users/:id/followed_lists/:list_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("list_id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("list_id"));
    xs.lists.update(list.id, { follower_ids: list.follower_ids.filter((id) => id !== auth.user.x_id) });
    return c.json({ data: { following: false } });
  });

  app.get("/2/users/:id/followed_lists", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const data = xs.lists.all().filter((list) => list.follower_ids.includes(user.x_id));
    return c.json({ data: data.map(listToApi), meta: { result_count: data.length } });
  });

  app.post("/2/users/:id/pinned_lists", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const list = findList(ctx, String(body.list_id ?? ""));
    if (!list) return resourceNotFound(c, "list", String(body.list_id ?? ""));
    if (!list.pinned_by.includes(auth.user.x_id))
      xs.lists.update(list.id, { pinned_by: [...list.pinned_by, auth.user.x_id] });
    return c.json({ data: { pinned: true } });
  });

  app.delete("/2/users/:id/pinned_lists/:list_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const list = findList(ctx, c.req.param("list_id"));
    if (!list) return resourceNotFound(c, "list", c.req.param("list_id"));
    xs.lists.update(list.id, { pinned_by: list.pinned_by.filter((id) => id !== auth.user.x_id) });
    return c.json({ data: { pinned: false } });
  });

  app.get("/2/users/:id/pinned_lists", (c) => {
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const data = xs.lists.all().filter((list) => list.pinned_by.includes(user.x_id));
    return c.json({ data: data.map(listToApi), meta: { result_count: data.length } });
  });
}
