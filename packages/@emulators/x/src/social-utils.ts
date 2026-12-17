import type { Store } from "@emulators/core";
import { getXStore } from "./store.js";
import type { XRelationship } from "./entities.js";
import { userByAnyId } from "./helpers.js";

export function relationshipExists(
  store: Store,
  kind: XRelationship["kind"],
  userId: string,
  targetId: string,
): boolean {
  return getXStore(store)
    .relationships.all()
    .some((row) => row.kind === kind && row.user_id === userId && row.target_id === targetId);
}

export function relationshipTargets(store: Store, kind: XRelationship["kind"], userId: string): string[] {
  return getXStore(store)
    .relationships.all()
    .filter((row) => row.kind === kind && row.user_id === userId)
    .map((row) => row.target_id);
}

export function relationshipSources(store: Store, kind: XRelationship["kind"], targetId: string): string[] {
  return getXStore(store)
    .relationships.all()
    .filter((row) => row.kind === kind && row.target_id === targetId)
    .map((row) => row.user_id);
}

export function addRelationship(store: Store, kind: XRelationship["kind"], userId: string, targetId: string): void {
  if (relationshipExists(store, kind, userId, targetId)) return;
  getXStore(store).relationships.insert({ kind, user_id: userId, target_id: targetId });
  updateCounts(store, kind, userId, targetId, 1);
}

export function removeRelationship(
  store: Store,
  kind: XRelationship["kind"],
  userId: string,
  targetId: string,
): boolean {
  const xs = getXStore(store);
  const row = xs.relationships
    .all()
    .find((item) => item.kind === kind && item.user_id === userId && item.target_id === targetId);
  if (!row) return false;
  xs.relationships.delete(row.id);
  updateCounts(store, kind, userId, targetId, -1);
  return true;
}

function updateCounts(
  store: Store,
  kind: XRelationship["kind"],
  userId: string,
  targetId: string,
  delta: number,
): void {
  const xs = getXStore(store);
  if (kind === "like" || kind === "retweet" || kind === "bookmark") {
    const post = xs.posts.findOneBy("x_id", targetId);
    if (!post) return;
    const patch: Record<string, number> = {};
    if (kind === "like") patch.like_count = Math.max(0, post.like_count + delta);
    if (kind === "retweet") patch.retweet_count = Math.max(0, post.retweet_count + delta);
    if (kind === "bookmark") patch.bookmark_count = Math.max(0, post.bookmark_count + delta);
    xs.posts.update(post.id, patch);
    return;
  }
  if (kind === "following") {
    const source = userByAnyId(store, userId);
    const target = userByAnyId(store, targetId);
    if (source) xs.users.update(source.id, { following_count: Math.max(0, source.following_count + delta) });
    if (target) xs.users.update(target.id, { followers_count: Math.max(0, target.followers_count + delta) });
  }
}
