import { createHash, randomBytes } from "node:crypto";
import type { Context } from "@emulators/core";
import type {
  YouTubeActivity,
  YouTubeCaption,
  YouTubeChannel,
  YouTubeChannelSection,
  YouTubeComment,
  YouTubeLiveBroadcast,
  YouTubeLiveStream,
  YouTubePlaylist,
  YouTubePlaylistItem,
  YouTubeSubscription,
  YouTubeVideo,
} from "./entities.js";

export function randomToken(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString("base64url")}`;
}

export function etagFor(kind: string, id: string): string {
  return createHash("sha256").update(`${kind}:${id}`).digest("base64url").slice(0, 24);
}

export function splitCommaList(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [
    ...new Set(
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function googleError(
  c: Context,
  status: number,
  message: string,
  reason: string,
  options: { domain?: string; location?: string; locationType?: string } = {},
): Response {
  return c.json(
    {
      error: {
        code: status,
        message,
        errors: [
          {
            domain: options.domain ?? "youtube.parameter",
            reason,
            message,
            ...(options.location ? { location: options.location } : {}),
            ...(options.locationType ? { locationType: options.locationType } : {}),
          },
        ],
      },
    },
    status,
  );
}

export function oauthError(c: Context, error: string, description: string, status = 400): Response {
  return c.json({ error, error_description: description }, status);
}

export function invalidPart(c: Context, resource: string, validParts: string[]): Response | null {
  const raw = c.req.query("part");
  if (!raw)
    return googleError(
      c,
      400,
      `No filter selected. At least one of the filters must be specified for '${resource}' operations.`,
      "missingRequiredParameter",
      { location: "part", locationType: "parameter" },
    );
  const parts = splitCommaList(raw);
  if (!parts.length)
    return googleError(c, 400, "The part parameter is required.", "missingRequiredParameter", {
      location: "part",
      locationType: "parameter",
    });
  const invalid = parts.find((part) => !validParts.includes(part));
  if (invalid) {
    return googleError(c, 400, `The request specifies an invalid part: ${invalid}.`, "invalidPart", {
      location: "part",
      locationType: "parameter",
    });
  }
  return null;
}

export function parts(c: Context): string[] {
  return [...new Set((c.req.queries("part") ?? []).flatMap(splitCommaList))];
}

export function integerParam(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

export async function readJson(c: Context): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function readParams(c: Context): Promise<Record<string, unknown>> {
  if (["GET", "HEAD", "DELETE"].includes(c.req.method))
    return Object.fromEntries(new URL(c.req.url).searchParams.entries());
  const contentType = c.req.header("Content-Type") ?? "";
  if (contentType.includes("application/json")) return readJson(c);
  const text = await c.req.text().catch(() => "");
  return Object.fromEntries(new URLSearchParams(text).entries());
}

export function selectResource<T extends Record<string, unknown>>(
  resource: T,
  requestedParts: string[],
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const key of ["kind", "etag", "id"]) if (key in resource) output[key] = resource[key];
  for (const part of requestedParts) if (part in resource) output[part] = resource[part];
  return output;
}

function thumbs(defaultUrl: string, mediumUrl: string, highUrl: string) {
  return {
    default: { url: defaultUrl, width: 120, height: 90 },
    medium: { url: mediumUrl, width: 320, height: 180 },
    high: { url: highUrl, width: 480, height: 360 },
  };
}

export function serializeChannel(channel: YouTubeChannel): Record<string, unknown> {
  return {
    kind: "youtube#channel",
    etag: etagFor("channel", channel.channel_id),
    id: channel.channel_id,
    snippet: {
      title: channel.title,
      description: channel.description,
      customUrl: channel.custom_url,
      publishedAt: channel.published_at,
      thumbnails: thumbs(channel.thumbnail_url, channel.thumbnail_url, channel.thumbnail_url),
      country: channel.country,
    },
    contentDetails: {
      relatedPlaylists: { likes: channel.likes_playlist_id, uploads: channel.uploads_playlist_id },
    },
    statistics: {
      viewCount: String(channel.view_count),
      subscriberCount: String(channel.subscriber_count),
      hiddenSubscriberCount: channel.hidden_subscriber_count,
      videoCount: String(channel.video_count),
    },
    status: {
      privacyStatus: channel.privacy_status,
      isLinked: true,
      longUploadsStatus: "allowed",
      madeForKids: channel.made_for_kids,
      selfDeclaredMadeForKids: channel.made_for_kids,
    },
    brandingSettings: {
      channel: { title: channel.title, description: channel.description, country: channel.country },
      image: channel.banner_url ? { bannerExternalUrl: channel.banner_url } : {},
    },
  };
}

export function serializeVideo(video: YouTubeVideo, channelTitle: string): Record<string, unknown> {
  return {
    kind: "youtube#video",
    etag: etagFor("video", video.video_id),
    id: video.video_id,
    snippet: {
      publishedAt: video.published_at,
      channelId: video.channel_id,
      title: video.title,
      description: video.description,
      thumbnails: thumbs(video.thumbnail_default, video.thumbnail_medium, video.thumbnail_high),
      channelTitle,
      tags: video.tags,
      categoryId: video.category_id,
      liveBroadcastContent: "none",
      defaultLanguage: video.default_language,
      localized: { title: video.title, description: video.description },
    },
    contentDetails: {
      duration: video.duration,
      dimension: video.dimension,
      definition: video.definition,
      caption: String(video.caption),
      licensedContent: video.licensed_content,
      contentRating: {},
      projection: video.projection,
    },
    status: {
      uploadStatus: video.upload_status,
      privacyStatus: video.privacy_status,
      license: video.license,
      embeddable: video.embeddable,
      publicStatsViewable: video.public_stats_viewable,
      madeForKids: video.made_for_kids,
      selfDeclaredMadeForKids: video.made_for_kids,
      ...(video.contains_synthetic_media === null ? {} : { containsSyntheticMedia: video.contains_synthetic_media }),
    },
    ...(video.has_paid_product_placement === null
      ? {}
      : {
          paidProductPlacementDetails: {
            hasPaidProductPlacement: video.has_paid_product_placement,
          },
        }),
    processingDetails: {
      processingStatus: video.upload_status === "processed" ? "succeeded" : "processing",
      processingProgress: {
        partsTotal: "1",
        partsProcessed: video.upload_status === "processed" ? "1" : "0",
        timeLeftMs: video.upload_status === "processed" ? "0" : "1000",
      },
      fileDetailsAvailability: "available",
      processingIssuesAvailability: "available",
      tagSuggestionsAvailability: "available",
      thumbnailsAvailability: "available",
    },
    statistics: {
      viewCount: String(video.view_count),
      likeCount: String(video.like_count),
      commentCount: String(video.comment_count),
    },
  };
}

export function serializeLiveBroadcast(broadcast: YouTubeLiveBroadcast): Record<string, unknown> {
  const thumbnail = (name: string) => `https://i.ytimg.com/vi/${broadcast.broadcast_id}/${name}.jpg`;
  return {
    kind: "youtube#liveBroadcast",
    etag: etagFor("liveBroadcast", broadcast.broadcast_id),
    id: broadcast.broadcast_id,
    snippet: {
      publishedAt: broadcast.published_at,
      channelId: broadcast.channel_id,
      title: broadcast.title,
      description: broadcast.description,
      categoryId: broadcast.category_id,
      thumbnails: thumbs(thumbnail("default"), thumbnail("mqdefault"), thumbnail("hqdefault")),
      scheduledStartTime: broadcast.scheduled_start_time,
      scheduledEndTime: broadcast.scheduled_end_time,
      actualStartTime: broadcast.actual_start_time,
      actualEndTime: broadcast.actual_end_time,
      isDefaultBroadcast: broadcast.is_default_broadcast,
      liveChatId: broadcast.live_chat_id,
    },
    status: {
      lifeCycleStatus: broadcast.life_cycle_status,
      privacyStatus: broadcast.privacy_status,
      selfDeclaredMadeForKids: broadcast.self_declared_made_for_kids,
      embeddable: broadcast.embeddable,
      publicStatsViewable: broadcast.public_stats_viewable,
    },
    contentDetails: {
      boundStreamId: broadcast.bound_stream_id,
      monitorStream: {
        enableMonitorStream: broadcast.monitor_stream_enabled,
        broadcastStreamDelayMs: 0,
        embedHtml: `<iframe src="https://www.youtube.com/embed/${broadcast.broadcast_id}?controls=0" width="640" height="360"></iframe>`,
      },
      enableAutoStart: broadcast.enable_auto_start,
      enableAutoStop: broadcast.enable_auto_stop,
      enableClosedCaptions: broadcast.enable_closed_captions,
      enableDvr: broadcast.enable_dvr,
      enableEmbed: broadcast.enable_embed,
      recordFromStart: broadcast.record_from_start,
      startWithSlate: false,
      closedCaptionsType: "closedCaptionsEmbedded",
      projection: "rectangular",
      enableLowLatency: false,
      latencyPreference: "normal",
    },
    statistics: {
      concurrentViewers: String(broadcast.concurrent_viewers),
    },
  };
}

export function serializeLiveStream(stream: YouTubeLiveStream): Record<string, unknown> {
  return {
    kind: "youtube#liveStream",
    etag: etagFor("liveStream", stream.stream_id),
    id: stream.stream_id,
    snippet: {
      publishedAt: stream.published_at,
      channelId: stream.channel_id,
      title: stream.title,
      description: stream.description,
      isDefaultStream: stream.is_default_stream,
    },
    cdn: {
      ingestionType: stream.ingestion_type,
      resolution: stream.resolution,
      frameRate: stream.frame_rate,
      ingestionInfo: {
        streamName: stream.stream_name,
        ingestionAddress: "rtmp://a.rtmp.youtube.com/live2",
        backupIngestionAddress: "rtmp://b.rtmp.youtube.com/live2?backup=1",
        rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com:443/live2",
        rtmpsBackupIngestionAddress: "rtmps://b.rtmps.youtube.com:443/live2?backup=1",
      },
    },
    status: {
      streamStatus: stream.stream_status,
      healthStatus: {
        status: stream.stream_status === "active" ? "ok" : "noData",
        configurationIssues: [],
      },
    },
    contentDetails: {
      isReusable: stream.is_reusable,
    },
  };
}

export function serializePlaylist(playlist: YouTubePlaylist, channelTitle: string): Record<string, unknown> {
  return {
    kind: "youtube#playlist",
    etag: etagFor("playlist", playlist.playlist_id),
    id: playlist.playlist_id,
    snippet: {
      publishedAt: playlist.published_at,
      channelId: playlist.channel_id,
      title: playlist.title,
      description: playlist.description,
      thumbnails: thumbs(playlist.thumbnail_url, playlist.thumbnail_url, playlist.thumbnail_url),
      channelTitle,
      localized: { title: playlist.title, description: playlist.description },
    },
    status: { privacyStatus: playlist.privacy_status },
    contentDetails: { itemCount: playlist.item_count },
  };
}

export function serializePlaylistItem(
  item: YouTubePlaylistItem,
  video: YouTubeVideo | undefined,
  channelTitle: string,
): Record<string, unknown> {
  return {
    kind: "youtube#playlistItem",
    etag: etagFor("playlistItem", item.playlist_item_id),
    id: item.playlist_item_id,
    snippet: {
      publishedAt: item.published_at,
      channelId: item.channel_id,
      title: video?.title ?? "",
      description: video?.description ?? "",
      thumbnails: video ? thumbs(video.thumbnail_default, video.thumbnail_medium, video.thumbnail_high) : {},
      channelTitle,
      playlistId: item.playlist_id,
      position: item.position,
      resourceId: { kind: "youtube#video", videoId: item.video_id },
      videoOwnerChannelTitle: channelTitle,
      videoOwnerChannelId: item.channel_id,
    },
    contentDetails: { videoId: item.video_id, videoPublishedAt: video?.published_at ?? null },
    status: { privacyStatus: video?.privacy_status ?? "public" },
  };
}

export function serializeComment(comment: YouTubeComment): Record<string, unknown> {
  return {
    kind: "youtube#comment",
    etag: etagFor("comment", comment.comment_id),
    id: comment.comment_id,
    snippet: {
      channelId: comment.channel_id,
      videoId: comment.video_id,
      textDisplay: comment.text,
      textOriginal: comment.text,
      parentId: comment.parent_id,
      authorDisplayName: comment.author_name,
      authorProfileImageUrl: `https://example.com/youtube-avatar-${comment.author_channel_id}.jpg`,
      authorChannelUrl: `https://www.youtube.com/channel/${comment.author_channel_id}`,
      authorChannelId: { value: comment.author_channel_id },
      likeCount: comment.like_count,
      moderationStatus: comment.moderation_status,
      publishedAt: comment.published_at,
      updatedAt: comment.updated_at_google,
    },
  };
}

export function serializeCommentThread(thread: YouTubeComment, replies: YouTubeComment[]): Record<string, unknown> {
  return {
    kind: "youtube#commentThread",
    etag: etagFor("commentThread", thread.comment_id),
    id: thread.comment_id,
    snippet: {
      channelId: thread.channel_id,
      videoId: thread.video_id,
      topLevelComment: serializeComment(thread),
      canReply: true,
      totalReplyCount: replies.length,
      isPublic: true,
    },
    replies: { comments: replies.map(serializeComment) },
  };
}

export function serializeSubscription(subscription: YouTubeSubscription): Record<string, unknown> {
  return {
    kind: "youtube#subscription",
    etag: etagFor("subscription", subscription.subscription_id),
    id: subscription.subscription_id,
    snippet: {
      publishedAt: subscription.published_at,
      channelTitle: subscription.title,
      title: subscription.title,
      description: subscription.description,
      resourceId: { kind: "youtube#channel", channelId: subscription.channel_id },
      channelId: subscription.subscriber_channel_id,
      thumbnails: {},
    },
    contentDetails: { totalItemCount: 0, newItemCount: 0, activityType: "all" },
    subscriberSnippet: {
      title: subscription.title,
      description: subscription.description,
      channelId: subscription.subscriber_channel_id,
      thumbnails: {},
    },
  };
}

export function serializeCaption(caption: YouTubeCaption): Record<string, unknown> {
  return {
    kind: "youtube#caption",
    etag: etagFor("caption", caption.caption_id),
    id: caption.caption_id,
    snippet: {
      videoId: caption.video_id,
      lastUpdated: caption.last_updated,
      trackKind: caption.track_kind,
      language: caption.language,
      name: caption.name,
      audioTrackType: caption.audio_track_type,
      isCC: caption.is_cc,
      isLarge: false,
      isEasyReader: caption.is_easy_reader,
      isDraft: caption.is_draft,
      isAutoSynced: caption.is_auto_synced,
      status: caption.status,
    },
  };
}

export function serializeActivity(activity: YouTubeActivity, title: string): Record<string, unknown> {
  return {
    kind: "youtube#activity",
    etag: etagFor("activity", activity.activity_id),
    id: activity.activity_id,
    snippet: {
      publishedAt: activity.published_at,
      channelId: activity.channel_id,
      title,
      description: "",
      thumbnails: {},
      type: activity.type,
    },
    contentDetails: {
      ...(activity.type === "upload" ? { upload: { videoId: activity.video_id } } : {}),
      ...(activity.type === "playlist"
        ? {
            playlistItem: {
              resourceId: { kind: "youtube#video", videoId: activity.video_id },
              playlistId: activity.playlist_id,
            },
          }
        : {}),
    },
  };
}

export function serializeChannelSection(section: YouTubeChannelSection): Record<string, unknown> {
  return {
    kind: "youtube#channelSection",
    etag: etagFor("channelSection", section.section_id),
    id: section.section_id,
    snippet: {
      type: section.type,
      channelId: section.channel_id,
      style: section.style,
      title: section.title,
      position: section.position,
    },
    contentDetails: {
      ...(section.playlists.length ? { playlists: section.playlists } : {}),
      ...(section.channels.length ? { channels: section.channels } : {}),
    },
  };
}

export function listResponse(
  kind: string,
  items: Record<string, unknown>[],
  total: number,
  pageToken?: string | null,
  prevToken?: string | null,
): Record<string, unknown> {
  return {
    kind: `youtube#${kind}ListResponse`,
    etag: etagFor(`${kind}List`, String(total)),
    ...(pageToken ? { nextPageToken: pageToken } : {}),
    ...(prevToken ? { prevPageToken: prevToken } : {}),
    pageInfo: { totalResults: total, resultsPerPage: items.length },
    items,
  };
}

export function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
