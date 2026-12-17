import type { RouteContext } from "@emulators/core";
import {
  invalidRequest,
  queryList,
  requestedFields,
  requireXAuth,
  resourceNotFound,
  userByAnyId,
  userToApi,
} from "../helpers.js";
import type { XUser } from "../entities.js";
import { getXStore } from "../store.js";
import { addRelationship, relationshipSources, relationshipTargets, removeRelationship } from "../social-utils.js";
import { listPostsResponse } from "./posts.js";

function withConnectionStatus(
  output: Record<string, unknown>,
  user: XUser,
  viewer: XUser,
  store: Parameters<typeof getXStore>[0],
  fields: Set<string>,
): Record<string, unknown> {
  if (!fields.has("connection_status")) return output;
  const status: string[] = [];
  if (relationshipTargets(store, "following", viewer.x_id).includes(user.x_id)) status.push("following");
  if (relationshipTargets(store, "following", user.x_id).includes(viewer.x_id)) status.push("followed_by");
  if (relationshipTargets(store, "block", viewer.x_id).includes(user.x_id)) status.push("blocking");
  if (relationshipTargets(store, "mute", viewer.x_id).includes(user.x_id)) status.push("muting");
  return { ...output, connection_status: status };
}

function userPayload(store: Parameters<typeof getXStore>[0], user: XUser, viewer: XUser, fields: Set<string>) {
  return withConnectionStatus(userToApi(user, fields), user, viewer, store, fields);
}

function payloadForUsers(users: XUser[], fields: Set<string>) {
  return users.map((user) => userToApi(user, fields));
}

export function usersRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap } = ctx;
  const xs = getXStore(store);

  app.get("/2/users/me", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const fields = requestedFields(c, "user.fields");
    return c.json({ data: userToApi(auth.user, fields) });
  });

  app.get("/2/users/reposts_of_me", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const mine = new Set(
      xs.posts
        .all()
        .filter((post) => post.author_id === auth.user.x_id)
        .map((post) => post.x_id),
    );
    const reposts = xs.posts
      .all()
      .filter((post) => post.referenced_posts.some((ref) => ref.type === "retweeted" && mine.has(ref.id)));
    return c.json(listPostsResponse(c, store, reposts));
  });

  app.get("/2/users/by", (c) => {
    const usernames = queryList(c, "usernames");
    if (usernames.length === 0) return invalidRequest(c, "The `usernames` query parameter is required.");
    const fields = requestedFields(c, "user.fields");
    const data = usernames
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user)
      .map((user) => userToApi(user, fields));
    const errors = usernames
      .filter((id) => !userByAnyId(store, id))
      .map((id) => ({
        detail: `Could not find user with usernames: [${id}].`,
        parameter: "usernames",
        resource_id: id,
        resource_type: "user",
        title: "Not Found Error",
        type: "https://api.x.com/2/problems/resource-not-found",
        value: id,
      }));
    return c.json({ ...(data.length ? { data } : {}), ...(errors.length ? { errors } : {}) });
  });

  app.get("/2/users/search", (c) => {
    const query = (c.req.query("query") ?? "").toLowerCase();
    const fields = requestedFields(c, "user.fields");
    const max = Math.max(1, Math.min(100, Number(c.req.query("max_results")) || 10));
    const users = xs.users
      .all()
      .filter((user) => user.username.toLowerCase().includes(query) || user.name.toLowerCase().includes(query))
      .slice(0, max);
    return c.json({ data: users.map((user) => userToApi(user, fields)), meta: { result_count: users.length } });
  });

  app.get("/2/users/:id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const user = userByAnyId(store, c.req.param("id"));
    if (!user) return resourceNotFound(c, "user", c.req.param("id"));
    const fields = requestedFields(c, "user.fields");
    return c.json({ data: userPayload(store, user, auth.user, fields) });
  });

  app.get("/2/users/by/username/:username", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const user = userByAnyId(store, c.req.param("username"));
    if (!user) return resourceNotFound(c, "user", c.req.param("username"));
    const fields = requestedFields(c, "user.fields");
    return c.json({ data: userPayload(store, user, auth.user, fields) });
  });

  app.get("/2/users", (c) => {
    const ids = queryList(c, "ids");
    if (ids.length === 0) return invalidRequest(c, "The `ids` query parameter is required.");
    const fields = requestedFields(c, "user.fields");
    const data = ids
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user)
      .map((user) => userToApi(user, fields));
    const errors = ids
      .filter((id) => !userByAnyId(store, id))
      .map((id) => ({
        detail: `Could not find user with ids: [${id}].`,
        parameter: "ids",
        resource_id: id,
        resource_type: "user",
        title: "Not Found Error",
        type: "https://api.x.com/2/problems/resource-not-found",
        value: id,
      }));
    return c.json({ ...(data.length ? { data } : {}), ...(errors.length ? { errors } : {}) });
  });

  app.post("/2/users/:id/following", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    if (auth.user.x_id !== c.req.param("id"))
      return invalidRequest(c, "The authenticated user ID does not match the path user ID.");
    const body = await c.req.json().catch(() => ({}));
    const target = userByAnyId(store, body.target_user_id);
    if (!target) return resourceNotFound(c, "user", String(body.target_user_id ?? ""));
    const already = relationshipTargets(store, "following", auth.user.x_id).includes(target.x_id);
    addRelationship(store, "following", auth.user.x_id, target.x_id);
    return c.json({ data: { following: true, pending_follow: false } }, already ? 200 : 201);
  });

  app.delete("/2/users/:source_user_id/following/:target_user_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    if (auth.user.x_id !== c.req.param("source_user_id"))
      return invalidRequest(c, "The authenticated user ID does not match the source user ID.");
    removeRelationship(store, "following", auth.user.x_id, c.req.param("target_user_id"));
    return c.json({ data: { following: false } });
  });

  app.get("/2/users/me/followers", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const fields = requestedFields(c, "user.fields");
    const data = relationshipSources(store, "following", auth.user.x_id)
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user);
    return c.json({ data: payloadForUsers(data, fields), meta: { result_count: data.length } });
  });

  app.get("/2/users/me/following", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const fields = requestedFields(c, "user.fields");
    const data = relationshipTargets(store, "following", auth.user.x_id)
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user);
    return c.json({ data: payloadForUsers(data, fields), meta: { result_count: data.length } });
  });

  app.get("/2/users/:id/followers", (c) => {
    const target = userByAnyId(store, c.req.param("id"));
    if (!target) return resourceNotFound(c, "user", c.req.param("id"));
    const fields = requestedFields(c, "user.fields");
    const data = relationshipSources(store, "following", target.x_id)
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user);
    return c.json({ data: payloadForUsers(data, fields), meta: { result_count: data.length } });
  });

  app.get("/2/users/:id/following", (c) => {
    const source = userByAnyId(store, c.req.param("id"));
    if (!source) return resourceNotFound(c, "user", c.req.param("id"));
    const fields = requestedFields(c, "user.fields");
    const data = relationshipTargets(store, "following", source.x_id)
      .map((id) => userByAnyId(store, id))
      .filter((user) => !!user);
    return c.json({ data: payloadForUsers(data, fields), meta: { result_count: data.length } });
  });

  for (const kind of ["blocking", "muting"] as const) {
    const relationshipKind = kind === "blocking" ? "block" : "mute";
    app.post(`/2/users/:id/${kind}`, async (c) => {
      const auth = requireXAuth(c, store, tokenMap);
      if (auth instanceof Response) return auth;
      const body = await c.req.json().catch(() => ({}));
      const target = userByAnyId(store, body.target_user_id);
      if (!target) return resourceNotFound(c, "user", String(body.target_user_id ?? ""));
      addRelationship(store, relationshipKind, auth.user.x_id, target.x_id);
      return c.json({ data: { [relationshipKind === "block" ? "blocking" : "muting"]: true } }, 201);
    });
    app.get(`/2/users/:id/${kind}`, (c) => {
      const auth = requireXAuth(c, store, tokenMap);
      if (auth instanceof Response) return auth;
      const fields = requestedFields(c, "user.fields");
      const data = relationshipTargets(store, relationshipKind, auth.user.x_id)
        .map((id) => userByAnyId(store, id))
        .filter((user) => !!user);
      return c.json({ data: payloadForUsers(data, fields), meta: { result_count: data.length } });
    });
  }

  app.delete("/2/users/:source_user_id/blocking/:target_user_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    removeRelationship(store, "block", auth.user.x_id, c.req.param("target_user_id"));
    return c.json({ data: { blocking: false } });
  });

  app.delete("/2/users/:source_user_id/muting/:target_user_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    removeRelationship(store, "mute", auth.user.x_id, c.req.param("target_user_id"));
    return c.json({ data: { muting: false } });
  });
}
