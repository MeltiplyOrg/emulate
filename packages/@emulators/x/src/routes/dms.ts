import type { RouteContext } from "@emulators/core";
import { invalidRequest, nextXId, requestedFields, requireXAuth, resourceNotFound, userByAnyId } from "../helpers.js";
import { getXStore } from "../store.js";
import type { XDmEvent } from "../entities.js";

function eventToApi(event: XDmEvent, fields: Set<string> = new Set()): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: event.dm_event_id,
    event_type: event.event_type,
    text: event.text,
  };
  if (fields.has("sender_id")) out.sender_id = event.sender_id;
  if (fields.has("dm_conversation_id")) out.dm_conversation_id = event.dm_conversation_id;
  if (fields.has("participant_ids")) out.participant_ids = event.participant_ids;
  if (fields.has("created_at")) out.created_at = event.created_at;
  if (fields.has("attachments") && event.media_ids.length) out.attachments = { media_ids: event.media_ids };
  return out;
}

export function dmsRoutes(ctx: RouteContext): void {
  const { app, store, tokenMap } = ctx;
  const xs = getXStore(store);

  app.post("/2/dm_conversations", async (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const participantIds = Array.isArray(body.participant_ids)
      ? body.participant_ids.map((value: unknown) => String(value))
      : [];
    if (participantIds.length === 0)
      return invalidRequest(c, "`participant_ids` is required.", { parameter: "participant_ids" });
    const missing = participantIds.filter((id: string) => !userByAnyId(store, id));
    if (missing.length) return resourceNotFound(c, "user", missing[0]);
    const id = nextXId(store);
    const conversation = xs.dmConversations.insert({
      dm_conversation_id: id,
      participant_ids: participantIds,
      name: typeof body.name === "string" ? body.name : null,
    });
    let event: XDmEvent | undefined;
    const text =
      typeof body.message?.text === "string" ? body.message.text : typeof body.text === "string" ? body.text : "";
    if (text) {
      event = xs.dmEvents.insert({
        dm_event_id: nextXId(store),
        dm_conversation_id: conversation.dm_conversation_id,
        sender_id: auth.user.x_id,
        participant_ids: participantIds,
        text,
        event_type: "MessageCreate",
        media_ids: [],
      });
    }
    return c.json(
      {
        data: {
          dm_conversation_id: conversation.dm_conversation_id,
          ...(event ? { dm_event_id: event.dm_event_id } : {}),
        },
      },
      201,
    );
  });

  const createMessage = async (
    c: Parameters<Parameters<RouteContext["app"]["post"]>[1]>[0],
    conversationId?: string,
    participantId?: string,
  ) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const body = await c.req.json().catch(() => ({}));
    const text = typeof body.text === "string" ? body.text : "";
    if (!text && !Array.isArray(body.attachments))
      return invalidRequest(c, "The `text` field is required.", { parameter: "text" });
    let conversation = conversationId ? xs.dmConversations.findOneBy("dm_conversation_id", conversationId) : undefined;
    if (!conversation && participantId) {
      const participant = userByAnyId(store, participantId);
      if (!participant) return resourceNotFound(c, "user", participantId);
      conversation = xs.dmConversations.insert({
        dm_conversation_id: nextXId(store),
        participant_ids: [auth.user.x_id, participant.x_id],
        name: null,
      });
    }
    if (!conversation) return resourceNotFound(c, "dm_conversation", conversationId ?? "");
    const mediaIds = Array.isArray(body.attachments)
      ? body.attachments.map((item: unknown) => String((item as { media_id?: string }).media_id ?? "")).filter(Boolean)
      : [];
    const event = xs.dmEvents.insert({
      dm_event_id: nextXId(store),
      dm_conversation_id: conversation.dm_conversation_id,
      sender_id: auth.user.x_id,
      participant_ids: conversation.participant_ids,
      text,
      event_type: "MessageCreate",
      media_ids: mediaIds,
    });
    return c.json(
      { data: { dm_conversation_id: conversation.dm_conversation_id, dm_event_id: event.dm_event_id } },
      201,
    );
  };

  app.post("/2/dm_conversations/:dm_conversation_id/messages", (c) =>
    createMessage(c, c.req.param("dm_conversation_id")),
  );
  app.post("/2/dm_conversations/with/:participant_id/messages", (c) =>
    createMessage(c, undefined, c.req.param("participant_id")),
  );

  const listEvents = (
    c: Parameters<Parameters<RouteContext["app"]["get"]>[1]>[0],
    conversationId?: string,
    participantId?: string,
  ) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    let events = xs.dmEvents.all();
    if (conversationId) events = events.filter((event) => event.dm_conversation_id === conversationId);
    if (participantId) events = events.filter((event) => event.participant_ids.includes(participantId));
    if (!conversationId && !participantId)
      events = events.filter(
        (event) => event.participant_ids.includes(auth.user.x_id) || event.sender_id === auth.user.x_id,
      );
    events = events.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return c.json({
      data: events.map((event) => eventToApi(event, requestedFields(c, "dm_event.fields"))),
      meta: { result_count: events.length },
    });
  };

  app.get("/2/dm_events", (c) => listEvents(c));
  app.get("/2/dm_conversations/:id/dm_events", (c) => listEvents(c, c.req.param("id")));
  app.get("/2/dm_conversations/with/:participant_id/dm_events", (c) =>
    listEvents(c, undefined, c.req.param("participant_id")),
  );

  app.get("/2/dm_events/:event_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const event = xs.dmEvents.findOneBy("dm_event_id", c.req.param("event_id"));
    if (!event) return resourceNotFound(c, "dm_event", c.req.param("event_id"));
    return c.json({ data: eventToApi(event, requestedFields(c, "dm_event.fields")) });
  });

  app.delete("/2/dm_events/:event_id", (c) => {
    const auth = requireXAuth(c, store, tokenMap);
    if (auth instanceof Response) return auth;
    const event = xs.dmEvents.findOneBy("dm_event_id", c.req.param("event_id"));
    if (!event) return resourceNotFound(c, "dm_event", c.req.param("event_id"));
    if (event.sender_id !== auth.user.x_id) return resourceNotFound(c, "dm_event", c.req.param("event_id"));
    xs.dmEvents.delete(event.id);
    return c.json({ data: { deleted: true } });
  });
}
